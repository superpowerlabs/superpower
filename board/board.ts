/**
 * ═══ THE BOARD: EVERY CHANGE TO A TASK, BY ONE SET OF OPERATIONS ═══
 *
 * It stores and publishes; it does not do the work (README.md). Workers, fronts and learn reach it through the wire
 * the client speaks (serve.ts), never by importing this file.
 *
 * The rules, as the earlier task runner's board enforces them today (am/src/swarm/service.ts), each in one place here:
 *   - a status changes only through `move`, and only along core's table (canMove in core/contracts/index.ts): a task
 *     never skips a step (open straight to done, say). Every move is saved, written to the history and published as
 *     a `task.status` event, so no listener misses one;
 *   - a note of a kind the board does not keep is refused;
 *   - a question needs its five parts; asking blocks the task on it, and the answer sends it back to where it was;
 *   - a report needs what changed, how it was verified and what is left; "done" goes to review, "failed" back to open;
 *   - review: a task the owner reviews last goes from the manager's look to the owner's, then to done;
 *   - a plan-first task waits on its plan once the plan note is written, until the plan is approved;
 *   - a task whose dependencies are not done waits on them, and is let go when the last one is done;
 *   - the deciding steps (approve, reject, cancel, start, reassign, change) are refused from the task's own agent,
 *     as the earlier task runner's rulebook refuses a task agent accepting its own work.
 * Every change is saved before it is answered (store.ts writes the file whole, then renames it into place).
 */
import { settingOr } from "../config/index.ts";
import type { Lesson, Receipt } from "../core/index.ts";
import { AUTO_NOTES, canMove, choicesProblem, NO_EXTRA_PROOF, reportProblem, type ProofNeeds, CLAIM_MAX_MS, mayClaim, whyProblem, isFinished, isNoteKind, NOTE_KINDS, isActivityKind, type AutoNote, type BoardEvent, type HistoryEntry, type Status, type WireNote, type WireQuestion, type WireTask } from "../core/index.ts";
import { BoardStore } from "./store.ts";

/** A refusal the board answers with, its code kept on the wire. */
export class BoardError extends Error {
  code: string;
  constructor(message: string, code = "refused") { super(message); this.code = code; }
}

/** For the planted faults (proof/guards/faults.mjs) only: nothing in the board sets it. */
export const boardSeams = { now: (): number => Date.now() };

type Params = Record<string, unknown>;
const text = (p: Params, k: string, need = true): string => {
  const v = p[k];
  if (typeof v === "string" && v.trim() !== "") return v;
  if (need) throw new BoardError(`missing ${k}`, "bad_request");
  return "";
};
const whole = (p: Params, k: string, need = true): number => {
  const v = p[k];
  if (typeof v === "number" && Number.isInteger(v)) return v;
  if (need) throw new BoardError(`missing ${k} (a whole number)`, "bad_request");
  return NaN;
};
/** The owner, by the names the board's callers use for them. */
const isOwner = (by: string): boolean => by === "owner" || by === "you" || by === "user";

/** The project's manager, by its name in the install, or by the board's own word for the role. */
const isManager = (by: string, project: unknown): boolean =>
  by === "manager" || by === "gm" || (typeof project === "string" && project !== "" && settingOr((i) => i.projects[project]?.manager, undefined) === by);

/** What a project asks of a done report's proof, from its setup in the install; nothing extra when unnamed. */
export const proofNeedsOf = (project: unknown): ProofNeeds =>
  typeof project === "string" && project ? { ...NO_EXTRA_PROOF, ...settingOr<Partial<ProofNeeds> | undefined>((i) => i.projects[project]?.proof, undefined) } : NO_EXTRA_PROOF;

const UNITS: Record<string, number> = { m: 60_000, h: 3_600_000, d: 86_400_000 };

