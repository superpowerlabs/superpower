#!/usr/bin/env node
/**
 * ═══ CHECKS: ADD TO SLACK FROM THE WEBSITE FIRST, OR FROM THE APP FIRST (#601) ═══
 *
 * The owner, 30 Nov about 2:30 PM PST: "i don't have office installed. i can still add an app for office on slack".
 * A person adds Superpower to Slack from superpower.io with no app on their computer; the app links itself later.
 * The relay program (bin/relay.ts) against the stand-in Slack (proof/checks/slack-stand-in.ts), from a throwaway folder:
 *   - website first: Add to Slack with no computer; Max posts in #team-superpower at once, signed as himself;
 *   - a message before a computer is linked gets a reply from Max saying it is kept, never silence;
 *   - the app's Add to Slack by the same person links the waiting workspace (no codes), and the kept messages are
 *     handed over in order;
 *   - someone else's Add to Slack links nothing: Max asks the person who added Superpower, with a button only their
 *     press counts for; the same guards moving a linked workspace to another computer;
 *   - app first (the way) is unchanged.
 * The posts are kept in a file for the pictures when a file is named.
 * proof/guards/faults.mjs plants the mistakes this must catch ("slack-first: …").
 *
 *   node proof/checks/slack-first.ts [<file to keep the posts in>]
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { countedFetch } from "../../common/counted.ts";
import { keyOf, standInSlack } from "./slack-stand-in.ts";

/** Every call goes through the one counted way out (common/counted.ts). */
const web = (url: string, init?: RequestInit) => countedFetch("slack-first-check", url, init);
/** Made-up workspaces and people, written in pieces (whole, they look like real Slack ids to the guard). */
const W1 = "T" + "0WEBONE", W2 = "T" + "0WEBTWO", W3 = "T" + "0APPONE";
const patOf = (team: string) => "U" + `0PAT${team}`;
const SAM = "U" + "0SAMOTHER";

