/**
 * ═══ THE GATE BEFORE EVERY ACTION ═══
 *
 *   node workers/gate.ts <the run's gate file>
 *
 * Claude Code runs this before each tool use (its PreToolUse hook: the action as JSON on stdin; the answer as JSON on
 * stdout). The gate file, written by the worker into a folder no run may touch, says which task the run is for, what
 * it may touch, where holds go and the public key that checks the owner's decisions. The action is judged by what it
 * does (core/contracts/safety.ts):
 *   allow   it goes ahead;
 *   refuse  it does not, and the run is told why;
 *   hold    it does not, a hold is written (holds/<id>.json, the id from the task and the exact action) for the front to
 *           post as a card with "Allow once" and "Don't", and the run is told to carry on and try again later.
 * The same action again goes ahead only when the owner's decision for that id is there AND signed with the key only
 * the front holds; it is then used up (the decision taken away), so "Allow once" allows once. A decision the run wrote itself has
 * no valid signature and counts for nothing: a run can never approve its own hold.
 * Anything the gate cannot read (bad input, a missing file) is refused, never allowed.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { actionText, decisionText, heldWords, judgeAction, type Hold, type Limits, type Verdict } from "../core/index.ts";
import { signedDecision } from "../config/safety.ts";
import { writeJsonSafe } from "../common/files.ts";

/** What the worker writes for one run. */
export interface GateFile { board: string; task: number; folder: string; limits: Limits; holds: string; publicKey: string }

export type GateAnswer = { decision: "allow" | "deny"; reason: string; held?: string };

/** The hold id for `tool`/`input` on a task: the same action on the same task always gets the same id. */
export const holdId = (board: string, task: number, tool: string, input: Record<string, unknown>): string =>
  createHash("sha256").update(`${board}#${task}\n${actionText(tool, input)}`).digest("hex").slice(0, 16);

/** One action, judged and, when held, written down or let through on the owner's signed decision. */
export function gate(g: GateFile, tool: string, input: Record<string, unknown>, cwd: string, now = Date.now()): GateAnswer {
  const v: Verdict = judgeAction(tool, input, cwd || g.folder, g.limits);
  if (v.kind === "allow") return { decision: "allow", reason: "inside this run's limits" };
  if (v.kind === "refuse") return { decision: "deny", reason: `Refused: ${v.why}. This is a fixed limit; do not try another way.` };
  const id = holdId(g.board, g.task, tool, input);
  const d = signedDecision(g.holds, id, g.publicKey);
  if (d?.decision === "allow") {
    /** Used up: the decision is taken away before the action runs (a second try finds none and is held again). */
    rmSync(join(g.holds, `${id}.decision.json`));
    writeJsonSafe(join(g.holds, `${id}.used.json`), d);
    rmSync(join(g.holds, `${id}.json`), { force: true });
    /** The same action asked again later is a new hold, posted again. */
    for (const f of readdirSync(g.holds)) if (f.startsWith(`${id}.`) && f.endsWith(".posted")) rmSync(join(g.holds, f), { force: true });
    return { decision: "allow", reason: `allowed once by ${d.by} (hold ${id})`, held: id };
  }
  if (d?.decision === "refuse") return { decision: "deny", reason: `The owner said no to this (hold ${id}): ${v.why}. Do not try it another way; say so in your report.`, held: id };
  mkdirSync(g.holds, { recursive: true });
  const file = join(g.holds, `${id}.json`);
  if (!existsSync(file)) {
    const h: Hold = { id, board: g.board, task: g.task, tool, input, risk: v.risk, why: v.why, at: now, folder: g.folder };
    writeFileSync(file, JSON.stringify(h, null, 2));
  }
  return { decision: "deny", reason: heldWords(id, v.why), held: id };
}

/** Claude Code's answer shape for a PreToolUse hook. */
const hookAnswer = (a: GateAnswer) => ({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: a.decision, permissionDecisionReason: a.reason } });

if (import.meta.url === `file://${process.argv[1]}`) {
  let answer: GateAnswer;
  try {
    const g = JSON.parse(readFileSync(process.argv[2] ?? "", "utf8")) as GateFile;
    const m = JSON.parse(readFileSync(0, "utf8")) as { tool_name?: string; tool_input?: Record<string, unknown>; cwd?: string };
    answer = gate(g, String(m.tool_name ?? ""), m.tool_input ?? {}, String(m.cwd ?? ""));
  } catch (e) {
    answer = { decision: "deny", reason: `Refused: the safety gate could not judge this action (${(e as Error).message}).` };
  }
  process.stdout.write(`${JSON.stringify(hookAnswer(answer))}\n`);
}
