/**
 * ═══ ROUTINES: A PROJECT'S TASKS ON A SCHEDULE ═══
 *
 * A project lists its routines in the install ({ name, at: "09:00", what?, perDay? }, the time in the install's zone).
 * When one is due, the back makes a normal task from it (linked to the routine, posted where the project talks) and a
 * worker takes it like any other. The rules are the earlier task runner's autopilots' (am/src/swarm/autopilot.ts):
 *   - it never starts while its last run's task is still open (that time is skipped, and the owner told once);
 *   - two failed runs in a row pause it, and the owner is asked whether to start it again;
 *   - at most `perDay` runs in one day (1 unless set);
 *   - if the back was off when it was due, it runs once on return, not once for each time it missed.
 * A run counts as failed when its task was cancelled, or its agent reported it could not finish. A run reported done
 * counts as done when it reaches review: a routine's next run never waits on someone reading the last one.
 *
 * Pure: the clock's slot and day come in from the caller (common/time.ts), the state is kept by workers/routines.ts.
 */
import type { WireTask } from "./client.ts";

/** One project's routine, as the install has it. */
export interface Routine { name: string; at: string; what?: string; perDay?: number }

/** Every new project's routines: the daily update at 9 AM in the install's time zone. Before, a new project had
 *  none, and nothing short of editing the settings file turned it on. */
export const DEFAULT_ROUTINES: readonly Routine[] = [{ name: "daily update", at: "09:00" }];

/** The routines every install knows by name: what their task asks for. */
export const BUILT_IN_ROUTINES: Record<string, string> = {
  "daily update": "Write today's progress post for the owner from the facts below, in plain words: what was finished, what is being worked on, what waits on the owner, and anything stuck. Put the whole post in your report's \"changed\". A problem you find (a bug, work marked done that is not there) goes in the post for the owner, never in your report's checks: list as checks only the commands you ran to read the facts, each one passed. Change no files.",
  "nightly clean-up": "Delete the folders listed below (rm -rf each one): each is the work folder of a task finished more than a day ago, or an old update backup past the newest 3. Delete nothing else. Where one was a git work copy of a project's code, run `git worktree prune` in that project's code folder afterwards. In your report, list what you deleted and how much space it freed.",
};
export const routineKey = (project: string, name: string): string => `${project}/${name.trim().toLowerCase()}`;
export const isCleanUp = (name: string | undefined): boolean => /^nightly clean-?up$/i.test(String(name ?? "").trim());

/** What the back remembers of one routine. */
export interface RoutineState {
  runs: { task: number; at: number; outcome?: "done" | "failed" }[];
  failsInRow: number;
  /** Set when paused; the task that asks the owner whether to start it again. */
  pausedWhy?: string;
  pauseAsk?: number;
  /** The last scheduled time already handled (run or skipped), so a time is never run twice. */
  lastSlot?: number;
  /** The run the owner was last told is still open, so a stuck run is said once. */
  skipToldFor?: number;
}
export const emptyState = (): RoutineState => ({ runs: [], failsInRow: 0 });

/** What a run's task came to: done, failed, or undefined while it is still open. A task that is gone counts as failed. */
export function runOutcome(t: WireTask | undefined): "done" | "failed" | undefined {
  if (!t) return "failed";
  if (t.status === "cancelled") return "failed";
  if (t.status === "done" || t.status === "review") return "done";
  if (t.report?.status === "failed" && t.status === "open") return "failed";
  return undefined;
}

export type RoutineStep =
  | { kind: "wait" }
  | { kind: "run" }
  | { kind: "skip"; why: string; tell: boolean };

/**
 * What to do now for a routine whose latest scheduled time is `slot` (null before its first). `lastOpen` is whether
 * its last run's task is still open; `dayOf` gives a moment's day in the install's zone.
 */
export function routineStep(r: Routine, s: RoutineState, slot: number | null, lastOpen: boolean, dayOf: (ms: number) => string): RoutineStep {
  if (slot === null || (s.lastSlot !== undefined && s.lastSlot >= slot)) return { kind: "wait" };
  if (s.pausedWhy) return { kind: "skip", why: `it is paused: ${s.pausedWhy}`, tell: false };
  const last = s.runs.at(-1);
  if (lastOpen && last) return { kind: "skip", why: `its last run, #${last.task}, is still open`, tell: s.skipToldFor !== last.task };
  const today = dayOf(slot);
  const cap = Math.max(1, r.perDay ?? 1);
  if (s.runs.filter((x) => dayOf(x.at) === today).length >= cap) return { kind: "skip", why: `it already ran ${cap} time${cap === 1 ? "" : "s"} today`, tell: false };
  return { kind: "run" };
}

/** The state after a run's outcome is known; `paused` when this outcome makes two failures in a row. */
export function afterOutcome(s: RoutineState, task: number, outcome: "done" | "failed"): { state: RoutineState; paused: boolean } {
  const runs = s.runs.map((x) => (x.task === task ? { ...x, outcome } : x));
  const failsInRow = outcome === "failed" ? s.failsInRow + 1 : 0;
  const paused = failsInRow >= 2 && !s.pausedWhy;
  return { state: { ...s, runs, failsInRow, ...(paused ? { pausedWhy: `its last ${failsInRow} runs failed` } : {}) }, paused };
}

/** "daily update off", "daily update at 8": a project's routine changed from chat. */
export const ROUTINE_TEXT = /^\s*(daily update|nightly clean-?up)\s+(off|on|at\s+\d{1,2}(?::\d\d)?\s*(?:am|pm)?)\s*$/i;

/** "8", "8:30", "8 pm", "20:00" as HH:MM, or null when it is no time of day. */
export function timeOfDay(words: string): string | null {
  const m = /^(\d{1,2})(?::(\d\d))?\s*(am|pm)?$/i.exec(words.trim());
  if (!m) return null;
  let h = Number(m[1]); const min = Number(m[2] ?? "0"), half = m[3]?.toLowerCase();
  if (half) { if (h < 1 || h > 12) return null; h = (h % 12) + (half === "pm" ? 12 : 0); }
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

/** The project's routines after one change, or why it cannot be made. */
export function routineChanged(routines: Routine[], text: string): { routines: Routine[]; said: string } | { problem: string } {
  const m = ROUTINE_TEXT.exec(text);
  if (!m) return { problem: "say \"daily update off\", \"daily update on\" or \"daily update at 8\"" };
  const name = /clean/i.test(m[1]!) ? "nightly clean-up" : "daily update", what = m[2]!.trim().toLowerCase();
  const same = (r: Routine) => r.name.trim().toLowerCase().replace(/cleanup$/, "clean-up") === name;
  const had = routines.find(same), rest = routines.filter((r) => !same(r));
  if (what === "off") return had ? { routines: rest, said: `The ${name} is turned off (it was at ${had.at}).` } : { problem: `there is no ${name} to turn off` };
  const at = what === "on" ? had?.at ?? DEFAULT_ROUTINES.find((r) => r.name === name)?.at ?? "03:00" : timeOfDay(what.replace(/^at\s+/, ""));
  if (!at) return { problem: `"${what.replace(/^at\s+/, "")}" is not a time of day; say "at 8", "at 8:30" or "at 8 pm"` };
  if (had && had.at === at) return { problem: `the ${name} is at ${at} already` };
  return { routines: [...rest, { ...(had ?? { name }), at }], said: had ? `The ${name} moves from ${had.at} to ${at}.` : `The ${name} is turned on, at ${at}.` };
}
