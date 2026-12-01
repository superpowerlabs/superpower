#!/usr/bin/env node
/**
 * ═══ THE TEAM IN THE DESKTOP APP'S OWN WINDOW, CHECKED ═══
 *
 * "In this app": the real back and the real fronts process with the app front (fronts/app.ts), a stand-in Claude Code
 * that asks the owner "Ready to put it live?" with Go / Not yet and finishes once answered, and the onboarding core
 * started as the desktop app starts it (`superpower onboard --serve`): its chat calls and its chat events, JSON lines.
 * It proves:
 *   - the picker's list: six chat apps in order, and "In this app" connected at once;
 *   - the team's first message in the window: "Hi Pat, I'm Max, your manager…" with the 3 suggested asks as buttons;
 *   - an ask typed in the window becomes a task, one ask one thread: its start line and its Go card in the ask's thread;
 *   - every new line is pushed to the window as it happens;
 *   - Go pressed: the card closes with the answer, the task carries on and its review card comes back in the thread;
 *   - a press on no card, on a choice the card has not, or on a card already answered is refused, and nothing is done;
 *   - the conversation outlives a restart of the fronts, ids never reused; the socket file is the owner's only.
 *
 *   node proof/checks/app-front.ts
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { AppChatLine } from "../../core/index.ts";

let failed = 0;
function same(name: string, got: unknown, want: unknown): void {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed += 1;
  console.log(ok ? `ok    ${name}` : `FAIL  ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(read: () => T | Promise<T>, ok: (v: T) => boolean, ms = 20_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) { const v = await read(); if (ok(v) || Date.now() > end) return v; await wait(150); }
}

// ── a home of its own: the install, a stand-in Claude Code, the onboarding state ──
const dir = mkdtempSync(join(tmpdir(), "superpower-app-front-"));
const data = join(dir, "data"), file = join(dir, "install.json"), sock = join(dir, "b.sock"), runs = join(dir, "runs.json");
for (const f of [join(dir, "projects", "shop"), data]) mkdirSync(f, { recursive: true });
/** The stand-in: a task's first run asks the owner Go / Not yet; once answered, it is done and checked. */
const standIn = join(dir, "stand-in-claude.mjs");
writeFileSync(standIn, `
import { existsSync, readFileSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2), prompt = args[args.indexOf("-p") + 1] ?? "";
// start checks the sign-in first: the stand-in is signed in, as Claude Code's own status says it
if (args[0] === "auth" && args[1] === "status") { process.stdout.write(JSON.stringify({ loggedIn: true, subscriptionType: "max" })); process.exit(0); }
const title = (prompt.match(/^Task \\S+: (.*)$/m) ?? [])[1] ?? "";
const seen = existsSync(${JSON.stringify(runs)}) ? JSON.parse(readFileSync(${JSON.stringify(runs)}, "utf8")) : {};
seen[title] = (seen[title] ?? 0) + 1;
writeFileSync(${JSON.stringify(runs)}, JSON.stringify(seen));
const say = (m) => process.stdout.write(JSON.stringify({ session_id: "s1", ...m }) + "\\n");
const end = (o) => { say({ type: "assistant", message: { content: [{ type: "text", text: "OUTCOME " + JSON.stringify(o) }] } }); say({ type: "result", result: "", total_cost_usd: 0.01, usage: { input_tokens: 1 } }); process.exit(0); };
say({ type: "system", subtype: "init" });
if (seen[title] === 1 && /gift/i.test(title)) end({ kind: "ask", to: "gm", about: "putting gift cards live", known: "built and checked", question: "Ready to put gift cards live?", options: ["Go", "Not yet"], default: "wait" });
end({ kind: "done", changed: "gift cards at the checkout", verified: "the stand-in's own check", left: "nothing", notesUsed: [], receipt: { checks: [{ command: "stand-in", passed: 1, failed: 0 }], faults: [] } });
`);
writeFileSync(file, JSON.stringify({
  version: 2, owner: "pat", github: { owner: "acme" },
  people: { pat: { name: "Pat", level: "owner", ids: { app: "pat" } } },
  paths: { projects: join(dir, "projects"), work: join(dir, "work"), data, secrets: join(dir, "secrets") },
  projects: { shop: { name: "Shop", goal: "An online shop for handmade candles", manager: "manager", board: "superpower", folders: { code: join(dir, "projects", "shop") }, places: [{ front: "app", channel: "app" }], reviewBy: "owner", routines: [] } },
  front: { secretFile: join(dir, "secrets", "front"), slackKeysFile: join(dir, "secrets", "slack.env") },
  accounts: [{ name: "stand-in", engine: "claude-code", home: join(dir, "claude"), command: [process.execPath, standIn] }],
  caps: { agentsAtOnce: 1 },
  board: { name: "superpower", folder: join(data, "board"), socket: sock },
  workers: { quietMinutes: 0.2, runHours: 0.05, restartsOnHang: 0 },
}));
/** What finish leaves for the front: the welcome to post (config/onboarding.ts, next to the install file). */
writeFileSync(join(dir, "onboarding.json"), JSON.stringify({ welcome: { name: "Pat", oneLine: "An online shop for handmade candles", project: "shop", manager: "Max" } }));
const env = { ...process.env, SUPERPOWER_INSTALL: file, HOME: dir, SUPERPOWER_PROBLEMS_EVERY_MS: "600000" };
Object.assign(process.env, env);

