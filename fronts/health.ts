/**
 * ═══ HOW THE TEAM IS DOING: ONE HEALTH SUMMARY ═══
 *
 * One home for it, read by `superpower status` (bin/superpower.ts) and the "home" card a front posts (holds.ts):
 *   - whether the board answers, and the version running;
 *   - the agents busy now (the runs folder) out of how many may run at once, or that everything is stopped;
 *   - tasks past the time they were due (their eta), not finished;
 *   - what waits on the owner: questions to them, work in their review, plans up for their approval, held actions;
 *   - the last failed run, with its words;
 *   - this week's use, from the board's runs: how many, their tokens and cost. The subscription's own weekly share is
 *     "unknown": neither Claude Code nor Codex hands it to another program (it is shown only inside each app);
 *   - the outside services in a line: how many connected, which to fix, the open alerts (from the services' one
 *     stats store, the same one "services" and the web page show).
 * Everything comes from the board's data, the safety folder and that store; nothing here keeps its own count.
 */
import { existsSync, readdirSync } from "node:fs";
import { emptyStore, isFinished, type BoardClient, type ServiceStore, type StopMark, type WireTask } from "../core/index.ts";
import { readJsonOr } from "../common/files.ts";
import { signedDecision, type SafetyPlaces } from "../config/index.ts";
import { plural, tokens, usd } from "../common/words.ts";
import { runningNow, stopMarkOf } from "./stop.ts";

const WEEK_MS = 7 * 86_400_000;
const num = (x: unknown): number => (typeof x === "number" && Number.isFinite(x) ? x : 0);

export interface Health {
  boardAnswers: boolean;
  version: string;
  stopped: StopMark | null;
  busy: { task: number; title: string }[];
  agentsAtOnce: number;
  late: { task: number; title: string; eta: number }[];
  waiting: { task: number; title: string; what: string }[];
  heldActions: number;
  lastFailure: { task: number; title: string; at: number; words: string } | null;
  week: { runs: number; tokens: number; usd: number };
  subscription: string;
  services: { at: number; connected: number; toFix: string[]; alerts: number } | null;
}

/** The held actions with no signed decision yet. */
export function waitingHolds(places: Pick<SafetyPlaces, "holds" | "publicKey">): number {
  if (!existsSync(places.holds)) return 0;
  return readdirSync(places.holds).filter((f) => /^[0-9a-f]{16}\.json$/.test(f) && !signedDecision(places.holds, f.slice(0, 16), places.publicKey)).length;
}

/** The summary from the board's tasks (whole, with their runs and questions) and the safety folder. */
export function healthOf(tasks: WireTask[] | null, places: SafetyPlaces, agentsAtOnce: number, version: string, now = Date.now(), store: ServiceStore | null = null): Health {
  const all = tasks ?? [];
  const title = (id: number) => all.find((t) => t.id === id)?.title ?? `#${id}`;
  const open = all.filter((t) => !isFinished(t.status));
  const waiting: Health["waiting"] = [];
  for (const t of open) {
    for (const q of t.questions ?? []) if (q.to === "user" && q.answer === undefined) waiting.push({ task: t.id, title: t.title, what: `asks you: ${q.question}` });
    if (t.status === "review" && (t.reviewStage ?? t.reviewBy) === "user") waiting.push({ task: t.id, title: t.title, what: "waits for your review" });
    if (t.awaitingPlanApproval && t.reviewBy === "user") waiting.push({ task: t.id, title: t.title, what: "its plan waits for your approval" });
    if (t.status === "open" && t.report?.status === "failed" && t.reviewBy === "user") waiting.push({ task: t.id, title: t.title, what: "could not be finished: Try again or Drop it" });
  }
  const runs = all.flatMap((t) => (t.runs ?? []).map((r) => ({ t, r })));
  /** A failure is a run that ended failed, or a report of "could not be finished" (a run can end well and its
   *  report still be refused: the daily update's was, and status said "Last failure: none"). The newest of either. */
  const fails = [
    ...runs.filter(({ r }) => r.exit === "failed").map(({ t, r }) => ({ t, at: r.endedAt ?? r.startedAt, words: typeof r.exitNote === "string" ? r.exitNote : "no words given" })),
    ...all.filter((t) => t.report?.status === "failed" && typeof t.report.at === "number").map((t) => ({ t, at: t.report!.at as number, words: t.report!.left || "no words given" })),
  ];
  const failed = fails.sort((a, b) => b.at - a.at)[0];
  const week = runs.filter(({ r }) => r.startedAt >= now - WEEK_MS);
  return {
    boardAnswers: tasks !== null,
    version,
    stopped: stopMarkOf(places),
    busy: runningNow(places).map((r) => ({ task: r.task, title: title(r.task) })),
    agentsAtOnce,
    late: open.filter((t) => typeof t.eta === "number" && t.eta < now && t.status !== "review").map((t) => ({ task: t.id, title: t.title, eta: t.eta! })),
    waiting,
    heldActions: waitingHolds(places),
    lastFailure: failed ? { task: failed.t.id, title: failed.t.title, at: failed.at, words: failed.words } : null,
    week: { runs: week.length, tokens: week.reduce((n, { r }) => n + num(r.tokens), 0), usd: week.reduce((n, { r }) => n + num(r.usd), 0) },
    subscription: "unknown (Claude Code and Codex show it only inside their own app)",
    services: store && store.at ? { at: store.at, connected: store.services.filter((s) => s.state === "connected").length, toFix: store.services.filter((s) => s.state !== "connected").map((s) => s.title), alerts: store.issues.length } : null,
  };
}

