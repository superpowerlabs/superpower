#!/usr/bin/env node
/**
 * ═══ SUPERPOWER DOCTOR ═══
 *
 * `superpower doctor` run as a person runs it, against a stand-in Slack on this machine (the install's front.slackApi
 * points at it) and a stand-in Claude Code that answers `claude auth status --json`. It proves doctor:
 *   - says "Everything is ready" when every step is right, and never prints a key;
 *   - names a bot key Slack refuses, and what to do (reinstall, copy the new key);
 *   - names each permission the bot is missing, and where to add it;
 *   - names Node too old, with the version it needs;
 *   - names the bot missing from its channel (with the /invite line), a subscription not signed in, a program not
 *     installed, a project folder that is not a git folder, and an app key that is a bot key;
 *   - and that slack-app-manifest.yaml asks for exactly what the Slack front uses (fronts/slack.ts SLACK_NEEDS).
 * proof may not import bin/, fronts/ or workers/: doctor is run as a program, and the front's list is read as text.
 * proof/guards/faults.mjs plants the mistakes this must catch ("doctor: …").
 *
 *   node proof/checks/doctor.ts
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

let failed = 0;
function same(name: string, got: unknown, want: unknown): void {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed += 1;
  console.log(ok ? `ok    ${name}` : `FAIL  ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
}
const repo = new URL("../../", import.meta.url).pathname.replace(/\/$/, "");

// ── what the Slack front uses, read from its file, and what the manifest asks for ──
const front = readFileSync(join(repo, "fronts/slack.ts"), "utf8");
const listOf = (key: string): string[] => [...(new RegExp(`${key}: \\[([^\\]]*)\\]`).exec(front)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]!).sort();
const NEEDS = { bot: listOf("botScopes"), events: listOf("botEvents"), app: listOf("appScopes") };
const manifest = readFileSync(join(repo, "slack-app-manifest.yaml"), "utf8");
const yamlList = (under: string): string[] => {
  const at = manifest.indexOf(`${under}:`);
  if (at < 0) return [];
  const out: string[] = [];
  for (const line of manifest.slice(at).split("\n").slice(1)) { const m = /^\s+-\s+([\w:.]+)\s*$/.exec(line); if (m) out.push(m[1]!); else if (line.trim() && !/^\s+-/.test(line)) break; }
  return out.sort();
};
same("doctor: the manifest gives the bot exactly the permissions the Slack front uses", yamlList("bot"), NEEDS.bot);
same("doctor: the manifest sends exactly the events the Slack front hears", yamlList("bot_events"), NEEDS.events);
same("doctor: the manifest turns on Socket Mode and the buttons", [/socket_mode_enabled:\s*true/.test(manifest), /interactivity:\s*\n\s+is_enabled:\s*true/.test(manifest)], [true, true]);

// ── a stand-in Slack: which key it is given decides what it answers ──
const key = (kind: "b" | "app", rest: string) => (kind === "app" ? "xa" + "pp-" : "xo" + "xb-") + rest;
const BOT = key("b", "1111-2222-goodbotkey"), WRONG = key("b", "1111-3333-wrongbotkey"), FEW = key("b", "1111-4444-fewperms"), APP = key("app", "1-A1111-5555-goodappkey");
const CHANNEL = "C" + "0SHOPCHAN1";
let inChannel = true;
const ALL = [...NEEDS.bot, "chat:write.public"].join(",");
const server = createServer((req, res) => {
  const token = String(req.headers.authorization ?? "").replace(/^Bearer /, "");
  const method = String(req.url ?? "").replace(/^\/api\//, "");
  let body = "";
  req.on("data", (c) => { body += c; });
  req.on("end", () => {
    const send = (j: Record<string, unknown>, scopes?: string) => { res.writeHead(200, { "content-type": "application/json", ...(scopes ? { "x-oauth-scopes": scopes } : {}) }); res.end(JSON.stringify(j)); };
    if (method === "auth.test") {
      if (token === BOT) return send({ ok: true, user: "superpower", user_id: "U" + "0BOT00001", team: "Pat's shop" }, ALL);
      if (token === FEW) return send({ ok: true, user: "superpower", user_id: "U" + "0BOT00001", team: "Pat's shop" }, ALL.replace(",groups:read", ""));
      return send({ ok: false, error: "invalid_auth" });
    }
    if (method === "apps.connections.open") return token === APP ? send({ ok: true, url: "wss://stand-in/link" }) : send({ ok: false, error: "invalid_auth" });
    if (method === "conversations.info") {
      const channel = new URLSearchParams(body).get("channel");
      return channel === CHANNEL ? send({ ok: true, channel: { id: CHANNEL, name: "shop", is_member: inChannel } }) : send({ ok: false, error: "channel_not_found" });
    }
    send({ ok: false, error: "unknown_method" });
  });
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
const api = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/`;

// ── a home of its own, a stand-in Claude Code, a project folder, an install ──
const dir = mkdtempSync(join(tmpdir(), "superpower-doctor-"));
const home = join(dir, "home"), shop = join(home, "projects", "shop"), claudeHome = join(home, ".claude");
mkdirSync(shop, { recursive: true }); mkdirSync(claudeHome, { recursive: true });
execFileSync("git", ["-C", shop, "init", "-q"]);
const standIn = join(dir, "stand-in-claude.mjs");
writeFileSync(standIn, `import { existsSync } from "node:fs";
const signedIn = existsSync(process.env.CLAUDE_CONFIG_DIR + "/signed-in");
if (process.argv.slice(2).join(" ") === "auth status --json") { console.log(JSON.stringify({ loggedIn: signedIn, authMethod: signedIn ? "claude.ai" : "none", subscriptionType: signedIn ? "max" : undefined })); process.exit(0); }
process.exit(2);
`);
writeFileSync(join(claudeHome, "signed-in"), "");
const keysFile = join(home, "slack.env");
const keys = (bot: string, app = APP) => writeFileSync(keysFile, `SLACK_BOT_TOKEN=${bot}\nSLACK_APP_TOKEN=${app}\n`, { mode: 0o600 });
const file = join(home, ".superpower", "superpower.json");
const env = { ...process.env, HOME: home, SUPERPOWER_INSTALL: file };
const answers = join(dir, "answers.json");
writeFileSync(answers, JSON.stringify({ name: "Pat Lee", engine: "claude-code", engineHome: claudeHome, engineCommand: [process.execPath, standIn], front: "slack",
  slack: { keysFile, channel: CHANNEL, member: "U" + "0PATLEE01" }, vault: join(home, "second-brain"), project: { id: "shop", folder: shop }, github: "pat" }));
const door = spawnSync(process.execPath, [join(repo, "bin/install.ts"), "--no-start", "--answers", answers], { env, encoding: "utf8", timeout: 30_000 });
/** the stand-in Slack in place of slack.com, and a port nothing else uses */
const inst = JSON.parse(readFileSync(file, "utf8"));
inst.front = { ...inst.front, slackApi: api, port: 20_000 + Math.floor(Math.random() * 20_000) };
writeFileSync(file, JSON.stringify(inst), { mode: 0o600 });
/** the keys only now, with the stand-in Slack in place: the door's own doctor run found no keys file and asked nobody */
keys(BOT);

