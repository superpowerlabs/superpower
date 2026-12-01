#!/usr/bin/env node
/**
 * ═══ SUPERPOWER CONNECT ═══
 *
 * `superpower connect` run as a person runs it, the keys piped in, against stand-in services on this machine (Slack,
 * GitHub, DigitalOcean and Cloudflare, each answering a good key, a bad key and a key with too few permissions) and a
 * stand-in Claude Code whose sign-in is a file. It proves:
 *   - the list says each service is connected, missing or broken, the ones the install needs first;
 *   - a bad key, a key with too few permissions and a key the service calls inactive are each NOT kept, and say why;
 *   - a good key is kept in the one secrets file, readable by its owner only (even when the file was not before);
 *   - running it again replaces the key, on its own line;
 *   - Slack's two keys are tested before either is kept, and go where the Slack front reads them;
 *   - a key a signed-in program holds (`gh auth token`) is offered and taken;
 *   - the sign-in runs the engine's own login and asks again;
 *   - a kept key the service now refuses shows as broken, in the list and in `superpower doctor`;
 *   - `superpower init` ends naming the services still to connect;
 *   - no key is ever printed, anywhere;
 *   - SERVICES.md is the table the service files make (`--write` writes it again).
 * proof may not import bin/: connect is run as a program. proof/guards/faults.mjs plants the mistakes this must catch.
 *
 *   node proof/checks/connect.ts [--write]
 */
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { servicesTable } from "../../config/index.ts";

