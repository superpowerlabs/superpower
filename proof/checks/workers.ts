#!/usr/bin/env node
/**
 * ═══ THE STANDING WORKERS, ON THE REAL BOARD, WITH A STAND-IN ENGINE ═══
 *
 * The back as it starts (bin/back.ts) from an install file written here: the board program on a throwaway folder and
 * socket, two workers, and an account whose program is a stand-in for Claude Code. The stand-in prints the lines
 * Claude Code prints (stream-json) and, by the task's title, finishes, fails, hangs once, always hangs, sets a wake-up
 * or works slowly. So the real Claude Code adapter is driven end to end, and no real Claude runs. proof may not import
 * workers/ or board/: everything goes through the programs and core's client, as a front would see it.
 * proof/guards/faults.mjs plants the mistakes this must catch ("workers: …").
 *
 *   node proof/checks/workers.ts
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boardClient, mayClaim, pickOrder, STATUSES, type Status, type WireTask } from "../../core/index.ts";
import { lineSocket } from "../../common/socket.ts";

/** The statuses by name, read from their one home. */
const S = Object.fromEntries(STATUSES.map((s) => [s, s])) as { [K in Status]: K };
const BACK = new URL("../../bin/back.ts", import.meta.url).pathname;
let failed = 0;
function same(name: string, got: unknown, want: unknown): void {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed += 1;
  console.log(ok ? `ok    ${name}` : `FAIL  ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ── the rule and the order, as core has them ──
const base = (id: number, more: Partial<WireTask> = {}): WireTask => ({ id, title: `t${id}`, description: "", status: "open", notes: [], questions: [], runs: [], activity: [], createdAt: 0, updatedAt: 0, ...more });
const at = 1_000_000;
same("workers: a held task may not be taken", mayClaim(base(1, { hold: true }), "w1", at), "it is on hold");
same("workers: a task another worker holds may not be taken", mayClaim(base(1, { status: "in_progress", claim: { worker: "w2", until: at + 1, why: "x", at } }), "w1", at)?.startsWith("w2 holds it"), true);
same("workers: once that claim has run out, it may", mayClaim(base(1, { status: "in_progress", claim: { worker: "w2", until: at - 1, why: "x", at } }), "w1", at), null);
same("workers: a wake-up not due is not taken; once due, its own agent takes it first", [
  mayClaim(base(1, { status: "blocked", agent: "w2", blockedOn: { kind: "wake", wakeAt: at + 5 } }), "w2", at),
  mayClaim(base(1, { status: "blocked", agent: "w2", blockedOn: { kind: "wake", wakeAt: at - 5 } }), "w1", at)?.startsWith("it is kept for w2"),
  mayClaim(base(1, { status: "blocked", agent: "w2", blockedOn: { kind: "wake", wakeAt: at - 5 } }), "w2", at),
], ["its wake-up is not due yet", true, null]);
same("workers: a task waiting on a question is not taken", mayClaim(base(1, { status: "blocked", blockedOn: { kind: "question" } }), "w1", at), "it waits on question");
const order = pickOrder([base(3, { priority: 2, eta: 5 }), base(4, { priority: 2, parent: 9 }), base(5, { priority: 1, eta: 99 }), base(6, { priority: 2, eta: 1 })],
  [base(9, { agent: "w1" }), base(3), base(4, { parent: 9 }), base(5), base(6)], "w1");
same("workers: the most urgent first, then the one next to its own work, then the nearest eta", order.map((t) => t.id), [5, 4, 6, 3]);

// ── the stand-in engine: a program that answers like Claude Code ──
const dir = mkdtempSync(join(tmpdir(), "superpower-workers-"));
const standIn = join(dir, "stand-in-claude.mjs"), starts = join(dir, "starts.log");
writeFileSync(standIn, `
import { appendFileSync, existsSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2), prompt = args[args.indexOf("-p") + 1] ?? "";
// start checks the sign-in first: the stand-in is signed in, as Claude Code's own status says it
if (args[0] === "auth" && args[1] === "status") { process.stdout.write(JSON.stringify({ loggedIn: true, subscriptionType: "max" })); process.exit(0); }
const title = (prompt.match(/^Task \\S+: (.*)$/m) ?? [])[1] ?? "";
const resumed = args.includes("--resume");
appendFileSync(${JSON.stringify(starts)}, JSON.stringify({ title, resumed }) + "\\n");
const say = (m) => process.stdout.write(JSON.stringify({ session_id: "s-" + title.replace(/\\W/g, ""), ...m }) + "\\n");
const end = (o) => { say({ type: "assistant", message: { content: [{ type: "text", text: "OUTCOME " + JSON.stringify(o) }] } }); say({ type: "result", result: "", total_cost_usd: 0.25, usage: { input_tokens: 100, output_tokens: 20 } }); process.exit(0); };
const done = () => end({ kind: "done", changed: "the thing", verified: "the stand-in's own check", left: "nothing", notesUsed: [], receipt: { checks: [{ command: "stand-in check", passed: 1, failed: 0 }], faults: [] } });
const once = existsSync("seen"); writeFileSync("seen", "1");
say({ type: "system", subtype: "init" });
if (title.startsWith("finish")) done();
else if (title.startsWith("fail")) end({ kind: "failed", changed: "nothing", verified: "it broke", left: "all of it", notesUsed: [] });
else if (title.startsWith("hang once")) { if (once) done(); else setInterval(() => {}, 1e6); }
else if (title.startsWith("hang always")) setInterval(() => {}, 1e6);
else if (title.startsWith("wake")) { if (once) done(); else end({ kind: "wake", at: Date.now() + 800, why: "look at the run" }); }
else if (title.startsWith("slow")) { let n = 0; const t = setInterval(() => { say({ type: "assistant", message: { content: [] } }); if (++n === 20) { clearInterval(t); done(); } }, 100); }
`);

// ── an install that points everything into the throwaway folder ──
const data = join(dir, "data"), projects = join(dir, "projects");
mkdirSync(join(projects, "shop"), { recursive: true });
const file = join(dir, "install.json");
writeFileSync(file, JSON.stringify({
  version: 2, owner: "pat", people: { pat: { name: "Pat", level: "owner", ids: {} } }, github: { owner: "acme" },
  paths: { projects, work: join(dir, "work"), data, secrets: join(dir, "secrets") },
  projects: { shop: { name: "Shop", manager: "lead", board: "superpower", folders: { code: join(projects, "shop") }, places: [{ front: "slack", channel: "C" + "0STANDIN1" }] } },
  front: { secretFile: join(dir, "secrets", "front"), slackKeysFile: join(dir, "secrets", "slack") },
  accounts: [{ name: "stand-in", engine: "claude-code", home: join(dir, "claude"), command: [process.execPath, standIn] }],
  caps: { agentsAtOnce: 2 },
  board: { name: "superpower", folder: join(data, "board"), socket: join(dir, "b.sock") },
  workers: { quietMinutes: 0.02, runHours: 0.01, restartsOnHang: 1 },
}));

function startBack(): Promise<{ child: ChildProcess; said: () => string; ready: boolean }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [BACK], { env: { ...process.env, SUPERPOWER_INSTALL: file, SUPERPOWER_TEAM_EVERY_MS: "300" }, stdio: ["ignore", "pipe", "pipe"] });
    let said = "";
    const hear = (chunk: Buffer) => { said += chunk.toString(); if (/back ready/.test(said)) resolve({ child, said: () => said, ready: true }); };
    child.stdout!.on("data", hear);
    child.stderr!.on("data", hear);
    child.on("exit", () => resolve({ child, said: () => said, ready: false }));
  });
}
const stopBack = (child: ChildProcess) => new Promise<void>((resolve) => { if (child.exitCode !== null) return resolve(); child.on("exit", () => resolve()); child.kill("SIGTERM"); });

const back = await startBack();
if (!back.ready) { console.log(`FAIL  workers: the back did not start: ${back.said()}`); rmSync(dir, { recursive: true, force: true }); process.exit(1); }
const wire = lineSocket(join(dir, "b.sock"), { name: "board superpower", timeoutMs: 5000, retryMs: 60_000 });
const c = boardClient("superpower", wire);
const create = async (title: string, more: Record<string, unknown> = {}) => ((await wire.call("task.create", { title, by: "manager", ...more })) as { id: number }).id;
/** Waits until `ok` holds for the task (at most `ms`), and gives it back as it is then. */
async function until(id: number, ok: (t: WireTask) => boolean, ms = 8000): Promise<WireTask> {
  const end = Date.now() + ms;
  for (;;) {
    const t = await c.task(id);
    if (ok(t) || Date.now() > end) return t;
    await wait(100);
  }
}
const moves = async (id: number) => (await c.history(id)).filter((h) => /^[a-z_]+ → [a-z_]+$/.test(h.text)).map((h) => h.text).reverse();
const startsOf = (title: string) => (existsSync(starts) ? readFileSync(starts, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as { title: string; resumed: boolean }) : []).filter((s) => s.title === title);

try {
  same("workers: the back starts the board and as many workers as the install says", /back ready: 2 workers on board superpower/.test(back.said()), true);

  // ── one task, two idle workers: only one takes it ──
  const slow = await create("slow one");
  const s = await until(slow, (t) => t.status === "review");
  same("workers: two workers, one task: it is run once, by one worker", [s.status, s.runs.length, new Set(s.runs.map((r) => r.agent)).size, startsOf("slow one").length], ["review", 1, 1, 1]);

  // ── finished: reported, to review, never to done ──
  const fin = await create("finish it");
  const f = await until(fin, (t) => t.status !== S.open && t.status !== S.in_progress);
  same("workers: a finished run is reported and waits for review", [f.status, f.report?.status, f.report?.changed, f.reviewStage], ["review", "done", "the thing", "gm"]);
  same("workers: the report went through every step, none skipped", await moves(fin), [`${S.open} → ${S.in_progress}`, `${S.in_progress} → ${S.review}`]);
  same("workers: the run is ended with how and what it cost, and its claim let go", [f.runs[0]?.exit, f.usage, f.claim], ["done", { tokens: 120, usd: 0.25 }, undefined]);

  // ── failed: back to the manager, not taken again by itself ──
  const bad = await create("fail it");
  const b = await until(bad, (t) => t.report?.status === "failed");
  await wait(800);
  same("workers: a failed run goes back open with its report, and waits for the manager", [b.status, b.report?.left, (await c.task(bad)).runs.length], ["open", "all of it", 1]);

  // ── hung once: stopped and started again, picking its conversation up ──
  const once = await create("hang once");
  const h = await until(once, (t) => t.status === "review");
  same("workers: a hung run is stopped and started again, and then finishes", [h.status, h.runs.map((r) => r.exit)], ["review", ["failed", "done"]]);
  same("workers: the restart picks up the engine's conversation", startsOf("hang once").map((x) => x.resumed), [false, true]);
  same("workers: the hang is noted on the task", h.notes.some((n) => /hung .*started again/.test(n.text)), true);

  // ── hung every time: after the restarts, it waits as stalled ──
  const always = await create("hang always");
  const a = await until(always, (t) => t.status === "blocked", 12_000);
  same("workers: a run that hangs every time ends as stalled after its restarts", [a.status, a.blockedOn?.kind, a.runs.length], ["blocked", "stalled", 2]);

  // ── a wake-up: the task waits, then is taken again once due ──
  const wk = await create("wake later");
  const w1 = await until(wk, (t) => t.status === "blocked");
  same("workers: a run that sets a wake-up leaves the task waiting on it", [w1.blockedOn?.kind, typeof w1.blockedOn?.wakeAt], ["wake", "number"]);
  const w2 = await until(wk, (t) => t.status === "review");
  same("workers: once due, it is taken again by its own agent and resumed", [w2.status, w2.runs.length, w2.runs[0]?.agent === w2.runs[1]?.agent, startsOf("wake later").map((x) => x.resumed)], ["review", 2, true, [false, true]]);

  // ── holds ──
  const held = await create("finish if let go", { hold: true });
  await wait(1200);
  same("workers: a held task is never started", [(await c.task(held)).status, (await c.task(held)).runs.length, startsOf("finish if let go").length], ["open", 0, 0]);
  const paused = await create("slow, then paused");
  await until(paused, (t) => t.runs.length > 0);
  await c.pause(paused, "owner");
  const p = await until(paused, (t) => t.runs[0]?.exit !== undefined);
  await wait(800);
  // (#600) an agent added to the team (caps.agentsAtOnce raised, as "team add …" does) starts working with no restart
  const grown = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(file, JSON.stringify({ ...grown, caps: { ...grown.caps, agentsAtOnce: 3 } }));
  same("workers: an agent added to the team starts working within the minute, no restart", await (async () => { for (let i = 0; i < 50; i++) { if (/started worker-3: the team grew to 3/.test(back.said())) return true; await wait(100); } return false; })(), true);
  same("workers: a task put on hold while it runs is stopped and left held", [p.status, p.hold, p.runs.map((r) => r.exit), (await c.task(paused)).runs.length], ["open", true, ["paused"], 1]);
} finally {
  await stopBack(back.child);
  same("workers: stopping the back stops the board it started", await wire.call("ping").then(() => "answers", () => "gone"), "gone");
  rmSync(dir, { recursive: true, force: true });
}

console.log(failed ? `${failed} workers check(s) failed` : "all workers checks passed");
process.exit(failed ? 1 : 0);
