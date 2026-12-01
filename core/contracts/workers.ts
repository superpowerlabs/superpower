/**
 * ═══ WHAT A WORKER AND THE BOARD AGREE ON (architecture §2 and step 7) ═══
 *
 * Three things, each with its one home here:
 *   - `mayClaim`: whether a worker may take a task now. The board's `task.claim` refuses by it, so two workers never
 *     hold one task (the board is the one writer and answers one request at a time); the workers' picker reads the
 *     same rule to choose, so a held task or a wake-up not due yet is never even tried.
 *   - the engine adapter: the one shape every engine (Claude Code first, then others, prd-any-agent.md) is run
 *     through. A worker hands it a brief and gets back a run it can watch, stop and wait on.
 *   - `workerClient`: the requests a worker sends the board, typed, over the same connection the board client uses.
 *
 * Pure: core imports nothing but its own files.
 */
import { WORKER_PREFIX } from "./team.ts";
import type { Account } from "./install.ts";
import type { Limits } from "./safety.ts";
import type { RunExit, TaskRef } from "./task.ts";
import type { Receipt } from "./proof.ts";
import type { Transport, WireTask } from "./client.ts";
import { checkTask } from "./client.ts";
import { isFinished } from "./index.ts";

// ---- claims -------------------------------------------------------------------------------------------------------

/** A claim lasts at most this long; a worker renews it while its run lives. */
export const CLAIM_MAX_MS = 4 * 3_600_000;
/** A woken task is kept for the agent that set the wake-up this long after it is due, then anyone may take it. */
export const WAKE_KEPT_MS = 10 * 60_000;

/**
 * Why `worker` may not take `t` at `now`, or null when it may. A task can be taken when it is open, when it was
 * started for someone (in progress) but nobody's live claim holds it, or when it waits on a wake-up that is due.
 */
export function mayClaim(t: WireTask, worker: string, now: number): string | null {
  if (isFinished(t.status)) return `it is ${t.status}`;
  if (t.hold) return "it is on hold";
  /** (#600) asked of one worker by name ("@Superpower Ben, …"): kept for that worker until it has run once */
  if (t.status === "open" && t.agent && t.agent !== worker && t.agent.startsWith(`${WORKER_PREFIX}-`) && !(t.runs?.length)) return `it was asked of ${t.agent}`;
  const c = t.claim;
  if (c && c.worker !== worker && c.until > now) return `${c.worker} holds it until ${new Date(c.until).toISOString()}`;
  if (t.status === "blocked") {
    if (t.blockedOn?.kind !== "wake") return `it waits on ${t.blockedOn?.kind ?? "something"}`;
    const due = t.blockedOn.wakeAt ?? 0;
    if (due > now) return "its wake-up is not due yet";
    if (t.agent && t.agent !== worker && now < due + WAKE_KEPT_MS) return `it is kept for ${t.agent}, who set the wake-up`;
    return null;
  }
  if (t.status === "open" && t.report?.status === "failed") return "its last run could not finish; it waits to be started again (by the manager, or by the owner's Try again)";
  if (t.status === "plan" && t.awaitingPlanApproval) return "its plan waits for approval";
  if (t.status === "review") return "it is in review";
  return null;
}

/**
 * The order a worker takes tasks in: the most urgent first (priority 0); among equals, a task next to this worker's
 * own work (its parent's or a sibling's agent, or the task's own agent, as for a wake-up); then the nearest eta; then
 * the oldest. `all` is the whole board's list (light), to see who worked on the parent and siblings.
 */
export function pickOrder(ready: WireTask[], all: WireTask[], worker: string): WireTask[] {
  const byId = new Map(all.map((t) => [t.id, t]));
  const near = (t: WireTask): number => {
    if (t.agent === worker) return 0;
    if (t.parent === undefined) return 1;
    if (byId.get(t.parent)?.agent === worker) return 0;
    return all.some((s) => s.parent === t.parent && s.id !== t.id && s.agent === worker) ? 0 : 1;
  };
  const key = (t: WireTask) => [t.priority ?? 2, near(t), t.eta ?? Number.MAX_SAFE_INTEGER, t.id];
  return [...ready].sort((a, b) => {
    const ka = key(a), kb = key(b);
    for (let i = 0; i < ka.length; i += 1) if (ka[i] !== kb[i]) return ka[i]! - kb[i]!;
    return 0;
  });
}

// ---- the engine adapter -------------------------------------------------------------------------------------------