/** An eta as a time: a time in ms, "2h", "90m", "1d", "1h30m", or a date the clock reads. */
export function etaOf(v: unknown, now: number): number {
  if (typeof v === "number" && Number.isFinite(v) && v > 0) return v;
  const s = String(v ?? "").trim();
  const parts = [...s.matchAll(/(\d+)\s*([mhd])/g)];
  if (parts.length && parts.map((m) => m[0]).join("").replace(/\s/g, "") === s.replace(/\s/g, "")) return now + parts.reduce((n, m) => n + Number(m[1]) * UNITS[m[2]!]!, 0);
  const at = Date.parse(s);
  if (Number.isFinite(at)) return at;
  throw new BoardError(`could not read "${s}" as a time; give it like "2h", "90m" or a date and time`, "bad_request");
}

export class TaskBoard {
  readonly name: string;
  readonly store: BoardStore;
  private readonly listeners = new Set<(e: BoardEvent) => void>();

  constructor(name: string, folder: string, log: (line: string) => void = () => {}) {
    this.name = name;
    this.store = new BoardStore(folder, log);
  }

  close(): void { this.store.close(); this.listeners.clear(); }

  /** Every event, to every listener; a listener that throws never stops the others. */
  listen(on: (e: BoardEvent) => void): () => void {
    this.listeners.add(on);
    return () => { this.listeners.delete(on); };
  }
  private publish(e: BoardEvent): void {
    for (const on of this.listeners) { try { on(e); } catch { /* a listener's own trouble */ } }
  }
  private ref(t: WireTask) { return { board: this.name, id: t.id }; }
  private now(): number { return boardSeams.now(); }

  private history(actor: string, what: string, task?: number, progress?: HistoryEntry["progress"]): void {
    this.store.append({ at: this.now(), actor, ...(task === undefined ? {} : { task }), text: what, ...(progress ? { progress } : {}) });
  }

  /** The task, or the board's not_found refusal. */
  task(id: number): WireTask {
    const t = this.store.get(id);
    if (!t) throw new BoardError(`no task #${id}`, "not_found");
    return t;
  }

  /** The one way a status changes: along core's table, written to the history and published. */
  private move(t: WireTask, to: Status, actor: string): void {
    const from = t.status;
    if (from === to) return;
    if (!canMove(from, to)) throw new BoardError(`#${t.id} cannot go from ${from} to ${to}`, "bad_move");
    t.status = to;
    if (isFinished(to)) t.closedAt = this.now();
    this.history(actor, `${from} → ${to}`, t.id);
    this.publish({ type: "task.status", ref: this.ref(t), from, to, at: this.now() });
  }

  private save(t: WireTask): WireTask { return this.store.save(t); }
  private changed(t: WireTask): void { this.publish({ type: "task.changed", ref: this.ref(t), at: this.now() }); }

  /** A note on the task, published. `auto` marks the notes the board writes by itself. */
  private addNote(t: WireTask, author: string, kind: string, words: string, auto?: AutoNote): WireNote {
    if (!isNoteKind(kind)) throw new BoardError(`unknown note kind "${kind}"; use one of: ${NOTE_KINDS.join(", ")}`, "bad_note_kind");
    if (auto && !AUTO_NOTES.includes(auto)) throw new Error(`no automatic note "${auto}"`);
    const n: WireNote = { id: `n${t.id}-${t.notes.length + 1}-${this.now().toString(36)}`, author, kind, text: words, at: this.now(), ...(auto ? { auto } : {}) };
    t.notes.push(n);
    this.publish({ type: "task.note", ref: this.ref(t), note: { id: n.id, author, kind, text: words, at: n.at, ...(auto ? { auto } : {}) } });
    return n;
  }

  /** The deciding steps are not the task's own agent's to take. */
  private gate(t: WireTask, by: string, what: string): void {
    if (t.agent && by.trim().toLowerCase() === t.agent.toLowerCase()) throw new BoardError(`${by} may not ${what} #${t.id}: it is the task's own agent; ask instead`, "not_allowed");
  }

  private unmet(t: WireTask): number[] {
    return (t.dependsOn ?? []).filter((d) => this.store.get(d)?.status !== "done");
  }

  // ---- reading ----------------------------------------------------------------------------------------------------

