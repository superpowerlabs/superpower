#!/usr/bin/env node
/**
 * ═══ THE GAPS AND THE LEARNING LOOP ═══
 *
 * The board program and the terminal front (bin/fronts.ts terminal) from an install written here, plus the root cause
 * run once (bin/learn.ts root-cause). It proves:
 *   - a front marks a research ask and files it under the project's area; a sub-task keeps both;
 *   - a task reaches done only by the manager's or the owner's pass, and the review card shows the report's proof;
 *   - "set up project" is one card carrying every engineering rule, and the owner's "Write it" writes it to the install;
 *   - the root cause proposes the strongest fix per area (a skill at three lessons), and never loosens by itself.
 * proof may not import fronts/, board/ or learn/: everything goes through the programs and core's client.
 * proof/guards/faults.mjs plants the mistakes this must catch ("learn: …").
 *
 *   node proof/checks/learn.ts
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boardClient, type WireTask } from "../../core/index.ts";
import { lineSocket, SocketError } from "../../common/socket.ts";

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

const dir = mkdtempSync(join(tmpdir(), "superpower-learn-"));
const sock = join(dir, "b.sock"), file = join(dir, "install.json"), code = join(dir, "projects", "lab");
mkdirSync(join(dir, "projects", "shop"), { recursive: true });
mkdirSync(code, { recursive: true });
writeFileSync(file, JSON.stringify({
  version: 2, owner: "pat", github: { owner: "acme" },
  people: { pat: { name: "Pat", level: "owner", ids: {} }, sam: { name: "Sam", level: "member", ids: {} } },
  paths: { projects: join(dir, "projects"), work: join(dir, "work"), data: join(dir, "data"), secrets: dir },
  projects: { shop: { name: "Shop", goal: "Sell more shoes", manager: "lead", board: "superpower", areas: ["chart", "callouts"], folders: { code: join(dir, "projects", "shop") }, places: [{ front: "terminal", channel: "terminal" }] } },
  front: { secretFile: join(dir, "secret"), slackKeysFile: join(dir, "slack.env") },
  board: { name: "superpower", folder: join(dir, "board"), socket: sock },
}, null, 2));
const env = { ...process.env, SUPERPOWER_INSTALL: file };
const bin = (f: string) => new URL(`../../bin/${f}`, import.meta.url).pathname;
function start(args: string[], ready: RegExp): Promise<{ child: ChildProcess; said: () => string; ready: boolean }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { env, stdio: ["pipe", "pipe", "pipe"] });
    let said = "";
    const hear = (c: Buffer) => { said += c.toString(); if (ready.test(said)) resolve({ child, said: () => said, ready: true }); };
    child.stdout!.on("data", hear);
    child.stderr!.on("data", hear);
    child.on("exit", () => resolve({ child, said: () => said, ready: false }));
  });
}
const stop = (c: ChildProcess) => new Promise<void>((r) => { if (c.exitCode !== null) return r(); c.on("exit", () => r()); c.kill("SIGTERM"); });

const board = await start([bin("board.ts"), "superpower", join(dir, "board"), sock], /ready on/);
const front = await start([bin("fronts.ts"), "terminal"], /front terminal ready/);
const wire = lineSocket(sock, { name: "board", timeoutMs: 5000, retryMs: 60_000 });
const c = boardClient("superpower", wire);
const call = (m: string, p: Record<string, unknown>) => wire.call(m, p);
const type = (line: string) => front.child.stdin!.write(`${line}\n`);
const out = () => front.said();
const PROOF = { notesUsed: ["04-topics/chart.md"], receipt: { checks: [{ command: "npm run check", passed: 4, failed: 0 }], faults: [{ name: "old lag", caught: true }], pictures: ["after.png"] } };
/** A task taken by a stand-in worker and reported done, so it waits for review. */
async function inReview(more: Record<string, unknown>): Promise<number> {
  const id = ((await call("task.create", { title: "Shop: a change", project: "shop", by: "manager", ...more })) as { id: number }).id;
  await call("task.claim", { id, worker: "tester", ms: 600_000 });
  await call("task.report", { id, agent: "tester", changed: "a", verified: "b", left: "c", ...PROOF });
  return id;
}