// ── the onboarding core, started as the desktop app starts it: JSON in, JSON out ──
const superpower = join(import.meta.dirname, "..", "..", "bin", "superpower");
const app = spawn(process.execPath, [superpower, "onboard", "--serve"], { env, stdio: ["pipe", "pipe", "pipe"] });
const replies = new Map<number, { ok: boolean; result?: any; error?: string }>();
const pushed: AppChatLine[] = [];
createInterface({ input: app.stdout! }).on("line", (l) => { try { const m = JSON.parse(l); if (m.event === "chat") pushed.push(m.entry); else if (typeof m.id === "number") replies.set(m.id, m); } catch { /* not JSON */ } });
let n = 0;
async function call(name: string, args?: Record<string, unknown>): Promise<any> {
  const id = ++n;
  app.stdin!.write(`${JSON.stringify({ id, call: name, ...(args ? { args } : {}) })}\n`);
  const r = await until(() => replies.get(id), (x) => !!x, 30_000);
  if (!r) throw new Error(`no reply to ${name}`);
  if (!r.ok) throw new Error(r.error);
  return r.result;
}
process.on("exit", () => { try { app.kill("SIGTERM"); } catch { /* gone */ } });

// ── 1. the picker's list ──
const chats0 = (await call("status")).chats as { id: string; state: string }[];
same("app-front picker: six chat apps, in order; In this app can be added now, as Slack, Discord and Telegram", chats0.map((c) => `${c.id}:${c.state}`), ["slack:ready", "discord:ready", "telegram:ready", "whatsapp:soon", "wechat:soon", "app:ready"]);
same("app-front picker: In this app is connected at once, with nothing to open", await call("connectChat", { platform: "app" }), {});
same("app-front picker: ...and the picker shows it connected, in this window", ((await call("status")).chats as { id: string }[]).find((c) => c.id === "app"), { id: "app", name: "In this app", state: "connected", where: "this window" });
same("app-front picker: a chat app not wired here is refused in words", /isn't ready yet/.test(String(await call("connectChat", { platform: "whatsapp" }).catch((e: Error) => e.message))), true);

// ── 2. live: the back, the fronts with the app front, the window's calls ──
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
const stopChild = (c: ChildProcess) => new Promise<void>((res) => { if (c.exitCode !== null) return res(); c.on("exit", () => res()); c.kill("SIGTERM"); });
const bin = (f: string) => new URL(`../../bin/${f}`, import.meta.url).pathname;
const back = await start([bin("back.ts")], /back ready/);
let fronts = await start([bin("fronts.ts")], /fronts ready/);
const history = (): Promise<AppChatLine[]> => call("chatHistory");
const refused = async (f: () => Promise<unknown>) => { try { await f(); return "taken"; } catch (e) { return (e as Error).message; } };
try {
  same("app-front live: the back and the fronts start, the app front among them", [back.ready, fronts.ready, /fronts ready: app/.test(fronts.said())], [true, true, true]);
  const sockFile = join(data, "app-chat.sock");
  const mode = await until(() => existsSync(sockFile) ? (statSync(sockFile).mode & 0o777).toString(8) : "missing", (m) => m !== "missing", 5_000);
  same("app-front live: the window's socket file is the owner's only from the moment it is made (no network port)", mode, "600");

  // the first message
  const hello = await until(history, (h) => h.some((e) => e.kind === "team" && /I'm Max, your manager/.test(e.text)));
  const w = hello.find((e) => e.kind === "team" && /I'm Max, your manager/.test(e.text));
  same("app-front FIRST MESSAGE: \"Hi Pat, I'm Max, your manager…\" at the top of the window, with the 3 suggested asks as buttons", [w?.kind === "team" && /^Hi Pat, I'm Max, your manager/.test(w.text), w?.kind === "team" ? w.card?.choices : null, w?.kind === "team" ? w.thread ?? null : "x"],
    [true, ["Look over the code, list 5 fixes", "Add tests for the main parts", "Plan the next week of work"], null]);
  // the window was already following before the team came up and posted it, so only a replay brings it (seen in the
  // clean-user run, 30 Nov: the welcome was kept but never reached the window)
  same("app-front FIRST MESSAGE: it reaches a window that was waiting before the team started (the conversation so far comes first)", !!(await until(() => pushed.find((e) => e.id === w?.id), (x) => !!x, 10_000)), true);
  same("app-front live: the kept conversation is the owner's only", (statSync(join(data, "app-chat.jsonl")).mode & 0o777).toString(8), "600");

  // an ask typed in the window
  await call("chatSend", { text: "Add a gift-card option to the checkout" });
  const asked = (await until(history, (h) => h.some((e) => e.kind === "person"))).find((e) => e.kind === "person")!;
  same("app-front ASK: each line comes with its time in words, in the install's time zone", /^\d{1,2}:\d{2} (AM|PM) \S+$/.test(asked.when ?? ""), true);
  same("app-front ASK: the words typed are in the window, as the person's own line", [asked.text, asked.thread ?? null], ["Add a gift-card option to the checkout", null]);
  const goCard = await until(async () => (await history()).find((e) => e.kind === "team" && e.thread === asked.id && e.card?.choices.includes("Go")), (x) => !!x, 60_000);
  const inThread = (await history()).filter((e) => "thread" in e && e.thread === asked.id);
  const now = await history();
  same("app-front ASK: ONE ASK, ONE THREAD: the team's lines on it are in the ask's own thread, and its question is a card: Go / Not yet",
    [inThread.length >= 2, goCard?.kind === "team" ? goCard.card?.choices : null, goCard?.kind === "team" && /gift cards live/.test(goCard.text)], [true, ["Go", "Not yet"], true]);
  same("app-front PUSH: every new line reached the window as it happened, the same as the kept conversation", pushed.map((e) => e.id).every((id) => now.some((e) => e.id === id)) && pushed.some((e) => e.id === asked.id) && pushed.some((e) => e.id === goCard?.id), true);

  // refusals
  same("app-front PRESS: a card that is not there is refused", /there is no card/.test(String(await refused(() => call("chatPress", { card: "nope", choice: 0 })))), true);
  same("app-front PRESS: a choice the card has not is refused", /has no choice 5/.test(String(await refused(() => call("chatPress", { card: goCard!.id, choice: 4 })))), true);

  // Go
  await call("chatPress", { card: goCard!.id, choice: 0 });
  const closed = await until(async () => (await history()).find((e) => e.kind === "closed" && e.card === goCard!.id), (x) => !!x);
  same("app-front GO: the card closes with the answer", [!!closed, closed?.kind === "closed" && /Go/.test(closed.text)], [true, true]);
  same("app-front GO: a second press on it is refused", /already answered/.test(String(await refused(() => call("chatPress", { card: goCard!.id, choice: 1 })))), true);
  const review = await until(async () => (await history()).find((e) => e.kind === "team" && e.thread === asked.id && e.card?.choices.includes("Accept")), (x) => !!x, 60_000);
  same("app-front GO: the task carries on, and its work comes back for review in the same thread: Accept / Send back", review?.kind === "team" ? review.card?.choices : null, ["Accept", "Send back"]);

  // a restart of the fronts
  const before = await history();
  await stopChild(fronts.child);
  same("app-front RESTART: with the team's fronts stopped, sending says the team isn't running, in words", /isn't running/.test(String(await refused(() => call("chatSend", { text: "hello?" })))), true);
  fronts = await start([bin("fronts.ts")], /fronts ready/);
  same("app-front RESTART: the conversation is all still there", (await history()).slice(0, before.length).map((e) => e.id), before.map((e) => e.id));
  await call("chatSend", { text: "And a thank-you note in every parcel" });
  const later = await until(history, (h) => h.length > before.length + 1);
  const ids = later.map((e) => e.id);
  same("app-front RESTART: new lines get new ids, never one used before", new Set(ids).size, ids.length);
} finally {
  app.kill("SIGTERM");
  await stopChild(fronts.child);
  await stopChild(back.child);
}
console.log(failed ? `\n${failed} FAILED` : "\nall passed");
process.exit(failed ? 1 : 0);
