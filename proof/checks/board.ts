#!/usr/bin/env node
/**
 * ═══ THE REAL BOARD, THROUGH'S CLIENT ═══
 *
 * The board as its own program (bin/board.ts) on a socket in a throwaway folder, driven only through its contract:
 * core/contracts/client.ts over common/socket.ts as a front would drive it, plus the requests a worker sends (create,
 * ask, report, runs). proof may not import board/, and does not need to. proof/guards/faults.mjs plants the four
 * mistakes this must catch ("board: …"): a lost write, two writers, a task skipping a state, an event missing.
 *
 *   node proof/checks/board.ts
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boardClient, canMove, STATUSES, type BoardEvent, type Status } from "../../core/index.ts";
import { lineSocket, SocketError } from "../../common/socket.ts";

/** The statuses by name, read from their one home. */
const S = Object.fromEntries(STATUSES.map((s) => [s, s])) as { [K in Status]: K };
/** What every report now carries: the vault notes used (none here), and for done, a passing check. */
const PROOF = { notesUsed: [], receipt: { checks: [{ command: "npm run check", passed: 3, failed: 0 }], faults: [] } };
const PROGRAM = new URL("../../bin/board.ts", import.meta.url).pathname;

/** The board program on `folder` and `sock`: resolves once it says it is ready, or with what it said when it stopped. */
function startBoard(folder: string, sock: string): Promise<{ child: ChildProcess; said: string; ready: boolean }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [PROGRAM, "lead", folder, sock], { stdio: ["ignore", "pipe", "pipe"] });
    let said = "";
    const hear = (chunk: Buffer) => { said += chunk.toString(); if (/ready on/.test(said)) resolve({ child, said, ready: true }); };
    child.stdout!.on("data", hear);
    child.stderr!.on("data", hear);
    child.on("exit", () => resolve({ child, said, ready: false }));
  });
}
const stopBoard = (child: ChildProcess) => new Promise<void>((resolve) => { if (child.exitCode !== null) return resolve(); child.on("exit", () => resolve()); child.kill("SIGTERM"); });