try {
  same("learn: the board and the terminal front start", [board.ready, front.ready], [true, true]);

  // ── the why chain: research and area set by the front; kept by sub-tasks ──
  type("Research why the chart lags on phones");
  const tasks = await until(() => c.tasks(), (l) => l.length > 0);
  const t1 = tasks[0] ? await c.task(tasks[0].id) : ({} as WireTask);
  same("learn: the front marks a research ask and files it under the project's area it names", [t1.research, t1.area, t1.why?.goal], [true, "chart", "Sell more shoes"]);
  const sub = (await c.create({ title: "Shop: measure the lag", parent: t1.id, by: "manager" }));
  const own = (await c.create({ title: "Shop: the callout side", parent: t1.id, area: "callouts", by: "manager" }));
  same("learn: a sub-task keeps its parent's area, research mark and why", [sub.area, sub.research, sub.why?.goal], ["chart", true, "Sell more shoes"]);
  same("learn: a sub-task naming its own area keeps that one", own.area, "callouts");

  // ── reviews ──
  const r1 = await inReview({});
  same("learn: a worker's pass is refused: done needs a reviewer's", await codeOf(c.approve(r1, "worker-2")), "not_allowed");
  same("learn: the task's own agent may not pass it either", await codeOf(c.approve(r1, "tester")), "not_allowed");
  await c.approve(r1, "lead");
  same("learn: the project's manager passes it to done", (await c.task(r1)).status, "done");
  const r2 = await inReview({ reviewBy: "user", ask: { words: "make the chart faster", by: "pat", at: 1, place: { front: "terminal", channel: "terminal", thread: "t99" } }, why: { goal: "Sell more shoes", project: "Shop", task: "Shop: a change" } });
  await c.approve(r2, "lead");
  same("learn: where the owner looks last, the manager's pass is not enough", [(await c.task(r2)).status, (await c.task(r2)).reviewStage], ["review", "user"]);
  await c.approve(r2, "owner");
  same("learn: the owner's pass makes it done", (await c.task(r2)).status, "done");
  await until(() => out(), (s) => /\[t99\][^\n]*is done and waits for review/.test(s));
  same("learn: the review card shows the report's proof: checks, planted faults, pictures, vault notes", [/Proof: npm run check \(4 passed, 0 failed\)/.test(out()), /Planted faults: old lag caught/.test(out()), /Pictures: after\.png/.test(out()), /Vault notes used: 04-topics\/chart\.md/.test(out())], [true, true, true, true]);

  // ── set up a project from one card ──
  type("as sam: set up project lab folder=/tmp");
  await until(() => out(), (s) => /only sam sees\) Only the owner sets up a project/.test(s));
  same("learn: only the owner sets up a project", /only sam sees\) Only the owner sets up a project/.test(out()), true);
  type(`set up project lab folder=${code} repo=acme/lab branch=dev dev=https://dev.example.org faults=yes pictures=yes routines="root cause@09:00" priority=1 share=30 areas=chart,feed`);
  await until(() => out(), (s) => /card s\.lab-1:/.test(s));
  const cardText = out().slice(out().indexOf("card s.lab-1:"));
  same("learn: the set-up card carries every engineering rule", [/Deploy: waits for the owner's go/, /Spending: off/, /Live data: read only/, /Going live: asks the owner first/, /Deleting: asks the owner first/].map((r) => r.test(cardText)), [true, true, true, true, true]);
  same("learn: and the folder, branch, dev site, proof needs, routines, priority and share", [/Branch: dev/, /Dev site: https:\/\/dev\.example\.org/, /planted faults caught, pictures of the result/, /Routines: root cause at 09:00/, /Priority: 1, share 30%/].map((r) => r.test(cardText)), [true, true, true, true, true]);
  type("as sam: press s.lab-1 1");
  await until(() => out(), (s) => /only sam sees\) Only the owner's press counts/.test(s));
  type("press s.lab-1 1");
  await until(() => out(), (s) => /Written to the install/.test(s));
  const lab = JSON.parse(readFileSync(file, "utf8")).projects?.lab ?? {};
  same("learn: the owner's Write it puts the setup in the install, every rule in place", [lab.rules?.deploy, lab.rules?.spend, lab.rules?.["touch-live-data"], lab.rules?.["go-live"], lab.rules?.delete], ["ask-first", "off", "off", "ask-first", "ask-first"]);
  same("learn: with what done and tested means there, its routines and its share", [lab.proof, lab.branch, lab.devSite, lab.routines, lab.priority, lab.share, lab.areas], [{ faults: true, pictures: true }, "dev", "https://dev.example.org", [{ name: "root cause", at: "09:00" }], 1, 30, ["chart", "feed"]]);

  // ── the root cause ──
  for (const words of ["the chart lags again", "the chart jumps on load", "the chart lost its axis"]) await c.reject(await inReview({ area: "chart" }), "owner", words);
  await c.reject(await inReview({ area: "feed" }), "owner", "the feed shows old coins");
  await c.reject(await inReview({ area: "callouts" }), "owner", "too strict, stop asking for pictures");
  const ran = spawnSync(process.execPath, [bin("learn.ts"), "root-cause"], { env, encoding: "utf8", timeout: 20_000 });
  const proposed = (await c.tasks()).filter((t) => t.title.includes("root cause in") || t.title.includes("owner's call"));
  const by = (area: string) => proposed.filter((t) => t.area === area);
  same("learn: three lessons in one area: a skill, for the manager, plan first", by("chart").map((t) => [t.title, t.planFirst, t.hold]), [["Shop: root cause in chart: a skill so it does not happen again", true, false]]);
  same("learn: one lesson: the strongest fix first, a guard", by("feed").map((t) => t.title), ["Shop: root cause in feed: a guard so it does not happen again"]);
  same("learn: a lesson asking to loosen is never a fix: it waits on hold for the owner's call", by("callouts").map((t) => [t.title, t.hold]), [["Shop: the owner's call: loosen something in callouts?", true]]);
  const desc = (await c.task(by("feed")[0]?.id ?? 0).catch(() => null))?.description ?? "";
  same("learn: each fix is to be proven by planting the old mistake, and may only tighten", [/planting the old mistake/.test(desc), /may only tighten/.test(desc), ran.status], [true, true, 0]);
  const again = spawnSync(process.execPath, [bin("learn.ts"), "root-cause"], { env, encoding: "utf8", timeout: 20_000 });
  same("learn: run again, nothing is proposed twice", [/nothing new to propose/.test(again.stdout), (await c.tasks()).length], [true, (await c.tasks()).length]);
} finally {
  await stop(front.child);
  await stop(board.child);
  rmSync(dir, { recursive: true, force: true });
}

console.log(failed ? `${failed} learn check(s) failed` : "all learn checks passed");
process.exit(failed ? 1 : 0);