  summary(): Record<string, unknown> {
    const counts: Record<string, number> = {};
    for (const t of this.store.all()) counts[t.status] = (counts[t.status] ?? 0) + 1;
    return { board: this.name, tasks: this.store.all().length, counts };
  }
  /** Light: no description, notes, questions, runs or steps (a whole list is otherwise megabytes). The report stays:
   *  it is short, and a worker reads a failed one to leave the task for the manager (mayClaim). */
  list(light: boolean): WireTask[] {
    return light ? this.store.all().map((t) => ({ ...t, description: "", notes: [], questions: [], runs: [], activity: [] })) : this.store.all();
  }
  events(limit: number, task?: number): HistoryEntry[] { return this.store.history(limit, task); }

  // ---- changes ----------------------------------------------------------------------------------------------------

  create(p: Params): WireTask {
    const by = text(p, "by", false) || "manager";
    const dependsOn = Array.isArray(p.dependsOn) ? (p.dependsOn as unknown[]).map(Number) : [];
    for (const d of dependsOn) if (!this.store.get(d)) throw new BoardError(`#${d}, which this task would wait on, is not on the task list`, "not_found");
    const priority = typeof p.priority === "number" && [0, 1, 2, 3].includes(p.priority) ? p.priority : 2;
    /** The owner's words and where they were said; and why the task exists, a sub-task taking its parent's. */
    const parent = typeof p.parent === "number" ? this.task(p.parent) : undefined;
    const why = (p.why ?? parent?.why) as WireTask["why"];
    const ask = p.ask as WireTask["ask"];
    if (ask !== undefined) {
      if (typeof ask?.words !== "string" || !ask.words.trim() || typeof ask.by !== "string" || typeof ask.place?.thread !== "string") throw new BoardError("an ask needs the words, who said them and the place (front, channel, thread)", "bad_request");
      const no = whyProblem(why);
      if (no) throw new BoardError(no, "needs_why");
    }
    const at = this.now();
    const t: WireTask = {
      id: this.store.nextId(), title: text(p, "title"), description: text(p, "description", false), status: "open",
      project: text(p, "project", false) || undefined, priority, dependsOn, hold: p.hold === true, planFirst: p.planFirst === true,
      awaitingPlanApproval: false, reviewBy: p.reviewBy === "user" ? "user" : "gm", ...(typeof p.parent === "number" ? { parent: p.parent } : {}),
      ...(text(p, "agent", false) ? { agent: text(p, "agent") } : {}), ...(ask ? { ask } : {}), ...(why ? { why } : {}),
      /** A sub-task keeps its parent's area and research mark unless it names its own. */
      ...(text(p, "area", false) || parent?.area ? { area: text(p, "area", false) || parent!.area } : {}), ...(p.research === true || (p.research === undefined && parent?.research) ? { research: true } : {}),
      ...(text(p, "routine", false) ? { routine: text(p, "routine") } : {}),
      notes: [], questions: [], runs: [], activity: [], usage: { tokens: 0, usd: 0 }, createdBy: by, createdAt: at, updatedAt: at,
    };
    this.save(t);
    this.history(by, "created", t.id);
    this.publish({ type: "task.created", task: { ref: this.ref(t), project: String(t.project ?? ""), title: t.title, status: t.status, priority: t.priority as 0 | 1 | 2 | 3, updatedAt: t.updatedAt } });
    return t;
  }

  /** Hold, priority, title, description or what it waits on. */
  update(p: Params): WireTask {
    const t = this.task(whole(p, "id"));
    const by = text(p, "by", false) || "manager";
    this.gate(t, by, "change");
    if (isFinished(t.status)) throw new BoardError(`#${t.id} is ${t.status}`, "finished");
    if (typeof p.hold === "boolean") t.hold = p.hold;
    if (typeof p.priority === "number" && [0, 1, 2, 3].includes(p.priority)) t.priority = p.priority;
    if (text(p, "title", false)) t.title = text(p, "title");
    if (typeof p.description === "string") t.description = p.description;
    /** A routine's ask has no thread until the front posts it; it is set once, never moved. */
    if (text(p, "askThread", false)) {
      if (!t.ask || t.ask.place.thread) throw new BoardError(`#${t.id}'s ask already has its thread`, "bad_request");
      t.ask = { ...t.ask, place: { ...t.ask.place, thread: text(p, "askThread") } };
    }
    this.save(t);
    this.history(by, p.hold === true ? "put on hold" : p.hold === false ? "taken off hold" : "changed", t.id);
    this.changed(t);
    return t;
  }

