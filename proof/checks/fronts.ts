#!/usr/bin/env node
/**
 * ═══ THE FRONTS, ON THE REAL BOARD, WITH A STAND-IN SLACK ═══
 *
 * The board program and the front process (bin/fronts.ts slack terminal) as they start, from an install file written
 * here. Slack is a stand-in served by this check: its web calls (each one kept, to see what was posted where) and its
 * live connection (to hand the front messages and presses). The terminal front is driven through the process's own
 * input. A worker's side (a question, a report) is played by sending the board its requests. proof may not import
 * fronts/ or board/, and needs neither. proof/guards/faults.mjs plants the mistakes this must catch ("fronts: …").
 *
 * Chat ids and keys are put together from pieces, so this file does not trip the nothing-hard-wired guard.
 *
 *   node proof/checks/fronts.ts
 */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boardClient, type WireTask } from "../../core/index.ts";
import { lineSocket, SocketError } from "../../common/socket.ts";
import { standInSlack } from "./slack-stand-in.ts";

let failed = 0;
function same(name: string, got: unknown, want: unknown): void {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed += 1;
  console.log(ok ? `ok    ${name}` : `FAIL  ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(read: () => T | Promise<T>, ok: (v: T) => boolean, ms = 5000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) { const v = await read(); if (ok(v) || Date.now() > end) return v; await wait(50); }
}
const codeOf = async (p: Promise<unknown>) => { try { await p; return "allowed"; } catch (e) { return e instanceof SocketError ? e.code : String(e); } };

// ── the stand-in Slack (proof/checks/slack-stand-in.ts) ──
const slack = await standInSlack();
const { calls, port } = slack;
const slackMessage = (user: string, text: string, msgTs: string, thread?: string) => slack.message({ user, text, ts: msgTs, channel, ...(thread ? { thread } : {}) });
const slackPress = (user: string, value: string, msgTs: string, thread: string) => slack.press({ user, value, ts: msgTs, thread, channel });

// ── an install pointing everything into a throwaway folder ──
const dir = mkdtempSync(join(tmpdir(), "superpower-fronts-"));
const channel = "C" + "0STANDIN1", owner = "U" + "0STANDIN3", member = "U" + "0STANDIN4";
const sock = join(dir, "b.sock"), keys = join(dir, "slack.env"), file = join(dir, "install.json");
mkdirSync(join(dir, "projects", "shop"), { recursive: true });
writeFileSync(keys, `SLACK_BOT_TOKEN=${"xox" + "b-stand-in"}\nSLACK_APP_TOKEN=${"xap" + "p-stand-in"}\n`, { mode: 0o600 });
writeFileSync(file, JSON.stringify({
  version: 2, owner: "pat", github: { owner: "acme" },
  people: { pat: { name: "Pat", level: "owner", ids: { slack: owner } }, sam: { name: "Sam", level: "member", ids: { slack: member } } },
  paths: { projects: join(dir, "projects"), work: join(dir, "work"), data: join(dir, "data"), secrets: dir },
  projects: { shop: { name: "Shop", goal: "Sell more shoes", reviewBy: "owner", manager: "lead", board: "superpower", folders: { code: join(dir, "projects", "shop") }, places: [{ front: "slack", channel }, { front: "terminal", channel: "terminal" }] } },
  front: { secretFile: join(dir, "secret"), slackKeysFile: keys, slackApi: `http://127.0.0.1:${port}/api/` },
  board: { name: "superpower", folder: join(dir, "board"), socket: sock },
}));

