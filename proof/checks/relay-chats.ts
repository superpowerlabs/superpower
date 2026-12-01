/**
 * ═══ CHECKS: ONE DISCORD BOT AND ONE TELEGRAM BOT THROUGH THE RELAY ═══
 *
 * The relay program (bin/relay.ts) against a stand-in Discord and a stand-in Telegram (proof/checks/chat-stand-ins.ts),
 * from a throwaway folder:
 *   - Discord: the "Add to server" link (Discord's page, the bot's smallest permissions), the way back checked with
 *     Discord, the bot's one connection, messages and presses reaching only that server's desktop (a press answered at
 *     once), the desktop's calls only into its own server, a line only the presser sees, #team-superpower, the bot
 *     taken out.
 *   - Telegram: the updates address set with a secret word, "Start" pairing a chat with one code once, an update
 *     without the secret refused, messages and presses reaching only that chat's desktop (a press answered at once),
 *     the desktop's calls only into its own chat, the bot taken out.
 *   - Then the fronts themselves (bin/fronts.ts discord telegram) through the relay: a message in each becomes a task
 *     and the answer comes back in its thread; and each front's cards: buttons, the press read back, the card closed,
 *     a refusal, a thread followed through replies.
 * With RECORD=<file>, the pairing, message and reply on each app are written there, as they went.
 *
 *   node proof/checks/relay-chats.ts                       all pass
 *   RELAY_BREAK=<break> node proof/checks/relay-chats.ts   each must fail: any_server, no_ack, any_secret, any_chat
 */
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boardClient } from "../../core/index.ts";
import { lineSocket } from "../../common/socket.ts";
import { countedFetch } from "../../common/counted.ts";
import { standInDiscord, standInTelegram } from "./chat-stand-ins.ts";

const web = (url: string, init?: RequestInit) => countedFetch("relay-check", url, init);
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
/** What happened, step by step, for RECORD. */
const record: string[] = [];
const note = (line: string) => record.push(line.replace(/\n/g, " / "));

// ── made-up servers, channels, people and keys ──
const G1 = "1100000000000000001", G2 = "1100000000000000002", G3 = "1100000000000000003";
const C1 = "1200000000000000001", C2 = "1200000000000000002", C3 = "1200000000000000003";
const app = { id: "1300000000000000001", secret: randomBytes(16).toString("hex"), bot: "M" + "x".repeat(24) + ".Gabcde." + randomBytes(20).toString("base64url") };
const tgToken = `123456789:${randomBytes(26).toString("base64url")}`;
const discord = await standInDiscord({ [G1]: { name: "Pat's Shop", channels: { [C1]: "general" } }, [G2]: { name: "Sam's Cafe", channels: { [C2]: "general" } }, [G3]: { name: "Kim's Studio", channels: { [C3]: "team" } } }, app);
const telegram = await standInTelegram(tgToken);
const dir = mkdtempSync(join(tmpdir(), "superpower-relay-chats-"));
const keysFile = join(dir, "relay.env"), dataFile = join(dir, "relay", "relay.db");
writeFileSync(keysFile, [
  "SLACK_CLIENT_ID=1234.5678", `SLACK_CLIENT_SECRET=${randomBytes(16).toString("hex")}`, `SLACK_SIGNING_SECRET=${randomBytes(16).toString("hex")}`,
  `RELAY_KEY=${randomBytes(32).toString("base64")}`,
  `DISCORD_APPLICATION_ID=${app.id}`, `DISCORD_CLIENT_SECRET=${app.secret}`, `DISCORD_BOT_TOKEN=${app.bot}`,
  `TELEGRAM_BOT_TOKEN=${tgToken}`, "TELEGRAM_BOT_NAME=SuperpowerTestBot", "",
].join("\n"), { mode: 0o600 });
const port = await freePort(), base = `http://127.0.0.1:${port}`;
const relay = await start([bin("relay.ts")], /relay ready on/, {
  RELAY_PUBLIC_URL: base, RELAY_PORT: String(port), RELAY_DATA: dataFile, RELAY_KEYS: keysFile,
  RELAY_DISCORD_API: discord.api, RELAY_DISCORD_AUTHORIZE: discord.authorize, RELAY_TELEGRAM_API: telegram.api, RELAY_TELEGRAM_LINKS: "https://t.me",
});