let failed = 0;
function same(name: string, got: unknown, want: unknown): void {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed += 1;
  console.log(ok ? `ok    ${name}` : `FAIL  ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
}
const repo = new URL("../../", import.meta.url).pathname.replace(/\/$/, "");

// ── SERVICES.md ──
const table = servicesTable();
if (process.argv.includes("--write")) writeFileSync(join(repo, "SERVICES.md"), table);
same("connect: SERVICES.md is the table the service files make (node proof/checks/connect.ts --write writes it)", existsSync(join(repo, "SERVICES.md")) && readFileSync(join(repo, "SERVICES.md"), "utf8") === table, true);

// ── the stand-in services ──
const tail = "0123456789abcdefABCDEF0123456789abcd";
/** Each key's start in pieces, so this file holds no key shape of its own (the hider's list is in common/secrets.ts). */
const GH = "gh" + "p_", DO = "dop" + "_v1_", BOT = "xox" + "b-", APP = "xa" + "pp-";
const KEY = {
  ghGood: `${GH}good${tail}`, ghGood2: `${GH}next${tail}`, ghFew: `${GH}few0${tail}`, ghBad: `${GH}bad0${tail}`, ghFromProgram: `${GH}prog${tail}`,
  doGood: `${DO}${"a1".repeat(32)}`, doBad: `${DO}${"b2".repeat(32)}`,
  cfGood: `cfgood${tail}`, cfOff: `cfoff0${tail}`, helius: `hel1us${tail}`,
  bot: `${BOT}1111-2222-${tail}`, botFew: `${BOT}3333-4444-${tail}`, app: `${APP}1-A111-${tail}`,
};
const ALL_SLACK = "chat:write,chat:write.customize,channels:history,groups:history,im:history,channels:read,groups:read";
const server = createServer((req, res) => {
  const key = (req.headers.authorization ?? "").replace(/^Bearer /, "");
  const send = (status: number, body: unknown, headers: Record<string, string> = {}) => { res.writeHead(status, { "content-type": "application/json", ...headers }); res.end(JSON.stringify(body)); };
  req.resume();
  req.on("end", () => {
    const u = req.url ?? "";
    if (u === "/slack/auth.test") return key === KEY.bot ? send(200, { ok: true, user: "team-bot", team: "Shoes" }, { "x-oauth-scopes": ALL_SLACK }) : key === KEY.botFew ? send(200, { ok: true, user: "team-bot", team: "Shoes" }, { "x-oauth-scopes": "chat:write" }) : send(200, { ok: false, error: "invalid_auth" });
    if (u === "/slack/apps.connections.open") return send(200, key === KEY.app ? { ok: true, url: "ws://127.0.0.1:1/x" } : { ok: false, error: "invalid_auth" });
    if (u === "/github/user") return key === KEY.ghGood || key === KEY.ghGood2 || key === KEY.ghFromProgram ? send(200, { login: "pat" }, { "x-oauth-scopes": "repo, workflow" }) : key === KEY.ghFew ? send(200, { login: "pat" }, { "x-oauth-scopes": "read:user" }) : send(401, { message: "Bad credentials" });
    if (u === "/do/v2/account") return key === KEY.doGood ? send(200, { account: { status: "active" } }) : send(401, { id: "unauthorized" });
    if (u.startsWith("/helius/")) return u.includes(encodeURIComponent(KEY.helius)) ? send(200, { jsonrpc: "2.0", id: 1, result: "ok" }) : send(401, {});
    if (u === "/cf/client/v4/user/tokens/verify") return key === KEY.cfGood ? send(200, { success: true, result: { status: "active" } }) : key === KEY.cfOff ? send(200, { success: true, result: { status: "disabled" } }) : send(401, { success: false });
    send(404, {});
  });
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

// ── a person's install ──
const dir = mkdtempSync(join(tmpdir(), "superpower-connect-"));
const file = join(dir, "superpower.json"), secrets = join(dir, "secrets.env"), signedIn = join(dir, "signed-in");
const shop = join(dir, "projects", "shop"), bin = join(dir, "bin");
for (const f of [shop, join(dir, "claude"), join(dir, "vault"), bin]) mkdirSync(f, { recursive: true });
spawnSync("git", ["-C", shop, "init", "-q"]);
/** Claude Code's stand-in: signed in once its login has run. */
const claude = join(dir, "claude-stand-in.mjs");
writeFileSync(claude, `import { existsSync, writeFileSync } from "node:fs";
const a = process.argv.slice(2).join(" ");
if (a === "auth status --json") { console.log(JSON.stringify({ loggedIn: existsSync(${JSON.stringify(signedIn)}), subscriptionType: "max" })); process.exit(0); }
if (a === "auth login") { writeFileSync(${JSON.stringify(signedIn)}, "yes"); console.log("Signed in."); process.exit(0); }
process.exit(2);
`);
/** gh's stand-in: signed in only when the check says so. */
writeFileSync(join(bin, "gh"), `#!/bin/sh\n[ -n "$STANDIN_GH" ] && [ "$1 $2" = "auth token" ] && echo ${KEY.ghFromProgram} && exit 0\nexit 1\n`, { mode: 0o755 });
writeFileSync(file, JSON.stringify({
  version: 2, owner: "pat", github: { owner: "pat" },
  people: { pat: { name: "Pat", level: "owner", ids: { slack: "U" + "0STANDIN3" } } },
  paths: { projects: join(dir, "projects"), work: join(dir, "work"), data: join(dir, "data"), secrets: join(dir, "secrets") },
  projects: { shop: { name: "Shop", manager: "lead", board: "superpower", folders: { code: shop }, places: [{ front: "slack", channel: "C" + "0STANDIN1" }], services: ["github", "digitalocean", "cloudflare"] } },
  front: { secretFile: join(dir, "secrets", "front"), slackKeysFile: secrets, slackApi: `${base}/slack/` },
  accounts: [{ name: "claude", engine: "claude-code", home: join(dir, "claude"), command: [process.execPath, claude] }],
  memory: { vault: join(dir, "vault") },
}), { mode: 0o600 });

const env = { ...process.env, SUPERPOWER_INSTALL: file, PATH: `${bin}:${process.env.PATH}`, SUPERPOWER_API_GITHUB: `${base}/github`, SUPERPOWER_API_DIGITALOCEAN: `${base}/do`, SUPERPOWER_API_CLOUDFLARE: `${base}/cf`, SUPERPOWER_API_HELIUS: `${base}/helius`, SUPERPOWER_API_SLACK: `${base}/slack/`, SUPERPOWER_NO_OPEN: "1", STANDIN_GH: "" };
const printed: string[] = [];
/** Run as a person would, the answers piped in (not waited on in a way that stops the stand-ins answering). */
function sp(args: string[], input = "", more: Record<string, string> = {}): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [join(repo, "bin/superpower"), ...args], { env: { ...env, ...more }, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), 60_000);
    child.stdout.on("data", (c: Buffer) => { out += c.toString(); });
    child.stderr.on("data", (c: Buffer) => { out += c.toString(); });
    child.on("close", (code) => { clearTimeout(timer); printed.push(out); resolve({ code: code ?? -1, out }); });
    child.stdin.end(input);
  });
}
const kept = (): Record<string, string> => Object.fromEntries((existsSync(secrets) ? readFileSync(secrets, "utf8") : "").split("\n").filter(Boolean).map((l) => l.split("=") as [string, string]));
const modeOf = (f: string) => (statSync(f).mode & 0o777).toString(8);
const state = (out: string, title: string) => new RegExp(`^\\s+(connected|missing|broken)\\s+${title}\\b`, "m").exec(out)?.[1] ?? null;

