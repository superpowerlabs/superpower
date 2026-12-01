#!/usr/bin/env node
/**
 * ═══ CONNECTED SERVICES IN THE DESKTOP APP ═══
 *
 * The onboarding core run as the desktop app runs it (`superpower onboard --serve`, one JSON line each way) in a
 * person's install, against stand-in services on this machine (GitHub, DigitalOcean, Cloudflare), a stand-in Claude
 * Code whose sign-in is a file, and a stand-in gh. It proves:
 *   - the list names every service the install needs first, tested, with only the engine the team runs on;
 *   - a BAD KEY is not kept, and says why;
 *   - a GOOD KEY is kept in the one keys file, readable by its owner only;
 *   - a key gh already holds is offered and kept (and GitHub counts as signed in for the project screen);
 *   - DISCONNECT takes out that one service's key and nothing else;
 *   - SIGN OUT runs the engine's own sign-out;
 *   - a press of "Connect <service>" in chat reaches the app through the status;
 *   - no key is ever in anything the core sends the app.
 * proof may not import bin/: the core is run as a program. proof/guards/faults.mjs plants the mistakes this must catch.
 *
 *   node proof/checks/onboard-services.ts
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

let failed = 0;
function same(name: string, got: unknown, want: unknown): void {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed += 1;
  console.log(ok ? `ok    ${name}` : `FAIL  ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
}
const repo = new URL("../../", import.meta.url).pathname.replace(/\/$/, "");

// ── the stand-in services (each key's start in pieces, so this file holds no key shape of its own) ──
const tail = "0123456789abcdefABCDEF0123456789abcd";
const GH = "gh" + "p_", DO = "dop" + "_v1_";
const KEY = { ghProgram: `${GH}prog${tail}`, doGood: `${DO}${"a1".repeat(32)}`, doBad: `${DO}${"b2".repeat(32)}`, cfGood: `cfgood${tail}` };
const server = createServer((req, res) => {
  const key = (req.headers.authorization ?? "").replace(/^Bearer /, "");
  const send = (status: number, body: unknown, headers: Record<string, string> = {}) => { res.writeHead(status, { "content-type": "application/json", ...headers }); res.end(JSON.stringify(body)); };
  req.resume();
  req.on("end", () => {
    const u = req.url ?? "";
    if (u === "/github/user") return key === KEY.ghProgram ? send(200, { login: "pat" }, { "x-oauth-scopes": "repo, workflow" }) : send(401, { message: "Bad credentials" });
    if (u === "/do/v2/account") return key === KEY.doGood ? send(200, { account: { status: "active", email: "pat@shop.example" } }) : send(401, { id: "unauthorized" });
    if (u === "/cf/client/v4/user/tokens/verify") return key === KEY.cfGood ? send(200, { success: true, result: { status: "active" } }) : send(401, { success: false });
    send(404, {});
  });
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

// ── a person's install, set up already ──
const dir = mkdtempSync(join(tmpdir(), "superpower-582-"));
const file = join(dir, "superpower.json"), secrets = join(dir, "secrets.env"), signedIn = join(dir, "signed-in");
const shop = join(dir, "projects", "shop"), bin = join(dir, "bin");
for (const f of [shop, join(dir, "claude"), join(dir, "vault"), bin]) mkdirSync(f, { recursive: true });
spawnSync("git", ["-C", shop, "init", "-q"]);
writeFileSync(signedIn, "yes");
/** Claude Code's stand-in: signed in while the file is there; its own sign-out takes the file away. */
const claude = join(dir, "claude-stand-in.mjs");
writeFileSync(claude, `import { existsSync, rmSync, writeFileSync } from "node:fs";
const a = process.argv.slice(2).join(" ");
if (a === "auth status --json") { console.log(JSON.stringify({ loggedIn: existsSync(${JSON.stringify(signedIn)}), subscriptionType: "max" })); process.exit(0); }
if (a === "auth logout") { rmSync(${JSON.stringify(signedIn)}, { force: true }); console.log("Signed out."); process.exit(0); }
if (a === "auth login") { writeFileSync(${JSON.stringify(signedIn)}, "yes"); process.exit(0); }
process.exit(2);
`);
writeFileSync(join(bin, "gh"), `#!/bin/sh\n[ "$1 $2" = "auth token" ] && echo ${KEY.ghProgram} && exit 0\nexit 1\n`, { mode: 0o755 });
/** A key a person kept by hand before, for another service: disconnecting must leave it. */
writeFileSync(secrets, `CLOUDFLARE_API_TOKEN=${KEY.cfGood}\n`, { mode: 0o600 });
writeFileSync(file, JSON.stringify({
  version: 2, owner: "pat", github: { owner: "pat" },
  people: { pat: { name: "Pat", level: "owner", ids: {} } },
  paths: { projects: join(dir, "projects"), work: join(dir, "work"), data: join(dir, "data"), secrets: join(dir, "secrets") },
  projects: { shop: { name: "Shop", manager: "lead", board: "superpower", folders: { code: shop }, places: [{ front: "terminal", channel: "shop" }], services: ["github", "digitalocean", "cloudflare"] } },
  front: { secretFile: join(dir, "secrets", "front"), slackKeysFile: secrets },
  accounts: [{ name: "claude", engine: "claude-code", home: join(dir, "claude"), command: [process.execPath, claude] }],
  memory: { vault: join(dir, "vault") },
}), { mode: 0o600 });