/** A test desktop: dials the relay, says hello, keeps what it hears, and calls through it (as in proof/checks/relay.ts). */
function desktop(connect: string, device: string, secret: string) {
  const heard: Array<Record<string, any>> = [];
  let ids = 0;
  const answers = new Map<number, Record<string, any>>();
  const ws = new WebSocket(connect);
  ws.onopen = () => ws.send(JSON.stringify({ type: "hello", device, secret }));
  ws.onmessage = (m) => { const j = JSON.parse(String(m.data)); if (typeof j.id === "number") answers.set(j.id, j.answer); else heard.push(j); };
  return {
    heard,
    of: (type: string) => heard.filter((h) => h.type === type),
    async call(call: string, params: Record<string, unknown> = {}): Promise<Record<string, any>> { const id = ++ids; ws.send(JSON.stringify({ id, call, params })); return (await until(() => answers.get(id), (a) => a !== undefined)) ?? { ok: false, error: "no answer" }; },
    close() { ws.close(); },
  };
}
const pair = async () => (await (await web(`${base}/devices`, { method: "POST" })).json()) as { device: string; secret: string; add: string; connect: string };
const go = async (link: string) => { const r = await web(link, { redirect: "manual" }); return r.headers.get("location") ?? ""; };
/** Telegram sending the bot an update, with the secret word it was given (or another). */
let secret = "";
const update = (u: unknown, word = secret) => web(`${base}/telegram/updates`, { method: "POST", headers: { "content-type": "application/json", ...(word ? { "x-telegram-bot-api-secret-token": word } : {}) }, body: JSON.stringify(u) });
let tgUpdate = 1000, tgMsg = 1;
const tgMessage = (chat: number, text: string, from = 555, type = "private", reply?: number) => ({ update_id: ++tgUpdate, message: { message_id: ++tgMsg, from: { id: from, is_bot: false, first_name: "Pat" }, chat: { id: chat, type, ...(type === "private" ? {} : { title: "Pat's group" }) }, date: Math.floor(Date.now() / 1000), text, ...(reply ? { reply_to_message: { message_id: reply } } : {}) } });