try {
  const first = await sp(["connect"]);
  same("connect: LIST: before anything, every service the install needs is missing, and it says so", [first.code, state(first.out, "Claude Code"), state(first.out, "Slack"), state(first.out, "GitHub"), /4 needed services are not connected yet|5 needed services are not connected yet/.test(first.out)], [1, "missing", "missing", "missing", true]);
  /** The ones no project needs: in their own group, after the needed ones, and none of them called missing. */
  const notNeeded = first.out.slice(first.out.indexOf("Not needed by your projects"));
  same("connect: LIST: services no project needs are grouped apart (\"not set up\"), never \"missing\"", [first.out.includes("Not needed by your projects"), /^\s+not set up: [^\n]*Alchemy[^\n]*Helius/m.test(notNeeded), /^\s+missing\s/m.test(notNeeded), first.out.indexOf("Not needed") > first.out.indexOf("GitHub:")], [true, true, false, true]);

  const bad = await sp(["connect", "github"], `${KEY.ghBad}\n`);
  same("connect: a BAD KEY is not kept, and it says the service refused it and where to make a new one", [bad.code, /Not kept: GitHub refused the key \(status 401\)/.test(bad.out), /github\.com\/settings\/tokens\/new/.test(bad.out), existsSync(secrets)], [1, true, true, false]);
  const few = await sp(["connect", "github"], `${KEY.ghFew}\n`);
  same("connect: a key with TOO FEW PERMISSIONS is not kept, and it names the one missing", [few.code, /Not kept: the key works but is missing a permission the team needs: repo/.test(few.out), existsSync(secrets)], [1, true, false]);
  const off = await sp(["connect", "cloudflare"], `${KEY.cfOff}\n`);
  same("connect: a key the service calls inactive is not kept", [off.code, /Not kept: Cloudflare did not accept the key \(result\.status is "disabled"/.test(off.out), existsSync(secrets)], [1, true, false]);

  const good = await sp(["connect", "github"], `${KEY.ghGood}\n`);
  same("connect: a GOOD KEY is tested, then kept in the one secrets file, readable by its owner only", [good.code, /What to tick: repo and workflow/.test(good.out), /GitHub takes the key \(pat\)/.test(good.out), /Kept GITHUB_TOKEN in .*secrets\.env \(readable by you only\)/.test(good.out), kept().GITHUB_TOKEN === KEY.ghGood, modeOf(secrets)], [0, true, true, true, true, "600"]);
  chmodSync(secrets, 0o644);
  const again = await sp(["connect", "github"], `${KEY.ghGood2}\n`);
  same("connect: AGAIN replaces the key on its own line, and the file is made owner-only again", [again.code, /Replaced GITHUB_TOKEN/.test(again.out), kept().GITHUB_TOKEN === KEY.ghGood2, readFileSync(secrets, "utf8").split("\n").filter((l) => l.startsWith("GITHUB_TOKEN=")).length, modeOf(secrets)], [0, true, true, 1, "600"]);
  const prog = await sp(["connect", "github"], "yes\n", { STANDIN_GH: "1" });
  same("connect: a key gh is signed in with is offered and taken (nothing typed)", [prog.code, /gh is signed in on this machine: use its key/.test(prog.out), kept().GITHUB_TOKEN === KEY.ghFromProgram], [0, true, true]);

  const slackFew = await sp(["connect", "slack"], `${KEY.botFew}\n${KEY.app}\n`);
  same("connect: SLACK: a bot key missing permissions keeps neither key, and names what to add", [slackFew.code, /missing 6 permissions the team needs: chat:write\.customize, channels:history/.test(slackFew.out), kept().SLACK_BOT_TOKEN ?? null, kept().SLACK_APP_TOKEN ?? null], [1, true, null, null]);
  const slack = await sp(["connect", "slack"], `${KEY.bot}\n${KEY.app}\n`);
  same("connect: SLACK: both keys tested, then kept where the Slack front reads them (the same one file)", [slack.code, kept().SLACK_BOT_TOKEN === KEY.bot, kept().SLACK_APP_TOKEN === KEY.app, kept().GITHUB_TOKEN === KEY.ghFromProgram], [0, true, true, true]);
  const cf = await sp(["connect", "cloudflare"], `${KEY.cfGood}\n`);
  same("connect: Cloudflare's own token check passes and the key is kept", [cf.code, kept().CLOUDFLARE_API_TOKEN === KEY.cfGood], [0, true]);

  const login = await sp(["connect", "claude-code"]);
  same("connect: SIGN-IN: Claude Code's own login is run, then asked again", [login.code, /Signed in\./.test(login.out), /Connected: claude-code is signed in \(plan: max\)/.test(login.out)], [0, true, true]);

  /** A key kept, then refused by the service (taken back): broken in the list and in doctor. */
  writeFileSync(secrets, `${readFileSync(secrets, "utf8")}DIGITALOCEAN_TOKEN=${KEY.doBad}\n`, { mode: 0o600 });
  const list = await sp(["connect"]);
  same("connect: LIST: connected, missing and broken, each where it is", [state(list.out, "Claude Code"), state(list.out, "Slack"), state(list.out, "GitHub"), state(list.out, "Cloudflare"), state(list.out, "DigitalOcean"), /DigitalOcean refused the key/.test(list.out), list.code], ["connected", "connected", "connected", "connected", "broken", true, 1]);
  const doctor = await sp(["doctor"]);
  same("connect: DOCTOR checks what connect kept: GitHub right, DigitalOcean's refused key to fix", [/ok\s+GitHub: GitHub takes the key/.test(doctor.out), /FIX\s+DigitalOcean: DigitalOcean refused the key/.test(doctor.out), /ok\s+Slack bot/.test(doctor.out)], [true, true, true]);
  const fixed = await sp(["connect", "digitalocean"], `${KEY.doGood}\n`);
  const all = await sp(["connect"]);
  same("connect: a broken one connected again: every needed service is connected", [fixed.code, all.code, /Every service your install needs is connected/.test(all.out)], [0, 0, true]);

  // ── a project lists a service without the install file edited by hand ──
  const listsHelius = () => (JSON.parse(readFileSync(file, "utf8")).projects.shop.services as string[]).includes("helius");
  const nope = await sp(["connect", "helius", "--project", "blog"]);
  const added = await sp(["connect", "helius", "--project", "Shop"], `${KEY.helius}\n`);
  const listed = await sp(["connect"]);
  same("connect: --PROJECT: the project lists the service in the install file, then it is connected and the install needs it", [nope.code, /There is no project "blog"\. There are: shop/.test(nope.out), added.code, /Project shop now lists helius/.test(added.out), listsHelius(), kept().HELIUS_API_KEY === KEY.helius, state(listed.out, "Helius"), modeOf(file)], [1, true, 0, true, true, true, "connected", "600"]);
  const twice = await sp(["connect", "helius", "--project", "shop"]);
  same("connect: --PROJECT: again: already listed, already connected, nothing asked", [twice.code, /Project shop already lists helius/.test(twice.out), /Helius: already connected/.test(twice.out), (JSON.parse(readFileSync(file, "utf8")).projects.shop.services as string[]).filter((x) => x === "helius").length], [0, true, true, 1]);

  // ── init ends naming what is left to connect ──
  const fresh = join(dir, "fresh.json"), answers = join(dir, "answers.json");
  rmSync(signedIn);
  writeFileSync(answers, JSON.stringify({ name: "Sam", engine: "claude-code", engineHome: join(dir, "claude"), engineCommand: [process.execPath, claude], front: "terminal", vault: join(dir, "vault2"), vaultGit: false, project: { id: "shop", folder: shop }, github: "sam" }));
  const init = await sp(["init", "--answers", answers, "--no-start"], "", { SUPERPOWER_INSTALL: fresh });
  same("connect: INIT ends naming the services the new install needs that are not connected, and how", [/needs one outside service not connected yet: Claude Code/.test(init.out), /Connect them with: bin\/superpower connect claude-code/.test(init.out), JSON.parse(readFileSync(fresh, "utf8")).front.slackKeysFile === join(dir, "secrets.env")], [true, true, true]);

  // ── init asks no keys file: it runs connect's own Slack steps, with the same answers ──
  const slackInit = join(dir, "slack-init.json"), slackAnswers = join(dir, "slack-answers.json"), slackKeys = join(dir, "init-secrets");
  writeFileSync(slackAnswers, JSON.stringify({ name: "Lee", engine: "claude-code", engineHome: join(dir, "claude"), engineCommand: [process.execPath, claude], front: "slack", slack: { channel: "C" + "0STANDIN1", member: "U" + "0STANDIN3", keysFile: slackKeys }, vault: join(dir, "vault3"), vaultGit: false, project: { id: "shop", folder: shop }, github: "lee" }));
  const viaInit = await sp(["init", "--answers", slackAnswers, "--no-start"], `${KEY.bot}\n${KEY.app}\n`, { SUPERPOWER_INSTALL: slackInit });
  const keptByInit = Object.fromEntries((existsSync(slackKeys) ? readFileSync(slackKeys, "utf8") : "").split("\n").filter(Boolean).map((l) => l.split("=") as [string, string]));
  same("connect: INIT runs connect's Slack steps itself: both keys asked, tested and kept, never a keys-file question", [/Now Slack's two keys/.test(viaInit.out), /Paste the Bot User OAuth Token/.test(viaInit.out), keptByInit.SLACK_BOT_TOKEN === KEY.bot, keptByInit.SLACK_APP_TOKEN === KEY.app, existsSync(slackKeys) ? modeOf(slackKeys) : null, /keys file \(SLACK_BOT_TOKEN/i.test(viaInit.out)], [true, true, true, true, "600", false]);
  const noKeysAnswers = join(dir, "slack-answers-2.json");
  writeFileSync(noKeysAnswers, JSON.stringify({ ...JSON.parse(readFileSync(slackAnswers, "utf8")), slack: { channel: "C" + "0STANDIN1", member: "U" + "0STANDIN3", keysFile: join(dir, "init-secrets-2") } }));
  const noKeys = await sp(["init", "--answers", noKeysAnswers, "--no-start"], "", { SUPERPOWER_INSTALL: join(dir, "slack-init2.json") });
  same("connect: INIT with no keys given: nothing kept, and it still names connect slack", [/Nothing kept: the answers ended/.test(noKeys.out), /superpower connect slack/.test(noKeys.out)], [true, true]);

  /** The questions typed (piped here), then the keys, read by the one reader: as the walkthrough answered them. */
  mkdirSync(join(dir, "asked"));
  const typed = ["Lee", "claude-code", join(dir, "claude"), "slack", "C" + "0STANDIN1", "U" + "0STANDIN3", join(dir, "vault4"), "Shoes", "Never oversell", "More repeat orders", "no", shop, "shop", "", "lee", "", KEY.bot, KEY.app].join("\n") + "\n";
  const asked = await sp(["init", "--no-start"], typed, { SUPERPOWER_INSTALL: join(dir, "asked", "superpower.json") });
  const askedKeys = Object.fromEntries((existsSync(join(dir, "asked", "secrets.env")) ? readFileSync(join(dir, "asked", "secrets.env"), "utf8") : "").split("\n").filter(Boolean).map((l) => l.split("=") as [string, string]));
  same("connect: INIT asked in turn: no keys-file question; the keys typed after the questions are tested and kept by connect's steps", [/Your Slack keys file/.test(asked.out), /Now Slack's two keys/.test(asked.out), askedKeys.SLACK_BOT_TOKEN === KEY.bot, askedKeys.SLACK_APP_TOKEN === KEY.app, /Slack takes the bot key/.test(asked.out)], [false, true, true, true, true]);

  // ── never a key ──
  const said = printed.join("\n");
  const shown = Object.entries(KEY).filter(([, v]) => said.includes(v) || said.includes(v.slice(0, 14))).map(([k]) => k);
  same("connect: NO KEY is ever printed, in any of the runs above", shown, []);
} finally {
  server.close();
  rmSync(dir, { recursive: true, force: true });
}
console.log(failed ? `${failed} connect check(s) FAILED` : "all connect checks passed");
process.exit(failed ? 1 : 0);
