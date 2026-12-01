/**
 * ═══ THE ROUTINES, FIRED ON TIME ═══
 *
 * Every minute the back looks at each project's routines (core/contracts/routines.ts has the rules, mirrored from the earlier task runner's
 * autopilots). A routine that is due becomes a normal task on the board: titled with its project, linked to the routine,
 * its ask the routine's own and placed where the project talks (the front posts it there and its thread is the task's).
 * What it remembers (each routine's runs, failures in a row, the last time handled) is one file in the install's data
 * folder, written whole.
 *   - "daily update": the task carries the board's facts for the project; the agent writes the post as its report.
 *   - "nightly clean-up": the task lists the work folders of tasks finished over a day ago and the update backups past
 *     the newest 3, and the safety gate lets that run delete those folders and nothing else (cleanableFolders, used by workers/pool.ts too).
 * Two failed runs in a row pause the routine and put a question on the board for the owner: start it again, or keep it
 * paused. A routine whose setting changes starts fresh.
 */
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterOutcome, boardClient, BUILT_IN_ROUTINES, emptyState, isCleanUp, isFinished, routineKey, routineStep, runOutcome, STATUSES, type Install, type Status, type Routine, type RoutineState, type Transport, type WireTask } from "../core/index.ts";
import { dayOf, wallNowIn, wallTimeIn } from "../common/time.ts";
import { readJsonOr, writeJsonSafe } from "../common/files.ts";
import { backupsFolder } from "../config/index.ts";

const DAY = 86_400_000;

/** How many of `superpower update`'s backups the clean-up keeps: the newest, so the last few updates can be undone. */
export const BACKUPS_KEPT = 3;

/** The update backups past the newest BACKUPS_KEPT (bin/update.ts names each `<release>-<time>`; newest by that time). */
export function oldBackups(dir: string, keep = BACKUPS_KEPT): string[] {
  if (!existsSync(dir)) return [];
  const when = (name: string) => /(\d{4}-\d\d-\d\dT[\d-]+Z)$/.exec(name)?.[1] ?? new Date(statSync(join(dir, name)).mtimeMs).toISOString();
  const all = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  return all.sort((a, b) => when(b).localeCompare(when(a)) || b.localeCompare(a)).slice(keep).map((n) => join(dir, n));
}

/** What the nightly clean-up may delete: the work folders of tasks on `board` finished more than a day ago that are
 *  still there, and the update backups past the newest few. */
export function cleanableFolders(tasks: WireTask[], board: string, work: string, now: number, backups = backupsFolder()): string[] {
  const done = tasks.filter((t) => isFinished(t.status) && now - t.updatedAt > DAY).map((t) => join(work, `${board}-${t.id}`)).filter((f) => existsSync(f));
  return [...done, ...oldBackups(backups)];
}

/** The latest time the routine was due at or before `now`, in the install's zone. */
export function slotOf(at: string, now: number, timeZone: string): number {
  const [h, m] = at.split(":").map(Number) as [number, number];
  const w = wallNowIn(timeZone, now);
  const today = wallTimeIn(timeZone, w.year, w.month, w.day, h, m);
  return today <= now ? today : wallTimeIn(timeZone, w.year, w.month, w.day - 1, h, m);
}

/** The statuses by name, read from their one home. */
const S = Object.fromEntries(STATUSES.map((x) => [x, x])) as { [K in Status]: K };
const line = (t: WireTask) => `- #${t.id} ${t.title}`;
/** The board's facts for one project's daily update. */
export function dailyFacts(tasks: WireTask[], project: string, now: number): string {
  const mine = tasks.filter((t) => t.project === project && !t.routine);
  const part = (name: string, list: WireTask[]) => `${name}:\n${list.length ? list.map(line).join("\n") : "- none"}`;
  return [
    part("Finished in the last day", mine.filter((t) => t.status === S.done && now - t.updatedAt <= DAY)),
    part("Waiting for review", mine.filter((t) => t.status === S.review)),
    part("Being worked on", mine.filter((t) => t.status === S.in_progress || t.status === S.plan)),
    part("Waiting on the owner", mine.filter((t) => t.status === S.blocked && t.blockedOn?.to === "user")),
    part("Stuck or waiting on something else", mine.filter((t) => t.status === S.blocked && t.blockedOn?.to !== "user")),
    part("Not started", mine.filter((t) => t.status === S.open && !t.report)),
  ].join("\n\n");
}

type Saved = Record<string, RoutineState & { setting?: string }>;
const START_AGAIN = "Start it again", KEEP = "Keep it paused";

export interface Routines { tick(now?: number): Promise<void>; stop(): void }

/** `projectsNow`, when given, is read on every look: a routine changed in chat ("daily update at 8") or by a new
 *  set-up counts from the next minute, with no restart. */
