/**
 * ═══ THE BOARD'S TYPED CLIENT, AS TODAY'S TASK MANAGER SERVES IT (architecture §2 and slice 5) ═══
 *
 * The one way a front, a worker or the earlier chat front talks to today's board (the earlier task runner's task manager): every request by name with
 * typed answers, and the board's events as plain fields (BoardEvent in board.ts), never the earlier task runner's English sentences for
 * the reader to pick apart again. It replaces the earlier chat front's src/board-am.mjs, which kept its own copy of the earlier task runner's
 * client and parsed the earlier task runner's activity lines, history lines and note texts.
 *
 * Pure: core imports nothing, so the connection is handed in (common/socket.ts makes one from a socket path). That is
 * also how a check drives it with a stand-in board.
 *
 * What it refuses, so a wrong status never shows quietly again (B4):
 *   - a task whose status this version does not know (am renamed or added one without core): an error naming it;
 *   - an event of a type this version does not know, or a status change to or from an unknown status: dropped, and
 *     said through `log`.
 * And when the task manager does not serve the typed feed yet (an am from ), `subscribe` says so through
 * `log` and `onProblem`, rather than waiting in silence.
 */
import { isStatus, type Status } from "./index.ts";
import type { Ask, WhyChain } from "./task.ts";
import type { Receipt } from "./proof.ts";
import { isBoardEventType, type Lesson, type BoardEvent, type EventFilter, type HistoryEntry, type Unsubscribe, type Activity, type AutoNote } from "./board.ts";

// ---- the task as today's task manager hands it out ---------------------------------------------------------------

/** A note as am serves it; `auto` is set on the notes the board wrote by itself. */
export interface WireNote { id: string; author: string; kind: string; text: string; at: number; auto?: AutoNote; handedAt?: number; handedRun?: number }
/** A question as am serves it: `to` is the earlier task runner's tm / gm / user (the deputy, the manager, the owner). */
export interface WireQuestion {
  id: string; from: string; to: "tm" | "gm" | "user"; about: string; known: string; question: string; options: string[]; default: string;
  answer?: string; answeredBy?: string; askedAt: number; answeredAt?: number; deliverLive?: boolean;
}
/** A worker's hold on a task, as the board keeps it: renewed while its run lives, at most 4 hours at a time. */
export interface WireClaim { worker: string; until: number; why: string; at: number }
/**
 * A task as am serves it (am/src/swarm/model.ts TaskSchema), by its number on this board. The fields fronts read are
 * typed; the rest travel as they are.
 */
export interface WireTask {
  id: number;
  title: string;
  description: string;
  status: Status;
  blockedOn?: { kind: string; to?: "tm" | "gm" | "user"; questionId?: string; taskId?: number; profile?: string; resetsAt?: number; at?: number; wakeAt?: number; why?: string };
  reviewStage?: "gm" | "user";
  reviewBy?: "gm" | "user";
  awaitingPlanApproval?: boolean;
  planFirst?: boolean;
  hold?: boolean;
  priority?: number;
  eta?: number;
  agent?: string;
  /** The worker that holds the task now, and until when (core/contracts/workers.ts mayClaim). */
  claim?: WireClaim;
  /** The owner's own words and where they were said: the task's thread is `ask.place.thread`. */
  ask?: Ask;
  /** Why the task exists: the owner's goal, the project, the task. */
  why?: WhyChain;
  parent?: number;
  dependsOn?: number[];
  notes: WireNote[];
  questions: WireQuestion[];
  runs: { n: number; agent: string; startedAt: number; endedAt?: number; exit?: string; [more: string]: unknown }[];
  report?: { status: "done" | "failed"; changed: string; verified: string; left: string; watch?: string; at?: number; notesUsed?: string[]; receipt?: Receipt };
  /** Where a lesson is recorded when the owner sends the work back ("chart", "callouts"); else its project. */
  area?: string;
  /** A research task: once it is done, its report becomes a note in the second brain. */
  research?: boolean;
  /** Made by a project's routine (its name): its ask is the routine's, posted where the project talks. */
  routine?: string;
  progress?: string;
  progressPct?: number;
  progressAt?: number;
  /** Newest first. `what` and `target` ; `text` is the old sentence. */
  activity: Activity[];
  usage?: { tokens: number; usd: number };
  createdAt: number;
  updatedAt: number;
  closedAt?: number;
  [more: string]: unknown;
}

