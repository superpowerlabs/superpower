/**
 * ═══ THE BOARD: ITS OPERATIONS, WHO ACTS, ITS EVENTS, APPROVALS, AND THE WIRE (architecture §2) ═══
 *
 * The board's operations are the only way anything changes a task. workers, learn and fronts reach the board only
 * through this contract (proof/guards/import-direction.mjs), never by importing board/.
 *
 * Events are plain fields, never an English sentence for the reader to pick apart again.
 *
 * The wire types at the bottom are the earlier task runner's local protocol (am/src/swarm/protocol.ts): one JSON object per line. the earlier task runner's
 * RpcError class stays with the code that throws it; core keeps only the shape of the error.
 */
import type { Status } from "./index.ts";
import type { Receipt } from "./proof.ts";
import type { Action } from "./rules.ts";
import type {
  Answer, Note, NoteDraft, NewTask, PersonId, ProjectId, Question, QuestionDraft, Report, Task, TaskRef, TaskSummary,
  WhyChain,
} from "./task.ts";

/** Who is acting on the board. An agent acts within its own task. */
export interface Actor {
  kind: "owner" | "person" | "manager" | "agent" | "front" | "learn";
  id: string;
  task?: TaskRef;
}

/** What the board's list can be asked for. */
export interface TaskQuery { project?: ProjectId; status?: Status[]; since?: number }

/** The board's operations. */
export interface Board {
  create(t: NewTask, by: Actor): Promise<Task>;
  get(ref: TaskRef): Promise<Task>;
  list(q: TaskQuery): Promise<TaskSummary[]>;
  /** Refuses a note of a kind the board does not keep (isNoteKind in index.ts). */
  note(ref: TaskRef, n: NoteDraft, by: Actor): Promise<void>;
  progress(ref: TaskRef, p: { text: string; percent: number }, by: Actor): Promise<void>;
  ask(ref: TaskRef, q: QuestionDraft, by: Actor): Promise<Question>;
  answer(ref: TaskRef, questionId: string, a: Answer): Promise<void>;
  /** Refuses "done" without a receipt when the project's setup requires one. */
  report(ref: TaskRef, r: Report, by: Actor): Promise<void>;
  /** The owner's tap on an approval, checked against the floors (an "always" on a floor is refused). */
  decide(a: ApprovalAnswer): Promise<void>;
  subscribe(on: (e: BoardEvent) => void, filter?: EventFilter): Unsubscribe;
}

export type Unsubscribe = () => void;

/**
 * What an agent is doing, by kind, with the file, command or words it is about as `target`: plain fields, so a
 * front never reads them back out of a sentence (the earlier chat front's livecard parsed "Running: …" and "Reading …" ).
 * the earlier task runner writes them from each step of the agent's session (am/src/swarm/transcript.ts describeActivity);
 * proof/guards/am-drift.mjs fails when the earlier task runner's list and this one differ.
 */
export const ACTIVITY_KIND_TABLE = [
  { what: "reading", target: "the file", means: "reading a file" },
  { what: "editing", target: "the file", means: "changing part of a file" },
  { what: "writing", target: "the file", means: "writing a whole file" },
  { what: "running", target: "the command", means: "running a command" },
  { what: "searching", target: "what it looks for", means: "searching the files' contents" },
  { what: "listing", target: "the file pattern", means: "looking for files by name" },
  { what: "searching-web", target: "the search words", means: "searching the web" },
  { what: "fetching", target: "the web address", means: "reading a web page" },
  { what: "delegating", target: "what it handed over", means: "handing part of the work to a helper" },
  { what: "planning", means: "updating its to-do list" },
  { what: "noting", target: "the note", means: "writing a note on its task" },
  { what: "asking", target: "the question", means: "asking a question" },
  { what: "reporting", target: "the progress line, when there is one", means: "reporting progress, an eta, a checkpoint or the end" },
  { what: "other", target: "the step's name", means: "any other step" },
] as const;
export type ActivityKind = (typeof ACTIVITY_KIND_TABLE)[number]["what"];
export const ACTIVITY_KINDS: readonly ActivityKind[] = ACTIVITY_KIND_TABLE.map((a) => a.what);
export const isActivityKind = (v: unknown): v is ActivityKind => typeof v === "string" && (ACTIVITY_KINDS as readonly string[]).includes(v);

/** One step an agent took, newest first on a task. `text` is the earlier task runner's old sentence, kept for older readers only. */
export interface Activity { at: number; what: ActivityKind; target?: string; text?: string }

