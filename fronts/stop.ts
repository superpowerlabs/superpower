/**
 * ═══ STOP EVERYTHING, AND START AGAIN ═══
 *
 * One home for the stop, whoever asks: `superpower stop`, the "Stop all" button and "stop all" typed by the owner.
 *   1. the stop mark goes down first (config/safety.ts stopFile), so no worker takes a new task and a run that ends
 *      now is left resumable, not reported as failed;
 *   2. every running agent's process group (the runs folder lists them) gets SIGTERM, then SIGKILL at 2 s, so its
 *      program and everything it started are gone within 5 s;
 *   3. each of their tasks is put on hold on the board (when the board answers), keeping its conversation to resume;
 *   4. the mark says what was stopped; the fronts post it (fronts/holds.ts watches the mark).
 * `superpower resume` (or Resume on the card) takes the mark away and lets those tasks go again.
 */
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { stopGroups } from "../common/procs.ts";
import type { BoardClient, RunEntry, StopMark } from "../core/index.ts";
import type { SafetyPlaces } from "../config/index.ts";

/** Everyone the runs folder lists as running now. */
export function runningNow(p: Pick<SafetyPlaces, "runs">): RunEntry[] {
  if (!existsSync(p.runs)) return [];
  const out: RunEntry[] = [];
  for (const f of readdirSync(p.runs)) {
    if (!f.endsWith(".json")) continue;
    try { const e = JSON.parse(readFileSync(join(p.runs, f), "utf8")) as RunEntry; if (Number.isInteger(e.group) && e.group > 1) out.push(e); } catch { /* half written */ }
  }
  return out;
}

export const stopMarkOf = (p: Pick<SafetyPlaces, "stopFile">): StopMark | null => {
  try { return JSON.parse(readFileSync(p.stopFile, "utf8")) as StopMark; } catch { return existsSync(p.stopFile) ? { at: 0, by: "unknown", stopped: [] } : null; }
};

export interface StopResult { mark: StopMark; left: number[]; ms: number; boardSaid: string[] }

/** Stops every agent. `board` may be null (the board is down): the processes still go, the tasks are held later. */
export async function stopAll(p: SafetyPlaces, board: BoardClient | null, by: string, graceMs = 2_000, why?: StopMark["why"]): Promise<StopResult> {
  const t0 = Date.now();
  const runs = runningNow(p);
  const before = stopMarkOf(p);
  const stopped = [...(before?.stopped ?? []), ...runs.map((r) => ({ board: r.board, task: r.task }))].filter((x, i, all) => all.findIndex((y) => y.board === x.board && y.task === x.task) === i);
  const mark: StopMark = { at: t0, by, stopped, ...(why ? { why } : {}) };
  mkdirSync(dirname(p.stopFile), { recursive: true });
  writeFileSync(p.stopFile, JSON.stringify(mark, null, 2));
  const left = await stopGroups(runs.map((r) => r.group), graceMs);
  for (const r of runs) if (!left.includes(r.group)) rmSync(join(p.runs, `${r.board}-${r.task}.json`), { force: true });
  const ms = Date.now() - t0;
  writeFileSync(p.stopFile, JSON.stringify({ ...mark, done: { ms, left } } satisfies StopMark, null, 2));
  const boardSaid: string[] = [];
  if (board) for (const s of runs.filter((r) => r.board === board.board)) {
    try { await board.pause(s.task, "owner"); } catch (e) { boardSaid.push(`#${s.task}: ${(e as Error).message}`); }
  }
  return { mark: { ...mark, done: { ms, left } }, left, ms, boardSaid };
}

/** The words for a stop, as `superpower stop` prints them and the fronts post them. */
export function stopWords(mark: StopMark, clock: (at: number) => string): string {
  const r = { mark, left: mark.done?.left ?? [], ms: mark.done?.ms ?? 0 };
  const tasks = r.mark.stopped.map((s) => `#${s.task}`).join(", ");
  const n = r.mark.stopped.length;
  /** Superpower's own pause while the engine is signed out lifts by itself: say so, not "until Resume" */
  if (mark.why === "signed-out") return `Paused at ${clock(r.mark.at)}: Claude isn't signed in, so no agent starts${n ? ` (${tasks} waits, its work kept)` : ""}. Sign in again with the card's button; the team carries on by itself once you have.`;
  return [
    `Stopped everything at ${clock(r.mark.at)} (by ${r.mark.by}): ${n ? `${n} agent${n === 1 ? "" : "s"} (${tasks}), in ${(r.ms / 1000).toFixed(1)} s` : "no agent was running"}.`,
    ...(r.left.length ? [`STILL RUNNING after the stop: process group${r.left.length === 1 ? "" : "s"} ${r.left.join(", ")}. Stop ${r.left.length === 1 ? "it" : "them"} by hand.`] : []),
    `${n ? "Their tasks are on hold and keep their conversations. " : ""}No agent starts until Resume (or \`superpower resume\`).`,
  ].join("\n");
}

/** Takes the stop mark away and lets the stopped tasks go again. */
export async function resumeAll(p: SafetyPlaces, board: BoardClient | null): Promise<{ released: number[]; boardSaid: string[] }> {
  const mark = stopMarkOf(p);
  rmSync(p.stopFile, { force: true });
  const released: number[] = [], boardSaid: string[] = [];
  if (board) for (const s of (mark?.stopped ?? []).filter((x) => x.board === board.board)) {
    try { await board.release(s.task, "owner"); released.push(s.task); } catch (e) { boardSaid.push(`#${s.task}: ${(e as Error).message}`); }
  }
  return { released, boardSaid };
}