let failed = 0;
function same(name: string, got: unknown, want: unknown): void {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed += 1;
  console.log(ok ? `ok    ${name}` : `FAIL  ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(read: () => T | Promise<T>, ok: (v: T) => boolean, ms = 5000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) { const v = await read(); if (ok(v) || Date.now() > end) return v; await wait(40); }
}
const freePort = () => new Promise<number>((r) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = (s.address() as { port: number }).port; s.close(() => r(p)); }); });

const slack = await standInSlack();
const dir = mkdtempSync(join(tmpdir(), "superpower-slackfirst-"));
const signing = randomBytes(16).toString("hex"), keysFile = join(dir, "relay.env");
writeFileSync(keysFile, `SLACK_CLIENT_ID=1234.5678\nSLACK_CLIENT_SECRET=${randomBytes(16).toString("hex")}\nSLACK_SIGNING_SECRET=${signing}\nRELAY_KEY=${randomBytes(32).toString("base64")}\n`, { mode: 0o600 });
const port = await freePort(), base = `http://127.0.0.1:${port}`;
const relay = await new Promise<{ child: ChildProcess; ready: boolean }>((resolve) => {
  const child = spawn(process.execPath, [new URL("../../bin/relay.ts", import.meta.url).pathname], {
    env: { ...process.env, RELAY_PUBLIC_URL: base, RELAY_PORT: String(port), RELAY_DATA: join(dir, "relay.db"), RELAY_KEYS: keysFile, RELAY_SLACK_API: slack.api, RELAY_SLACK_AUTHORIZE: `http://127.0.0.1:${slack.port}/oauth/v2/authorize` },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let said = "";
  const hear = (c: Buffer) => { said += c.toString(); if (/relay ready on/.test(said)) resolve({ child, ready: true }); };
  child.stdout!.on("data", hear); child.stderr!.on("data", hear);
  child.on("exit", () => resolve({ child, ready: false }));
});

const signed = (body: string) => { const ts = Math.floor(Date.now() / 1000); return { "x-slack-request-timestamp": String(ts), "x-slack-signature": "v0=" + createHmac("sha256", signing).update(`v0:${ts}:${body}`).digest("hex") }; };
const postEvent = (body: unknown) => { const b = JSON.stringify(body); return web(`${base}/slack/events`, { method: "POST", headers: { "content-type": "application/json", ...signed(b) }, body: b }); };
const press = (team: string, user: string, actionId: string, value: string, channel: string, ts: string) => {
  const b = new URLSearchParams({ payload: JSON.stringify({ type: "block_actions", team: { id: team }, user: { id: user }, channel: { id: channel }, actions: [{ action_id: actionId, value }], message: { ts } }) }).toString();
  return web(`${base}/slack/interactive`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", ...signed(b) }, body: b });
};
const message = (team: string, ts: string, text: string, channel: string, user = patOf(team)) => ({ type: "event_callback", team_id: team, event_id: `Ev${team}${ts}`, event: { type: "message", channel, user, text, ts } });
/** Add to Slack as Slack's Allow page would answer it: `link` is the relay's /add link; `code` says who pressed Allow. */
async function addToSlack(link: string, code: string): Promise<{ status: number; page: string }> {
  const go = await web(link, { redirect: "manual" });
  const state = new URL(go.headers.get("location") || "http://x/").searchParams.get("state") ?? "";
  const back = await web(`${base}/slack/install?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}`);
  return { status: back.status, page: await back.text() };
}
const pair = async () => (await (await web(`${base}/devices`, { method: "POST" })).json()) as { device: string; secret: string; add: string; connect: string };
function desktop(d: { connect: string; device: string; secret: string }) {
  const heard: Array<Record<string, any>> = [];
  const ws = new WebSocket(d.connect);
  ws.onopen = () => ws.send(JSON.stringify({ type: "hello", device: d.device, secret: d.secret }));
  ws.onmessage = (m) => heard.push(JSON.parse(String(m.data)));
  return { heard, envelopes: () => heard.filter((h) => h.type === "events_api"), news: (e: string) => heard.find((h) => h.type === "relay" && h.event === e), close: () => ws.close() };
}
const posts = (team: string) => slack.calls.filter((c) => (c.method === "chat.postMessage" || c.method === "chat.update") && c.token === keyOf(team));
const desks: Array<{ close(): void }> = [];

try {
  same("set-up: the relay starts", relay.ready, true);

  // ── website first ──
  const site = await addToSlack(`${base}/add`, `code-${W1}`);
  same("website first: Add to Slack with no computer finishes, and the page says to download the app next", [site.status, /Superpower is in your Slack/.test(site.page), /superpower\.io/.test(site.page)], [200, true, true]);
  const made = slack.calls.find((c) => c.method === "conversations.create" && c.token === keyOf(W1));
  const channel = "C" + "0TEAMSUPERP";
  same("website first: #team-superpower is made, with the person who added it invited", [made?.params.name, slack.calls.some((c) => c.method === "conversations.invite" && c.token === keyOf(W1) && c.params.users === patOf(W1))], ["team-superpower", true]);
  const hello = (await until(() => posts(W1), (l) => l.length > 0))[0];
  same("website first: Max posts in #team-superpower at once, as himself, saying how to start", [hello?.params.channel, hello?.params.username, /\/avatar\/Max\.png$/.test(String(hello?.params.icon_url ?? "")), /open Superpower on your computer/.test(String(hello?.params.text)), /superpower\.io/.test(String(hello?.params.text))], [channel, "Max (Superpower)", true, true, true]);

  // ── a message before a computer is linked ──
  await postEvent(message(W1, "100.1", "Make the checkout faster", channel));
  const waitLine = await until(() => posts(W1).filter((p) => p.params.thread_ts === "100.1"), (l) => l.length > 0);
  same("before a computer: a message gets Max's reply in its thread, saying it is kept for the computer", [waitLine[0]?.params.username, /waiting for your computer/i.test(String(waitLine[0]?.params.text)), /kept/i.test(String(waitLine[0]?.params.text))], ["Max (Superpower)", true, true]);
  await postEvent(message(W1, "100.2", "And add a size guide", channel));
  await until(() => posts(W1).filter((p) => p.params.thread_ts === "100.2"), (l) => l.length > 0);
  await postEvent({ type: "event_callback", team_id: W1, event_id: "EvBot", event: { type: "message", channel, user: "U" + `0BOT${W1}`, bot_id: "B1", text: "a bot's own line", ts: "100.3" } });
  await wait(300);
  same("before a computer: a bot's own line gets no reply (no loop)", posts(W1).filter((p) => p.params.thread_ts === "100.3").length, 0);

  // ── the app comes later, the same person: linked, no codes, the kept messages handed over in order ──
  const a = await pair();
  const da = desktop(a); desks.push(da);
  const linkA = await addToSlack(a.add, `code-${W1}`);
  same("app later: the same person's Add to Slack links the waiting workspace to this computer", [linkA.status, /linked/i.test(linkA.page)], [200, true]);
  const got = await until(() => da.envelopes(), (e) => e.length >= 2);
  same("app later: the messages kept while waiting reach the computer, in order", got.map((e) => e.payload?.event?.text), ["Make the checkout faster", "And add a size guide"]);
  same("app later: the computer hears it is linked to that workspace", da.news("installed")?.workspace?.team, W1);
  const linkedLine = await until(() => posts(W1).filter((p) => /computer is linked/i.test(String(p.params.text))), (l) => l.length > 0);
  same("app later: Max says so in #team-superpower", linkedLine[0]?.params.username, "Max (Superpower)");
  await postEvent(message(W1, "101.1", "Now a new one", channel));
  const now = await until(() => da.envelopes(), (e) => e.length >= 3);
  same("app later: from then on messages go straight to the computer", now.at(-1)?.payload?.event?.text, "Now a new one");

  // ── someone else's computer: nothing linked on guesswork; the adder's button decides ──
  await addToSlack(`${base}/add`, `code-${W2}`);
  const e = await pair();
  const de = desktop(e); desks.push(de);
  const other = await addToSlack(e.add, `code-${W2}~${SAM}`);
  await wait(300);
  same("someone else: their Add to Slack links nothing, and their page says the adder is asked", [/asked/i.test(other.page), de.news("installed") ?? null], [true, null]);
  const ask = await until(() => posts(W2).find((p) => Array.isArray(p.params.blocks) && JSON.stringify(p.params.blocks).includes("relay.link|")), (p) => !!p);
  const blocks = JSON.stringify(ask?.params.blocks ?? []);
  same("someone else: Max asks the person who added Superpower, by name, with a button", [ask?.params.username, new RegExp(`<@${patOf(W2)}>`).test(String(ask?.params.text)), /Link this computer/.test(blocks)], ["Max (Superpower)", true, true]);
  const yes = /"action_id":"(relay\.link\|[^"]+\|yes)"/.exec(blocks)?.[1] ?? "";
  await press(W2, SAM, yes, "yes", String(ask?.params.channel), "200.1");
  await wait(300);
  same("someone else: their own press of Link counts for nothing", de.news("installed") ?? null, null);
  await press(W2, patOf(W2), yes, "yes", String(ask?.params.channel), "200.1");
  const okLink = await until(() => de.news("installed"), (n) => !!n);
  same("someone else: the adder's press links that computer", okLink?.workspace?.team, W2);

  // ── app first (the way) is unchanged, and a linked workspace is not taken by someone else's computer ──
  const f = await pair();
  const df = desktop(f); desks.push(df);
  const appFirst = await addToSlack(f.add, `code-${W3}`);
  const fNews = await until(() => df.news("installed"), (n) => !!n);
  same("app first: Add to Slack from the app links at once, as before", [appFirst.status, fNews?.workspace?.team], [200, W3]);
  await postEvent(message(W3, "300.1", "Hello from Slack", "C" + "0APPCHAN1"));
  same("app first: a message reaches that computer", (await until(() => df.envelopes(), (l) => l.length > 0))[0]?.payload?.event?.text, "Hello from Slack");
  const g = await pair();
  const dg = desktop(g); desks.push(dg);
  await addToSlack(g.add, `code-${W3}~${SAM}`);
  await wait(300);
  await postEvent(message(W3, "300.2", "Still mine?", "C" + "0APPCHAN1"));
  await until(() => df.envelopes(), (l) => l.length > 1);
  same("app first: someone else's Add to Slack does not take a linked workspace away", [df.envelopes().at(-1)?.payload?.event?.text, dg.envelopes().length], ["Still mine?", 0]);

  if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify(slack.calls.filter((c) => c.method === "chat.postMessage").map((c) => ({ team: Object.entries({ [W1]: 1, [W2]: 1, [W3]: 1 }).find(([t]) => c.token === keyOf(t))?.[0], thread: c.params.thread_ts ?? null, who: c.params.username, icon: c.params.icon_url, text: c.params.text, blocks: c.params.blocks ?? null })), null, 2));
} finally {
  for (const d of desks) d.close();
  relay.child.kill("SIGTERM");
  await slack.close();
  rmSync(dir, { recursive: true, force: true });
}
console.log(failed ? `${failed} slack-first check(s) failed` : "all slack-first checks passed");
process.exit(failed ? 1 : 0);
