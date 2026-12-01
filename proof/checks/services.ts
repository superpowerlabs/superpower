#!/usr/bin/env node
/**
 * ═══ THE SERVICES' STATS, ALERTS AND PAGE ═══
 *
 * The rules first (core/contracts/service-stats.ts), then a live run: the back and the Slack front against a stand-in
 * Slack and stand-in providers, with keys kept as `superpower connect` keeps them:
 *   - Helius near its plan's limit (counted by us), and then past 95%;
 *   - Alchemy failing (a third of the last hour's calls failed);
 *   - Cloudflare's key refused; GitHub's key ending in 3 days (GitHub says when);
 *   - DigitalOcean's bill jumping today (its own usage answer, against the days before).
 * It proves: the one store has each service's health, use, speed, failures and cost, with where each comes from; each
 * issue is posted to the owner's place ONCE (not again on later readings), 95% is posted after 80%; the outside calls
 * are counted; "services" posts the card; the home card has the services' line; `superpower status --services` says
 * the same; the page shows a card per service with its line, refuses anything but reading, and no key is shown anywhere.
 * proof may not import bin/ or fronts/: they are run as programs. proof/guards/faults.mjs plants the mistakes.
 *
 *   node proof/checks/services.ts
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lineSocket } from "../../common/socket.ts";
import { dayOf, whenShort } from "../../common/time.ts";
import { boardClient, issueLine, issuesNow, keepIssues, middleAndSlow, type ServiceStat, type ServiceStore } from "../../core/index.ts";
import { DEFAULTS } from "../../config/index.ts";
import { standInSlack } from "./slack-stand-in.ts";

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
const DAY = 86_400_000, TZ = DEFAULTS.timeZone;

// ── 1. the rules ──
same("services: the middle and the slow end of the times", middleAndSlow([10, 20, 30, 40, 1000]), { middleMs: 30, slowMs: 1000 });
const stat = (more: Partial<ServiceStat>): ServiceStat => ({ name: "x", title: "X", state: "connected", said: "", checkedAt: 0, use: { unit: "calls", source: "counted by us", today: 0, month: 0, days: [] }, speed: { calls: 0, middleMs: null, slowMs: null }, errors: { calls: 0, failed: 0, refused: 0, rate: 0, lastHour: { calls: 0, bad: 0 } }, cost: { monthUsd: null, todayUsd: null, days: [], source: "" }, ...more });
const ids = (s: ServiceStat[]) => issuesNow(s, String, 0).map((i) => i.id);
same("services: NEAR: 79% says nothing, 80% and 95% each have their own alert", [ids([stat({ use: { unit: "c", source: "counted by us", today: 0, month: 0, days: [], pct: 79 } })]), ids([stat({ use: { unit: "c", source: "counted by us", today: 0, month: 0, days: [], pct: 80 } })]), ids([stat({ use: { unit: "c", source: "counted by us", today: 0, month: 0, days: [], pct: 96 } })])], [[], ["x:limit:80"], ["x:limit:95"]]);
same("services: FAILING: over 10% of at least 20 calls in the last hour; fewer calls say nothing", [ids([stat({ errors: { calls: 20, failed: 3, refused: 0, rate: 0.15, lastHour: { calls: 20, bad: 3 } } })]), ids([stat({ errors: { calls: 19, failed: 19, refused: 0, rate: 1, lastHour: { calls: 19, bad: 19 } } })])], [["x:failing"], []]);
same("services: SPEND: today over 3 times the week's daily average (and over $1)", [ids([stat({ cost: { monthUsd: 9, todayUsd: 4, days: [1, 1, 1, 1, 1, 1, 4] } as ServiceStat["cost"] })]), ids([stat({ cost: { monthUsd: 9, todayUsd: 2, days: [1, 1, 1, 1, 1, 1, 2] } as ServiceStat["cost"] })])], [["x:spend"], []]);
const k1 = keepIssues([], [{ id: "a", service: "x", kind: "key", words: "w" }], 5), k2 = keepIssues(k1.issues, [{ id: "a", service: "x", kind: "key", words: "w" }], 9), k3 = keepIssues(k2.issues, [], 12), k4 = keepIssues(k3.issues, [{ id: "a", service: "x", kind: "key", words: "w" }], 20);
/** Each alert: what is wrong, "(since …)", then its own "What to do:" line; the broken key's too. */
const every = issuesNow([stat({ state: "broken", said: "X refused the key", keyEnds: 1, use: { unit: "c", source: "counted by us", today: 0, month: 0, days: [], pct: 96 }, errors: { calls: 20, failed: 3, refused: 0, rate: 0.15, lastHour: { calls: 20, bad: 3 } }, cost: { monthUsd: 9, todayUsd: 4, days: [1, 1, 1, 1, 1, 1, 4] } as ServiceStat["cost"] })], String, 0);
same("services: WHAT TO DO: every alert has its own what-to-do, kept apart from what is wrong", every.map((i) => [i.id, !!i.todo && !/what to do/i.test(i.words)]), [["x:key", true], ["x:key-ends", true], ["x:limit:95", true], ["x:failing", true], ["x:spend", true]]);
same("services: a refused key's alert names the service once (\"Cloudflare refused the key\", not \"Cloudflare: Cloudflare …\"); another wording keeps the name in front", [issuesNow([stat({ title: "Cloudflare", state: "broken", said: "Cloudflare refused the key (status 401)" })], String, 0)[0]?.words, issuesNow([stat({ state: "broken", said: "the key file cannot be read" })], String, 0)[0]?.words], ["Cloudflare refused the key (status 401)", "X: the key file cannot be read"]);
same("services: WHAT TO DO: said after \"(since …)\", the broken key's included", issueLine({ ...every[0]!, since: 7 }, String), "X refused the key (since 7). What to do: make a new key on X's site, then run superpower connect x (it tests the key before keeping it).");
same("services: ONCE: an issue that lasts is not new again; once cleared, it is new when it comes back", [k1.fresh.length, k2.fresh.length, k2.issues[0]?.since, k3.issues.length, k4.fresh.length], [1, 0, 5, 0, 1]);