/** Run without blocking: the stand-in Slack answers from this same program. */
const doctor = (more: string[] = []) => new Promise<{ code: number | null; out: string }>((resolve) => {
  const child = spawn(process.execPath, [...more, join(repo, "bin/superpower"), "doctor"], { env, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  const timer = setTimeout(() => child.kill("SIGKILL"), 60_000);
  child.stdout.on("data", (c: Buffer) => { out += c.toString(); });
  child.stderr.on("data", (c: Buffer) => { out += c.toString(); });
  child.on("close", (code) => { clearTimeout(timer); resolve({ code, out }); });
});
const line = (out: string, name: string) => out.split("\n").find((l) => l.includes(` ${name}: `)) ?? "";
const fixOf = (out: string, name: string) => { const ls = out.split("\n"); const i = ls.findIndex((l) => l.includes(` ${name}: `)); return i >= 0 && /what to do:/.test(ls[i + 1] ?? "") ? ls[i + 1]!.trim() : ""; };
const leaked = (out: string) => [BOT, WRONG, FEW, APP].some((k) => out.includes(k)) || /goodbotkey|wrongbotkey|fewperms|goodappkey/.test(out);

try {
  same("doctor: the door wrote the install it checks, and its doctor run found no keys yet (so it asked no Slack)", [typeof inst.projects?.shop, /FIX\s+Slack keys file: [^\n]*does not exist yet/.test(door.stdout)], ["object", true]);

  // ── every step right ──
  let r = await doctor();
  same("doctor: every step right: it says everything is ready", [r.code, /Everything is ready/.test(r.out), r.out.split("\n").filter((l) => /^\s+FIX /.test(l)).length], [0, true, 0]);
  same("doctor: each step is named as right", ["Node", "install", "subscription", "Slack keys file", "Slack bot", "Slack app", "Slack channel", "project shop (code)", "second brain", "port"].map((n) => /^\s+ok\s/.test(line(r.out, n))), Array(10).fill(true));
  same("doctor: it never prints a key", leaked(r.out), false);
  same("doctor: and hides none of its own words (no line cut short by the secret hider)", r.out.includes("•••"), false);

  // ── a bot key Slack refuses ──
  keys(WRONG); r = await doctor();
  same("doctor: a bad bot key is named, with what to do", [r.code, /^\s+FIX\s+Slack bot: Slack refused the bot key \(the bot key is not one Slack knows\)/.test(line(r.out, "Slack bot")), /Reinstall to Workspace/.test(fixOf(r.out, "Slack bot"))], [1, true, true]);
  same("doctor: with the bot key wrong, the channel step waits for it", /^\s+--\s+Slack channel: skipped/.test(line(r.out, "Slack channel")), true);
  same("doctor: and the bad key is not printed", leaked(r.out), false);

  // ── a permission missing ──
  keys(FEW); r = await doctor();
  same("doctor: a missing permission is named, with where to add it", [r.code, /missing a permission the team needs: groups:read$/.test(line(r.out, "Slack bot")), /OAuth & Permissions, add groups:read under Bot Token Scopes/.test(fixOf(r.out, "Slack bot"))], [1, true, true]);

  // ── an app key that is the bot key ──
  keys(BOT, BOT); r = await doctor();
  same("doctor: a bot key put where the app key goes is named", [r.code, /SLACK_APP_TOKEN is not an app key/.test(line(r.out, "Slack app")), /App-Level Tokens/.test(fixOf(r.out, "Slack app")), leaked(r.out)], [1, true, true, false]);
  keys(BOT);

  // ── the bot not in the channel ──
  inChannel = false; r = await doctor();
  same("doctor: the bot missing from its channel is named, with the /invite line", [r.code, /the bot is not in #shop/.test(line(r.out, "Slack channel")), fixOf(r.out, "Slack channel")], [1, true, "what to do: in Slack, open #shop and write: /invite @superpower"]);
  inChannel = true;

  // ── Node too old ──
  const old = "data:text/javascript," + encodeURIComponent(`Object.defineProperty(process, "versions", { value: { ...process.versions, node: "20.11.1" } });`);
  r = await doctor(["--import", old]);
  same("doctor: Node too old is named, with the version it needs", [r.code, /Node 20\.11\.1 is too old; Superpower needs 22\.18 or newer/.test(line(r.out, "Node")), /nodejs\.org/.test(fixOf(r.out, "Node"))], [1, true, true]);

  // ── the subscription: not signed in; not installed ──
  rmSync(join(claudeHome, "signed-in")); r = await doctor();
  same("doctor: a subscription not signed in is named, with the sign-in line for its folder", [r.code, /claude-code is not signed in/.test(line(r.out, "subscription")), fixOf(r.out, "subscription").includes(`CLAUDE_CONFIG_DIR=${claudeHome}`) && /auth login/.test(fixOf(r.out, "subscription"))], [1, true, true]);
  writeFileSync(join(claudeHome, "signed-in"), "");
  const gone = JSON.parse(readFileSync(file, "utf8"));
  gone.accounts[0].command = [join(dir, "no-such-claude")];
  writeFileSync(file, JSON.stringify(gone), { mode: 0o600 });
  r = await doctor();
  same("doctor: a program not installed is named, with how to install it", [r.code, /is not installed/.test(line(r.out, "subscription")), /claude\.ai\/install\.sh/.test(fixOf(r.out, "subscription"))], [1, true, true]);
  writeFileSync(file, JSON.stringify(inst), { mode: 0o600 });

  // ── the project's folder is not a git folder ──
  rmSync(join(shop, ".git"), { recursive: true, force: true }); r = await doctor();
  same("doctor: a project folder that is not a git folder is named, with git init", [r.code, /is not a git folder/.test(line(r.out, "project shop (code)")), fixOf(r.out, "project shop (code)") === `what to do: git -C ${shop} init (or clone the project there)`], [1, true, true]);
} finally {
  server.close();
  rmSync(dir, { recursive: true, force: true });
}

console.log(failed ? `${failed} doctor check(s) failed` : "all doctor checks passed");
process.exit(failed ? 1 : 0);