// ---- the connection it is handed ---------------------------------------------------------------------------------

/** A message from the task manager on a followed connection: an answer to the subscribe request, or a push. */
export interface WireMessage { id?: number; result?: unknown; error?: { message: string; code?: string }; event?: string; data?: unknown }
/** What the client needs from a connection (common/socket.ts lineSocket gives exactly this). */
export interface Transport {
  call(method: string, params?: Record<string, unknown>): Promise<unknown>;
  follow(method: string, onMessage: (m: WireMessage) => void): () => void;
}

/** The request that subscribes to the typed feed, and the push name it comes back under. */
export const FEED_REQUEST = "board.subscribe";
export const FEED_PUSH = "board";

/** A task whose status this version does not know: the board and core disagree. */
export class UnknownStatusError extends Error {
  status: unknown;
  constructor(board: string, id: unknown, status: unknown) {
    super(`board ${board}: task #${String(id)} has the status ${JSON.stringify(status)}, which this version does not know. The task manager and core/contracts/index.ts disagree; bring them back in step.`);
    this.status = status;
  }
}

/** A task as served, checked: its status must be one core knows. */
export function checkTask(board: string, raw: unknown): WireTask {
  const t = raw as WireTask;
  if (!t || typeof t !== "object" || typeof t.id !== "number") throw new Error(`board ${board}: a task came back without a number`);
  if (!isStatus(t.status)) throw new UnknownStatusError(board, t.id, t.status);
  return { ...t, activity: Array.isArray(t.activity) ? t.activity : [], notes: t.notes ?? [], questions: t.questions ?? [], runs: t.runs ?? [] };
}

/** Whether an event passes a listener's filter. `project` is not on today's board, so a filter naming one is refused. */
function wanted(e: BoardEvent, f: EventFilter | undefined): boolean {
  if (!f) return true;
  if (f.types && !f.types.includes(e.type)) return false;
  if (f.task) {
    const ref = "ref" in e ? e.ref : e.type === "task.created" ? e.task.ref : e.type === "approval.requested" ? e.request.ref : undefined;
    if (!ref || ref.board !== f.task.board || ref.id !== f.task.id) return false;
  }
  return true;
}

/** A pushed event checked against this version: null (and why) for one it does not know. */
export function checkEvent(data: unknown): { event: BoardEvent } | { problem: string } {
  const e = data as BoardEvent;
  if (!e || typeof e !== "object" || !isBoardEventType(e.type)) return { problem: `an event of a type this version does not know: ${JSON.stringify((e as { type?: unknown })?.type)}` };
  if (e.type === "task.status" && (!isStatus(e.from) || !isStatus(e.to))) return { problem: `a status change this version does not know: ${JSON.stringify(e.from)} → ${JSON.stringify(e.to)}` };
  return { event: e };
}

export interface BoardClientOptions {
  /** Said once for each thing that goes wrong on the feed (an unknown event, a feed the task manager does not serve). */
  log?: (line: string) => void;
}