  /** Start it: work begins (a plan first when the task asks for one), or it waits on what it depends on. */
  dispatch(p: Params): WireTask {
    const t = this.task(whole(p, "id"));
    const by = text(p, "by", false) || "manager";
    this.gate(t, by, "start");
    if (isFinished(t.status)) throw new BoardError(`#${t.id} is ${t.status}`, "finished");
    if (text(p, "agent", false)) t.agent = text(p, "agent");
    t.hold = false;
    this.begin(t, by);
    this.save(t);
    this.changed(t);
    return t;
  }

  /** Work begins: a plan first when the task asks for one, or it waits on what it depends on. */
  private begin(t: WireTask, by: string): void {
    const waits = this.unmet(t);
    if (waits.length && t.status !== "in_progress") {
      this.move(t, "blocked", by);
      t.blockedOn = { kind: "dependency", taskId: waits[0], at: this.now() };
    } else if (t.planFirst && !t.planApproved && t.status !== "plan") {
      this.move(t, "plan", by);
      t.blockedOn = undefined;
    } else if (!(t.status === "plan" && t.awaitingPlanApproval)) {
      this.move(t, "in_progress", by);
      t.blockedOn = undefined;
    }
  }

  /**
   * A worker takes the task for itself and starts it, for `ms` (at most 4 hours; it renews while its run lives).
   * Refused by core's one rule (mayClaim): a held task, one another worker's live claim holds, a wake-up not due.
   * The board answers one request at a time, so of two workers asking at once only the first gets it.
   */
  claim(p: Params): WireTask {
    const t = this.task(whole(p, "id"));
    const worker = text(p, "worker");
    const now = this.now();
    const no = mayClaim(t, worker, now);
    if (no) throw new BoardError(`${worker} may not take #${t.id}: ${no}`, "not_claimable");
    const why = text(p, "why", false) || "next on the task list";
    t.claim = { worker, until: now + this.claimMs(p), why, at: now };
    t.agent = worker;
    if (t.status === "blocked") {
      this.move(t, "in_progress", worker);
      t.blockedOn = undefined;
    } else if (!(t.status === "in_progress" || t.status === "plan")) this.begin(t, worker);
    /** Started nothing (it waits on another task, or its plan on approval): the claim is let go at once. */
    if (t.status !== "in_progress" && t.status !== "plan") t.claim = undefined;
    this.save(t);
    this.history(worker, `taken by ${worker} (${why})`, t.id);
    this.changed(t);
    return t;
  }

  private claimMs(p: Params): number {
    const ms = typeof p.ms === "number" && Number.isFinite(p.ms) ? p.ms : 30 * 60_000;
    return Math.max(1000, Math.min(CLAIM_MAX_MS, ms));
  }

  /** The worker holding the task keeps it longer; refused once the task was taken away, held or stopped. */
  renew(p: Params): WireTask {
    const t = this.task(whole(p, "id"));
    const worker = text(p, "worker");
    if (t.claim?.worker !== worker) throw new BoardError(`${worker} does not hold #${t.id}`, "not_claimed");
    if (t.hold || (t.status !== "in_progress" && t.status !== "plan")) throw new BoardError(`#${t.id} is ${t.hold ? "on hold" : t.status}: stop working on it`, "not_claimed");
    t.claim = { ...t.claim, until: this.now() + this.claimMs(p) };
    this.save(t);
    return t;
  }