// ── 2. the stand-in providers ──
const tail = "0123456789abcdefABCDEF0123456789abcd";
const KEY = { helius: `hel${tail}`, alchemy: `alc${tail}`, cf: `cfbad${tail}`, gh: `${"gh" + "p_"}ok00${tail}`, dop: `${"dop" + "_v1_"}${"c3".repeat(32)}` };
let doBill = 0;
const providers = createServer((req, res) => {
  const key = (req.headers.authorization ?? "").replace(/^Bearer /, "");
  const send = (status: number, body: unknown, headers: Record<string, string> = {}) => { res.writeHead(status, { "content-type": "application/json", ...headers }); res.end(JSON.stringify(body)); };
  req.resume();
  req.on("end", () => {
    const u = req.url ?? "";
    if (u.startsWith("/helius/")) return u.includes(encodeURIComponent(KEY.helius)) ? send(200, { result: "ok" }) : send(401, {});
    if (u.startsWith("/alchemy/v2/")) return u.endsWith(encodeURIComponent(KEY.alchemy)) ? send(200, { result: "0x1" }) : send(401, {});
    if (u.startsWith("/cf/")) return send(401, { success: false });
    if (u === "/github/user") return key === KEY.gh ? send(200, { login: "pat" }, { "x-oauth-scopes": "repo", "github-authentication-token-expiration": new Date(Date.now() + 3 * DAY).toUTCString() }) : send(401, {});
    if (u === "/github/rate_limit") return key === KEY.gh ? send(200, { rate: { used: 120, limit: 5000 } }) : send(401, {});
    if (u === "/do/v2/account") return key === KEY.dop ? send(200, { account: { status: "active" } }) : send(401, {});
    if (u === "/do/v2/customers/my/balance") return key === KEY.dop ? send(200, { month_to_date_usage: doBill.toFixed(2) }) : send(401, {});
    send(404, {});
  });
});
await new Promise<void>((r) => providers.listen(0, "127.0.0.1", () => r()));
const base = `http://127.0.0.1:${(providers.address() as { port: number }).port}`;
const pagePort = await new Promise<number>((r) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = (s.address() as { port: number }).port; s.close(() => r(p)); }); });