/** The typed client for board `board` (today: the name of the earlier task runner's manager, "lead"), over `wire`. */
export function boardClient(board: string, wire: Transport, { log = () => {} }: BoardClientOptions = {}) {
  const call = (method: string, params: Record<string, unknown> = {}) => wire.call(method, params);
  const task = async (id: number) => checkTask(board, await call("task.get", { id }));
  return {
    board,
    /** The board's summary: the team, counts, the inbox and the manager's own figures. */
    summary: () => call("summary") as Promise<Record<string, unknown>>,
    /** Every task without notes, questions or runs. Refuses the list when a task's status is unknown. */
    /** light: without notes, questions and runs; `{ whole: true }` for those too (the health summary). */
    tasks: async (o: { whole?: boolean } = {}) => ((await call("task.list", { light: o.whole !== true })) as unknown[]).map((t) => checkTask(board, t)),
    task,
    /** The task's history, newest first; a progress report carries `progress` as fields. */
    history: (id: number, limit = 200) => call("events", { taskId: id, limit }) as Promise<HistoryEntry[]>,
    /** The models the board's agents use. */
    models: () => call("models.get") as Promise<Record<string, unknown>>,
    note: (id: number, author: string, kind: string, text: string) => call("task.note", { id, author, kind, text }),
    /** `questionId`: that question, else the task's open one. */
    answer: (id: number, answer: string, by: string, questionId?: string) => call("task.answer", { id, answer, by, ...(questionId ? { questionId } : {}) }),
    /** The reason noted first, then the task cancelled (a running agent is stopped). */
    cancel: async (id: number, why: string) => { await call("task.note", { id, author: "owner", kind: "decision", text: why }); return call("task.cancel", { id, by: "owner" }); },
    approve: (id: number, by: string, text = "") => call("task.approve", { id, by, text }),
    /** Work or a plan sent back; with words, the work goes on with them as feedback. */
    reject: (id: number, by: string, feedback = "") => call("task.reject", { id, by, ...(feedback ? { feedback } : {}) }),
    /** A new task. A person's ask needs its why (whyProblem in front.ts); the board refuses it without. */
    create: async (t: { title: string; description?: string; project?: string; ask?: Ask; why?: WhyChain; reviewBy?: "gm" | "user"; parent?: number; area?: string; research?: boolean; planFirst?: boolean; hold?: boolean; routine?: string; by: string }) => checkTask(board, await call("task.create", t)),
    /** A routine's task, posted at last: its ask's thread, set once (a routine's ask starts with none). */
    linkThread: async (id: number, thread: string, by: string) => checkTask(board, await call("task.update", { id, askThread: thread, by })),
    /** The lessons the board recorded, newest first; one area's when named. */
    lessons: (area?: string) => call("lessons.list", area ? { area } : {}) as Promise<Lesson[]>,
    /** Taken off hold, so a worker may take it. */
    release: (id: number, by: string) => call("task.update", { id, hold: false, by }),
    reassign: (id: number, agent: string, by: string) => call("task.reassign", { id, agent, by }),
    eta: (id: number, eta: string, by: string) => call("task.eta", { id, eta, by }),
    start: (id: number, by: string) => call("task.dispatch", { id, by }),
    /** Running or waiting on something: the agent is stopped and the task put on hold; otherwise just on hold. */
    pause: async (id: number, by: string) => {
      const t = await task(id);
      if (t.status === "in_progress" || t.status === "blocked") return call("task.reject", { id, by });
      return call("task.update", { id, hold: true, by });
    },
    /**
     * The board's events as plain fields (BoardEvent), from the task manager's typed feed. Reconnects while the board
     * is down. An event this version does not know is dropped and said once through `log`.
     */
    subscribe(on: (e: BoardEvent) => void, filter?: EventFilter): Unsubscribe {
      if (filter?.project) throw new Error(`board ${board}: today's board keeps no project on its events; filter by task or type`);
      const said = new Set<string>();
      const sayOnce = (line: string) => { if (!said.has(line)) { said.add(line); log(line); } };
      return wire.follow(FEED_REQUEST, (m) => {
        if (m.id !== undefined) {
          if (m.error) sayOnce(`board ${board}: the task manager does not serve the typed feed (${m.error.message}). Update the task manager.`);
          return;
        }
        if (m.event !== FEED_PUSH) return;
        const r = checkEvent(m.data);
        if ("problem" in r) { sayOnce(`board ${board}: ${r.problem}; dropped`); return; }
        if (wanted(r.event, filter)) on(r.event);
      });
    },
  };
}

export type BoardClient = ReturnType<typeof boardClient>;
