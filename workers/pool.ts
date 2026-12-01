/**
 * ═══ THE STANDING WORKERS ═══
 *
 * A pool of workers, as many as the install's caps.agentsAtOnce, each in a loop:
 *   1. pick: the board's list, the tasks core's one rule lets this worker take (mayClaim: not held, nobody's live
 *      claim, a wake-up due), most urgent first, then the ones next to its own work, then the nearest eta (pickOrder);
 *   2. claim it on the board (task.claim): the board answers one request at a time, so of two workers asking for the
 *      same task only the first gets it; the other is refused and takes the next;
 *   3. run it through the engine adapter (core/contracts/workers.ts EngineAdapter), renewing the claim while it runs;
 *   4. watch it: silent for `quietMs` or running longer than `runMs`, the run is hung (am counts 15 minutes without
 *      activity as stalled, am/src/swarm/service.ts watch). It is stopped and started again, picking up the engine's
 *      own conversation, up to `restartsOnHang` times; then the task waits as stalled for the manager;
 *   5. hand back what the run said, through the board's own rules: a report (done goes to review, never to done;
 *      failed back to the manager), a wake-up (the task waits and is taken again once it is due), or a question.
 * A task put on hold, cancelled or given to someone else while it runs is noticed at the next renewal: the run is
 * stopped and the task left as the board has it.
 * With `safety`, each run is kept to its folders (the gate file and the engine's settings, workers/gate.ts),
 * listed in the runs folder by its process group while it runs, and no task is taken while the stop mark is there
 * (`superpower stop`, fronts/stop.ts); a run ended by a stop is left resumable, not reported.
 *
 * Workers reach the board only through core's clients over the connection they are handed (AGENTS.md).
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { cutWords } from "../common/words.ts";
import { join } from "node:path";
import { boardClient, isCleanUp, mayClaim, pickOrder, workerClient, type Account, type EngineAdapter, type Limits, type Outcome, type RunExit, type RunEntry, type RunGuard, type RunResult, type Transport, type WireTask } from "../core/index.ts";
import { brief, notesFor, type Reviewer } from "./brief.ts";
import { notReadyToLand, taskFolder } from "./folder.ts";
import { cleanableFolders } from "./routines.ts";

export interface PoolSettings {
  /** How many workers stand (caps.agentsAtOnce). */
  count: number;
  /** A run silent this long, or running longer than runMs, is hung. */
  quietMs: number;
  runMs: number;
  /** How many times a hung run is started again before the task waits as stalled. */
  restartsOnHang: number;
  /** How often a worker looks at the board when idle, and at its run while it works. */
  tickMs: number;
  /** How long a claim lasts before it is renewed (at most 4 hours; renewed every third of it, and every tick). */
  claimMs: number;
  /** Where each task's own folder is made (workers/folder.ts). */
  work: string;
  /** Who reviews a project's work and answers its questions (the owner in a new person's install): the brief's words. */
  reviewerOf?: (project: string | undefined) => Reviewer;
  /** A project's code folder, by the project's key: a task of that project runs in its own work copy of it. */
  codeOf?: (project: string | undefined) => string | undefined;
  /** The branch a project's accepted work lands on (its `branch`, main unless set). */
  intoOf?: (project: string | undefined) => string;
  account?: Account;
  /** Workers are named <prefix>-1, <prefix>-2… */
  prefix: string;
  /** The second brain, read only: each run is handed the notes that match its ask. */
  vault?: { search(words: string, limit: number): { path: string; title: string; lines: string[] }[]; limit: number };
  /** The owner's standing rules, read fresh for each run (a change counts from the next run). */
  standing?: () => string[];
  /** Keeps runs to their folders, lists them, and honours the stop mark (config/safety.ts says where). */
  safety?: PoolSafety;
}

export interface PoolSafety {
  holds: string; runs: string; gates: string; stopFile: string; publicKey: string;
  /** What a run of a task in `project`, working in `folder`, may touch. */
  limits(folder: string, project?: string): Limits;
}


const GATE = new URL("./gate.ts", import.meta.url).pathname;
const quoted = (s: string) => `'${s.replaceAll("'", "'\\''")}'`;

