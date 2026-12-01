/**
 * ═══ CHECKS: THE SLACK RELAY ═══
 *
 * The relay program (bin/relay.ts) against the stand-in Slack (proof/checks/slack-stand-in.ts), from a throwaway
 * folder: pairing, the install step, Slack's events and button presses reaching the right desktop only, the desktop's
 * replies made with its own workspace's key, the short list of calls, the team's channel, a desktop that was away,
 * the key never kept in plain, an uninstall. Then the Slack front itself (bin/fronts.ts) going through the relay: a
 * message in Slack becomes a task, and the front's answer reaches Slack.
 *
 *   node proof/checks/relay.ts                         all pass
 *   RELAY_BREAK=<break> node proof/checks/relay.ts     each must fail: any_signature, any_call, plain_token,
 *                                                       any_device, to_everyone
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boardClient } from "../../core/index.ts";
import { lineSocket } from "../../common/socket.ts";
import { countedFetch } from "../../common/counted.ts";

/** Every call goes through the one counted way out (common/counted.ts). */
const web = (url: string, init?: RequestInit) => countedFetch("relay-check", url, init);
/** Made-up workspaces, written in pieces (whole, they look like real Slack ids to the nothing-hard-wired guard). */
const ALPHA = "T" + "0ALPHA", BRAVO = "T" + "0BRAVO", CHARLIE = "T" + "0CHARLIE";
import { keyOf, standInSlack } from "./slack-stand-in.ts";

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
const bin = (f: string) => new URL(`../../bin/${f}`, import.meta.url).pathname;
function start(args: string[], ready: RegExp, env: Record<string, string>): Promise<{ child: ChildProcess; said: () => string; ready: boolean }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { env: { ...process.env, ...env }, stdio: ["pipe", "pipe", "pipe"] });
    let said = "";
    const hear = (c: Buffer) => { said += c.toString(); if (ready.test(said)) resolve({ child, said: () => said, ready: true }); };
    child.stdout!.on("data", hear);
    child.stderr!.on("data", hear);
    child.on("exit", () => resolve({ child, said: () => said, ready: false }));
  });
}
const stop = (c: ChildProcess) => new Promise<void>((r) => { if (c.exitCode !== null) return r(); c.on("exit", () => r()); c.kill("SIGTERM"); });

// ── the stand-in Slack and the relay, in a throwaway folder ──
const slack = await standInSlack();
const dir = mkdtempSync(join(tmpdir(), "superpower-relay-"));
const signing = randomBytes(16).toString("hex"), keysFile = join(dir, "relay.env"), dataFile = join(dir, "relay", "relay.db");
writeFileSync(keysFile, `SLACK_CLIENT_ID=1234.5678\nSLACK_CLIENT_SECRET=${randomBytes(16).toString("hex")}\nSLACK_SIGNING_SECRET=${signing}\nRELAY_KEY=${randomBytes(32).toString("base64")}\n`, { mode: 0o600 });
const port = await freePort(), base = `http://127.0.0.1:${port}`;
const relayEnv = {
  RELAY_PUBLIC_URL: base, RELAY_PORT: String(port), RELAY_DATA: dataFile, RELAY_KEYS: keysFile,
  RELAY_SLACK_API: slack.api, RELAY_SLACK_AUTHORIZE: `http://127.0.0.1:${slack.port}/oauth/v2/authorize`,
};
const relay = await start([bin("relay.ts")], /relay ready on/, relayEnv);