/** What a run is handed: the task and everything it needs to do it. */
export interface Brief {
  task: TaskRef;
  title: string;
  description: string;
  /** The board's notes on the task (context, decisions, answers, feedback), oldest first. */
  notes: { kind: string; author: string; text: string }[];
  /** The second-brain notes that match the ask, best first: read them first, and say which were used. */
  vault: { path: string; title: string; lines: string[] }[];
  /** What the run must hand back, and how (the report's three parts, a wake-up or a question). */
  rules: string;
}

/** Where and as whom it runs. */
export interface RunSettings {
  /** The folder the engine works in. */
  folder: string;
  /** The subscription it runs on (its own settings folder), when the engine has accounts. */
  account?: Account;
  /** The engine's own conversation to pick up again (a wake-up, a restart after a hang). */
  resume?: string;
  /** What the run may touch, and the gate every action passes (core/contracts/safety.ts, workers/gate.ts). */
  guard?: RunGuard;
}

/** An engine's run kept to its folders: each engine sets its own permissions from `limits`. */
export interface RunGuard {
  limits: Limits;
  /** The command line that judges one action (Claude Code runs it before every tool use). */
  gate: string;
  /** A folder of the run's own, out of its reach, for the engine's settings file. */
  files: string;
}

/** How a run says it ended: the task's report, a wake-up it set on purpose, or a question it needs answered. */
export type Outcome =
  | { kind: "done" | "failed"; changed: string; verified: string; left: string; watch?: string; notesUsed: string[]; receipt?: Receipt }
  | { kind: "wake"; at: number | string; why: string }
  | { kind: "ask"; to: "tm" | "gm" | "user"; about: string; known: string; question: string; options: string[]; default: string };

/** What a run gives back when it stops: its outcome (none when it stopped without saying), and what it cost. */
export interface RunResult { outcome?: Outcome; tokens: number; usd: number; session?: string; error?: string }

/** A run being watched: when it was last heard from, a way to stop it, and its result. */
export interface RunHandle {
  /** The time the run last showed any sign of work (output, a step). */
  lastHeard(): number;
  stop(why: string): void;
  result: Promise<RunResult>;
  /** The run's process group (its program and everything it started), when the engine is a program. */
  group?: number;
}

/** One engine ("claude-code", then "codex" and others): the only shape a worker runs work through. */
export interface EngineAdapter {
  id: string;
  start(brief: Brief, run: RunSettings): RunHandle;
}

// ---- the worker's requests ----------------------------------------------------------------------------------------

/** The requests a worker sends board `board` over `wire`. */
export function workerClient(board: string, wire: Transport) {
  const call = (method: string, params: Record<string, unknown>) => wire.call(method, params);
  const task = async (method: string, params: Record<string, unknown>) => checkTask(board, await call(method, params));
  return {
    /** Takes the task and starts it, or is refused with the reason (mayClaim). */
    claim: (id: number, worker: string, why: string, ms: number) => task("task.claim", { id, worker, why, ms }),
    renew: (id: number, worker: string, ms: number) => task("task.claim.renew", { id, worker, ms }),
    runStart: async (id: number, worker: string) => ((await call("task.run.start", { id, agent: worker })) as { n: number }).n,
    runEnd: (id: number, n: number, exit: RunExit, r: { tokens: number; usd: number; session?: string; note?: string }) => task("task.run.end", { id, n, exit, ...r }),
    report: (id: number, worker: string, r: { status: "done" | "failed"; changed: string; verified: string; left: string; watch?: string; notesUsed: string[]; receipt?: Receipt }) => task("task.report", { id, agent: worker, ...r }),
    /** Waits on a wake-up it set, or on someone, after its runs kept hanging. */
    block: (id: number, worker: string, kind: "wake" | "stalled", why: string, wakeAt?: number | string) => task("task.block", { id, agent: worker, kind, why, ...(wakeAt ? { wakeAt } : {}) }),
    /** Its wake-up made due now: what it waited on is answered. */
    wake: (id: number, worker: string, why: string) => task("task.wake", { id, agent: worker, why }),
    ask: (id: number, worker: string, q: Omit<Extract<Outcome, { kind: "ask" }>, "kind">) => call("task.ask", { id, agent: worker, ...q }),
    note: (id: number, worker: string, kind: string, text: string) => call("task.note", { id, author: worker, kind, text }),
  };
}
export type WorkerClient = ReturnType<typeof workerClient>;
