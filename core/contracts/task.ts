/**
 * ═══ THE TASK, AND WHAT A TASK CARRIES (architecture §2) ═══
 *
 * Moved in from the earlier task runner's model (am/src/swarm/model.ts): the task, its notes, questions, report and runs. am checks these
 * with zod at run time; core imports nothing, so here they are plain types, and the checking stays with whoever reads
 * a file (the board, config). Times are milliseconds since 1970 (Date.now()); turning them into words is common's job.
 *
 * Changes from the earlier task runner, each on purpose:
 *   - a task is named by a TaskRef (board and number), never the number alone (B6): two boards both have a
 *     task 12. `dependsOn` and `parent` are TaskRefs too.
 *   - who a question goes to is named by role: the earlier task runner's tm / gm / user are the deputy / the manager / the owner.
 *   - a quota wait names the `account` (am: `profile`).
 *   - the owner's words (am: `ask`, a string) now carry who said them and where (`Ask`), and the task can carry its
 *     why chain from the owner's goal down.
 */
import type { BlockedOnKind, NoteKind, Status } from "./index.ts";
import type { Receipt } from "./proof.ts";

/** A person in the install file, never a Slack id. */
export type PersonId = string;
/** A project's short name ("shop", "am"…). */
export type ProjectId = string;
/** A task anywhere: which board, which number ("lead#12"). */
export interface TaskRef { board: string; id: number }

/** The owner's own words and where they were said: the conversation the task belongs to. */
export interface Ask {
  words: string;
  by: PersonId;
  at: number;
  place: { front: string; channel: string; thread: string };
}

/** Why this task exists, from the owner's goal down (prd-front-to-back.md §2): each level in a sentence. */
export interface WhyChain { goal: string; project: string; task: string }

/** Who a question is for, by role: the deputy (today's task manager), the project's manager, or the owner. */
export type AskedOf = "deputy" | "manager" | "owner";

/** What a blocked task waits on. Each `kind` is one entry of BLOCKED_ON_TABLE in index.ts. */
export type BlockedOn =
  | { kind: "question"; questionId: string; to: AskedOf }
  | { kind: "dependency"; task: TaskRef }
  | { kind: "quota"; account: string; resetsAt?: number }
  | { kind: "approval" }
  | { kind: "budget" }
  | { kind: "stalled" }
  | { kind: "wake"; at: number }
  | { kind: "stuck"; tries: number; why: string };
/** The type check fails here when BlockedOn and BLOCKED_ON_TABLE name different kinds. */
export type BlockedOnMatchesTable = MustBeTrue<SameKinds<BlockedOn["kind"], BlockedOnKind>>;
type SameKinds<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type MustBeTrue<T extends true> = T;

/**
 * A note as stored. `kind` is a string, not only a NoteKind, on purpose: a task saved by another version can
 * hold a kind this one does not know, and it must still load with that note kept. Use `knownNoteKind` to read it.
 */
export interface Note {
  id: string;
  author: string;
  kind: NoteKind | (string & {});
  text: string;
  at: number;
  /** Set on a note the board wrote by itself, saying which kind (AUTO_NOTE_TABLE in board.ts). */
  auto?: string;
  /** When the note was handed to an agent's run, and which run (so it is not handed twice). */
  handedAt?: number;
  handedRun?: string;
}

/** A note being written: only a kind the board keeps. The board refuses any other. */
export interface NoteDraft { kind: NoteKind; text: string }

/** A question, as asked with its five parts and as it travels until it is answered. */
export interface Question {
  id: string;
  from: string;
  to: AskedOf;
  about: string;
  known: string;
  question: string;
  options: string[];
  default: string;
  /** Where the question has been passed on the way, oldest first. */
  path: { to: AskedOf; at: number; note?: string }[];
  answer?: string;
  answeredBy?: string;
  askedAt: number;
  answeredAt?: number;
  /** Ask the person live (a card), not only on the board. */
  deliverLive?: boolean;
}

/** A question being asked: the five parts. */
export interface QuestionDraft {
  to: AskedOf;
  about: string;
  known: string;
  question: string;
  options?: string[];
  default: string;
}

/** An answer to a question. */
export interface Answer { text: string; by: PersonId; at: number }

/** What a worker hands back at the end. */
export interface Report {
  status: "done" | "failed";
  changed: string;
  verified: string;
  left: string;
  watch?: string;
  /** The proof: required for "done"; what it must hold is the project's setup (ProjectSetup.proof, reportProblem). */
  receipt?: Receipt;
  /** The second-brain notes the work used, by path; empty when none were found. */
  notesUsed: string[];
  cost?: { usd: number; tokens: number; minutes: number };
  /** Which engine did the work ("claude-code", "codex"…). */
  engine?: string;
}

/** How a run ended. */
export type RunExit = "done" | "blocked" | "failed" | "cancelled" | "compacted" | "paused";

/** One run of an agent on a task. */
export interface Run {
  id: string;
  n: number;
  task: TaskRef;
  agent: string;
  sessionId?: string;
  startedAt: number;
  endedAt?: number;
  exit?: RunExit;
  exitNote?: string;
  tokens: number;
  usd: number;
}

/** A worker's hold on a task: renewable, at most 4 hours at a time. */
export interface Claim { task: TaskRef; worker: string; until: number; why: string }

/** The task. */
export interface Task {
  ref: TaskRef;
  project: ProjectId;
  title: string;
  description: string;
  /** The owner's own words that started it. */
  ask?: Ask;
  why?: WhyChain;
  status: Status;
  blockedOn?: BlockedOn;
  /** Who has to look at the work in review now, and who looks last. */
  reviewStage?: "manager" | "owner";
  reviewBy: "manager" | "owner";
  /** The agent writes a plan first; while it is up for approval the task waits (see isWaiting). */
  planFirst: boolean;
  awaitingPlanApproval: boolean;
  /** 0 is the most urgent. */
  priority: 0 | 1 | 2 | 3;
  eta?: number;
  parent?: TaskRef;
  dependsOn: TaskRef[];
  /** Kept off the queue until someone lets it go. */
  hold: boolean;
  agent?: string;
  notes: Note[];
  questions: Question[];
  runs: Run[];
  report?: Report;
  claim?: Claim;
  /** The latest progress line and how far along (0–100), as the worker put it. */
  progress?: { text: string; percent: number; at: number };
  usage: { tokens: number; usd: number };
  createdBy: string;
  createdAt: number;
  updatedAt: number;
  closedAt?: number;
}

/** A task being created. */
export interface NewTask {
  project: ProjectId;
  title: string;
  description: string;
  ask?: Ask;
  why?: WhyChain;
  priority?: 0 | 1 | 2 | 3;
  parent?: TaskRef;
  dependsOn?: TaskRef[];
  planFirst?: boolean;
  reviewBy?: "manager" | "owner";
  agent?: string;
}

/** The short form the board's list hands out. */
export type TaskSummary = Pick<Task, "ref" | "project" | "title" | "status" | "blockedOn" | "priority" | "eta" | "agent" | "progress" | "updatedAt">;