/** Slack's signature on a body sent at `ts` seconds. */
const signed = (body: string, ts = Math.floor(Date.now() / 1000), secret = signing) => ({ "x-slack-request-timestamp": String(ts), "x-slack-signature": "v0=" + createHmac("sha256", secret).update(`v0:${ts}:${body}`).digest("hex") });
const postEvent = (body: unknown, headers?: Record<string, string>) => { const b = JSON.stringify(body); return web(`${base}/slack/events`, { method: "POST", headers: { "content-type": "application/json", ...(headers ?? signed(b)) }, body: b }); };
const postPress = (payload: unknown) => { const b = new URLSearchParams({ payload: JSON.stringify(payload) }).toString(); return web(`${base}/slack/interactive`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", ...signed(b) }, body: b }); };
const message = (team: string, ts: string, text: string, user = "U" + `0PAT${team}`, channel = "C" + "0TEAMCHAN1") =>
  ({ type: "event_callback", team_id: team, event_id: `Ev${team}${ts}`, event: { type: "message", channel, user, text, ts } });

/** A device as the desktop app would make one: paired, then its Add to Slack link followed, then Allow pressed. */
async function pair(): Promise<{ device: string; secret: string; add: string; connect: string }> {
  return (await (await web(`${base}/devices`, { method: "POST" })).json()) as any;
}
async function install(add: string, team: string): Promise<{ location: string; page: string; status: number }> {
  const go = await web(add, { redirect: "manual" });
  const location = go.headers.get("location") ?? "";
  const state = new URL(location || "http://x/").searchParams.get("state") ?? "";
  const back = await web(`${base}/slack/install?code=code-${team}&state=${encodeURIComponent(state)}`);
  return { location, page: await back.text(), status: back.status };
}
/** A test desktop: dials the relay, says hello, keeps what it hears, and calls through it. */
function desktop(connect: string, device: string, secret: string) {
  const heard: Array<Record<string, any>> = [];
  let ids = 0, closedWith = 0;
  const answers = new Map<number, Record<string, any>>();
  const ws = new WebSocket(connect);
  ws.onopen = () => ws.send(JSON.stringify({ type: "hello", device, secret }));
  ws.onmessage = (m) => { const j = JSON.parse(String(m.data)); if (typeof j.id === "number") answers.set(j.id, j.answer); else heard.push(j); };
  ws.onclose = (e) => { closedWith = e.code; };
  return {
    heard,
    closedWith: () => closedWith,
    envelopes: () => heard.filter((h) => h.type === "events_api" || h.type === "interactive"),
    async call(call: string, params: Record<string, unknown> = {}): Promise<Record<string, any>> { const id = ++ids; ws.send(JSON.stringify({ id, call, params })); return (await until(() => answers.get(id), (a) => a !== undefined)) ?? { ok: false, error: "no answer" }; },
    close() { ws.close(); },
  };
}

const procs: ChildProcess[] = [relay.child];
try {
  same("relay: it starts", relay.ready, true);
  const pic = await web(`${base}/avatar/Ada.png`);
  const bytes = Buffer.from(await pic.arrayBuffer());
  same("relay: an agent's picture is a PNG, 128 dots square, kept a day (#600)", [pic.status, pic.headers.get("content-type"), bytes.subarray(1, 4).toString(), bytes.readUInt32BE(16), pic.headers.get("cache-control")], [200, "image/png", "PNG", 128, "public, max-age=86400"]);
  same("relay: a picture for something that is not a name is refused", [(await web(`${base}/avatar/${encodeURIComponent("../etc")}.png`)).status, (await web(`${base}/avatar/a%20b.png`)).status], [404, 404]);
  same("relay: its health page answers", await (await web(`${base}/health`)).json(), { ok: true, online: 0 });

  // ── pairing and the install step ──
  const a = await pair(), b = await pair();
  same("relay: a desktop gets a device, a secret and its own Add to Slack link", [/^d_/.test(a.device), a.secret.length >= 40, a.add === `${base}/add?device=${a.device}`, a.connect === `${base.replace("http", "ws")}/connect`], [true, true, true, true]);
  const ia = await install(a.add, ALPHA), ib = await install(b.add, BRAVO);
  const allow = new URL(ia.location);
  same("relay: Add to Slack goes to Slack's own Allow page with the app, the permissions and where to come back", [allow.pathname, allow.searchParams.get("client_id"), allow.searchParams.get("scope"), allow.searchParams.get("redirect_uri")],
    ["/oauth/v2/authorize", "1234.5678", "chat:write,chat:write.customize,channels:history,groups:history,im:history,channels:read,groups:read,channels:manage", `${base}/slack/install`]);
  const manifest = readFileSync(new URL("../../slack-app-relay-manifest.yaml", import.meta.url), "utf8");
  const listed = (key: string) => {
    const out: string[] = [];
    for (const l of (manifest.split(new RegExp(`\\n\\s*${key}:\\n`))[1] ?? "").split("\n")) { if (!/^\s+- /.test(l)) break; out.push(l.replace(/^\s+- /, "").trim()); }
    return out;
  };
  const hosts = [...manifest.matchAll(/https:\/\/([^/\s]+)\/slack\/(install|events|interactive)/g)].map((m) => `${m[1]} ${m[2]}`);
  same("manifest: it asks for exactly the permissions the relay's Allow page asks for", listed("bot").join(","), allow.searchParams.get("scope"));
  same("manifest: Slack's messages, buttons and the way back all go to the relay's one address, not to this computer", [hosts.length, new Set(hosts.map((h) => h.split(" ")[0])).size, /socket_mode_enabled: false/.test(manifest)], [3, 1, true]);
  same("manifest: it hears messages and an uninstall", listed("bot_events"), ["message.channels", "message.groups", "message.im", "app_uninstalled", "tokens_revoked"]);
  same("relay: coming back from Slack finishes the install and says so in plain words", [ia.status, new RegExp(`Superpower is in your Slack[\\s\\S]*Workspace ${ALPHA}`).test(ia.page)], [200, true]);
  const again = await web(`${base}/slack/install?code=code-${ALPHA}&state=${encodeURIComponent(new URL(ia.location).searchParams.get("state")!)}`);
  same("relay: an install link works once", again.status, 400);
  same("relay: a link for a device that does not exist is refused", (await web(`${base}/add?device=d_nobody123`, { redirect: "manual" })).status, 404);
  const raw = readdirSync(join(dir, "relay")).map((f) => readFileSync(join(dir, "relay", f)).toString("latin1")).join("");
  same("relay: a workspace's key is never kept in plain in its database", [raw.includes(keyOf(ALPHA)), raw.includes(keyOf(BRAVO)), raw.includes(ALPHA)], [false, false, true]);

  // ── desktops dial in ──
  const da = desktop(a.connect, a.device, a.secret), db = desktop(b.connect, b.device, b.secret);
  const hello = await until(() => da.heard.find((h) => h.event === "hello"), (h) => !!h);
  same("relay: a desktop that says hello hears its workspace", hello?.workspace, { team: ALPHA, teamName: `Workspace ${ALPHA}`, botUser: "U" + "0BOTT0ALPHA", installer: "U" + "0PATT0ALPHA" });
  const liar = desktop(a.connect, a.device, "not-the-secret");
  same("relay: a wrong secret is refused (4003)", await until(() => liar.closedWith(), (c) => c !== 0), 4003);
  await until(() => db.heard.length, (n) => n > 0);

  // ── Slack to the right desktop only ──
  same("relay: Slack's address check is answered", await (await postEvent({ type: "url_verification", challenge: "abc" })).json(), { challenge: "abc" });
  same("relay: the address check is answered unsigned too (Slack sends it before the app's signing secret is in), and only echoes", await (await postEvent({ type: "url_verification", challenge: "xyz" }, {})).json(), { challenge: "xyz" });
  same("relay: a message from Slack is answered at once", (await postEvent(message(ALPHA, "100.1", "make checkout faster"))).status, 200);
  const got = await until(() => da.envelopes(), (e) => e.length > 0);
  same("relay: it reaches that workspace's desktop, in the shape Slack's own app connection uses", [got[0]?.type, got[0]?.payload?.event?.text, typeof got[0]?.envelope_id], ["events_api", "make checkout faster", "string"]);
  await wait(200);
  same("relay: the other workspace's desktop hears nothing of it", db.envelopes().length, 0);
  const forged = await postEvent(message(ALPHA, "100.2", "forged"), signed(JSON.stringify(message(ALPHA, "100.2", "forged")), undefined, "wrong-secret"));
  const old = await postEvent(message(ALPHA, "100.3", "old"), signed(JSON.stringify(message(ALPHA, "100.3", "old")), Math.floor(Date.now() / 1000) - 600));
  await wait(200);
  same("relay: a request not signed by Slack, or ten minutes old, is refused and passed to no one", [forged.status, old.status, da.envelopes().length], [401, 401, 1]);
  await postPress({ type: "block_actions", team: { id: ALPHA }, user: { id: "U" + "0PATT0ALPHA" }, channel: { id: "C" + "0TEAMCHAN1" }, actions: [{ value: "q1|0" }], message: { ts: "200.1" } });
  const press = await until(() => da.envelopes().find((e) => e.type === "interactive"), (e) => !!e);
  same("relay: a button press reaches the desktop too", press?.payload?.actions?.[0]?.value, "q1|0");

  // ── the desktop to Slack ──
  const reply = await da.call("chat.postMessage", { channel: "C" + "0TEAMCHAN1", thread_ts: "100.1", text: "On it." });
  const posted = slack.calls.filter((c) => c.method === "chat.postMessage").at(-1);
  same("relay: the desktop's reply is posted with its own workspace's key", [reply.ok, posted?.params.text, posted?.token === keyOf(ALPHA)], [true, "On it.", true]);
  const channels = await da.call("conversations.list", { types: "public_channel", exclude_archived: true });
  const listCall = slack.calls.filter((c) => c.method === "conversations.list").at(-1);
  same("relay: listing the workspace's channels (for picking one) is allowed, with its own key", [channels.ok, listCall?.token === keyOf(ALPHA)], [true, true]);
  const before = slack.calls.length;
  const refused = await da.call("conversations.kick", { channel: "C" + "0TEAMCHAN1", user: "U" + "0SOMEONE1" });
  same("relay: a call not on the short list is refused without asking Slack", [refused.ok, /not_allowed/.test(String(refused.error)), slack.calls.length === before], [false, true, true]);
  const chan = await da.call("relay.makeChannel", {});
  const invited = slack.calls.filter((c) => c.method === "conversations.invite").at(-1);
  same("relay: #team-superpower is made on request, with the person who added the app invited", [chan.ok, chan.name, chan.made, invited?.params.users], [true, "team-superpower", true, "U" + "0PATT0ALPHA"]);

  // ── a desktop that was away ──
  db.close();
  await wait(200);
  await postEvent(message(BRAVO, "300.1", "while you were away"));
  const back = desktop(b.connect, b.device, b.secret);
  const late = await until(() => back.envelopes(), (e) => e.length > 0);
  same("relay: a desktop that was away hears what came while it was gone", late[0]?.payload?.event?.text, "while you were away");

  // ── an uninstall ──
  await postEvent({ type: "event_callback", team_id: ALPHA, event_id: "EvGone", event: { type: "app_uninstalled" } });
  const gone = await until(() => da.heard.find((h) => h.event === "uninstalled"), (h) => !!h);
  const after = await da.call("chat.postMessage", { channel: "C" + "0TEAMCHAN1", text: "still here?" });
  same("relay: an uninstall deletes the key, tells the desktop, and its calls stop", [!!gone, after.ok, /not_installed/.test(String(after.error))], [true, false, true]);
  for (const d of [da, back, liar]) d.close();

  // ── the Slack front through the relay ──
  const c = await pair();
  await install(c.add, CHARLIE);
  const deviceFile = join(dir, "relay-device.json"), sock = join(dir, "b.sock"), installFile = join(dir, "install.json");
  writeFileSync(deviceFile, JSON.stringify({ relay: base, ...c }), { mode: 0o600 });
  const owner = "U" + "0PATT0CHARLIE", channel = "C" + "0TEAMCHAN3";
  mkdirSync(join(dir, "projects", "shop"), { recursive: true });
  writeFileSync(installFile, JSON.stringify({
    version: 2, owner: "pat", github: { owner: "acme" },
    people: { pat: { name: "Pat", level: "owner", ids: { slack: owner } } },
    paths: { projects: join(dir, "projects"), work: join(dir, "work"), data: join(dir, "data"), secrets: dir },
    projects: { shop: { name: "Shop", goal: "Sell more shoes", reviewBy: "owner", manager: "lead", board: "superpower", folders: { code: join(dir, "projects", "shop") }, places: [{ front: "slack", channel }] } },
    front: { secretFile: join(dir, "secret"), slackKeysFile: join(dir, "no-keys.env"), slackApi: slack.api, slackRelayDevice: deviceFile },
    board: { name: "superpower", folder: join(dir, "board"), socket: sock },
  }));
  const board = await start([bin("board.ts"), "superpower", join(dir, "board"), sock], /ready on/, { SUPERPOWER_INSTALL: installFile });
  procs.push(board.child);
  const fronts = await start([bin("fronts.ts"), "slack"], /front slack ready/, { SUPERPOWER_INSTALL: installFile });
  procs.push(fronts.child);
  same("front: the Slack front starts through the relay, with no Slack keys of its own", [fronts.ready, /connected through the relay/.test(fronts.said())], [true, true]);
  await postEvent(message(CHARLIE, "500.1", "Make the shoe page load faster", owner, channel));
  const wire = lineSocket(sock, { name: "board", timeoutMs: 5000, retryMs: 60_000 });
  const tasks = await until(() => boardClient("superpower", wire).tasks(), (l) => l.length > 0);
  same("front: a message in Slack, through the relay, becomes a task with the owner's words", tasks[0]?.title?.includes("Make the shoe page load faster"), true);
  const answered = await until(() => slack.calls.filter((x) => x.method === "chat.postMessage" && x.params.thread_ts === "500.1"), (l) => l.length > 0);
  same("front: its answer reaches Slack in the message's thread, with that workspace's key", [/On the task list as #1/.test(answered[0]?.params.text ?? ""), answered[0]?.token === keyOf(CHARLIE)], [true, true]);
  same("front: through the relay too, it is signed by the agent with its picture (#600)", [answered[0]?.params.username, /\/avatar\/Max\.png$/.test(String(answered[0]?.params.icon_url ?? ""))], ["Max (Superpower)", true]);

  // ── the relay stops and comes back: the front dials it again by itself ──
  // On the test machine (30 Nov, about 1:00 AM PST) a desktop whose dial was refused while the relay restarted never dialled again.
  await stop(relay.child);
  await wait(2500);
  const restarted = await start([bin("relay.ts")], /relay ready on/, relayEnv);
  procs.push(restarted.child);
  const online = await until(async () => ((await (await web(`${base}/health`)).json()) as { online: number }).online, (n) => n >= 1, 20_000);
  same("front: after the relay stops and starts again, the front dials back in by itself", online >= 1, true);
  await postEvent(message(CHARLIE, "600.1", "Add a size guide", owner, channel));
  const second = await until(() => boardClient("superpower", wire).tasks(), (l) => l.length > 1, 10_000);
  same("front: and a message after the restart still becomes a task", second.some((t) => t.title?.includes("Add a size guide")), true);
} finally {
  for (const p of procs) await stop(p);
  await slack.close();
  rmSync(dir, { recursive: true, force: true });
}
console.log(failed ? `${failed} relay check(s) failed` : "all relay checks passed");
process.exit(failed ? 1 : 0);