// ── 3. a person's install, with keys kept and a history ──
const slack = await standInSlack();
const dir = mkdtempSync(join(tmpdir(), "superpower-services-"));
const file = join(dir, "superpower.json"), secrets = join(dir, "secrets.env"), data = join(dir, "data"), stats = join(data, "services");
const shop = join(dir, "projects", "shop"), channel = "C" + "0STANDIN1", owner = "U" + "0STANDIN3";
for (const f of [shop, join(dir, "claude"), join(dir, "vault"), stats]) mkdirSync(f, { recursive: true });
spawnSync("git", ["-C", shop, "init", "-q"]);
const claude = join(dir, "claude-stand-in.mjs");
writeFileSync(claude, `if (process.argv.slice(2).join(" ") === "auth status --json") console.log(JSON.stringify({ loggedIn: true, subscriptionType: "max" }));\n`);
writeFileSync(secrets, [`SLACK_BOT_TOKEN=${"xox" + "b-"}stand-in-${tail}`, `SLACK_APP_TOKEN=${"xa" + "pp-"}stand-in-${tail}`, `HELIUS_API_KEY=${KEY.helius}`, `ALCHEMY_API_KEY=${KEY.alchemy}`, `CLOUDFLARE_API_TOKEN=${KEY.cf}`, `GITHUB_TOKEN=${KEY.gh}`, `DIGITALOCEAN_TOKEN=${KEY.dop}`].join("\n") + "\n", { mode: 0o600 });
writeFileSync(file, JSON.stringify({
  version: 2, owner: "pat", github: { owner: "pat" },
  people: { pat: { name: "Pat", level: "owner", ids: { slack: owner } } },
  paths: { projects: join(dir, "projects"), work: join(dir, "work"), data, secrets: join(dir, "secrets") },
  projects: { shop: { name: "Shop", manager: "lead", board: "superpower", folders: { code: shop }, places: [{ front: "slack", channel }], services: ["helius", "alchemy", "cloudflare", "github", "digitalocean"] } },
  front: { secretFile: join(dir, "secrets", "front"), slackKeysFile: secrets, slackApi: slack.api, port: pagePort },
  accounts: [{ name: "claude", engine: "claude-code", home: join(dir, "claude"), command: [process.execPath, claude] }],
  memory: { vault: join(dir, "vault") },
  caps: { agentsAtOnce: 1 },
  board: { name: "superpower", folder: join(data, "board"), socket: join(dir, "b.sock") },
  serviceLimits: { helius: { limit: 1000, per: "month", unit: "credits", planUsd: 49 }, alchemy: { limit: 300_000_000, per: "month", unit: "compute units", perCall: 26 } },
}), { mode: 0o600 });
/** Calls counted before: Helius at 85% of its month, Alchemy with a third of the last hour failing. */
const now0 = Date.now();
const count = (s: string, n: number, more: Record<string, unknown> = {}) => { for (let i = 0; i < n; i++) { const at = now0 - 60_000 - i * 1000; appendFileSync(join(stats, `calls-${new Date(at).toISOString().slice(0, 10)}.jsonl`), JSON.stringify({ s, at, ms: 100 + i, status: 200, ...more }) + "\n"); } };
count("helius", 850);
count("alchemy", 20); count("alchemy", 10, { status: 500, failed: true });
/** DigitalOcean's bill: $1 a day before today (as its own answers said), then a jump today. */
const dayIn = (ms: number) => Number(dayOf(ms, TZ).slice(8, 10));
const readings: Record<string, number> = {};
for (let i = 6; i >= 1; i--) readings[dayOf(now0 - i * DAY, TZ)] = dayIn(now0 - i * DAY);
doBill = dayIn(now0) - 1 + 15;
writeFileSync(join(stats, "stats.json"), JSON.stringify({ at: 0, services: [], issues: [], readings: { digitalocean: readings } }));