  /** A wake-up made due now: the owner answered the held action it waits on, so it need not sleep out its time. */
  wake(p: Params): WireTask {
    const t = this.task(whole(p, "id"));
    const from = text(p, "agent", false) || "superpower";
    if (t.status !== "blocked" || t.blockedOn?.kind !== "wake") return t;
    if ((t.blockedOn.wakeAt ?? 0) <= this.now()) return t;
    t.blockedOn = { ...t.blockedOn, wakeAt: this.now() };
    this.save(t);
    this.history(from, `woken now: ${text(p, "why", false) || "what it waited on is answered"}`, t.id);
    this.changed(t);
    return t;
  }

  /** The task's agent stops on a wake-up it set (`wakeAt`), or on its runs hanging again and again (stalled). */
  block(p: Params): WireTask {
    const t = this.task(whole(p, "id"));
    const from = text(p, "agent", false) || t.agent || "agent";
    const kind = text(p, "kind");
    if (kind !== "wake" && kind !== "stalled") throw new BoardError(`a worker blocks a task on a wake-up or a stall, not "${kind}"`, "bad_request");
    if (t.status !== "in_progress" && t.status !== "plan") throw new BoardError(`#${t.id} is ${t.status}, not being worked on`, "bad_move");
    const why = text(p, "why");
    const wakeAt = kind === "wake" ? etaOf(p.wakeAt, this.now()) : undefined;
    t.resumeTo = t.status;
    this.move(t, "blocked", from);
    t.blockedOn = { kind, why, at: this.now(), ...(wakeAt ? { wakeAt } : {}) };
    t.claim = undefined;
    this.save(t);
    this.history(from, kind === "wake" ? `waits for its wake-up: ${why}` : `stalled: ${why}`, t.id);
    this.changed(t);
    return t;
  }

  reassign(p: Params): WireTask {
    const t = this.task(whole(p, "id"));
    const by = text(p, "by", false) || "manager";
    this.gate(t, by, "reassign");
    if (isFinished(t.status)) throw new BoardError(`#${t.id} is ${t.status}`, "finished");
    t.agent = text(p, "agent");
    this.save(t);
    this.history(by, `given to ${t.agent}`, t.id);
    this.changed(t);
    return t;
  }

  note(p: Params): WireNote {
    const t = this.task(whole(p, "id"));
    const author = text(p, "author", false) || "manager";
    const n = this.addNote(t, author, text(p, "kind", false) || "context", text(p, "text"));
    /** The plan is written: the task waits for its approval. */
    if (n.kind === "plan" && t.status === "plan" && t.planFirst && !t.planApproved) t.awaitingPlanApproval = true;
    this.save(t);
    this.history(author, `noted (${n.kind})`, t.id);
    return n;
  }

  progress(p: Params): WireTask {
    const t = this.task(whole(p, "id"));
    const words = text(p, "text");
    const percent = typeof p.percent === "number" && Number.isFinite(p.percent) ? Math.max(0, Math.min(100, Math.round(p.percent))) : undefined;
    t.progress = words;
    t.progressPct = percent;
    t.progressAt = this.now();
    this.save(t);
    const by = text(p, "agent", false) || t.agent || "agent";
    this.history(by, "progress", t.id, { words, ...(percent === undefined ? {} : { percent }) });
    this.publish({ type: "task.progress", ref: this.ref(t), words, ...(percent === undefined ? {} : { percent }), at: this.now() });
    return t;
  }

  eta(p: Params): WireTask {
    const t = this.task(whole(p, "id"));
    t.eta = etaOf(p.eta, this.now());
    this.save(t);
    this.history(text(p, "by", false) || "agent", "eta set", t.id);
    this.changed(t);
    return t;
  }

  /** One step an agent took, newest first, at most 50 kept. */
  activity(p: Params): WireTask {
    const t = this.task(whole(p, "id"));
    const what = text(p, "what");
    if (!isActivityKind(what)) throw new BoardError(`no step kind "${what}"`, "bad_request");
    const target = text(p, "target", false) || undefined;
    t.activity = [{ at: this.now(), what, ...(target ? { target } : {}) }, ...t.activity].slice(0, 50);
    this.save(t);
    this.publish({ type: "task.activity", ref: this.ref(t), what, ...(target ? { target } : {}), at: this.now() });
    return t;
  }