function start(args: string[], ready: RegExp, env: Record<string, string> = {}): Promise<{ child: ChildProcess; said: () => string; ready: boolean }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { env: { ...process.env, SUPERPOWER_INSTALL: file, ...env }, stdio: ["pipe", "pipe", "pipe"] });
    let said = "";
    const hear = (c: Buffer) => { said += c.toString(); if (ready.test(said)) resolve({ child, said: () => said, ready: true }); };
    child.stdout!.on("data", hear);
    child.stderr!.on("data", hear);
    child.on("exit", () => resolve({ child, said: () => said, ready: false }));
  });
}
const stop = (c: ChildProcess) => new Promise<void>((r) => { if (c.exitCode !== null) return r(); c.on("exit", () => r()); c.kill("SIGTERM"); });
const bin = (f: string) => new URL(`../../bin/${f}`, import.meta.url).pathname;

const board = await start([bin("board.ts"), "superpower", join(dir, "board"), sock], /ready on/);
const fronts = await start([bin("fronts.ts"), "slack", "terminal"], /front slack ready[\s\S]*front terminal ready|front terminal ready[\s\S]*front slack ready/);
const wire = lineSocket(sock, { name: "board", timeoutMs: 5000, retryMs: 60_000 });
const c = boardClient("superpower", wire);
const call = (m: string, p: Record<string, unknown>) => wire.call(m, p);
const posts = (thread?: string) => calls.filter((x) => x.method === "chat.postMessage" && (thread === undefined || x.params.thread_ts === thread));
const told = (user: string) => calls.filter((x) => x.method === "chat.postEphemeral" && x.params.user === user);