const env = { ...process.env, SUPERPOWER_INSTALL: file, SUPERPOWER_SERVICE_STATS_EVERY_MS: "1500", SUPERPOWER_SERVICE_ALERTS_EVERY_MS: "300", SUPERPOWER_API_HELIUS: `${base}/helius`, SUPERPOWER_API_ALCHEMY: `${base}/alchemy`, SUPERPOWER_API_CLOUDFLARE: `${base}/cf`, SUPERPOWER_API_GITHUB: `${base}/github`, SUPERPOWER_API_DIGITALOCEAN: `${base}/do` };
const said: string[] = [];
function start(args: string[], ready: RegExp): Promise<{ child: ChildProcess; ready: boolean }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { env, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    const hear = (c: Buffer) => { out += c.toString(); said.push(c.toString()); if (ready.test(out)) resolve({ child, ready: true }); };
    child.stdout!.on("data", hear); child.stderr!.on("data", hear);
    child.on("exit", () => resolve({ child, ready: false }));
  });
}
const stopChild = (c: ChildProcess) => new Promise<void>((res) => { if (c.exitCode !== null) return res(); c.on("exit", () => res()); c.kill("SIGTERM"); });
const bin = (f: string) => new URL(`../../bin/${f}`, import.meta.url).pathname;
const store = (): ServiceStore => (existsSync(join(stats, "stats.json")) ? JSON.parse(readFileSync(join(stats, "stats.json"), "utf8")) : { at: 0, services: [], issues: [] });
const svc = (n: string) => store().services.find((s) => s.name === n);
const posts = () => slack.calls.filter((x) => x.method === "chat.postMessage" && x.params.channel === channel).map((x) => String(x.params.text ?? ""));
const postedOf = (re: RegExp) => posts().filter((t) => re.test(t)).length;
const get = (path: string, method = "GET") => new Promise<{ status: number; body: string }>((resolve) => {
  const r = request({ host: "127.0.0.1", port: pagePort, path, method }, (res) => { let b = ""; res.on("data", (c) => { b += c; }); res.on("end", () => resolve({ status: res.statusCode ?? 0, body: b })); });
  r.on("error", () => resolve({ status: 0, body: "" })); r.end();
});