// ── the core, as the app runs it ──
const env = { ...process.env, SUPERPOWER_INSTALL: file, PATH: `${bin}:${process.env.PATH}`, SUPERPOWER_API_GITHUB: `${base}/github`, SUPERPOWER_API_DIGITALOCEAN: `${base}/do`, SUPERPOWER_API_CLOUDFLARE: `${base}/cf`, SUPERPOWER_NO_OPEN: "1" };
const core = spawn(process.execPath, [join(repo, "bin", "superpower.ts"), "onboard", "--serve"], { env, stdio: ["pipe", "pipe", "pipe"] });
const sent: string[] = [];
const waiting = new Map<number, (m: { ok: boolean; result?: any; error?: string }) => void>();
createInterface({ input: core.stdout! }).on("line", (line) => {
  sent.push(line);
  const m = JSON.parse(line) as { id?: number; ok: boolean; result?: unknown; error?: string };
  if (typeof m.id === "number") { waiting.get(m.id)?.(m); waiting.delete(m.id); }
});
core.stderr!.on("data", (c: Buffer) => { sent.push(c.toString()); });
let next = 1;
function call(name: string, args: Record<string, unknown> = {}): Promise<{ ok: boolean; result?: any; error?: string }> {
  const id = next++;
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve({ ok: false, error: `no answer to ${name}` }), 60_000);
    waiting.set(id, (m) => { clearTimeout(t); resolve(m); });
    core.stdin!.write(`${JSON.stringify({ id, call: name, args })}\n`);
  });
}
const row = (rows: any[], id: string) => rows.find((r) => r.id === id);
const kept = () => (existsSync(secrets) ? readFileSync(secrets, "utf8") : "");

try {
  // LIST
  const list = (await call("services")).result as any[];
  if (process.env.SHOW) console.log(JSON.stringify(list.map((r) => [r.id, r.needed, r.state, r.said])));
  same("services: LIST: the services the install needs come first, tested; only the engine the team runs on", [
    list.slice(0, 4).map((r) => r.id).sort(), row(list, "claude-code")?.state, row(list, "cloudflare")?.state, row(list, "digitalocean")?.state, row(list, "github")?.offer, row(list, "codex"), list.some((r) => r.id === "helius" && !r.needed),
  ], [["claude-code", "cloudflare", "digitalocean", "github"], "connected", "connected", "missing", "gh", undefined, true]);

  // BAD KEY
  const bad = await call("keepServiceKey", { id: "digitalocean", values: { DIGITALOCEAN_TOKEN: KEY.doBad } });
  same("services: a BAD KEY is not kept, and it says the service refused it", [bad.result?.ok, /not kept: DigitalOcean refused the key/.test(bad.result?.said ?? ""), kept().includes("DIGITALOCEAN_TOKEN")], [false, true, false]);

  // GOOD KEY
  const good = await call("keepServiceKey", { id: "digitalocean", values: { DIGITALOCEAN_TOKEN: KEY.doGood } });
  same("services: a GOOD KEY is kept in the one keys file, readable by its owner only, and the row says connected", [good.result?.ok, good.result?.row?.state, kept().includes(`DIGITALOCEAN_TOKEN=${KEY.doGood}`), (statSync(secrets).mode & 0o077) === 0], [true, "connected", true, true]);

  // A KEY gh HOLDS
  const offer = await call("keepServiceKey", { id: "github", useOffer: true });
  const status = (await call("status")).result as any;
  same("services: a key gh already holds is offered, tested and kept, and GitHub counts as signed in", [offer.result?.ok, kept().includes(`GITHUB_TOKEN=${KEY.ghProgram}`), status?.github], [true, true, { state: "signed-in", login: "pat" }]);

  // DISCONNECT
  const off = await call("disconnectService", { id: "digitalocean" });
  same("services: DISCONNECT takes out that one service's key and nothing else", [off.ok, off.result?.row?.state, kept().includes("DIGITALOCEAN_TOKEN"), kept().includes(`GITHUB_TOKEN=${KEY.ghProgram}`), kept().includes(`CLOUDFLARE_API_TOKEN=${KEY.cfGood}`)], [true, "missing", false, true, true]);
  const ghOff = await call("disconnectService", { id: "github" });
  same("services: disconnecting GitHub also forgets its sign-in on the project screen", [ghOff.ok, kept().includes("GITHUB_TOKEN"), ((await call("status")).result as any)?.github?.state], [true, false, "signed-out"]);

  // SIGN OUT
  const out = await call("disconnectService", { id: "claude-code" });
  same("services: SIGN OUT runs the engine's own sign-out", [out.ok, existsSync(signedIn), out.result?.row?.state], [true, false, "missing"]);

  // A PRESS IN CHAT
  const onboarding = join(dir, "onboarding.json");
  const was = existsSync(onboarding) ? JSON.parse(readFileSync(onboarding, "utf8")) : {};
  writeFileSync(onboarding, JSON.stringify({ ...was, openService: { id: "cloudflare", at: 1764500000000 } }), { mode: 0o600 });
  same("services: a press of Connect <service> in chat reaches the app in the status", ((await call("status")).result as any)?.openService, { id: "cloudflare", at: 1764500000000 });

  // NO KEY
  const all = sent.join("\n");
  same("services: NO KEY is ever in anything the core sends the app", Object.values(KEY).filter((k) => all.includes(k)).length, 0);
} finally {
  core.stdin!.end();
  core.kill();
  server.close();
  rmSync(dir, { recursive: true, force: true });
}
console.log(failed ? `${failed} failed` : "every connected-services check passed");
process.exit(failed ? 1 : 0);
