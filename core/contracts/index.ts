/**
 * ═══ THE CONTRACTS BETWEEN PARTS (architecture §2) ═══
 *
 * This file is the ONE home of the task statuses, the note kinds and the reasons a task can wait
 * (proof/guards/one-home.mjs fails a copy anywhere else). Each list is written once, as a table with what each entry
 * means; every type and helper is read off that table. proof/guards/am-drift.mjs reads the earlier task runner's own model
 * (am/src/swarm/model.ts) and fails when the earlier task runner and these lists differ, so the two cannot drift apart silently the way
 * the earlier chat front's hand-made copies did.
 *
 * The rest of the contracts sit beside this file, one subject each; they read their lists from here, and core/index.ts
 * hands out all of them together (this file cannot re-export them: that would make an import loop):
 *   task.ts     the task, the ask (the owner's own words), the why chain, notes, questions, reports, runs
 *   rules.ts    Allowed / Ask first / Off per action, and the floors no rule can lift
 *   project.ts  a project's setup
 *   proof.ts    the receipt: the checks run and the planted mistakes caught
 *   board.ts    the board's operations, who acts on it, its events, approvals, and the wire it speaks
 */

// ---- task statuses ------------------------------------------------------------------------------------------------

/**
 * Every task status, in the earlier task runner's order. `finished`: the task is over and nothing more happens on it. `waiting`: the task
 * is stopped until someone or something else moves (a person answers, a review is made, a run comes back).
 */
export const STATUS_TABLE = [
  { status: "open", finished: false, waiting: false, next: ["plan", "in_progress", "blocked", "cancelled"], means: "not started yet" },
  { status: "plan", finished: false, waiting: false, next: ["open", "in_progress", "blocked", "cancelled"], means: "an agent is writing its plan first; it waits only while the plan is up for approval" },
  { status: "in_progress", finished: false, waiting: false, next: ["open", "blocked", "review", "cancelled"], means: "an agent is working on it" },
  { status: "blocked", finished: false, waiting: true, next: ["open", "plan", "in_progress", "cancelled"], means: "stopped on something it cannot do itself; blockedOn says what" },
  { status: "review", finished: false, waiting: true, next: ["open", "in_progress", "done", "cancelled"], means: "the work is done and waits for a review" },
  { status: "done", finished: true, waiting: false, next: [], means: "finished and accepted" },
  { status: "cancelled", finished: true, waiting: false, next: [], means: "stopped for good, not finished" },
] as const;

export type Status = (typeof STATUS_TABLE)[number]["status"];
export const STATUSES: readonly Status[] = STATUS_TABLE.map((s) => s.status);

/** Whether a value is a status this version knows. */
export const isStatus = (value: unknown): value is Status => typeof value === "string" && (STATUSES as readonly string[]).includes(value);

/**
 * Whether a task may move from `from` to `to`, by the `next` column above: the board refuses any other move.
 * Work goes through its steps: a task reaches done only from review (a report, then a review), never straight from
 * open or from an agent's run; done and cancelled move nowhere. A status that stays the same is not a move.
 */
export const canMove = (from: Status, to: Status): boolean =>
  from === to || ((STATUS_TABLE.find((s) => s.status === from)?.next ?? []) as readonly Status[]).includes(to);

/** done and cancelled: nothing more happens on the task. */
export const FINISHED_STATUSES: readonly Status[] = STATUS_TABLE.filter((s) => s.finished).map((s) => s.status);
/** Every status that is not finished: the work still open, started or not. */
export const OPEN_STATUSES: readonly Status[] = STATUS_TABLE.filter((s) => !s.finished).map((s) => s.status);
/** blocked and review: stopped until someone else moves. A plan up for approval waits too; see `isWaiting`. */
export const WAITING_STATUSES: readonly Status[] = STATUS_TABLE.filter((s) => s.waiting).map((s) => s.status);

export const isFinished = (status: unknown): boolean => (FINISHED_STATUSES as readonly unknown[]).includes(status);
/** Still open work. A status this version does not know counts as open, so a task is never lost from a count. */
export const isOpen = (status: unknown): boolean => !isFinished(status);
/** Whether a task is stopped until someone else moves: blocked, in review, or a plan up for approval. */
export const isWaiting = (task: { status: unknown; awaitingPlanApproval?: boolean }): boolean =>
  (WAITING_STATUSES as readonly unknown[]).includes(task.status) || (task.status === "plan" && task.awaitingPlanApproval === true);

// ---- note kinds ---------------------------------------------------------------------------------------------------

/** Every kind of note a task keeps, in the earlier task runner's order. */
export const NOTE_KIND_TABLE = [
  { kind: "context", means: "background the work needs" },
  { kind: "decision", means: "a choice made, and why" },
  { kind: "plan", means: "the steps the agent will take" },
  { kind: "acceptance", means: "what has to be true for the task to count as done" },
  { kind: "finding", means: "something learned while working" },
  { kind: "checkpoint", means: "where the work stands, so it can pick up again" },
  { kind: "answer", means: "an answer to a question" },
  { kind: "feedback", means: "a reviewer's or the owner's word on the work" },
  { kind: "progress", means: "the latest line shown on the task's row" },
] as const;

export type NoteKind = (typeof NOTE_KIND_TABLE)[number]["kind"];
export const NOTE_KINDS: readonly NoteKind[] = NOTE_KIND_TABLE.map((k) => k.kind);

/**
 * Whether `kind` is one the board keeps. Every WRITE goes through it: the board refuses a note of any other kind.
 * READING is the other way round: a task saved with a kind this version does not know (an older or newer the earlier task runner) still
 * loads, and the note is kept as it is (see `Note.kind` in task.ts), never dropped and never rewritten.
 */
export const isNoteKind = (kind: unknown): kind is NoteKind => typeof kind === "string" && (NOTE_KINDS as readonly string[]).includes(kind);
/** The kind if this version knows it, else null (for a note loaded from a task file). */
export const knownNoteKind = (kind: unknown): NoteKind | null => (isNoteKind(kind) ? kind : null);

// ---- what a blocked task waits on ---------------------------------------------------------------------------------

/** Every reason a blocked task can be waiting, in the earlier task runner's order (the `kind` of `BlockedOn` in task.ts). */
export const BLOCKED_ON_TABLE = [
  { kind: "question", means: "a question to the deputy, the manager or the owner" },
  { kind: "dependency", means: "another task has to finish first" },
  { kind: "quota", means: "the account's usage limit; resetsAt says when it comes back" },
  { kind: "approval", means: "an approval from the owner" },
  { kind: "budget", means: "the task's spending cap was reached" },
  { kind: "stalled", means: "the run stopped making progress" },
  { kind: "wake", means: "the agent ended its turn on purpose and is woken at a set time" },
  { kind: "stuck", means: "stopped after tries in a row with nothing new; waits for the owner's choice" },
] as const;

export type BlockedOnKind = (typeof BLOCKED_ON_TABLE)[number]["kind"];
export const BLOCKED_ON_KINDS: readonly BlockedOnKind[] = BLOCKED_ON_TABLE.map((b) => b.kind);