const back = await start([bin("back.ts")], /back ready/);
const fronts = await start([bin("fronts.ts"), "slack"], /fronts ready/);
const c = boardClient("superpower", lineSocket(join(dir, "b.sock"), { name: "board", timeoutMs: 5000, retryMs: 60_000 }));
try {
  same("services live: the back and the Slack front start", [back.ready, fronts.ready], [true, true]);
  const want = ["helius:limit:80", "alchemy:failing", "cloudflare:key", "github:key-ends", "digitalocean:spend"];
  await until(store, (s) => want.every((id) => s.issues.some((i) => i.id === id)), 20_000);
  const s0 = store();
  same("services live: STORE: one card per service the install needs, connected or what is wrong", s0.services.map((s) => [s.name, s.state]).sort(), [["alchemy", "connected"], ["claude-code", "connected"], ["cloudflare", "broken"], ["digitalocean", "connected"], ["github", "connected"], ["helius", "connected"], ["slack", "connected"]]);
  same("services live: STORE: each open issue, near the limit, failing, a key refused or ending, a spend jump", want.filter((id) => s0.issues.some((i) => i.id === id)), want);
  const hel = svc("helius"), alc = svc("alchemy"), dig = svc("digitalocean"), gh = svc("github"), cl = svc("claude-code");
  same("services live: USE: Helius counted by us against its plan, with the plan's price; Alchemy in compute units a call", [hel?.use.source, hel?.use.per, (hel?.use.pct ?? 0) >= 85 && (hel?.use.pct ?? 0) < 95, hel?.cost.monthUsd, alc?.use.unit, (alc?.use.month ?? 0) >= 30 * 26], ["counted by us", "month", true, 49, "compute units", true]);
  same("services live: USE: DigitalOcean's bill from its own answer, split into days; GitHub's hourly allowance from its own answer", [dig?.use.source, dig?.cost.monthUsd, dig?.cost.days.at(-1), gh?.use.source, gh?.use.inPeriod, gh?.use.limit, gh?.use.per], ["the provider", doBill, 15, "the provider", 120, 5000, "hour"]);
  same("services live: USE: Claude Code from the task list's runs, its weekly share said to be unknown", [cl?.use.source, /weekly share is unknown/.test(cl?.use.share ?? "")], ["the task list's runs", true]);
  same("services live: SPEED and FAILURES from the counted calls (the middle, the slow end, the rate)", [alc?.speed.middleMs !== null, (alc?.speed.slowMs ?? 0) >= (alc?.speed.middleMs ?? 0), (alc?.errors.rate ?? 0) > 0.3, alc?.errors.failed], [true, true, true, 10]);

  const alertRes = [/Helius passed 80%/, /Alchemy is failing/, /(?<!: )Cloudflare refused the key/, /GitHub's key ends/, /DigitalOcean's spend jumped/];
  await until(() => alertRes.map((re) => postedOf(re)), (n) => n.every((x) => x >= 1), 10_000);
  const firstStore = store().at;
  await until(store, (s) => s.at > firstStore, 10_000); await until(store, (s) => s.at > firstStore + 1500, 10_000);
  await wait(1200);
  same("services live: ALERTS: each issue posted to the owner's place ONCE, not again on later readings", alertRes.map((re) => postedOf(re)), [1, 1, 1, 1, 1]);

  same("services live: ALERTS: each says since when, then what to do (the broken key and the key's end included)", [/Helius passed 80%[^\n]*\(since [^)]+\)\. What to do: move to a bigger plan/, /(?<!: )Cloudflare refused the key[^\n]*\(since [^)]+\)\. What to do: make a new key/, /GitHub's key ends [^\n]*\(since [^)]+\)\. What to do: make a new one with superpower connect github/].map((re) => postedOf(re)), [1, 1, 1]);
  same("services live: COUNTED: the back's own calls to the providers are counted (Cloudflare's refused tests among them)", [(svc("cloudflare")?.errors.refused ?? 0) >= 1, (svc("github")?.speed.calls ?? 0) >= 1], [true, true]);
  count("helius", 110);
  await until(() => postedOf(/Helius passed 95%/), (n) => n >= 1, 15_000);
  await wait(1500);
  same("services live: ALERTS: past 95% is its own alert, posted once, after the 80% one", [postedOf(/Helius passed 95%/), postedOf(/Helius passed 80%/), store().issues.some((i) => i.id === "helius:limit:80")], [1, 1, false]);

  slack.message({ user: owner, text: "services", ts: "800.1", channel });
  const card = await until(() => posts().find((t) => /^Outside services, read /.test(t)), (t) => !!t);
  same("services live: \"services\" posts the card: each service with its use, speed, failures and cost", [/ok\s+Helius: connected/.test(card ?? ""), /FIX\s+Cloudflare/.test(card ?? ""), /counted by us/.test(card ?? ""), /cost this month: \$49\.00/.test(card ?? "")], [true, true, true, true]);
  /** The card as Slack draws it: its blocks. Every service named; no badge healthy beside an open alert, and no
   *  service with one in the shared "healthy" line; each alert with what to do; when it was read; no key. */
  const blocks = (slack.calls.find((x) => x.method === "chat.postMessage" && /^Outside services, read /.test(String(x.params.text ?? "")))?.params.blocks ?? []) as { type: string; text?: { text: string }; elements?: { text: string }[] }[];
  if (process.env.SERVICES_CARD_OUT) writeFileSync(process.env.SERVICES_CARD_OUT, JSON.stringify(blocks, null, 1));
  const parts = blocks.filter((b) => b.type === "section").map((b) => b.text?.text ?? "");
  const foot = blocks.find((b) => b.type === "context")?.elements?.[0]?.text ?? "";
  const open = new Set(store().issues.map((i) => i.service));
  const titleOf = (n: string) => store().services.find((s) => s.name === n)?.title ?? n;
  const healthyLine = parts[0]?.split("\n").find((l) => /: healthy$/.test(l)) ?? "";
  const badgeLines = (parts[0] ?? "").split("\n").filter((l) => /^\*[^*]+\*\s/.test(l));
  const looksHealthy = [...open].filter((n) => healthyLine.includes(titleOf(n)) || badgeLines.some((l) => l.startsWith(`*${titleOf(n)}*`) && /🟢/.test(l)));
  same("services live: CARD: Slack draws \"services\" as a card: every service named, a part per service with a limit or alert, the alerts with what to do, and when it was read",
    [blocks.length > 3, store().services.every((s) => parts.some((p) => p.includes(s.title) || p.includes(s.name))), /▰+▱*/.test(parts.join("\n")), parts.at(-1)?.split("\n").filter((l) => /What to do:/.test(l)).length, /^Read \d{1,2}:\d{2} [AP]M/.test(foot), /```/.test(JSON.stringify(blocks))],
    [true, true, true, store().issues.filter((i) => i.todo).length, true, false]);
  same("services live: CARD: BADGES: no service with an open alert looks healthy (its own badge, or in the shared healthy line)", looksHealthy, []);
  const cardText = parts.join("\n");
  same("services live: CARD: short for a phone: healthy services with no limit share one line; no speed, cost or \"not known\" lines; a service's alert said once, below", [/Slack/.test(healthyLine), parts.length, /Speed|Cost this month|not known|no price set/.test(cardText), (cardText.match(/refused the key/g) ?? []).length, /speed and cost/i.test(foot) && /superpower status --services/.test(foot)], [true, 2, false, 1, true]);
  slack.message({ user: owner, text: "home", ts: "801.1", channel });
  const home = await until(() => posts().find((t) => /^Superpower /.test(t)), (t) => !!t);
  same("services live: the home card (the one health summary) has the services' line from the same store", /Outside services: 6 connected, to fix: Cloudflare; \d+ open alerts/.test(home ?? ""), true);

  const status = spawnSync(process.execPath, [bin("superpower"), "status", "--services"], { env, encoding: "utf8" });
  said.push(status.stdout);
  same("services live: `superpower status --services` says what the card says", [status.status, /^Outside services, read /.test(status.stdout), /DigitalOcean's spend jumped/.test(status.stdout)], [0, true, true]);

  const page = await get("/");
  said.push(page.body);
  same("services live: PAGE: one card per service, each with its line of 7 days, and the alerts below; a failing service says so; a key's end has its date", [page.status, (page.body.match(/class="card"/g) ?? []).length, (page.body.match(/<polyline/g) ?? []).length >= 6, /Helius[\s\S]*9\d(\.\d)?% used/.test(page.body), /key refused/.test(page.body), /sent to chat once/.test(page.body), /Alchemy<\/b><span class="badge bad">failing</.test(page.body), /Key ends [A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2} \d/.test(page.body)], [200, 7, true, true, true, true, true, true]);
  /** Each card's badge: the worst open alert of its service, in that alert's colour; healthy only with none open. */
  const badges = Object.fromEntries([...page.body.matchAll(/<b>([^<]+)<\/b><span class="badge (\w+)">([^<]+)</g)].map((m) => [m[1], `${m[2]}: ${m[3]}`]));
  const dayName = whenShort(Date.now() + 3 * DAY, TZ).split(" ")[0];
  same("services live: PAGE: BADGES: no card looks healthy while its service has an open alert; each takes its worst one", [badges.GitHub, badges.DigitalOcean, badges.Alchemy, badges.Cloudflare, /^warn: 9\d(\.\d)?% used$/.test(badges.Helius ?? ""), badges.Slack, badges["Claude Code"]], [`bad: key ends ${dayName}`, "warn: spend jump", "bad: failing", "bad: key refused", true, "good: healthy", "good: healthy"]);
  const post = await get("/", "POST"), json = await get("/services.json");
  said.push(json.body);
  same("services live: PAGE: reading only (anything else refused), and the store as it is", [post.status, JSON.parse(json.body || "{}").services?.length], [405, 7]);

  const all = [...said, ...slack.calls.map((x) => JSON.stringify(x.params))].join("\n");
  same("services live: NO KEY is shown anywhere: chat, the page, the status, the logs", Object.entries(KEY).filter(([, v]) => all.includes(v) || all.includes(v.slice(0, 16))).map(([k]) => k), []);
} catch (e) {
  same(`services live: ${(e as Error).message}`, false, true);
} finally {
  await Promise.all([stopChild(fronts.child), stopChild(back.child)]);
  await slack.close(); providers.close();
  void c;
  if (!process.env.SERVICES_KEEP) rmSync(dir, { recursive: true, force: true }); else console.log(`kept ${dir}`);
}
console.log(failed ? `${failed} services check(s) FAILED` : "all services checks passed");
process.exit(failed ? 1 : 0);