/**
 * The notes the board writes by itself, tagged, so a front tells them from a person's note without matching
 * their words (the earlier chat front matched "Reported done…", "Plan approved…", "Your queued run…" ).
 */
export const AUTO_NOTE_TABLE = [
  { auto: "reported", means: "the worker reported the task done (its report says the rest)" },
  { auto: "reported-not-finished", means: "the worker reported it could not finish" },
  { auto: "plan-approved", means: "the plan was approved" },
  { auto: "queued-run", means: "a long run the worker queued has finished" },
  { auto: "run-error", means: "a worker's run ended with an error" },
  { auto: "memory-guard", means: "the memory guard stopped a check" },
  { auto: "checklist", means: "the task's checklist as it stood when the worker reported done (ticked and open steps)" },
] as const;
export type AutoNote = (typeof AUTO_NOTE_TABLE)[number]["auto"];
export const AUTO_NOTES: readonly AutoNote[] = AUTO_NOTE_TABLE.map((a) => a.auto);

/**
 * A miss the owner flagged: work sent back from review, recorded against its area (the task's area, else its
 * project) the moment it happens. The daily root-cause review (learn, step 10) reads them through the board's client.
 */
export interface Lesson {
  at: number;
  task: number;
  area: string;
  /** The task's project, when it has one. */
  project?: string;
  by: string;
  feedback: string;
  title: string;
  why?: WhyChain;
  report?: { changed: string; verified: string };
}

/** One line of a task's history, newest first. A progress report carries its words and percent as fields. */
export interface HistoryEntry { at: number; actor: string; task?: number; text: string; progress?: { words: string; percent?: number } }

/** What fronts and learn hear from the board. */
export type BoardEvent =
  | { type: "task.created"; task: TaskSummary }
  | { type: "task.status"; ref: TaskRef; from: Status; to: Status; at: number }
  | { type: "task.note"; ref: TaskRef; note: Note }
  | { type: "task.activity"; ref: TaskRef; what: ActivityKind; target?: string; at: number }
  | { type: "question.asked"; ref: TaskRef; question: Question }
  | { type: "approval.requested"; request: ApprovalRequest }
  | { type: "task.reported"; ref: TaskRef; report: Report }
  /** The worker's progress line changed. */
  | { type: "task.progress"; ref: TaskRef; words: string; percent?: number; at: number }
  /** Something else on the task changed (eta, agent, hold, priority…): read it again. */
  | { type: "task.changed"; ref: TaskRef; at: number }
  /** The team changed: an agent added, moved, paused or switched account. */
  | { type: "team.changed"; at: number }
  /** Something on the board but on no one task changed (a routine, the workspace): read what you show again. */
  | { type: "board.changed"; at: number };

export type BoardEventType = BoardEvent["type"];
/** Every event type, so a listener can say which ones it wants. */
export const BOARD_EVENT_TYPES: readonly BoardEventType[] = [
  "task.created", "task.status", "task.note", "task.activity", "question.asked", "approval.requested", "task.reported",
  "task.progress", "task.changed", "team.changed", "board.changed",
];
/** Whether a pushed event is one this version knows (a client refuses the rest, and says so). */
export const isBoardEventType = (v: unknown): v is BoardEventType => typeof v === "string" && (BOARD_EVENT_TYPES as readonly string[]).includes(v);

/** Which events a listener wants: by type, by project, or for one task. Left out means all. */
export interface EventFilter { types?: BoardEventType[]; project?: ProjectId; task?: TaskRef }

/** A card asking the owner before an action. */
export interface ApprovalRequest {
  id: string;
  ref: TaskRef;
  action: Action;
  what: string;
  why?: WhyChain;
  proof?: Receipt;
  choices: string[];
  default?: string;
  expiresAt: number;
}

/** The owner's tap. `always` turns one approval into a standing rule; it is refused for a floor (rules.ts). */
export interface ApprovalAnswer { requestId: string; by: PersonId; choice: string; always?: boolean; at: number }

// ---- the wire (the earlier task runner's local protocol) -------------------------------------------------------------------------------

export interface WireRequest { id: number; method: string; params?: Record<string, unknown> }
export interface WireError { message: string; code?: string }
export interface WireResponse { id: number; result?: unknown; error?: WireError }
export interface WirePush { event: string; data?: unknown }
export type Wire = WireResponse | WirePush;