const procs: ChildProcess[] = [relay.child];
try {
  same("relay: it starts with the Discord bot and the Telegram bot", [relay.ready, /waiting for the (Discord|Telegram)/.test(relay.said())], [true, false]);

  // ════ DISCORD ════
  const a = await pair(), b = await pair();
  const addA = new URL(await go(`${base}/add?device=${a.device}&to=discord`));
  same("discord: Add to Discord goes to Discord's own page, for the bot and the person's id, with the smallest permissions and the way back",
    [addA.pathname, addA.searchParams.get("client_id"), addA.searchParams.get("scope"), addA.searchParams.get("permissions"), addA.searchParams.get("response_type"), addA.searchParams.get("redirect_uri")],
    ["/oauth2/authorize", app.id, "bot identify", "68624", "code", `${base}/discord/install`]);
  const back = await web(`${base}/discord/install?code=code-${G1}&state=${addA.searchParams.get("state")}&guild_id=${G1}`);
  same("discord: coming back from Discord finishes it, checked with Discord (the app's secret), in plain words", [back.status, /Superpower is in your Discord[\s\S]*Pat&#39;s Shop|Pat's Shop/.test(await back.text())], [200, true]);
  note(`Discord pairing: the desktop's "Add to Discord" opened ${addA.origin}${addA.pathname}?scope=bot identify&permissions=68624; Authorize on server "Pat's Shop" came back to /discord/install, and the relay linked the server to device ${a.device.slice(0, 6)}…`);
  same("discord: the way back works once", (await web(`${base}/discord/install?code=code-${G1}&state=${addA.searchParams.get("state")}`)).status, 400);
  const slackState = new URL(await go(`${base}/add?device=${a.device}`)).searchParams.get("state");
  same("discord: an Add to Slack link can never finish a Discord add", (await web(`${base}/discord/install?code=code-${G1}&state=${slackState}`)).status, 400);
  const addB = new URL(await go(`${base}/add?device=${b.device}&to=discord`));
  await web(`${base}/discord/install?code=code-${G2}&state=${addB.searchParams.get("state")}`);
  const da = desktop(a.connect, a.device, a.secret), db = desktop(b.connect, b.device, b.secret);
  const hello = await until(() => da.heard.find((h) => h.event === "hello"), (h) => !!h);
  same("discord: a desktop's hello says which server it has, and who added it", hello?.chats?.discord, { app: "discord", id: G1, name: "Pat's Shop", installer: `7${G1}` });
  const ident = await until(() => discord.identified(), (i) => !!i);
  same("discord: the bot's one connection says who it is and hears servers, their messages and the messages' words", ident?.intents, 1 | 512 | 32768);
  await until(() => db.heard.length, (n) => n > 0);

  discord.emit("MESSAGE_CREATE", { id: "1400000000000000001", channel_id: C1, guild_id: G1, author: { id: `7${G1}` }, content: "make checkout faster", timestamp: new Date().toISOString() });
  const got = await until(() => da.of("discord"), (e) => e.length > 0);
  same("discord: a message in a server reaches that server's desktop, as Discord's own event", [got[0]?.payload?.t, got[0]?.payload?.d?.content], ["MESSAGE_CREATE", "make checkout faster"]);
  await wait(200);
  same("discord: the other server's desktop hears nothing of it", db.of("discord").length, 0);
  discord.emit("INTERACTION_CREATE", { id: "1500000000000000001", token: "press-token-a", type: 3, guild_id: G1, channel_id: C1, member: { user: { id: `7${G1}` } }, data: { custom_id: "q.1|0" }, message: { id: "1400000000000000099" } });
  const pressed = await until(() => da.of("discord").find((e) => e.payload?.t === "INTERACTION_CREATE"), (e) => !!e);
  const acked = await until(() => discord.calls.find((c) => c.path.includes("/interactions/1500000000000000001/press-token-a/callback")), (c) => !!c);
  same("discord: a button press is answered at once (so Discord shows no error) and reaches the desktop", [acked?.body?.type, pressed?.payload?.d?.data?.custom_id], [6, "q.1|0"]);

  const sent = await da.call("discord.send", { channel: C1, content: "On it.", reply_to: "1400000000000000001", components: [{ type: 1, components: [{ type: 2, style: 1, label: "Go", custom_id: "q.2|0" }] }] });
  const posted = discord.calls.filter((c) => c.method === "POST" && c.path.endsWith(`/channels/${C1}/messages`)).at(-1);
  same("discord: the desktop's reply is posted by the bot into its own server, as a reply, with its buttons, naming no @everyone",
    [sent.ok, posted?.auth === `Bot ${app.bot}`, posted?.body?.content, posted?.body?.message_reference?.message_id, posted?.body?.components?.[0]?.components?.[0]?.custom_id, posted?.body?.allowed_mentions?.parse], [true, true, "On it.", "1400000000000000001", "q.2|0", ["users"]]);
  note(`Discord message: "make checkout faster" in #general of Pat's Shop reached device ${a.device.slice(0, 6)}… only; the reply "On it." was posted by the bot into #general as a reply to it.`);
  const before = discord.calls.length;
  const other = await da.call("discord.send", { channel: C2, content: "hello Sam" });
  same("discord: a desktop's call into another server's channel is refused, without asking Discord to post", [other.ok, /not_allowed/.test(String(other.error)), discord.calls.filter((c) => c.method === "POST" && c.path.endsWith(`/channels/${C2}/messages`)).length, discord.calls.length - before <= 1], [false, true, 0, true]);
  const kick = await da.call("discord.kick", { user: "1" });
  same("discord: a call not on the short list is refused", [kick.ok, /not_allowed/.test(String(kick.error))], [false, true]);
  const only = await da.call("discord.followup", { token: "press-token-a", content: "Only the owner can press Go.", only_them: true });
  const notMine = await db.call("discord.followup", { token: "press-token-a", content: "x", only_them: true });
  const followed = discord.calls.filter((c) => c.path.startsWith(`/api/v10/webhooks/${app.id}/`));
  same("discord: a line only the presser sees, for that server's own press only", [only.ok, followed[0]?.body?.flags, notMine.ok, followed.length], [true, 64, false, 1]);
  const chan = await da.call("relay.makeChannel", { app: "discord" });
  same("discord: #team-superpower is made in the desktop's own server on request", [chan.ok, chan.name, chan.made, discord.calls.some((c) => c.method === "POST" && c.path === `/api/v10/guilds/${G1}/channels` && c.body?.name === "team-superpower")], [true, "team-superpower", true, true]);
  const again = await da.call("relay.makeChannel", { app: "discord" });
  same("discord: asked again, it uses the channel it made", [again.ok, again.made, again.channel], [true, false, chan.channel]);
  discord.emit("GUILD_DELETE", { id: G1 });
  const gone = await until(() => da.heard.find((h) => h.event === "uninstalled" && h.app === "discord"), (h) => !!h);
  const after = await da.call("discord.send", { channel: C1, content: "still here?" });
  same("discord: the bot taken out of a server tells its desktop, and its calls stop", [!!gone, after.ok, /not_installed/.test(String(after.error))], [true, false, true]);

  // ════ TELEGRAM ════
  const hook = await until(() => telegram.calls.find((c) => c.method === "setWebhook"), (c) => !!c);
  secret = String(hook?.body?.secret_token ?? "");
  same("telegram: the relay tells Telegram where to send the bot's updates, with a secret word, for messages, presses and being removed",
    [hook?.body?.url, secret.length >= 32, hook?.body?.allowed_updates], [`${base}/telegram/updates`, true, ["message", "callback_query", "my_chat_member"]]);
  const startA = new URL(await go(`${base}/add?device=${a.device}&to=telegram`));
  const code = startA.searchParams.get("start") ?? "";
  same("telegram: the Telegram button opens the chat with Superpower's bot, with a one-time code", [startA.origin + startA.pathname, code.length >= 20], ["https://t.me/SuperpowerTestBot", true]);
  same("telegram: an update without the secret word, or with another, is refused", [(await update(tgMessage(111, `/start ${code}`), "")).status, (await update(tgMessage(111, `/start ${code}`), "not-the-word")).status], [401, 401]);
  same("telegram: pressing Start (the bot hears \"/start <code>\") is answered at once", (await update(tgMessage(111, `/start ${code}`))).status, 200);
  const paired = await until(() => da.heard.find((h) => h.event === "installed" && h.app === "telegram"), (h) => !!h);
  const hi = await until(() => telegram.calls.find((c) => c.method === "sendMessage" && c.body.chat_id === 111), (c) => !!c);
  same("telegram: it pairs that chat with the code's desktop, and the bot says so in the chat", [paired?.chat, /Paired with your Superpower/.test(String(hi?.body?.text))], [{ app: "telegram", id: "111", name: "your chat with Superpower", installer: "555" }, true]);
  note(`Telegram pairing: the desktop's Telegram button opened https://t.me/SuperpowerTestBot?start=<code>; pressing Start sent the bot "/start <code>", the relay linked chat 111 to device ${a.device.slice(0, 6)}…, and the bot wrote "${String(hi?.body?.text)}"`);
  await update(tgMessage(222, `/start ${code}`, 666));
  const old = await until(() => telegram.calls.find((c) => c.method === "sendMessage" && c.body.chat_id === 222), (c) => !!c);
  same("telegram: a code works once (another chat using it is told the link is old, and is not paired)", [/link is old/.test(String(old?.body?.text)), (await db.call("relay.chats")).chats?.telegram], [true, null]);
  const startB = new URL(await go(`${base}/add?device=${b.device}&to=telegram`));
  await update(tgMessage(333, `/start ${startB.searchParams.get("start")}`, 777));
  await until(() => db.heard.find((h) => h.event === "installed" && h.app === "telegram"), (h) => !!h);

  await update(tgMessage(111, "make checkout faster"));
  const tgot = await until(() => da.of("telegram"), (e) => e.length > 0);
  same("telegram: a message in the chat reaches that chat's desktop, as Telegram's own update", tgot[0]?.payload?.message?.text, "make checkout faster");
  await wait(200);
  same("telegram: the other chat's desktop hears nothing of it", db.of("telegram").length, 0);
  await update({ update_id: ++tgUpdate, callback_query: { id: "cb-1", from: { id: 555 }, message: { message_id: 42, chat: { id: 111, type: "private" } }, data: "q.1|1" } });
  const tpress = await until(() => da.of("telegram").find((e) => e.payload?.callback_query), (e) => !!e);
  const answered = telegram.calls.find((c) => c.method === "answerCallbackQuery");
  same("telegram: a button press is answered at once (the button stops spinning) and reaches the desktop", [answered?.body?.callback_query_id, tpress?.payload?.callback_query?.data], ["cb-1", "q.1|1"]);
  const tsent = await da.call("telegram.sendMessage", { chat_id: "111", text: "On it.", reply_parameters: { message_id: tgMsg } });
  const tposted = telegram.calls.filter((c) => c.method === "sendMessage").at(-1);
  same("telegram: the desktop's reply is sent by the bot into its own chat", [tsent.ok, tposted?.body?.chat_id, tposted?.body?.text], [true, "111", "On it."]);
  note(`Telegram message: "make checkout faster" in chat 111 reached device ${a.device.slice(0, 6)}… only; the reply "On it." was sent by the bot into chat 111.`);
  const tcount = telegram.calls.length;
  const tother = await da.call("telegram.sendMessage", { chat_id: "333", text: "hello" });
  const tdel = await da.call("telegram.deleteMessage", { chat_id: "111", message_id: 1 });
  same("telegram: a call into another chat, or not on the short list, is refused without asking Telegram", [tother.ok, /not_allowed/.test(String(tother.error)), tdel.ok, telegram.calls.length === tcount], [false, true, false, true]);
  await update({ update_id: ++tgUpdate, my_chat_member: { chat: { id: 111, type: "private" }, from: { id: 555 }, new_chat_member: { status: "kicked" } } });
  const tgone = await until(() => da.heard.find((h) => h.event === "uninstalled" && h.app === "telegram"), (h) => !!h);
  same("telegram: the bot blocked or taken out tells its desktop", !!tgone, true);
  for (const d of [da, db]) d.close();

  // ════ THE FRONTS, END TO END ════
  const c = await pair();
  const addC = new URL(await go(`${base}/add?device=${c.device}&to=discord`));
  await web(`${base}/discord/install?code=code-${G3}&state=${addC.searchParams.get("state")}`);
  await update(tgMessage(444, `/start ${new URL(await go(`${base}/add?device=${c.device}&to=telegram`)).searchParams.get("start")}`, 888));
  const deviceFile = join(dir, "relay-device.json"), sock = join(dir, "b.sock"), installFile = join(dir, "install.json");
  writeFileSync(deviceFile, JSON.stringify({ relay: base, ...c }), { mode: 0o600 });
  mkdirSync(join(dir, "projects", "shop"), { recursive: true });
  writeFileSync(installFile, JSON.stringify({
    version: 2, owner: "pat", github: { owner: "acme" },
    people: { pat: { name: "Pat", level: "owner", ids: { discord: `7${G3}`, telegram: "888" } } },
    paths: { projects: join(dir, "projects"), work: join(dir, "work"), data: join(dir, "data"), secrets: dir },
    projects: { shop: { name: "Shop", goal: "Sell more shoes", reviewBy: "owner", manager: "lead", board: "superpower", folders: { code: join(dir, "projects", "shop") }, places: [{ front: "discord", channel: C3 }, { front: "telegram", channel: "444" }] } },
    front: { secretFile: join(dir, "secret"), slackKeysFile: join(dir, "no-keys.env"), relayDevice: deviceFile },
    board: { name: "superpower", folder: join(dir, "board"), socket: sock },
  }));
  const board = await start([bin("board.ts"), "superpower", join(dir, "board"), sock], /ready on/, { SUPERPOWER_INSTALL: installFile });
  procs.push(board.child);
  const fronts = await start([bin("fronts.ts"), "discord", "telegram"], /fronts ready/, { SUPERPOWER_INSTALL: installFile });
  procs.push(fronts.child);
  await until(() => fronts.said(), (s) => /connected through the relay/.test(s));
  same("front: the Discord and Telegram fronts start through the relay, with no key of their own", [fronts.ready, /connected through the relay/.test(fronts.said())], [true, true]);
  discord.emit("MESSAGE_CREATE", { id: "1400000000000000501", channel_id: C3, guild_id: G3, author: { id: `7${G3}` }, content: "Make the shoe page load faster", timestamp: new Date().toISOString() });
  const wire = lineSocket(sock, { name: "board", timeoutMs: 5000, retryMs: 60_000 });
  const tasks = await until(() => boardClient("superpower", wire).tasks(), (l) => l.length > 0);
  same("front: a message in Discord, through the relay, becomes a task with the owner's words", tasks[0]?.title?.includes("Make the shoe page load faster"), true);
  const dAnswer = await until(() => discord.calls.filter((x) => x.method === "POST" && x.path.endsWith(`/channels/${C3}/messages`)), (l) => l.length > 0);
  same("front: its answer reaches Discord as a reply to the owner's message, posted by the bot", [/On the task list as #1/.test(String(dAnswer[0]?.body?.content)), dAnswer[0]?.body?.message_reference?.message_id, dAnswer[0]?.auth === `Bot ${app.bot}`], [true, "1400000000000000501", true]);
  note(`Discord, end to end: the owner wrote "Make the shoe page load faster" in Kim's Studio; it became task #1 on the board, and the front's answer "${String(dAnswer[0]?.body?.content).slice(0, 80)}" came back as a reply to it.`);
  await update(tgMessage(444, "Add a size guide", 888, "private"));
  const tasks2 = await until(() => boardClient("superpower", wire).tasks(), (l) => l.length > 1);
  same("front: a message in Telegram, through the relay, becomes a task with the owner's words", tasks2.some((t) => t.title.includes("Add a size guide")), true);
  const tAnswer = await until(() => telegram.calls.filter((x) => x.method === "sendMessage" && x.body.chat_id === "444" && /task list/.test(String(x.body.text))), (l) => l.length > 0);
  same("front: its answer reaches Telegram as a reply to the owner's message", [/On the task list as #2/.test(String(tAnswer[0]?.body?.text)), tAnswer[0]?.body?.reply_parameters?.message_id], [true, tgMsg]);
  note(`Telegram, end to end: the owner wrote "Add a size guide" in chat 444; it became task #2 on the board, and the front's answer "${String(tAnswer[0]?.body?.text).slice(0, 80)}" came back as a reply to it.`);

  // ── the same cards, buttons and Go asks as Slack (a worker's question, played by sending the board its requests) ──
  const call = (m: string, p: Record<string, unknown>) => wire.call(m, p);
  const c2 = boardClient("superpower", wire);
  await call("task.reassign", { id: 1, agent: "worker-1", by: "manager" });
  await call("task.ask", { id: 1, agent: "worker-1", to: "user", about: "the image size", known: "big images are slow", question: "Shrink the hero_image to #7 size?", options: ["Yes", "No"], default: "Yes" });
  const dCard = await until(() => discord.calls.find((x) => x.method === "POST" && x.path.endsWith(`/channels/${C3}/messages`) && /Shrink/.test(String(x.body?.content))), (x) => !!x);
  same("discord card: the question goes out as one card in the ask's thread (a reply to it), one button per choice, its words escaped where Discord would misread them",
    [dCard?.body?.message_reference?.message_id, (dCard?.body?.components?.[0]?.components ?? []).map((b: any) => b.label), /hero\\_image to #7 size\?/.test(String(dCard?.body?.content))], ["1400000000000000501", ["Yes", "No"], true]);
  const dKey = String(dCard?.body?.components?.[0]?.components?.[0]?.custom_id ?? "none|0");
  const dCardId = String(dCard?.answer?.id ?? "");
  discord.emit("INTERACTION_CREATE", { id: "1500000000000000700", token: "press-member", type: 3, guild_id: G3, channel_id: C3, member: { user: { id: "1999" } }, data: { custom_id: dKey }, message: { id: dCardId, message_reference: { message_id: "1400000000000000501" } } });
  const refusedLine = await until(() => discord.calls.find((x) => x.path.includes("/webhooks/") && x.path.endsWith("/press-member")), (x) => !!x);
  same("discord card: someone else's press is refused with a line only they see, and the question stays open", [refusedLine?.body?.flags, /Only the owner/.test(String(refusedLine?.body?.content)), (await c2.task(1)).questions.at(-1)?.answer], [64, true, undefined]);
  discord.emit("INTERACTION_CREATE", { id: "1500000000000000701", token: "press-owner", type: 3, guild_id: G3, channel_id: C3, member: { user: { id: `7${G3}` } }, data: { custom_id: dKey }, message: { id: dCardId } });
  const dAnswered = await until(() => c2.task(1), (t) => t.questions.at(-1)?.answer !== undefined);
  const dClosed = await until(() => discord.calls.find((x) => x.method === "PATCH" && x.path.startsWith(`/api/v10/channels/${C3}/messages/`)), (x) => !!x);
  same("discord card: the owner's press answers it, and the card then says what was chosen with no buttons left", [dAnswered.questions.at(-1)?.answer, /chose Yes/.test(String(dClosed?.body?.content)), dClosed?.body?.components], ["Yes", true, []]);
  note(`Discord, a card: the worker's question "Shrink the hero_image to #7 size?" went out as a card with Yes and No buttons; a member's press got a line only they saw; the owner's press answered "Yes" on the board, and the card was edited to "${String(dClosed?.body?.content).slice(0, 60)}" with its buttons gone.`);

  await call("task.reassign", { id: 2, agent: "worker-1", by: "manager" });
  await call("task.ask", { id: 2, agent: "worker-1", to: "user", about: "the guide", known: "sizes differ by brand", question: "Show sizes in cm? refuse-format", options: ["Yes", "No"], default: "Yes" });
  const tCards = await until(() => telegram.calls.filter((x) => x.method === "sendMessage" && /Show sizes/.test(String(x.body?.text))), (l) => l.length > 1);
  const tCard = tCards.at(-1);
  same("telegram card: the question goes out as one card in the ask's thread, a button a row; words Telegram cannot read as formatted are sent again plain",
    [tCards[0]?.body?.parse_mode, tCard?.body?.parse_mode, tCard?.body?.reply_parameters?.message_id, (tCard?.body?.reply_markup?.inline_keyboard ?? []).map((r: any) => r[0].text)], ["HTML", undefined, tgMsg, ["Yes", "No"]]);
  const tKey = String(tCard?.body?.reply_markup?.inline_keyboard?.[0]?.[0]?.callback_data ?? "none|0");
  const tCardMsg = Number(tCard?.answer?.result?.message_id ?? 0);
  await update({ update_id: ++tgUpdate, callback_query: { id: "cb-owner", from: { id: 888 }, message: { message_id: tCardMsg, chat: { id: 444, type: "private" } }, data: tKey } });
  const tAnswered = await until(() => c2.task(2), (t) => t.questions.at(-1)?.answer !== undefined);
  const tClosed = await until(() => telegram.calls.find((x) => x.method === "editMessageText" && x.body?.chat_id === "444"), (x) => !!x);
  same("telegram card: the owner's press answers it, and the card then says what was chosen with no buttons left", [tAnswered.questions.at(-1)?.answer, /chose Yes/.test(String(tClosed?.body?.text)), tClosed?.body?.reply_markup], ["Yes", true, { inline_keyboard: [] }]);
  await update(tgMessage(444, "Use the brand's own chart", 888, "private", tCardMsg));
  const noted = await until(() => c2.task(2), (t) => t.notes.some((n) => n.text === "Use the brand's own chart"));
  same("telegram thread: the owner's reply to the card lands on that task (a thread followed through replies)", noted.notes.some((n) => n.text === "Use the brand's own chart" && n.author === "owner"), true);
  note(`Telegram, a card: the worker's question went out with Yes and No buttons (sent again as plain words when Telegram refused the formatting); the owner's press answered "Yes" on the board and the card was edited to "${String(tClosed?.body?.text).slice(0, 60)}"; the owner's reply to the card landed on task #2.`);

  // ── the connectChat path: `superpower telegram add` on a computer with no device yet (fronts chatAddLink) ──
  const fresh = join(dir, "fresh"), freshInstall = join(fresh, "install.json");
  mkdirSync(fresh, { recursive: true });
  writeFileSync(freshInstall, JSON.stringify({
    version: 2, owner: "pat", github: { owner: "acme" },
    people: { pat: { name: "Pat", level: "owner", ids: { telegram: "999" } } },
    paths: { projects: join(dir, "projects"), work: join(fresh, "work"), data: join(fresh, "data"), secrets: fresh },
    projects: { shop: { name: "Shop", goal: "Sell more shoes", reviewBy: "owner", manager: "lead", board: "superpower", folders: { code: join(dir, "projects", "shop") }, places: [{ front: "telegram", channel: "999" }] } },
    front: { secretFile: join(fresh, "secret"), slackKeysFile: join(fresh, "no-keys.env") },
    board: { name: "superpower", folder: join(fresh, "board"), socket: join(fresh, "b.sock") },
  }));
  const adding = await start([bin("superpower"), "telegram", "add", "--relay", base], /press Start:\s+\S+/, { SUPERPOWER_INSTALL: freshInstall, SUPERPOWER_NO_OPEN: "1" });
  procs.push(adding.child);
  const shown = /press Start:\s+(\S+)/.exec(adding.said())?.[1] ?? "";
  same("connect: on a computer with no device yet, the one call pairs it and gives the t.me link with a fresh code", [adding.ready, /^https:\/\/t\.me\/SuperpowerTestBot\?start=[\w-]{20,}$/.test(shown)], [true, true]);
  await update(tgMessage(999, `/start ${new URL(shown || "http://x/").searchParams.get("start")}`, 999));
  const done = await until(() => adding.said(), (x) => /now goes through its bot/.test(x));
  same("connect: pressing Start finishes it, and the install now points at this computer's device",
    [/Superpower is in your chat with Superpower/.test(done), /"relayDevice":\s*"[^"]*slack-relay-device\.json"/.test(readFileSync(freshInstall, "utf8"))], [true, true]);
} finally {
  for (const p of procs) await stop(p);
  await discord.close();
  await telegram.close();
  rmSync(dir, { recursive: true, force: true });
}

if (process.env.RECORD) writeFileSync(process.env.RECORD, `# pairing, a message and a reply on each app, recorded against the stand-in Discord and Telegram\n\n` +
  `Until the owner makes the real Superpower Discord bot and Telegram bot, these are the stand-ins of proof/checks/chat-stand-ins.ts,\n` +
  `answering the way Discord and Telegram answer. Written by \`RECORD=<file> node proof/checks/relay-chats.ts\` on ${new Date().toISOString().slice(0, 10)}.\n\n` +
  record.map((l) => `- ${l}`).join("\n") + `\n\nResult: ${failed ? `${failed} check(s) failed` : "every check passed"}.\n`);
console.log(failed ? `${failed} relay chat check(s) failed` : "all relay chat checks passed");
process.exit(failed ? 1 : 0);