/** Reads the board (null when it does not answer) and makes the summary. */
export async function gatherHealth(board: BoardClient | null, places: SafetyPlaces, agentsAtOnce: number, version: string, now = Date.now(), servicesFile?: string): Promise<Health> {
  const tasks = board ? await board.tasks({ whole: true }).catch(() => null) : null;
  return healthOf(tasks, places, agentsAtOnce, version, now, servicesFile ? readJsonOr(servicesFile, emptyStore()) : null);
}

const list = <T>(xs: T[], line: (x: T) => string, none: string, most = 8) =>
  xs.length ? xs.slice(0, most).map((x) => `  - ${line(x)}`).concat(xs.length > most ? [`  - and ${xs.length - most} more`] : []).join("\n") : `  ${none}`;

/** The summary in words, the same for the terminal and a chat card. */
export function healthWords(h: Health, clock: (at: number) => string): string {
  return [
    `Superpower ${h.version}: ${h.boardAnswers ? "the task list answers" : "the task list does not answer (is Superpower started?)"}.`,
    h.stopped ? `Everything is stopped (since ${clock(h.stopped.at)}, by ${h.stopped.by}).` : `Agents busy: ${h.busy.length} of ${h.agentsAtOnce}${h.busy.length ? "" : " (all idle)"}.`,
    ...(h.busy.length ? [list(h.busy, (b) => `#${b.task} ${b.title}`, "")] : []),
    `Past their due time: ${h.late.length}.`,
    ...(h.late.length ? [list(h.late, (l) => `#${l.task} ${l.title} (due ${clock(l.eta)})`, "")] : []),
    `Waiting for you: ${h.waiting.length + h.heldActions}.`,
    ...(h.waiting.length ? [list(h.waiting, (w) => `#${w.task} ${w.what}`, "")] : []),
    ...(h.heldActions ? [`  - ${h.heldActions} held action${h.heldActions === 1 ? "" : "s"} to allow or refuse`] : []),
    `Last failure: ${h.lastFailure ? `#${h.lastFailure.task} ${h.lastFailure.title}, ${clock(h.lastFailure.at)}: ${h.lastFailure.words}` : "none"}.`,
    `This week: ${plural(h.week.runs, "run")}, ${tokens(h.week.tokens)} tokens, ${usd(h.week.usd)} at list prices.`,
    `The subscription's weekly share: ${h.subscription}.`,
    h.services ? `Outside services: ${h.services.connected} connected${h.services.toFix.length ? `, to fix: ${h.services.toFix.join(", ")}` : ""}; ${plural(h.services.alerts, "open alert")} (write "services", or superpower status --services).` : "Outside services: not read yet.",
  ].join("\n");
}
