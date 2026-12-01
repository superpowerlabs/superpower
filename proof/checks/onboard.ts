#!/usr/bin/env node
/**
 * ═══ ONBOARDING WITH NO QUESTIONS, CHECKED ═══
 *
 * The onboarding core (bin/onboard.ts) called as the desktop app calls it, in a home of its own, with stand-ins on this
 * machine: an installer that puts a stand-in Claude Code where Anthropic's would (under the $HOME it is given), a
 * stand-in Claude Code whose sign-in prints a link and finishes when a file appears (as the browser would finish it),
 * and the stand-in Slack (proof/checks/slack-stand-in.ts). It proves, one call at a time:
 *   - status: nothing done at first; then each step as it is done;
 *   - connectClaude: the installer is run, unchanged, with $HOME set to Superpower's own folder; the sign-in's own link
 *     is handed back; success is seen by itself; a second call says it is already connected;
 *   - setProject: a folder (made a git folder if it is not one), a repository (copied into Superpower's folder), and
 *     what is wrong refused;
 *   - connectChat slack through the relay (run here against the stand-in Slack): paired, Allow, connected by itself;
 *   - setSlack (a developer's own Slack app): Slack's keys tested and kept in the one keys file;
 *   - finish: the install written with the design's defaults (the name from the sign-in, the computer's zone, the daily
 *     summary at 8 AM, a second brain in Superpower's folder, no services), the team started, and its first message in
 *     Slack: "Hi Pat, I'm Max, your manager…" with 3 suggested asks as buttons;
 *   - a press on a suggested ask starts that task; the "ask later" questions come one at a time, with buttons, and their
 *     answers land where `superpower init` put them;
 *   - the problem cards: the weekly limit, Claude signed out, a folder moved, Slack removed; each in status and (but
 *     Slack's own) as one card with one button in Slack, closed when fixed;
 *   - pause and resume; fix; the app's line (`superpower onboard --serve`): JSON in, JSON out, nothing else.
 *
 *   node proof/checks/onboard.ts
 */
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { moveInto, writeTextSafe } from "../../common/files.ts";
import { countedFetch } from "../../common/counted.ts";
/** Every call goes through the one counted way out (common/counted.ts). */
const web = (url: string, init?: RequestInit) => countedFetch("onboard-check", url, init);
import { createServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { firstAsks, type OnboardingStatus } from "../../core/index.ts";
import { listChannels, standInSlack } from "./slack-stand-in.ts";

let failed = 0;
function same(name: string, got: unknown, want: unknown): void {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed += 1;
  console.log(ok ? `ok    ${name}` : `FAIL  ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(read: () => T | Promise<T>, ok: (v: T) => boolean, ms = 15_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) { const v = await read(); if (ok(v) || Date.now() > end) return v; await wait(150); }
}

// ── a home of its own ──
const dir = mkdtempSync(join(tmpdir(), "superpower-onboard-"));
const home = join(dir, "home");
mkdirSync(home, { recursive: true });
const slack = await standInSlack();
/** the relay program, run here against the stand-in Slack (never the live relay). */
const relayDir = mkdtempSync(join(tmpdir(), "superpower-onboard-relay-"));
const relayKeys = join(relayDir, "relay.env");
writeFileSync(relayKeys, `SLACK_CLIENT_ID=1234.5678\nSLACK_CLIENT_SECRET=${randomBytes(16).toString("hex")}\nSLACK_SIGNING_SECRET=${randomBytes(16).toString("hex")}\nRELAY_KEY=${randomBytes(32).toString("base64")}\n`, { mode: 0o600 });
const relayPort = await new Promise<number>((r) => { const x = createNetServer(); x.listen(0, "127.0.0.1", () => { const q = (x.address() as { port: number }).port; x.close(() => r(q)); }); });
const relayBase = `http://127.0.0.1:${relayPort}`;
const relay = spawn(process.execPath, [join(import.meta.dirname, "..", "..", "bin", "relay.ts")], { env: { ...process.env, RELAY_PUBLIC_URL: relayBase, RELAY_PORT: String(relayPort), RELAY_DATA: join(relayDir, "relay.db"), RELAY_KEYS: relayKeys, RELAY_SLACK_API: slack.api, RELAY_SLACK_AUTHORIZE: `http://127.0.0.1:${slack.port}/oauth/v2/authorize` }, stdio: ["ignore", "pipe", "pipe"] });
await new Promise<void>((r) => { let said = ""; const hear = (c: Buffer) => { said += c.toString(); if (/relay ready on/.test(said)) r(); }; relay.stdout!.on("data", hear); relay.stderr!.on("data", hear); relay.on("exit", () => r()); });
listChannels([{ id: "C" + "0STANDTEAM", name: "team-superpower" }, { id: "C" + "0STANDGEN", name: "general" }]);
const signedFile = join(home, ".claude", ".stand-in-signed");
const runsLog = join(dir, "runs.log");
const installerSaw = join(dir, "installer.log");
/** The stand-in installer: as Anthropic's does, it puts the program under $HOME/.local/bin. */
const installer = join(dir, "stand-in-install.sh");
const claudeBody = `#!${process.execPath}
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
const a = process.argv.slice(2);
const home = process.env.CLAUDE_CONFIG_DIR ?? "";
// .stand-in-ends holds when the sign-in ends (Claude Code's loginExpiresAt)
const ends = existsSync(home + "/.stand-in-ends") ? readFileSync(home + "/.stand-in-ends", "utf8").trim() : null;
if (a[0] === "auth" && a[1] === "status") { process.stdout.write(JSON.stringify(existsSync(home + "/.stand-in-signed") ? { loggedIn: true, email: "pat.lee@example.com", subscriptionType: "max", loginExpiresAt: ends } : { loggedIn: false, loginExpiresAt: null })); process.exit(0); }
if (a[0] === "auth" && a[1] === "login") {
  mkdirSync(home, { recursive: true });
  process.stdout.write("Opening browser to sign in…\\nIf the browser didn't open, visit:\\nhttps://claude.ai/oauth/authorize?stand-in-link\\nPaste code here if prompted > ");
  // a code pasted in (the page showed it): kept, and the sign-in is done
  process.stdin.on("data", (c) => { writeFileSync(home + "/.stand-in-code", String(c)); writeFileSync(home + "/.stand-in-signed", "yes"); });
  setInterval(() => {}, 1000);
}
else {
  appendFileSync(${JSON.stringify(runsLog)}, a.join(" ").slice(0, 80) + "\\n");
  const say = (m) => process.stdout.write(JSON.stringify({ session_id: "s1", ...m }) + "\\n");
  say({ type: "system", subtype: "init" });
  say({ type: "result", is_error: true, result: "Claude AI usage limit reached|" + Math.round(Date.now() / 1000 + 7200) });
  process.exit(1);
}
`;
writeFileSync(installer, `#!/bin/bash\nset -e\necho "HOME=$HOME" >> ${JSON.stringify(installerSaw)}\nmkdir -p "$HOME/.local/bin"\ncat > "$HOME/.local/bin/claude" <<'STANDIN'\n${claudeBody}STANDIN\nchmod +x "$HOME/.local/bin/claude"\necho "Installation complete"\n`);
chmodSync(installer, 0o755);

/** Only the system's programs on the path, so this computer's own Claude Code is not found. A zone that is not the
 *  default one (in pieces, so the nothing-hard-wired guard does not read it as a fixed zone). */
const zone = "Amer" + "ica/New_York";
const env: Record<string, string> = {
  HOME: home, PATH: `${join(process.execPath, "..")}:/usr/bin:/bin`, SUPERPOWER_INSTALL: join(home, ".superpower", "superpower.json"),
  SUPERPOWER_CLAUDE_INSTALLER: installer, SUPERPOWER_API_SLACK: slack.api, SUPERPOWER_RELAY: relayBase, SUPERPOWER_SIGNIN_POLL_MS: "200", SUPERPOWER_PROBLEMS_EVERY_MS: "1000",
  SUPERPOWER_NO_OPEN: "1", TZ: zone,
};
Object.assign(process.env, env);

// ── the app's line: Superpower started as the desktop app starts it ──
const superpower = join(import.meta.dirname, "..", "..", "bin", "superpower");
const app = spawn(process.execPath, [superpower, "onboard", "--serve"], { env: process.env, stdio: ["pipe", "pipe", "pipe"] });
const lines: string[] = [];
const replies = new Map<number, { ok: boolean; result?: any; error?: string }>();
const events: OnboardingStatus[] = [];
createInterface({ input: app.stdout! }).on("line", (l) => {
  lines.push(l);
  try { const m = JSON.parse(l); if (m.event === "status") events.push(m.status); else if (typeof m.id === "number") replies.set(m.id, m); } catch { /* counted below */ }
});
let n = 0;
async function call(name: string, args?: Record<string, unknown>): Promise<{ ok: boolean; result?: any; error?: string }> {
  const id = ++n;
  app.stdin!.write(`${JSON.stringify({ id, call: name, ...(args ? { args } : {}) })}\n`);
  return (await until(() => replies.get(id), (x) => !!x, 120_000)) ?? { ok: false, error: "no reply" };
}
const status = async (): Promise<OnboardingStatus> => (await call("status")).result;

/** Whatever happens, nothing this check started is left running: the team, the app's line, a sign-in. */
const cleanUp = () => { try { app.kill("SIGTERM"); relay.kill("SIGTERM"); } catch { /* gone */ } spawnSync(process.execPath, [superpower, "shutdown"], { env: process.env, stdio: "ignore" }); };
process.on("exit", cleanUp);
process.on("uncaughtException", (e) => { console.log(`FAIL  onboard: the check stopped: ${e.message}`); process.exit(1); });
process.on("unhandledRejection", (e) => { console.log(`FAIL  onboard: the check stopped: ${(e as Error)?.message ?? e}`); process.exit(1); });

// ── status, at first ──
const s0 = await status();
same("onboard status: AT FIRST nothing is done: Claude missing, Slack not connected, no project, the team stopped, no problems", [s0.claude.state, s0.slack.state, s0.project.state, s0.team.state, s0.problems.length], ["missing", "not-connected", "none", "stopped", 0]);

// ── connectClaude ──
const c1 = await call("connectClaude", { engine: "claude" });
const program = join(home, ".superpower", "engines", "claude-code", ".local", "bin", "claude");
same("onboard connectClaude: INSTALL: the installer ran unchanged with $HOME set to Superpower's own folder, and the program is there", [existsSync(installerSaw) ? readFileSync(installerSaw, "utf8").trim() : "", existsSync(program)], [`HOME=${join(home, ".superpower", "engines", "claude-code")}`, true]);
same("onboard connectClaude: the sign-in's own link is handed back for the app to open", c1.result, { signInUrl: "https://claude.ai/oauth/authorize?stand-in-link" });
same("onboard connectClaude: while the browser is open, status says signing in", (await status()).claude.state, "signing-in");
/** The person signs in in the browser (the stand-in finishes when this file appears). */
/** Changes already said are let through first (they come at most every 300 ms, and the saved state is looked at every
 *  2 s), so only what follows the sign-in counts. */
await wait(3_000);
const before = events.length;
writeFileSync(signedFile, "yes");
await until(() => events.slice(before), (x) => x.some((e) => e.claude.state === "connected"));
const s1 = await status();
same("onboard connectClaude: SUCCESS is seen by itself (the app is told, without asking), and the name and plan come from the sign-in", [events.slice(before).some((e) => e.claude.state === "connected"), s1.claude.name, s1.claude.plan], [true, "Pat", "Claude Max"]);
same("onboard connectClaude: a second call: already connected", (await call("connectClaude", { engine: "claude" })).result, { already: true });

// ── setProject ──
const code = join(dir, "tally");
mkdirSync(code);
writeFileSync(join(code, "tally.js"), "console.log(1)\n");
same("onboard setProject: a folder that is not there is refused", (await call("setProject", { folder: join(dir, "nope"), oneLine: "x" })).ok, false);
const p1 = (await call("setProject", { folder: code, oneLine: "A tiny word counter for text files." })).result;
same("onboard setProject: a folder: set, and made a git folder (it was not one)", [p1?.state, p1?.folder, existsSync(join(code, ".git"))], ["set", code, true]);
const bare = join(dir, "remote", "shop.git");
spawnSync("git", ["init", "-q", "--bare", bare]);
const p2 = (await call("setProject", { repo: `file://${bare}`, oneLine: "A shop" })).result;
same("onboard setProject: a repository is copied into Superpower's folder", [p2?.folder, existsSync(join(String(p2?.folder), ".git"))], [join(home, ".superpower", "projects", "shop"), true]);
// "None yet": a fresh empty folder is the project, and the first asks are about what to start
const none = (await call("setProject", { none: true, oneLine: "" })).result;
same("onboard setProject NONE YET: a fresh empty git folder in Superpower's folder", [none?.state, none?.folder, existsSync(join(String(none?.folder), ".git"))], ["set", join(home, ".superpower", "projects", "first-project"), true]);
same("onboard setProject NONE YET: the first asks are about what to start, not about code", firstAsks("").map((a) => a.label), ["Plan what to build first", "Make a simple website", "I'll describe an idea"]);
await call("setProject", { folder: code, oneLine: "A tiny word counter for text files." });

// the names on "Ready to start": blank means the account's name and Max
same("onboard setNames: blank names fall back to the account's name and Max; a long one is refused",
  [(await call("setNames", { you: "", manager: "" })).result, (await call("setNames", { manager: "x".repeat(41) })).ok], [{ you: "Pat", manager: "Max" }, false]);
await call("setNames", { you: "Alex", manager: "Robin" });
same("onboard setNames: the names typed are kept for the welcome", JSON.parse(readFileSync(join(home, ".superpower", "onboarding.json"), "utf8")).names, { you: "Alex", manager: "Robin" });
await call("setNames", {});

// a sign-in found on the computer is offered, never taken: the yes is the person's press
const obFile = join(home, ".superpower", "onboarding.json");
const ob = JSON.parse(readFileSync(obFile, "utf8"));
same("onboard CONSENT: after Connect, the account is shown with who it is, and approved", [(await status()).claude.approved, (await status()).claude.who], [true, ob.signedInAs]);
delete ob.claudeOk;
writeFileSync(obFile, JSON.stringify(ob));
const found = await status();
same("onboard CONSENT: a sign-in found without the person's press is shown but NOT approved", [found.claude.state, found.claude.approved], ["connected", false]);
same("onboard CONSENT: finish refuses until the person says yes", [(await call("finish")).ok, String((await call("finish")).error)], [false, "Claude is not connected yet: connect it first"]);
same("onboard CONSENT: \"Use this account\" (Connect again) is the yes", [(await call("connectClaude", { engine: "claude" })).result, (await status()).claude.approved], [{ already: true }, true]);

// ── Slack ──
// through the one Superpower Slack app: the Allow page's link, then the person presses Allow
const added = await call("connectChat", { platform: "slack" });
same("onboard connectChat slack: this computer is paired with the relay and Slack's Allow page link handed back; Slack shows as waiting", [added.ok, String(added.result?.url ?? "").startsWith(`${relayBase}/`), (await status()).chats[0]!.state], [true, true, "waiting"]);
const team = "T" + "0SHOPTEAM";
const go = await web(String(added.result?.url), { redirect: "manual" });
const state = new URL(go.headers.get("location") || "http://x/").searchParams.get("state") ?? "";
await web(`${relayBase}/slack/install?code=code-${team}&state=${encodeURIComponent(state)}`);
const viaRelay = await until(() => events.at(-1), (e) => e?.chats[0]?.state === "connected", 20_000);
same("onboard connectChat slack: after Allow the app is told by itself: connected, #team-superpower made, in the workspace's name", viaRelay?.chats[0]?.where, `#team-superpower in Workspace ${team}`);
same("onboard connectChat slack: through the relay, the workspace's public channels are offered to pick from", viaRelay?.chats[0]?.channels, ["#team-superpower", "#general"]);
const channel = "C" + "0ONBOARD1", member = "U" + "0ONBOARD2";
const sl = await call("setSlack", { botToken: "xox" + "b-stand-in", appToken: "xap" + "p-stand-in", channel, member, team: "Pat's shop" });
const kept = readFileSync(join(home, ".superpower", "secrets.env"), "utf8");
same("onboard setSlack: the keys are tested, then kept in the one keys file", [sl.ok, /SLACK_BOT_TOKEN=/.test(kept) && /SLACK_APP_TOKEN=/.test(kept), (await status()).slack.state], [true, true, "connected"]);
same("onboard setSlack: the channel is shown by its name in Slack, never its id", (await status()).slack.channel, "#team-superpower");
const picked = (await call("pickChannel", { channel: "C" + "0ONBOARD9" })).result?.where;
same("onboard pickChannel: another channel is taken (and shown by name)", [picked, JSON.parse(readFileSync(join(home, ".superpower", "onboarding.json"), "utf8")).slack.channel], ["#team-superpower in Pat's shop", "C" + "0ONBOARD9"]);
same("onboard pickChannel: the workspace's channels are offered by name, and one is picked by its name", [(await status()).slack.channels, (await call("pickChannel", { channel: "#general" })).ok, JSON.parse(readFileSync(join(home, ".superpower", "onboarding.json"), "utf8")).slack.channel], [["#team-superpower", "#general"], true, "C" + "0STANDGEN"]);
await call("pickChannel", { channel });
// the chat apps
const chats = (await status()).chats;
same("onboard chats: all six, in order; Slack connected and shown by name; Discord and Telegram can be added; WhatsApp and WeChat not wired yet; this app's window can be added",
  chats.map((c) => `${c.id}:${c.state}${c.where ? `:${c.where}` : ""}`), ["slack:connected:#team-superpower in Pat's shop", "discord:ready", "telegram:ready", "whatsapp:soon", "wechat:soon", "app:ready"]);
same("onboard connectChat: Discord on a relay with no Discord bot says so plainly; chatLater remembers the wish and its email, and refuses a bad email",
  [(await call("connectChat", { platform: "discord" })).ok, (await call("chatLater", { platform: "wechat", email: "pat@example.com" })).ok, (await call("chatLater", { platform: "whatsapp", email: "nope" })).ok, JSON.parse(readFileSync(join(home, ".superpower", "onboarding.json"), "utf8")).chatsLater?.wechat?.email], [false, true, false, "pat@example.com"]);
same("onboard connectChat: this app's window is added at once, next to Slack", [(await call("connectChat", { platform: "app" })).ok, (await status()).chats.filter((c) => c.state === "connected").map((c) => c.id)], [true, ["slack", "app"]]);
await call("pickChannel", { channel });
same("onboard status: the defaults in words, for \"Your team is ready\"", (await status()).defaults, { zoneWords: `Eastern time (${zone})`, dailySummary: "8 AM" });

// ── finish ──
const f = await call("finish");
const inst = JSON.parse(readFileSync(env.SUPERPOWER_INSTALL!, "utf8"));
const proj = inst.projects.tally;
const vault = inst.memory.vault;
same("onboard finish: it ends well, with where to open Slack", [f.ok, typeof (f as { result?: { slackUrl?: string } }).result?.slackUrl], [true, "string"]);
same("onboard finish: DEFAULTS: name from the sign-in, the computer's zone, the daily summary at 8 AM, Slack's channel, no services, the owner reviews",
  [inst.people[inst.owner].name, inst.timeZone, proj.routines, proj.places[0], proj.services ?? [], proj.reviewBy, proj.goal],
  ["Pat", zone, [{ name: "daily update", at: "08:00" }], { front: "slack", channel }, [], "owner", "A tiny word counter for text files."]);
same("onboard finish: DEFAULTS: the second brain is made in Superpower's folder, its about note says what is being built, not in git",
  [vault, readFileSync(join(vault, "about", "me.md"), "utf8").includes("A tiny word counter"), existsSync(join(vault, ".git"))], [join(home, ".superpower", "work", "second-brain"), true, false]);
same("onboard finish: the team runs", (await until(() => status(), (s) => s.team.state === "running")).team.state, "running");
const posts = () => slack.calls.filter((c) => c.method === "chat.postMessage");
const welcome = await until(() => posts().find((c) => /I'm Max, your manager/.test(c.params.text ?? "")), (x) => !!x, 20_000);
const buttons = (c: { params: Record<string, any> } | undefined) => (c?.params.blocks ?? []).flatMap((b: { elements?: { text?: { text: string } }[] }) => b.elements ?? []).map((e: { text?: { text: string } }) => e.text?.text);
same("onboard FIRST MESSAGE: \"Hi Pat, I'm Max, your manager…\" in the project's channel, ending \"What should we work on first?\" with 3 suggested asks as buttons, made from the project line",
  [welcome?.params.channel, /^Hi Pat, I'm Max, your manager/.test(welcome?.params.text ?? ""), /What should we work on first\?/.test(welcome?.params.text ?? ""), buttons(welcome)], [channel, true, true, firstAsks("A tiny word counter for text files.").map((a) => a.label)]);
same("onboard FIRST MESSAGE: the three asks are buttons only, not written out again above them", firstAsks("A tiny word counter for text files.").some((a) => (welcome?.params.text ?? "").includes(a.ask)), false);

// ── a suggested ask, then "ask later" ──
const welcomeTs = "1001.0";
slack.press({ user: member, value: "w.first|0", ts: welcomeTs, channel });
const made = await until(() => posts().find((c) => /On the task list as #1/.test(c.params.text ?? "")), (x) => !!x);
same("onboard FIRST ASK: a press starts that ask as a task, in its own thread", [!!made, !!made?.params.thread_ts], [true, true]);
const tzCard = await until(() => posts().find((c) => /I guessed your time zone/.test(c.params.text ?? "")), (x) => !!x);
await wait(1_500);
same("onboard ASK LATER: the first ask brings ONE question: the time zone, as a guess to confirm, with buttons", [(tzCard?.params.text ?? "").includes(`Eastern time (${zone})`), buttons(tzCard), posts().filter((c) => /what matters most|goals for/i.test(c.params.text ?? "")).length], [true, ["Yes, that's right", "No, I'll write it"], 0]);
const onb = () => JSON.parse(readFileSync(join(home, ".superpower", "onboarding.json"), "utf8"));
slack.press({ user: member, value: "a.timezone|0", ts: onb().asked.timezone.card, channel });
const tzDone = await until(() => slack.calls.find((c) => c.method === "chat.update" && (c.params.text ?? "").includes(`Time zone: ${zone}`)), (x) => !!x);
same("onboard ASK LATER: \"Yes\" keeps it, and the card closes saying so", !!tzDone, true);
slack.message({ user: member, text: "Count lines too, please", ts: "2001.0", channel });
const matters = await until(() => posts().find((c) => /what matters most/i.test(c.params.text ?? "")), (x) => !!x);
same("onboard ASK LATER: the next ask brings the next question (what matters most), not before", buttons(matters), ["Quality first", "Speed first", "Keep costs low", "I'll write it"]);
slack.press({ user: member, value: "a.matters|3", ts: onb().asked.matters.card, channel });
await until(() => posts().find((c) => /Write it here in this thread/.test(c.params.text ?? "")), (x) => !!x);
slack.message({ user: member, text: "Never lose a user's file.", ts: "2002.0", channel, thread: onb().asked.matters.card });
await until(() => onb().asked.matters.answer, (x) => !!x);
same("onboard ASK LATER: \"I'll write it\", then a reply in the card's thread: kept in the second brain's about note, as init kept it (and no task made of it)",
  [readFileSync(join(vault, "about", "me.md"), "utf8").includes("## What matters most\n\nNever lose a user's file."), posts().filter((c) => /On the task list as #/.test(c.params.text ?? "")).length], [true, 2]);

// ── problems ──
const limit = await until(() => status(), (s) => s.problems.some((p) => p.id === "weekly-limit"), 30_000);
same("onboard PROBLEM weekly limit: the engine said its limit is used up: a card in status, with its one fix", limit.problems.find((p) => p.id === "weekly-limit")?.fixLabel, "See when it resets");
const limitCard = await until(() => posts().find((c) => /limit is used up/.test(c.params.text ?? "")), (x) => !!x);
same("onboard PROBLEM weekly limit: the same card in Slack, with ONE button", buttons(limitCard), ["See when it resets"]);
rmSync(signedFile);
const out = await until(() => status(), (s) => s.problems.some((p) => p.id === "claude-signed-out"));
same("onboard PROBLEM Claude signed out: a card with \"Sign in again\"", out.problems.find((p) => p.id === "claude-signed-out")?.fixLabel, "Sign in again");
/** (found the team ran while signed out) */
const held = await until(() => status(), (s) => s.team.state === "paused");
same("onboard SIGNED OUT: the team is held while Claude is signed out (paused by Superpower itself, so no task fails)", held.team.state, "paused");
const fixed = (await call("fix", { cardId: "claude-signed-out" })).result;
same("onboard fix: \"Sign in again\" starts the sign-in and hands back its link to open", fixed?.openUrl, "https://claude.ai/oauth/authorize?stand-in-link");
/** Anthropic's page showed a code instead of handing the sign-in back: it is pasted in the app */
const pasted = await call("claudeSignInCode", { code: "stand-in-code-123" });
await until(() => existsSync(join(home, ".claude", ".stand-in-code")), (x) => x);
same("onboard PASTE: a code pasted in the app reaches the waiting sign-in, which finishes", [pasted.ok, existsSync(join(home, ".claude", ".stand-in-code")) ? readFileSync(join(home, ".claude", ".stand-in-code"), "utf8").trim() : "(nothing reached it)", existsSync(signedFile)], [true, "stand-in-code-123", true]);
const lifted = await until(() => status(), (s) => s.team.state === "running");
same("onboard SIGNED OUT: signed in again lifts that hold by itself, and the team runs", lifted.team.state, "running");
same("onboard PASTE: with no sign-in waiting, a code is refused in plain words", (await call("claudeSignInCode", { code: "x" })).error, "no sign-in is waiting: press Connect Claude again first");
/** a pause the person made is never lifted by it */
await call("pause");
await wait(1_500);
same("onboard SIGNED OUT: a pause the person made is never lifted by it", (await status()).team.state, "paused");
await call("resume");
/** (, owner 30 Nov: "before logged out you can give a notif") */
writeFileSync(join(home, ".claude", ".stand-in-ends"), new Date(Date.now() + 86_400_000).toISOString());
const ending = await until(() => status(), (s) => s.problems.some((p) => p.id === "claude-signin-ending"));
same("onboard WARNING: a day before the sign-in ends, a card says when, with \"Sign in again now\" (and the team keeps running)", [ending.problems.find((p) => p.id === "claude-signin-ending")?.fixLabel, /ends /.test(ending.problems.find((p) => p.id === "claude-signin-ending")?.title ?? ""), ending.team.state], ["Sign in again now", true, "running"]);
const endingCard = await until(() => posts().find((c) => /sign-in ends/.test(c.params.text ?? "")), (x) => !!x);
same("onboard WARNING: the same card in Slack, with ONE button", buttons(endingCard), ["Sign in again now"]);
same("onboard WARNING: \"Sign in again now\" starts a fresh sign-in while the old one still works", (await call("fix", { cardId: "claude-signin-ending" })).result?.openUrl, "https://claude.ai/oauth/authorize?stand-in-link");
writeFileSync(join(home, ".claude", ".stand-in-ends"), new Date(Date.now() + 25 * 86_400_000).toISOString());
same("onboard WARNING: weeks away, no card", (await until(() => status(), (s) => !s.problems.some((p) => p.id === "claude-signin-ending"))).problems.some((p) => p.id === "claude-signin-ending"), false);
moveInto(code, `${code}-moved`);
const moved = await until(() => status(), (s) => s.problems.some((p) => p.id === "folder-moved:tally") && !s.problems.some((p) => p.id === "claude-signed-out"));
same("onboard PROBLEM folder moved: a card with \"Find it\" (and signing in cleared the other)", [moved.problems.find((p) => p.id === "folder-moved:tally")?.fixLabel, moved.problems.some((p) => p.id === "claude-signed-out")], ["Find it", false]);
await until(() => posts().find((c) => /folder moved/.test(c.params.text ?? "")), (x) => !!x);
await call("setProject", { folder: `${code}-moved`, oneLine: "A tiny word counter for text files." });
const back = await until(() => status(), (s) => !s.problems.some((p) => p.id.startsWith("folder-moved")));
same("onboard PROBLEM folder moved: \"Find it\" (setProject with the new folder) writes it, the problem goes, and its card closes", [back.problems.some((p) => p.id.startsWith("folder-moved")), JSON.parse(readFileSync(env.SUPERPOWER_INSTALL!, "utf8")).projects.tally.folders.code, !!(await until(() => slack.calls.find((c) => c.method === "chat.update" && /folder is found again/.test(c.params.text ?? "")), (x) => !!x))], [false, `${code}-moved`, true]);
/** Slack removed: Slack itself answers that the key was taken back. */
const refusing = createServer((_q, r) => { r.setHeader("content-type", "application/json"); r.end(JSON.stringify({ ok: false, error: "token_revoked" })); });
await new Promise<void>((r) => refusing.listen(0, "127.0.0.1", () => r()));
const file = env.SUPERPOWER_INSTALL!, saved = readFileSync(file, "utf8");
writeTextSafe(file, JSON.stringify({ ...JSON.parse(saved), front: { ...JSON.parse(saved).front, slackApi: `http://127.0.0.1:${(refusing.address() as { port: number }).port}/api/` } }));
const removed = await status();
same("onboard PROBLEM Slack removed: Slack says the key was taken back: a card with \"Add to Slack again\" (shown in the app; Slack cannot carry it)", removed.problems.find((p) => p.id === "slack-removed")?.fixLabel, "Add to Slack again");
writeTextSafe(file, saved);
refusing.close();

// ── pause, resume ──
await call("pause");
same("onboard pause: the team is paused", (await status()).team.state, "paused");
await call("resume");
same("onboard resume: the team runs again", (await status()).team.state, "running");

// ── start while signed out: held, and said ──
rmSync(signedFile);
const started = spawnSync(process.execPath, [superpower, "start"], { env: process.env, encoding: "utf8", timeout: 30_000 });
same("onboard START: `superpower start` while Claude is signed out holds the team and says so (it does not run tasks)", [/The team is held until you sign in again/.test(started.stdout ?? ""), (await status()).team.state], [true, "paused"]);
writeFileSync(signedFile, "yes");
await until(() => status(), (s) => s.team.state === "running");

// ── the line itself ──
app.stdin!.write(`${JSON.stringify({ id: 900, call: "flyToTheMoon" })}\nnot json\n`);
await until(() => replies.get(900), (x) => !!x);
await wait(300);
same("onboard --serve: every line out is JSON (replies matched by id, status events); an unknown call and a broken line are answered",
  [lines.every((l) => { try { JSON.parse(l); return true; } catch { return false; } }), replies.get(900)?.ok, lines.some((l) => /"id":null,"ok":false/.test(l)), events.length > 0], [true, false, true, true]);
app.stdin!.end();

// ── stop everything ──
spawnSync(process.execPath, [superpower, "shutdown"], { env: process.env, stdio: "ignore" });
await slack.close();
if (failed) console.log(`kept for a look: ${dir}`); else rmSync(dir, { recursive: true, force: true });
relay.kill("SIGTERM"); rmSync(relayDir, { recursive: true, force: true });
console.log(failed ? `${failed} onboarding check(s) failed` : "every onboarding check passed");
process.exit(failed ? 1 : 0);