  ask(p: Params): WireQuestion {
    const t = this.task(whole(p, "id"));
    const from = text(p, "agent", false) || t.agent || "agent";
    const missing = ["about", "known", "question", "default"].filter((k) => !text(p, k, false));
    if (missing.length) throw new BoardError(`a question needs all five parts; missing: ${missing.join(", ")}`, "bad_question");
    const to = p.to === "gm" || p.to === "user" ? p.to : "tm";
    /** A question for the owner goes out as one card: it needs its choices. */
    const bad = to === "user" ? choicesProblem(p.options) : null;
    if (bad) throw new BoardError(`a question for the owner needs its choices: ${bad}`, "bad_question");
    const q: WireQuestion = {
      id: `q${t.id}-${t.questions.length + 1}`, from, to, about: text(p, "about"), known: text(p, "known"), question: text(p, "question"),
      options: Array.isArray(p.options) ? (p.options as unknown[]).map(String) : [], default: text(p, "default"), askedAt: this.now(),
    };
    t.questions.push(q);
    if (t.status === "in_progress" || t.status === "plan") {
      t.resumeTo = t.status;
      this.move(t, "blocked", from);
      t.blockedOn = { kind: "question", questionId: q.id, to, at: this.now() };
    }
    this.save(t);
    this.history(from, "asked", t.id);
    this.publish({ type: "question.asked", ref: this.ref(t), question: { id: q.id, from, to: to === "tm" ? "deputy" : to === "gm" ? "manager" : "owner",
      about: q.about, known: q.known, question: q.question, options: q.options, default: q.default, path: [], askedAt: q.askedAt } });
    return q;
  }

  /** `questionId`: that question, else the task's open one. */
  answer(p: Params): WireTask {
    const t = this.task(whole(p, "id"));
    const by = text(p, "by", false) || "owner";
    const qid = text(p, "questionId", false);
    const q = qid ? t.questions.find((x) => x.id === qid) : [...t.questions].reverse().find((x) => !x.answer);
    if (!q) throw new BoardError(`no open question on #${t.id}`, "not_found");
    if (q.answer) throw new BoardError("that question was already answered", "answered");
    q.answer = text(p, "answer");
    q.answeredBy = by;
    q.answeredAt = this.now();
    this.addNote(t, by, "answer", q.answer);
    if (t.status === "blocked" && t.blockedOn?.kind === "question" && t.blockedOn.questionId === q.id) {
      this.move(t, t.resumeTo === "plan" ? "plan" : "in_progress", by);
      t.blockedOn = undefined;
      t.resumeTo = undefined;
    }
    this.save(t);
    this.history(by, "answered", t.id);
    return t;
  }