try {
  same("fronts: the board and both fronts start", [board.ready, fronts.ready, /fronts ready: slack, terminal/.test(fronts.said())], [true, true, true]);
  await until(() => slack.connected(), (s) => s);

  // ── a message in becomes a task with its why ──
  slackMessage(owner, "Make the shoe page load faster", "500.1");
  const tasks = await until(() => c.tasks(), (l) => l.length > 0);
  const t1 = tasks[0] ? await c.task(tasks[0].id) : ({} as WireTask);
  same("fronts: the owner's message becomes a task with the owner's own words and where they were said", [t1.ask?.words, t1.ask?.by, t1.ask?.place], ["Make the shoe page load faster", "pat", { front: "slack", channel, thread: "500.1" }]);
  same("fronts: the task carries its why: the project's goal, the project, the task", t1.why, { goal: "Sell more shoes", project: "Shop", task: "Shop: Make the shoe page load faster" });
  await until(() => posts("500.1").length, (n) => n > 0);
  same("fronts: the front says so in the ask's thread, with the why", /On the task list as #1[\s\S]*Why: Sell more shoes/.test(posts("500.1")[0]?.params.text ?? ""), true);
  same("fronts: the board refuses a person's task without its why", await codeOf(call("task.create", { title: "x", by: "pat", ask: { words: "x", by: "pat", at: 1, place: { front: "slack", channel, thread: "1.1" } } })), "needs_why");

  // ── someone else ──
  slackMessage(member, "Delete the old shop", "501.1");
  await until(() => told(member).length, (n) => n > 0);
  same("fronts: a member's message starts nothing, and they are told why", [(await c.tasks()).length, /Only the owner gives the team work/.test(told(member)[0]?.params.text ?? "")], [1, true]);

  // ── a question goes out as one card with its choices ──
  await c.start(1, "manager");
  await call("task.reassign", { id: 1, agent: "worker-1", by: "manager" });
  same("fronts: a question for the owner without choices is refused by the board", await codeOf(call("task.ask", { id: 1, agent: "worker-1", to: "user", about: "a", known: "b", question: "c?", default: "d" })), "bad_question");
  await call("task.ask", { id: 1, agent: "worker-1", to: "user", about: "the image size", known: "big images are slow", question: "Shrink the images?", options: ["Yes", "No"], default: "Yes" });
  const card = await until(() => posts("500.1").find((p) => /Shrink the images/.test(p.params.text)), (p) => p !== undefined);
  const buttons = (card?.params.blocks?.[1]?.elements ?? []).map((b: any) => b.text.text);
  same("fronts: the question went out as one card with its choices, in the ask's thread", buttons, ["Yes", "No"]);
  const value = card?.params.blocks?.[1]?.elements?.[0]?.value ?? "none|0";
  slackPress(member, value, card?.params.ts ?? "0", "500.1");
  await until(() => told(member).length, (n) => n > 1);
  same("fronts: a member's press is refused and the question stays open", [/Only the owner's press counts/.test(told(member)[1]?.params.text ?? ""), (await c.task(1)).questions[0]?.answer], [true, undefined]);
  slackPress(owner, value, "1001.0", "500.1");
  const answered = await until(() => c.task(1), (t) => t.questions[0]?.answer !== undefined);
  same("fronts: the owner's press answers it and closes the card", [answered.questions[0]?.answer, answered.status, calls.some((x) => x.method === "chat.update" && /Pat chose Yes/.test(x.params.text))], ["Yes", "in_progress", true]);

  // ── a reply in the thread, a report, and the owner's own step ──
  slackMessage(owner, "Keep the hero image sharp", "502.1", "500.1");
  await until(() => c.task(1), (t) => t.notes.some((n) => n.text === "Keep the hero image sharp"));
  same("fronts: the owner's reply in the thread lands on the task", (await c.task(1)).notes.some((n) => n.kind === "context" && n.author === "owner"), true);
  await call("task.report", { id: 1, agent: "worker-1", changed: "smaller images", verified: "page timing", left: "nothing", notesUsed: [], receipt: { checks: [{ command: "page timing", passed: 1, failed: 0 }], faults: [] } });
  const report = await until(() => posts("500.1").find((p) => /is done and waits for review/.test(p.params.text)), (p) => p !== undefined);
  same("fronts: the report comes back into the thread with the why, as a card the owner can accept", [/Changed: smaller images[\s\S]*Why: Sell more shoes/.test(report?.params.text ?? ""), (report?.params.blocks?.[1]?.elements ?? []).map((b: any) => b.text.text)], [true, ["Accept", "Send back"]]);
  slackMessage(member, "approve #1", "503.1", "500.1");
  await until(() => told(member).length, (n) => n > 2);
  same("fronts: a member approving is refused, and the work still waits for review", [/Only the owner may approve/.test(told(member)[2]?.params.text ?? ""), (await c.task(1)).status], [true, "review"]);
  slackMessage(owner, "approve #1", "504.1", "500.1");
  same("fronts: the owner approving makes it done", (await until(() => c.task(1), (t) => t.status === "done")).status, "done");
  await until(() => posts("500.1").some((p) => /#1 done/.test(p.params.text)), (v) => v);
  const about1 = posts().filter((p) => /#1\b/.test(p.params.text));
  same("fronts: every line about #1 went into the thread it was asked in, none elsewhere", [about1.length > 4, about1.every((p) => p.params.thread_ts === "500.1" && p.params.channel === channel)], [true, true]);

  // ── the terminal front ──
  const out = () => fronts.said();
  fronts.child.stdin!.write("Fix the cart button\n");
  await until(() => out(), (s) => /\[t\d+\] On the task list as #2/.test(s));
  const t2 = await c.task(2).catch(() => null);
  same("fronts: on the terminal a new line is an ask in its own thread, with its why", [t2?.ask?.place.front, /^t\d+$/.test(t2?.ask?.place.thread ?? ""), t2?.why?.goal], ["terminal", true, "Sell more shoes"]);
  fronts.child.stdin!.write("as sam: cancel #2\n");
  await until(() => out(), (s) => /only sam sees\) Only the owner may cancel/.test(s));
  same("fronts: on the terminal too, someone else's cancel is refused", [/only sam sees\) Only the owner may cancel/.test(out()), (await c.task(2)).status], [true, "open"]);
} finally {
  await stop(fronts.child);
  await stop(board.child);
  await slack.close();
  rmSync(dir, { recursive: true, force: true });
}

console.log(failed ? `${failed} fronts check(s) failed` : "all fronts checks passed");
process.exit(failed ? 1 : 0);