let failed = 0;
function same(name: string, got: unknown, want: unknown): void {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed += 1;
  console.log(ok ? `ok    ${name}` : `FAIL  ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const codeOf = async (p: Promise<unknown>): Promise<string> => { try { await p; return "allowed"; } catch (e) { return e instanceof SocketError ? e.code : String(e); } };

const dir = mkdtempSync(join(tmpdir(), "superpower-board-"));
const folder = join(dir, "lead"), sock = join(dir, "board.sock");
let running = await startBoard(folder, sock);
if (!running.ready) { console.log(`FAIL  board: the board program did not start: ${running.said}`); process.exit(1); }
const wire = lineSocket(sock, { name: "board lead", timeoutMs: 5000, retryMs: 60_000 });
const logs: string[] = [];
const c = boardClient("lead", wire, { log: (l) => logs.push(l) });
const call = (method: string, params: Record<string, unknown>) => wire.call(method, params);
const idOf = async (params: Record<string, unknown>) => ((await call("task.create", params)) as { id: number }).id;

try {
  const events: BoardEvent[] = [];
  const stop = c.subscribe((e) => events.push(e));
  await wait(150);

  // ── a task from start to done, as a front sees it ──
  const a = await idOf({ title: "build the board", description: "step 6", reviewBy: "user", by: "manager" });
  same("board: a new task is open and listed, checked by the client", (await c.tasks()).map((t) => [t.id, t.status]), [[a, "open"]]);
  await c.start(a, "manager");
  await call("task.reassign", { id: a, agent: "lead", by: "manager" });
  same("board: started, it is being worked on", (await c.task(a)).status, S.in_progress);
  const run = (await call("task.run.start", { id: a, agent: "lead" })) as { n: number };
  await call("task.progress", { id: a, agent: "lead", text: "half way", percent: 50 });
  await call("task.activity", { id: a, what: "running", target: "npm run check" });
  same("board: a step an agent took is kept as its kind and target", (await c.task(a)).activity[0], { at: (await c.task(a)).activity[0]!.at, what: "running", target: "npm run check" });
  same("board: an unknown note kind is refused with its code", await codeOf(c.note(a, "lead", "lesson", "x")), "bad_note_kind");
  await c.note(a, "lead", "finding", "the lock works");
  const q = (await call("task.ask", { id: a, agent: "lead", to: "gm", about: "the lock", known: "it works", question: "keep it?", options: ["yes", "no"], default: "yes" })) as { id: string };
  same("board: asking blocks the task on its question", [(await c.task(a)).status, (await c.task(a)).blockedOn?.kind], ["blocked", "question"]);
  same("board: a question without its five parts is refused", await codeOf(call("task.ask", { id: a, agent: "lead", question: "why?" })), "bad_question");
  await c.answer(a, "yes", "manager", q.id);
  same("board: the answer sends it back to work", (await c.task(a)).status, S.in_progress);
  same("board: a report without its evidence is refused", await codeOf(call("task.report", { id: a, agent: "lead", changed: "x" })), "needs_evidence");
  await call("task.run.end", { id: a, n: run.n, exit: "done", tokens: 10, usd: 0.5 });
  same("board: a report without the vault notes it used is refused", await codeOf(call("task.report", { id: a, agent: "lead", changed: "the board", verified: "this check", left: "nothing", receipt: PROOF.receipt })), "needs_proof");
  same("board: a done report with no proof is refused", await codeOf(call("task.report", { id: a, agent: "lead", changed: "the board", verified: "this check", left: "nothing", notesUsed: [] })), "needs_proof");
  same("board: a done report whose check failed is refused", await codeOf(call("task.report", { id: a, agent: "lead", changed: "the board", verified: "this check", left: "nothing", notesUsed: [], receipt: { checks: [{ command: "npm run check", passed: 2, failed: 1 }], faults: [] } })), "needs_proof");
  await call("task.report", { id: a, agent: "lead", changed: "the board", verified: "this check", left: "nothing", ...PROOF });
  same("board: a done report goes to review", (await c.task(a)).status, "review");
  same("board: the task's own agent may not accept its work", await codeOf(c.approve(a, "lead")), "not_allowed");
  await c.approve(a, "manager");
  same("board: the manager's look first, then the owner's", [(await c.task(a)).status, (await c.task(a)).reviewStage], ["review", "user"]);
  await c.approve(a, "owner");
  same("board: the owner's approval makes it done", (await c.task(a)).status, "done");
  await wait(150);

  // ── no step skipped, and every move heard ──
  same("board: core's table has no way from open straight to done", [canMove("open", "done"), canMove(S.in_progress, "done"), canMove("review", "done")], [false, false, true]);
  same("board: a done task cannot be cancelled after the fact", await codeOf(c.cancel(a, "changed my mind")), "bad_move");
  const b = await idOf({ title: "skip ahead", by: "manager" });
  same("board: work never in progress cannot be reported", await codeOf(call("task.report", { id: b, agent: "x", changed: "a", verified: "b", left: "c" })), "bad_move");
  same("board: work never reviewed cannot be approved", await codeOf(c.approve(b, "owner")), "bad_move");
  const moves = events.filter((e) => e.type === "task.status").map((e) => (e.type === "task.status" ? `${e.from}>${e.to}` : ""));
  same("board: every status change of the task was published, in order", moves, ["open>in_progress", "in_progress>blocked", "blocked>in_progress", "in_progress>review", "review>done"]);
  same("board: the history holds the same moves", (await c.history(a)).filter((h) => /^[a-z_]+ → [a-z_]+$/.test(h.text)).length, moves.length);
  same("board: the other events came as fields", [...new Set(events.map((e) => e.type))].sort(),
    ["question.asked", "task.activity", "task.changed", "task.created", "task.note", "task.progress", "task.reported", "task.status"]);
  same("board: a progress line keeps its words and percent in the history", (await c.history(a)).find((h) => h.progress)?.progress, { words: "half way", percent: 50 });
  same("board: nothing the client could not read", logs, []);
  stop();

  // ── what a task waits on ──
  const d1 = await idOf({ title: "first", by: "manager" });
  const d2 = await idOf({ title: "second", dependsOn: [d1], by: "manager" });
  await c.start(d2, "manager");
  same("board: a task waits on what it depends on", [(await c.task(d2)).status, (await c.task(d2)).blockedOn?.kind], ["blocked", "dependency"]);
  await c.start(d1, "manager");
  await call("task.report", { id: d1, agent: "x", changed: "a", verified: "b", left: "c", ...PROOF });
  await c.approve(d1, "owner");
  same("board: once that is done, it is let go", (await c.task(d2)).status, "open");
  const p = await idOf({ title: "plan first", planFirst: true, by: "manager" });
  await c.start(p, "manager");
  await c.note(p, "x", "plan", "1. do it");
  same("board: a written plan waits for approval", [(await c.task(p)).status, (await c.task(p)).awaitingPlanApproval], ["plan", true]);
  await c.approve(p, "owner");
  await c.start(p, "manager");
  same("board: an approved plan starts the work", (await c.task(p)).status, S.in_progress);
  await c.pause(p, "owner");
  same("board: pausing a running task stops it and holds it", [(await c.task(p)).status, (await c.task(p)).hold], ["open", true]);

  // ── every write kept: forty notes at once, then the board started again ──
  await Promise.all(Array.from({ length: 40 }, (_, i) => c.note(b, `w${i}`, "finding", `note ${i}`)));
  same("board: forty notes sent at once are all on the task", (await c.task(b)).notes.length, 40);
  await stopBoard(running.child);
  running = await startBoard(folder, sock);
  same("board: after a restart every note is still there", await c.task(b).then((t) => t.notes.length, (e: Error) => `the task is gone (${e.message})`), 40);
  same("board: after a restart every status is as it was", await c.tasks().then((l) => l.map((t) => t.status), (e: Error) => e.message), ["done", "open", "done", "open", "open"]);
  const next = await idOf({ title: "after restart", by: "manager" });
  same("board: a number is never given twice", next, 6);

  // ── one writer ──
  const second = spawnSync(process.execPath, [PROGRAM, "lead", folder, join(dir, "second.sock")], { encoding: "utf8", timeout: 10_000 });
  same("board: a second board on the same folder is refused", [second.status, /already writes/.test(second.stdout)], [3, true]);
  same("board: and the first still answers", (await c.task(b).then((t) => t.notes.length, (e: Error) => e.message)), 40);
  const other = join(dir, "crashed");
  mkdirSync(other, { recursive: true });
  writeFileSync(join(other, "writer.lock"), "999999999");
  const took = await startBoard(other, join(dir, "crashed.sock"));
  same("board: a lock left by a process that is gone is taken over, and it says so plainly", [took.ready, /The last run didn't stop cleanly \(its process 999999999 is gone\); starting fresh/.test(took.said)], [true, true]);
  await stopBoard(took.child);
} finally {
  await stopBoard(running.child);
  rmSync(dir, { recursive: true, force: true });
}

console.log(failed ? `${failed} board check(s) failed` : "all board checks passed");
process.exit(failed ? 1 : 0);