export function startRoutines(board: string, wire: Transport, inst: Pick<Install, "projects" | "timeZone" | "paths">, file: string, log: (line: string) => void = () => {}, everyMs = 60_000, projectsNow?: () => Install["projects"]): Routines {
  let projects = inst.projects;
  const read = boardClient(board, wire, { log });
  let busy = false;

  async function one(saved: Saved, tasks: WireTask[], projectId: string, r: Routine, now: number): Promise<void> {
    const p = projects[projectId]!;
    const key = routineKey(projectId, r.name), setting = JSON.stringify(r);
    const slot = slotOf(r.at, now, inst.timeZone);
    /** New, or its setting changed: start fresh from the next time it is due, not at once for a time already past. */
    if (!saved[key] || saved[key]!.setting !== setting) { saved[key] = { ...emptyState(), lastSlot: slot, setting }; return; }
    let s = saved[key]!;
    for (const run of s.runs.filter((x) => !x.outcome)) {
      const o = runOutcome(tasks.find((t) => t.id === run.task));
      if (!o) continue;
      const after = afterOutcome(s, run.task, o);
      s = after.state;
      if (after.paused) s = { ...s, pauseAsk: await askToStart(projectId, r, s, now) };
    }
    if (s.pauseAsk) s = await pauseAnswered(s);
    const last = s.runs.at(-1);
    const lastOpen = !!last && !last.outcome;
    const step = routineStep(r, s, slot, lastOpen, (ms) => dayOf(ms, inst.timeZone));
    if (step.kind === "skip") {
      s = { ...s, lastSlot: slot };
      log(`routine ${key}: skipped (${step.why})`);
      if (step.tell && last) { await read.note(last.task, "routine", "finding", `Routine "${r.name}" was due again at ${r.at} and did not start, because this run is still open.`).catch(() => {}); s = { ...s, skipToldFor: last.task }; }
    } else if (step.kind === "run") {
      const place = p.places[0];
      if (!place) { log(`routine ${key}: the project has no place to post in; not run`); s = { ...s, lastSlot: slot }; }
      else {
        const title = `${p.name}: ${r.name}`;
        const what = r.what ?? BUILT_IN_ROUTINES[r.name.trim().toLowerCase()] ?? r.name;
        const extra = r.name.trim().toLowerCase() === "daily update" ? `\n\n${dailyFacts(tasks, projectId, now)}`
          : isCleanUp(r.name) ? `\n\nThe folders:\n${cleanableFolders(tasks, board, inst.paths.work, now).map((f) => `- ${f}`).join("\n") || "- none today: nothing to delete"}` : "";
        const made = await read.create({
          title, description: `${what}${extra}`, project: projectId, routine: r.name, reviewBy: p.reviewBy === "owner" ? "user" : "gm", by: "routine",
          ask: { words: `Routine "${r.name}", every day at ${r.at}`, by: "routine", at: now, place: { front: place.front, channel: place.channel, thread: "" } },
          why: { goal: p.goal?.trim() || `the ${r.name}`, project: p.name, task: title },
        });
        log(`routine ${key}: started #${made.id}`);
        s = { ...s, lastSlot: slot, runs: [...s.runs, { task: made.id, at: now }].slice(-30) };
      }
    }
    saved[key] = s;
  }

  /** Two failures in a row: a held task on the board whose one question asks the owner. */
  async function askToStart(projectId: string, r: Routine, s: RoutineState, now: number): Promise<number | undefined> {
    const p = projects[projectId]!, place = p.places[0];
    if (!place) return undefined;
    const title = `${p.name}: routine "${r.name}" paused`;
    const t = await read.create({
      title, description: `The routine "${r.name}" (every day at ${r.at}) is paused: ${s.pausedWhy}. Runs: ${s.runs.slice(-2).map((x) => `#${x.task}`).join(", ")}.`, project: projectId, routine: r.name, hold: true, by: "routine",
      ask: { words: `Routine "${r.name}" paused`, by: "routine", at: now, place: { front: place.front, channel: place.channel, thread: "" } },
      why: { goal: p.goal?.trim() || `the ${r.name}`, project: p.name, task: title },
    });
    await wire.call("task.ask", { id: t.id, agent: "routine", to: "user", about: `The routine "${r.name}" of ${p.name}.`, known: `${s.pausedWhy}: ${s.runs.slice(-2).map((x) => `#${x.task}`).join(" and ")}.`,
      question: `Start "${r.name}" again?`, options: [START_AGAIN, KEEP], default: "It stays paused." });
    log(`routine ${routineKey(projectId, r.name)}: paused (${s.pausedWhy}); asked the owner on #${t.id}`);
    return t.id;
  }

  async function pauseAnswered(s: RoutineState): Promise<RoutineState> {
    const t = await read.task(s.pauseAsk!).catch(() => null);
    const a = t?.questions.find((q) => q.answer)?.answer;
    if (!t || isFinished(t.status)) return a === START_AGAIN ? { ...s, pausedWhy: undefined, failsInRow: 0, pauseAsk: undefined } : { ...s, pauseAsk: undefined };
    if (!a) return s;
    await read.cancel(t.id, a === START_AGAIN ? "The owner started the routine again." : "The owner kept the routine paused.").catch(() => {});
    return a === START_AGAIN ? { ...s, pausedWhy: undefined, failsInRow: 0, pauseAsk: undefined } : { ...s, pauseAsk: undefined };
  }

  async function tick(now = Date.now()): Promise<void> {
    if (busy) return;
    busy = true;
    try {
      const saved = readJsonOr<Saved>(file, {});
      const tasks = await read.tasks();
      try { projects = projectsNow?.() ?? projects; } catch (e) { log(`routines: the settings could not be read again, so the last ones are used (${(e as Error).message})`); }
      for (const [id, p] of Object.entries(projects)) for (const r of p.routines ?? []) {
        try { await one(saved, tasks, id, r, now); } catch (e) { log(`routine ${routineKey(id, r.name)}: ${(e as Error).message}`); }
      }
      writeJsonSafe(file, saved);
    } catch (e) { log(`routines: ${(e as Error).message}`); } finally { busy = false; }
  }

  const timer = setInterval(() => void tick(), everyMs);
  return { tick, stop: () => clearInterval(timer) };
}