/** The guard for one run: its gate file and folder written where the run cannot reach. */
function guardFor(s: PoolSafety, board: string, t: WireTask, folder: string, extra: string[] = []): RunGuard {
  const files = join(s.gates, `${board}-${t.id}`);
  mkdirSync(files, { recursive: true });
  const base = s.limits(folder, t.why?.project);
  /** The nightly clean-up may also delete the old work folders it lists, and nothing else. */
  const limits = extra.length ? { ...base, allowed: [...base.allowed, ...extra] } : base;
  const gateFile = join(files, "gate.json");
  writeFileSync(gateFile, JSON.stringify({ board, task: t.id, folder, limits, holds: s.holds, publicKey: s.publicKey }, null, 2));
  return { limits, files, gate: [process.execPath, GATE, gateFile].map(quoted).join(" ") };
}

export interface Pool {
  workers: string[];
  /** (#600) More workers while running: up to `count` in all (an agent added to the team starts within the minute) */
  grow(count: number): string[];
  stop(): Promise<void>;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const errCode = (e: unknown): string => String((e as { code?: unknown })?.code ?? "");
const words = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Starts `settings.count` workers on board `board` over `wire`, running work through `engine`. */
export function startPool(board: string, wire: Transport, engine: EngineAdapter, settings: PoolSettings, log: (line: string) => void = () => {}): Pool {
  const read = boardClient(board, wire, { log });
  const act = workerClient(board, wire);
  const names = Array.from({ length: settings.count }, (_, i) => `${settings.prefix}-${i + 1}`);
  const running = new Set<{ stop(why: string): void }>();
  let stopping = false;

  /** One run of `t`, watched: what it said, or why it was cut short. */
  async function runOnce(me: string, t: WireTask, resume: string | undefined): Promise<{ result: RunResult; n: number; cut?: "hung" | "taken" | "stopping"; why?: string; folder: string; project?: string }> {
    const full = await read.task(t.id);
    const project = typeof full.project === "string" ? full.project : undefined;
    const folder = taskFolder(settings.work, board, t.id, settings.codeOf?.(project));
    const n = await act.runStart(t.id, me);
    const started = Date.now();
    const safe = settings.safety;
    const extra = safe && isCleanUp(full.routine) ? cleanableFolders(await read.tasks(), board, settings.work, Date.now()) : [];
    const guard = safe ? guardFor(safe, board, full, folder, extra) : undefined;
    const handle = engine.start(brief(board, full, settings.vault ? notesFor(settings.vault, full) : [], settings.standing?.() ?? [], settings.reviewerOf?.(typeof full.project === "string" ? full.project : undefined) ?? "manager"), { folder, ...(settings.account ? { account: settings.account } : {}), ...(resume ? { resume } : {}), ...(guard ? { guard } : {}) });
    running.add(handle);
    const entry = safe && handle.group ? join(safe.runs, `${board}-${t.id}.json`) : null;
    if (entry) { mkdirSync(safe!.runs, { recursive: true }); writeFileSync(entry, JSON.stringify({ board, task: t.id, worker: me, group: handle.group!, at: started } satisfies RunEntry)); }
    let cut: "hung" | "taken" | "stopping" | undefined, why = "";
    const stop = (c: typeof cut, w: string) => { if (cut) return; cut = c; why = w; handle.stop(w); };
    let renewed = started;
    const watch = setInterval(() => {
      const now = Date.now();
      if (stopping) return stop("stopping", "the back is stopping");
      if (safe && existsSync(safe.stopFile)) return stop("stopping", "everything was stopped by the owner");
      const quiet = now - Math.max(handle.lastHeard(), started);
      if (quiet > settings.quietMs) return stop("hung", `silent for ${Math.round(quiet / 1000)} s`);
      if (now - started > settings.runMs) return stop("hung", `running for ${Math.round((now - started) / 60_000)} min, past the limit`);
      if (now - renewed >= Math.min(settings.tickMs, settings.claimMs / 3)) {
        renewed = now;
        act.renew(t.id, me, settings.claimMs).catch((e) => { if (errCode(e) === "not_claimed") stop("taken", words(e)); });
      }
    }, settings.tickMs);
    try {
      const result = await handle.result;
      if (!cut && stopping) { cut = "stopping"; why = "the back is stopping"; }
      /** Killed by `superpower stop` before the watch saw the mark: stopped, not failed. */
      if (!cut && safe && existsSync(safe.stopFile)) { cut = "stopping"; why = "everything was stopped by the owner"; }
      return { result, n, folder, ...(project ? { project } : {}), ...(cut ? { cut, why } : {}) };
    } finally {
      clearInterval(watch);
      running.delete(handle);
      if (entry) rmSync(entry, { force: true });
    }
  }

  /** Hands back what the run said, through the board's rules. */
  async function handBack(me: string, id: number, n: number, r: RunResult, folder?: string, project?: string): Promise<void> {
    const cost = { tokens: r.tokens, usd: r.usd, ...(r.session ? { session: r.session } : {}) };
    const o: Outcome = r.outcome ?? { kind: "failed", changed: "nothing: the run ended without saying how", verified: "not verified", left: `all of it${r.error ? ` (${r.error})` : ""}; the run did not list its vault notes`, notesUsed: [] };
    const exit: RunExit = o.kind === "done" ? "done" : o.kind === "failed" ? "failed" : "blocked";
    await act.runEnd(id, n, exit, { ...cost, ...(o.kind === "failed" ? { note: cutNote(r.error ?? o.left) } : {}) });
    const now = await read.task(id);
    /** A plan-first run wrote its plan: the task waits for approval, nothing to report. */
    if (now.status === "plan" && now.awaitingPlanApproval) return;
    if (o.kind === "wake") { await act.block(id, me, "wake", o.why, o.at); return; }
    if (o.kind === "ask") { const { kind: _k, ...q } = o; await act.ask(id, me, q); return; }
    const { kind, ...rest } = o;
    try {
      /** Work the owner's Accept cannot bring in (not committed, or no longer merging cleanly) goes back now. */
      const notReady = kind === "done" && folder ? notReadyToLand(folder, settings.codeOf?.(project), settings.intoOf?.(project) ?? "main") : null;
      if (notReady) throw Object.assign(new Error(notReady), { code: "needs_proof" });
      await act.report(id, me, { status: kind, ...rest });
    } catch (e) {
      if (errCode(e) !== "needs_evidence" && errCode(e) !== "needs_proof") throw e;
      /** Refused: handed back as not finished, saying what was missing, so the manager sees it instead of a stuck task. */
      const listed = Array.isArray(rest.notesUsed) ? rest.notesUsed.filter((x) => typeof x === "string" && x.trim()) : [];
      await act.report(id, me, { status: "failed", changed: rest.changed || "not said", verified: rest.verified || "not said", left: `the run's report was refused: ${words(e)}${listed.length || Array.isArray(rest.notesUsed) ? "" : "; the run did not list its vault notes"}`, notesUsed: listed });
    }
  }

  /** A failed run's words, kept on the run for the health summary. */
  const cutNote = (w: string): string => cutWords(w, 300);

  /** The task, run until it is handed back; a hung run is started again, then left as stalled. */
  async function work(me: string, t: WireTask): Promise<void> {
    let resume = [...t.runs].reverse().find((r) => r.sessionId)?.sessionId as string | undefined;
    for (let hung = 0, sentBack = 0; ; ) {
      const { result, n, cut, why, folder, project } = await runOnce(me, t, resume);
      if (result.session) resume = result.session;
      if (cut === "taken" || cut === "stopping") {
        await act.runEnd(t.id, n, "paused", { tokens: result.tokens, usd: result.usd, ...(resume ? { session: resume } : {}) }).catch(() => {});
        log(`${me}: stopped #${t.id}: ${why}`);
        return;
      }
      /** Done, but the owner's Accept could not bring it in (not committed, or clashing with the project's branch):
       *  the run is told why and goes on, in the same conversation, twice at most; then it is handed back as not finished. */
      const notReady = !cut && result.outcome?.kind === "done" && sentBack < 2 ? notReadyToLand(folder, settings.codeOf?.(project), settings.intoOf?.(project) ?? "main") : null;
      if (notReady) {
        sentBack += 1;
        await act.runEnd(t.id, n, "failed", { tokens: result.tokens, usd: result.usd, note: cutNote(`not ready for review: ${notReady}`), ...(resume ? { session: resume } : {}) });
        await act.note(t.id, me, "finding", `Your done report could not go to review: ${notReady}.`);
        log(`${me}: #${t.id} not ready for review (${notReady}); running it again`);
        try { t = await act.claim(t.id, me, "run again: its work was not ready for review", settings.claimMs); } catch (e) { log(`${me}: #${t.id} could not be taken again: ${words(e)}`); return; }
        continue;
      }
      if (cut !== "hung") return handBack(me, t.id, n, result, folder, project);
      hung += 1;
      await act.runEnd(t.id, n, "failed", { tokens: result.tokens, usd: result.usd, note: cutNote(`it hung: ${why}`), ...(resume ? { session: resume } : {}) });
      if (hung > settings.restartsOnHang) {
        await act.block(t.id, me, "stalled", `run ${n} hung (${why}); ${hung} hung runs in a row, so it waits for ${settings.reviewerOf?.(typeof t.project === "string" ? t.project : undefined) === "owner" ? "you to look" : "the manager"}`);
        log(`${me}: #${t.id} stalled after ${hung} hung runs`);
        return;
      }
      await act.note(t.id, me, "finding", `Run ${n} hung (${why}); it was stopped and is started again (${hung} of ${settings.restartsOnHang}).`);
      log(`${me}: #${t.id} run ${n} hung (${why}); starting it again`);
      /** The run's end let the claim go: take it again before the next run, or stop if someone else has it now. */
      try { t = await act.claim(t.id, me, "started again after a hung run", settings.claimMs); } catch (e) { log(`${me}: #${t.id} could not be taken again: ${words(e)}`); return; }
    }
  }

  /** The next task this worker may take, claimed; null when there is none. */
  async function next(me: string): Promise<WireTask | null> {
    const all = await read.tasks();
    const now = Date.now();
    /** A run asleep on a held action the owner has answered wakes now, not when its own timer runs out. */
    const holds = settings.safety?.holds;
    if (holds) for (const x of all) {
      if (x.status !== "blocked" || x.blockedOn?.kind !== "wake" || (x.blockedOn.wakeAt ?? 0) <= now) continue;
      const id = /hold ([0-9a-f]{16})/.exec(x.blockedOn.why ?? "")?.[1];
      if (!id || !existsSync(join(holds, `${id}.decision.json`))) continue;
      try { Object.assign(x, await act.wake(x.id, me, `the owner answered hold ${id}`)); } catch (e) { log(`${me}: #${x.id} could not be woken: ${words(e)}`); }
    }
    for (const t of pickOrder(all.filter((x) => mayClaim(x, me, now) === null), all, me)) {
      let got: WireTask;
      try { got = await act.claim(t.id, me, "next on the task list", settings.claimMs); } catch (e) {
        if (errCode(e) === "not_claimable") continue;
        throw e;
      }
      if (got.status === "in_progress" || got.status === "plan") return got;
    }
    return null;
  }

  async function loop(me: string): Promise<void> {
    while (!stopping) {
      if (settings.safety && existsSync(settings.safety.stopFile)) { await wait(settings.tickMs); continue; }
      try {
        const t = await next(me);
        if (t) { log(`${me}: took #${t.id} ${t.title}`); await work(me, t); continue; }
      } catch (e) {
        log(`${me}: ${words(e)}`);
      }
      await wait(settings.tickMs);
    }
  }

  const loops = names.map((me) => loop(me));
  return {
    workers: names,
    grow(count) {
      const added: string[] = [];
      while (!stopping && names.length < count) {
        const me = `${settings.prefix}-${names.length + 1}`;
        names.push(me);
        added.push(me);
        loops.push(loop(me));
      }
      if (added.length) log(`started ${added.join(", ")}: the team grew to ${names.length}`);
      return added;
    },
    async stop() {
      stopping = true;
      for (const h of running) h.stop("the back is stopping");
      await Promise.all(loops);
    },
  };
}