  report(p: Params): WireTask {
    const t = this.task(whole(p, "id"));
    const from = text(p, "agent", false) || t.agent || "agent";
    const missing = ["changed", "verified", "left"].filter((k) => !text(p, k, false));
    if (missing.length) throw new BoardError(`a report needs what changed, how it was verified and what is left; missing: ${missing.join(", ")}`, "needs_evidence");
    if (t.status !== "in_progress") throw new BoardError(`#${t.id} is ${t.status}, not being worked on: there is nothing to report`, "bad_move");
    const status = p.status === "failed" ? "failed" : "done";
    /** The vault notes used, and for done the proof the project's setup asks for: refused before review. */
    const notesUsed = p.notesUsed as string[], receipt = p.receipt as Receipt | undefined;
    // A routine (the daily update's post, the clean-up) changes no code: the project's planted faults and pictures
    // are for code work, and asking them of a post refused every daily update. Its checks must still pass.
    /** a research task changes no code, like a routine's post: no planted faults or pictures, only passing checks.
     *  The rehearsal found the welcome's "Look over the code, list 5 fixes" refused for ever without planted faults. */
    const no = reportProblem({ status, notesUsed, ...(receipt ? { receipt } : {}) }, t.routine || t.research ? NO_EXTRA_PROOF : proofNeedsOf(t.project));
    if (no) throw new BoardError(no, "needs_proof");
    t.report = { status, changed: text(p, "changed"), verified: text(p, "verified"), left: text(p, "left"), ...(text(p, "watch", false) ? { watch: text(p, "watch") } : {}), at: this.now(), notesUsed, ...(receipt ? { receipt } : {}) };
    if (status === "failed") {
      this.move(t, "open", from);
      this.addNote(t, from, "finding", `Could not finish: ${t.report.changed}. Verified: ${t.report.verified}. Left: ${t.report.left}`, "reported-not-finished");
    } else {
      this.move(t, "review", from);
      t.reviewStage = "gm";
      t.progressPct = 100;
      this.addNote(t, from, "finding", `Reported done. Changed: ${t.report.changed} Verified: ${t.report.verified} Left: ${t.report.left}`, "reported");
      /** A routine's post (the daily update, the clean-up) closes itself once its checks pass: the owner was
       *  asked to Accept their own daily news every day. A problem it found is in the post, not a reason to wait. */
      if (t.routine) { this.move(t, "done", from); t.reviewStage = undefined; }
    }
    t.progress = undefined;
    this.save(t);
    this.history(from, status === "done" ? (t.routine ? "reported done → done (a routine's post closes itself)" : "reported done → review") : "reported: could not finish", t.id);
    this.publish({ type: "task.reported", ref: this.ref(t), report: { status, changed: t.report.changed, verified: t.report.verified, left: t.report.left, ...(t.report.watch ? { watch: t.report.watch } : {}), notesUsed, ...(receipt ? { receipt } : {}) } });
    if ((t.status as Status) === "done") this.release(t.id, from);
    return t;
  }

  /** A plan up for approval: approved, the task is open to start again. Work in review: the next look, or done. */
  approve(p: Params): WireTask {
    const t = this.task(whole(p, "id"));
    const by = text(p, "by", false) || "owner";
    this.gate(t, by, "approve");
    if (t.status === "plan" && t.awaitingPlanApproval) {
      t.awaitingPlanApproval = false;
      t.planApproved = true;
      this.move(t, "open", by);
      this.addNote(t, by, "decision", `Plan approved.${text(p, "text", false) ? ` ${text(p, "text")}` : ""}`, "plan-approved");
    } else if (t.status === "review") {
      const owner = isOwner(by);
      /** Work reaches done only by a reviewer's pass: the project's manager or the owner, nobody else. */
      if (!owner && !isManager(by, t.project)) throw new BoardError(`${by} may not pass the review of #${t.id}: only the manager or the owner does`, "not_allowed");
      if (t.reviewStage === "gm" && t.reviewBy === "user" && !owner) {
        t.reviewStage = "user";
        this.history(by, "accepted by the manager; the owner looks last", t.id);
      } else {
        this.move(t, "done", by);
        t.reviewStage = undefined;
        if (text(p, "text", false)) this.addNote(t, by, "feedback", text(p, "text"));
      }
    } else throw new BoardError(`nothing to approve on #${t.id} (${t.status})`, "bad_move");
    this.save(t);
    this.history(by, "approved", t.id);
    if ((t.status as Status) === "done") this.release(t.id, by);
    return t;
  }

  /** Tasks that waited on `id` and now wait on nothing are open again. */
  private release(id: number, by: string): void {
    for (const w of this.store.all()) {
      if (w.status !== "blocked" || w.blockedOn?.kind !== "dependency" || !(w.dependsOn ?? []).includes(id)) continue;
      const left = this.unmet(w);
      if (left.length) { w.blockedOn = { kind: "dependency", taskId: left[0], at: this.now() }; this.save(w); continue; }
      this.move(w, "open", by);
      w.blockedOn = undefined;
      this.save(w);
    }
  }

  /** A plan sent back, work sent back to be done again (with the reviewer's words), or a running task stopped and held. */
  reject(p: Params): WireTask {
    const t = this.task(whole(p, "id"));
    const by = text(p, "by", false) || "owner";
    this.gate(t, by, "send back");
    const feedback = text(p, "feedback", false);
    if (t.status === "plan" && t.awaitingPlanApproval) {
      t.awaitingPlanApproval = false;
      this.move(t, "open", by);
    } else if (t.status === "review") {
      this.move(t, feedback ? "in_progress" : "open", by);
      t.reviewStage = undefined;
      /** The owner flagged a miss: a lesson against the task's area, kept before the answer goes out. */
      if (isOwner(by)) this.lesson(t, by, feedback);
    } else if (t.status === "in_progress" || t.status === "blocked") {
      this.move(t, "open", by);
      t.blockedOn = undefined;
      if (!feedback) t.hold = true;
    } else throw new BoardError(`nothing to send back on #${t.id} (${t.status})`, "bad_move");
    if (feedback) this.addNote(t, by, "feedback", feedback);
    this.save(t);
    this.history(by, "sent back", t.id);
    return t;
  }

  /** One lesson: which task, its area, who flagged it and their words, with the task's why and report. */
  private lesson(t: WireTask, by: string, feedback: string): void {
    const area = t.area ?? (typeof t.project === "string" && t.project ? t.project : "general");
    this.store.lesson({ at: this.now(), task: t.id, area, ...(typeof t.project === "string" && t.project ? { project: t.project } : {}), by, feedback: feedback || "sent back without words", title: t.title, ...(t.why ? { why: t.why } : {}), ...(t.report ? { report: { changed: t.report.changed, verified: t.report.verified } } : {}) });
    this.history(by, `lesson recorded against ${area}`, t.id);
  }

  /** The lessons recorded, newest first; for one area when named. */
  lessons(p: Params): Lesson[] {
    const area = text(p, "area", false);
    return this.store.lessons(typeof p.limit === "number" ? p.limit : 200).filter((l) => !area || l.area === area);
  }

  cancel(p: Params): WireTask {
    const t = this.task(whole(p, "id"));
    const by = text(p, "by", false) || "owner";
    this.gate(t, by, "cancel");
    this.move(t, "cancelled", by);
    t.blockedOn = undefined;
    this.save(t);
    return t;
  }

  /** A worker's run on the task begins: it is numbered on the task. */
  runStart(p: Params): { n: number } {
    const t = this.task(whole(p, "id"));
    if (t.status !== "in_progress" && t.status !== "plan") throw new BoardError(`#${t.id} is ${t.status}: start it first`, "bad_move");
    const agent = text(p, "agent", false) || t.agent || "agent";
    const n = t.runs.length + 1;
    t.runs.push({ n, agent, startedAt: this.now() });
    this.save(t);
    this.history(agent, `run ${n} started`, t.id);
    this.changed(t);
    return { n };
  }

  /** A worker's run ends, with how (done, blocked, failed, cancelled, compacted, paused) and what it cost. */
  runEnd(p: Params): WireTask {
    const t = this.task(whole(p, "id"));
    const r = t.runs.find((x) => x.n === whole(p, "n"));
    if (!r) throw new BoardError(`no run ${String(p.n)} on #${t.id}`, "not_found");
    if (r.endedAt) throw new BoardError(`run ${r.n} on #${t.id} has already ended`, "ended");
    r.endedAt = this.now();
    r.exit = text(p, "exit", false) || "done";
    /** The engine's own conversation, so a wake-up or a restart picks it up again. */
    if (text(p, "session", false)) r.sessionId = text(p, "session");
    const tokens = typeof p.tokens === "number" ? p.tokens : 0, usd = typeof p.usd === "number" ? p.usd : 0;
    /** each run keeps its own use and, when it failed, its words: the health summary counts them by week */
    r.tokens = tokens; r.usd = usd;
    if (text(p, "note", false)) r.exitNote = text(p, "note");
    const used = (t.usage as { tokens: number; usd: number } | undefined) ?? { tokens: 0, usd: 0 };
    t.usage = { tokens: used.tokens + tokens, usd: used.usd + usd };
    /** The run is over: its worker's claim goes with it. */
    if (t.claim?.worker === r.agent) t.claim = undefined;
    this.save(t);
    this.history(r.agent, `run ${r.n} ended (${r.exit})`, t.id);
    this.changed(t);
    return t;
  }
}
