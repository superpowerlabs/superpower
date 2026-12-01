/**
 * ═══ THE SLACK RELAY ═══
 *
 * One small web service for the one published Superpower Slack app, so a customer never makes a Slack app or copies a
 * key. It does four things:
 *   1. Pairing: a desktop asks for a device (POST /devices) and gets an id, a secret (shown once) and its own
 *      "Add to Slack" link (/add?device=…), which sends the person to Slack's own Allow page.
 *   2. The install: Slack sends the person back to /slack/install with a one-time code; the relay turns it into the
 *      workspace's key, keeps it encrypted (relay/store.ts) and tells the desktop.
 *   3. Slack to desktop: Slack sends events to /slack/events and button presses to /slack/interactive. Each one is
 *      checked against the app's signing secret, answered at once, and passed to that workspace's desktop over the
 *      connection the desktop opened (/connect), in the same shape Slack's own app connection uses, so the Slack front
 *      handles both ways in alike. A desktop that is away gets what came for it (up to QUEUE_MAX, for QUEUE_MS) when it
 *      comes back. Nothing on the person's computer ever accepts a connection.
 *   4. Desktop to Slack: the desktop's calls come back over the same connection and are made with its workspace's key,
 *      only from a short list (relay/slack.ts), plus making the team's channel.
 * One Node process and one database file. It knows nothing of tasks; it only carries messages.
 *
 * The same for one Superpower Discord bot and one Telegram bot, shared by every customer (relay/discord.ts,
 * relay/telegram.ts): /add?device=…&to=discord or &to=telegram, Discord's way back (/discord/install), Telegram's
 * updates (/telegram/updates), the bot's one connection to Discord, and the desktop's Discord and Telegram calls, each
 * only into that desktop's own server or chat. They reach the desktop as envelopes of type "discord" ({ t, d }) and
 * "telegram" (Telegram's update), over the same connection.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { acceptUpgrade, type LiveConnection } from "../common/websocket.ts";
import { letterPicture } from "../common/letter-picture.ts";
import { openStore, type RelayStore, type Workspace } from "./store.ts";
import { allowPage, desktopCall, finishInstall, fromSlack, makeChannel, slackWeb, type SlackApp } from "./slack.ts";
import { FROM_WEBSITE, KEPT_MAX } from "./store.ts";
import { ackPress, addPage, channelServers, desktopDiscordCall, finishAdd, gateway, makeDiscordChannel, type DiscordApp, type Gateway } from "./discord.ts";
import { chatOf, desktopTelegramCall, fromTelegram, pairingCode, setUpdatesAddress, startLink, telegramWeb, updateSecret, type TelegramBot } from "./telegram.ts";
import type { Chat, ChatApp } from "./store.ts";

export interface RelaySettings {
  /** where it listens (127.0.0.1 behind the tunnel) */
  host: string;
  port: number;
  /** its public address, with no slash at the end (Slack's pages send people back here) */
  publicUrl: string;
  /** the database file (":memory:" in the checks) */
  dataFile: string;
  /** 32 bytes that encrypt each workspace's key */
  key: Buffer;
  app: SlackApp;
  /** the one Discord bot (blank keys: adding it is refused until they are in) */
  discord?: DiscordApp;
  /** the one Telegram bot (no key: pairing is refused until it is in) */
  telegram?: TelegramBot;
  /** the address of Discord's bot connection, in the checks (asked of Discord when not given) */
  discordGateway?: string;
  log?: (line: string) => void;
  now?: () => number;
  /** (#601) How the relay's own lines in Slack are signed (the team's manager, #600): the name shown and its picture. */
  speaker?: { name: string; icon: string };
  /** (#601) Where people download the app (the relay's own lines point there). */
  download?: string;
}

export interface Relay {
  port: number;
  store: RelayStore;
  /** Devices connected now. */
  online(): string[];
  close(): Promise<void>;
}

const QUEUE_MAX = 200, QUEUE_MS = 10 * 60_000, MAX_BODY = 1 << 20, HELLO_MS = 10_000;
/** New devices from one address in an hour, at most (pairing is a person setting up, not a loop). */
const DEVICES_PER_HOUR = 20;

/** Breaks the checks plant (proof/checks/relay.ts). Never set in the service. */
export const relaySeams = { breakFor: "" as "" | "any_device" | "to_everyone" };

/**
 * (#601) Who may tie a workspace to a computer, and the ONE place it is decided: the first install; the computer it is
 * already tied to (installed again); or the person who added Superpower to that workspace (moving it to their new
 * computer, or linking it after adding it from the website). Anyone else is never linked on guesswork: the person who
 * added Superpower is asked in Slack, with a button only their press counts for.
 */
export function linkRule(existing: { device: string | null; installer: string } | null, device: string, presser: string): "link" | "ask" {
  if (!existing || existing.device === device || existing.installer === presser) return "link";
  return "ask";
}

const page = (title: string, words: string) => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title>
<body style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:520px;margin:80px auto;padding:0 20px;color:#16131f">
<h1 style="font-size:26px">${title}</h1><p style="font-size:17px;line-height:1.5;color:#4d475f">${words}</p></body>`;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export async function startRelay(s: RelaySettings): Promise<Relay> {
  const log = s.log ?? (() => {});
  const now = s.now ?? Date.now;
  const store = openStore(s.dataFile, s.key);
  const conns = new Map<string, LiveConnection>();
  const queued = new Map<string, Array<{ at: number; text: string }>>();
  const paired = new Map<string, number[]>();
  const redirect = `${s.publicUrl}/slack/install`;
  let envelopes = 0;

  /** Hands one message to a device now, or keeps it for when it comes back. */
  const toDevice = (device: string, msg: Record<string, unknown>) => {
    const text = JSON.stringify(msg), c = conns.get(device);
    if (c?.open && c.send(text)) return;
    const q = (queued.get(device) ?? []).filter((x) => now() - x.at < QUEUE_MS);
    q.push({ at: now(), text });
    queued.set(device, q.slice(-QUEUE_MAX));
  };
  /** Slack's envelope to the desktop of `team`; to no one when no desktop has it. */
  const toTeam = (team: string, type: "events_api" | "interactive", payload: unknown) => {
    const envelope = { envelope_id: `r${++envelopes}`, type, payload };
    if (relaySeams.breakFor === "to_everyone") { for (const d of conns.keys()) toDevice(d, envelope); return; }
    const w = store.workspace(team);
    if (w?.device) toDevice(w.device, envelope);
    else if (w && type === "events_api") void waiting(w, payload as Record<string, any>);
    else log(`relay: an envelope for a workspace with no desktop (${team}), not passed on`);
  };
  /** (#601) A line from the team's manager in Slack (signed as him, #600), with a workspace's own key. */
  const speaker = s.speaker ?? { name: "Max (Superpower)", icon: `${s.publicUrl}/avatar/Max.png` };
  const download = s.download ?? "https://superpower.io";
  const maxSays = (w: Workspace, params: Record<string, unknown>) => slackWeb(s.app.api, "chat.postMessage", { unfurl_links: false, ...params, username: speaker.name, icon_url: speaker.icon }, w.token)
    .then((a) => { if (!a.ok) log(`relay: Max's line in ${w.team} was refused: ${String(a.error ?? "")}`); return a; }, (e) => { log(`relay: Max's line in ${w.team} failed: ${(e as Error).message}`); return { ok: false }; });
  /** (#601) A workspace tied to `device`: told so, given what was kept while it waited, and Max says so in Slack. */
  const slackLinked = async (w: Workspace, device: string, waited: boolean) => {
    toDevice(device, { type: "relay", event: "installed", workspace: about(w) });
    const kept = store.takeKept(w.team, now());
    for (const k of kept) toDevice(device, { envelope_id: `r${++envelopes}`, type: "events_api", payload: JSON.parse(k) });
    if (waited && w.channel) await maxSays(w, { channel: w.channel, text: `Your computer is linked: the team is at work.${kept.length ? ` I've handed over the ${kept.length === 1 ? "message" : `${kept.length} messages`} you sent while it was away.` : ""}` });
  };
  /** (#601) A person's message to a workspace still waiting for a computer: kept, and Max says so in its thread. */
  const waiting = async (w: Workspace, envelope: Record<string, any>) => {
    const e = envelope.event ?? {};
    if (e.type !== "message" || e.subtype || e.bot_id || !e.user || e.user === w.botUser) return;
    const kept = store.keep(w.team, JSON.stringify(envelope), now());
    await maxSays(w, { channel: e.channel, thread_ts: e.thread_ts ?? e.ts, text: kept
      ? `Got it. I'm waiting for your computer: open Superpower on it (download: ${download}) and it links itself to this Slack. Your message is kept until then, and the team starts on it as soon as it links.`
      : `I'm still waiting for your computer, and I'm already keeping the most I can (${KEPT_MAX} messages), so this one is not kept: please send it again once Superpower is open on your computer (download: ${download}).` });
  };
  const about = (w: Workspace | null) => w ? { team: w.team, teamName: w.teamName, botUser: w.botUser, installer: w.installer } : null;
  /** Discord and Telegram */
  const aboutChat = (c: Chat | null) => c ? { app: c.app, id: c.id, name: c.name, installer: c.installer } : null;
  const chatsOf = (device: string) => ({ discord: aboutChat(store.chatOfDevice("discord", device)), telegram: aboutChat(store.chatOfDevice("telegram", device)) });
  const discordOn = !!(s.discord?.applicationId && s.discord.clientSecret && s.discord.botToken);
  const telegramOn = !!(s.telegram?.token && s.telegram.name);
  const tgSecret = updateSecret(s.key);
  const servers = s.discord ? channelServers(s.discord) : null;
  /** each server's recent button presses (Discord lets a press be answered for 15 minutes) */
  const presses = new Map<string, Map<string, number>>();
  const pressesOf = (server: string) => { const m = presses.get(server) ?? new Map<string, number>(); for (const [t, at] of m) if (now() - at > 15 * 60_000) m.delete(t); presses.set(server, m); return m; };
  /** One envelope of app `app` to the desktop linked to chat `id`; to no one when none is. */
  const toChat = (app: ChatApp, id: string, payload: unknown) => {
    const c = store.chat(app, id);
    if (c) toDevice(c.device, { envelope_id: `r${++envelopes}`, type: app, payload });
    else log(`relay: a ${app} message for a ${app === "discord" ? "server" : "chat"} with no desktop, dropped`);
  };
  const linked = (app: ChatApp, chat: Chat) => {
    store.saveChat(chat);
    log(`relay: ${app} ${chat.id} linked to ${chat.device}`);
    toDevice(chat.device, { type: "relay", event: "installed", app, chat: aboutChat(chat) });
  };
  const unlinked = (app: ChatApp, id: string) => {
    const c = store.chat(app, id);
    if (c && store.dropChat(app, id)) { log(`relay: ${app} ${id} removed the bot`); toDevice(c.device, { type: "relay", event: "uninstalled", app, id }); }
  };
  let bot: Gateway | null = null;
  if (s.discord && discordOn) bot = gateway(s.discord, (t, d) => {
    if (t === "GUILD_DELETE" && d.unavailable !== true) return unlinked("discord", String(d.id ?? ""));
    if (t !== "MESSAGE_CREATE" && t !== "INTERACTION_CREATE") return;
    const server = String(d.guild_id ?? "");
    if (!server) return;
    if (d.channel_id) servers?.learn(String(d.channel_id), server);
    if (t === "INTERACTION_CREATE") {
      if (d.token) pressesOf(server).set(String(d.token), now());
      void ackPress(s.discord!, d).catch((e) => log(`relay: a Discord press was not acknowledged: ${(e as Error).message}`));
    }
    toChat("discord", server, { t, d });
  }, log, s.discordGateway);
  if (s.telegram && telegramOn) void setUpdatesAddress(s.telegram, `${s.publicUrl}/telegram/updates`, tgSecret)
    .then((a) => log(a.ok ? "relay: Telegram sends the bot's updates here" : `relay: Telegram did not take the updates address: ${String(a.description ?? "no reason given")}`), (e) => log(`relay: Telegram's updates address was not set: ${(e as Error).message}`));

  const readBody = (req: IncomingMessage): Promise<string | null> => new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => { size += c.length; if (size > MAX_BODY) { resolve(null); req.destroy(); } else chunks.push(c); });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", () => resolve(null));
  });
  const send = (res: ServerResponse, status: number, body: string, type = "application/json") => { res.writeHead(status, { "content-type": type, "cache-control": "no-store" }); res.end(body); };

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://relay");
    const where = `${req.method} ${url.pathname}`;
    /** (#600) each agent's picture in Slack (one app, each agent under its own name): its letter on its colour */
    const avatar = req.method === "GET" ? /^\/avatar\/([^/]{1,60})\.png$/.exec(url.pathname) : null;
    if (avatar) {
      let name = "";
      try { name = decodeURIComponent(avatar[1]!); } catch { /* not a name */ }
      if (!/^[\p{L}][\p{L}'-]{0,19}$/u.test(name)) return send(res, 404, "");
      res.writeHead(200, { "content-type": "image/png", "cache-control": "public, max-age=86400" });
      return void res.end(letterPicture(name, 128));
    }
    if (where === "GET /health") return send(res, 200, JSON.stringify({ ok: true, online: conns.size }));
    if (where === "POST /devices") {
      const from = String(req.headers["cf-connecting-ip"] ?? req.socket.remoteAddress ?? "");
      const recent = (paired.get(from) ?? []).filter((t) => now() - t < 3_600_000);
      if (recent.length >= DEVICES_PER_HOUR) return send(res, 429, JSON.stringify({ ok: false, error: "too many new devices from here this hour" }));
      paired.set(from, [...recent, now()]);
      const d = store.newDevice(now());
      log(`relay: new device ${d.device}`);
      return send(res, 200, JSON.stringify({ ok: true, device: d.device, secret: d.secret, add: `${s.publicUrl}/add?device=${encodeURIComponent(d.device)}`, connect: `${s.publicUrl.replace(/^http/, "ws")}/connect` }));
    }
    if (where === "GET /add" && (url.searchParams.get("to") === "discord" || url.searchParams.get("to") === "telegram")) {
      const app = url.searchParams.get("to") as ChatApp, word = app === "discord" ? "Discord" : "Telegram";
      if (app === "discord" ? !discordOn : !telegramOn) return send(res, 503, page("Not ready yet", `Superpower's ${word} bot is being set up. Try again in a little while.`), "text/html");
      const device = url.searchParams.get("device") ?? "";
      if (!/^d_[\w-]{6,40}$/.test(device) || !store.hasDevice(device)) return send(res, 404, page("This link isn't right", `Open Superpower and press <b>${word}</b> again.`), "text/html");
      res.writeHead(302, { location: addLinkFor(app, device), "cache-control": "no-store" });
      return void res.end();
    }
    if (where === "GET /discord/install") {
      const state = url.searchParams.get("state") ?? "", code = url.searchParams.get("code") ?? "";
      const device = state ? store.finishInstall(state, now(), "discord") : null;
      if (!device) return send(res, 400, page("This link is old", "Open Superpower and press <b>Discord</b> again."), "text/html");
      if (!code) {
        toDevice(device, { type: "relay", event: "not_added", app: "discord", why: url.searchParams.get("error") ?? "cancelled" });
        return send(res, 200, page("Superpower wasn't added", "Nothing changed in your Discord. Go back to Superpower to try again."), "text/html");
      }
      try {
        const got = await finishAdd(s.discord!, code, `${s.publicUrl}/discord/install`);
        linked("discord", { app: "discord", id: got.id, name: got.name, device, installer: got.installer, installedAt: now() });
        return send(res, 200, page("Superpower is in your Discord", `It's added to <b>${esc(got.name || "your server")}</b>. You can close this tab and go back to Superpower.`), "text/html");
      } catch (e) {
        log(`relay: Discord add failed: ${(e as Error).message}`);
        toDevice(device, { type: "relay", event: "not_added", app: "discord", why: (e as Error).message });
        return send(res, 502, page("Discord didn't finish adding Superpower", "Go back to Superpower and press <b>Discord</b> again."), "text/html");
      }
    }
    if (where === "POST /telegram/updates") {
      const body = await readBody(req);
      if (body === null) return send(res, 413, "");
      if (!telegramOn || !fromTelegram(tgSecret, req.headers)) return send(res, 401, "");
      let u: Record<string, any>;
      try { u = JSON.parse(body); } catch { return send(res, 400, ""); }
      send(res, 200, "");
      return telegramUpdate(u);
    }
    if (where === "GET /add") {
      if (!s.app.clientId) return send(res, 503, page("Not ready yet", "Superpower's Slack app is being set up. Try again in a little while."), "text/html");
      /** (#601) from the website, with no computer yet: the workspace waits for one */
      if (!url.searchParams.has("device")) {
        res.writeHead(302, { location: allowPage(s.app, redirect, store.startInstall(FROM_WEBSITE, now())), "cache-control": "no-store" });
        return void res.end();
      }
      const device = url.searchParams.get("device") ?? "";
      if (!/^d_[\w-]{6,40}$/.test(device) || !store.hasDevice(device)) return send(res, 404, page("This link isn't right", "Open Superpower and press <b>Add to Slack</b> again."), "text/html");
      res.writeHead(302, { location: allowPage(s.app, redirect, store.startInstall(device, now())), "cache-control": "no-store" });
      return void res.end();
    }
    if (where === "GET /slack/install") {
      const state = url.searchParams.get("state") ?? "", code = url.searchParams.get("code") ?? "";
      const device = state ? store.finishInstall(state, now()) : null;
      if (!device) return send(res, 400, page("This link is old", "Open Superpower and press <b>Add to Slack</b> again."), "text/html");
      if (!code) {
        toDevice(device, { type: "relay", event: "not_added", why: url.searchParams.get("error") ?? "cancelled" });
        return send(res, 200, page("Superpower wasn't added", "Nothing changed in your Slack. Go back to Superpower to try again."), "text/html");
      }
      try {
        const got = await finishInstall(s.app, code, redirect);
        const existing = store.workspace(got.team);
        const wsName = esc(got.teamName || "your workspace");
        if (device === FROM_WEBSITE) {
          /** (#601) website first: the workspace waits for a computer; Max says how to start, in #team-superpower */
          if (existing?.device) {
            store.saveWorkspace({ ...existing, token: got.token, teamName: got.teamName });
            return send(res, 200, page("Superpower is already in your Slack", `It's in <b>${wsName}</b> and linked to your computer. Nothing more to do.`), "text/html");
          }
          let channel = existing?.channel ?? null;
          if (!channel) { try { channel = (await makeChannel(s.app.api, got.token, "team-superpower", got.installer)).channel; } catch (e) { log(`relay: #team-superpower was not made in ${got.team}: ${(e as Error).message}`); } }
          store.saveWorkspace({ ...got, installer: existing?.installer ?? got.installer, device: null, installedAt: now(), channel });
          log(`relay: ${got.team} added from the website; it waits for a computer`);
          const w = store.workspace(got.team)!;
          if (channel && !existing) await maxSays(w, { channel, text: `Hi <@${w.installer}>, I'm Max, your team's manager. I'm ready to work. To start, open Superpower on your computer (download: ${download}) and it links itself to this Slack, no codes. Anything you write here before then is kept for the team.` });
          return send(res, 200, page("Superpower is in your Slack", `It's added to <b>${wsName}</b>. Next, download Superpower for your computer from <a href="${download}">superpower.io</a> and open it: it finds this Slack by itself.`), "text/html");
        }
        if (linkRule(existing, device, got.installer) === "ask") {
          /** (#601) not the person who added Superpower: nothing is linked; they are asked, in Slack */
          if (!existing?.channel) {
            toDevice(device, { type: "relay", event: "not_added", why: "someone else added Superpower to this Slack; they add it from their own computer" });
            return send(res, 200, page("Ask the person who added Superpower", `Superpower is already in <b>${wsName}</b>, added by someone else. Ask them to link it from their computer.`), "text/html");
          }
          const id = store.askLink(got.team, device, got.installer, now());
          await maxSays(existing, { channel: existing.channel, text: `<@${existing.installer}>, <@${got.installer}> wants to link their computer to Superpower in this Slack. Only you can say yes.`,
            blocks: [{ type: "section", text: { type: "mrkdwn", text: `<@${existing.installer}>, <@${got.installer}> wants to link their computer to Superpower in this Slack. Only you can say yes.` } },
              { type: "actions", elements: [{ type: "button", style: "primary", text: { type: "plain_text", text: "Link this computer" }, action_id: `relay.link|${id}|yes`, value: "yes" }, { type: "button", text: { type: "plain_text", text: "Don't" }, action_id: `relay.link|${id}|no`, value: "no" }] }] });
          toDevice(device, { type: "relay", event: "asked", why: "the person who added Superpower to this Slack is asked to say yes" });
          return send(res, 200, page("Almost there", `Superpower is already in <b>${wsName}</b>. We've asked the person who added it, in #team-superpower, to link your computer. You'll see it here as soon as they say yes.`), "text/html");
        }
        const was = existing?.device ?? null;
        store.saveWorkspace({ ...got, installer: existing?.installer ?? got.installer, device, installedAt: now(), channel: existing?.channel ?? null });
        if (was && was !== device) toDevice(was, { type: "relay", event: "uninstalled", team: got.team });
        log(`relay: ${got.team} ${existing && !was ? "linked (it had waited)" : "installed"} for ${device}`);
        await slackLinked(store.workspace(got.team)!, device, !!existing && !was);
        return send(res, 200, page(existing && !was ? "Your computer is linked" : "Superpower is in your Slack", existing && !was ? `Superpower in <b>${wsName}</b> is linked to this computer. You can close this tab.` : `It's added to <b>${wsName}</b>. You can close this tab and go back to Superpower.`), "text/html");
      } catch (e) {
        log(`relay: install failed: ${(e as Error).message}`);
        toDevice(device, { type: "relay", event: "not_added", why: (e as Error).message });
        return send(res, 502, page("Slack didn't finish adding Superpower", "Go back to Superpower and press <b>Add to Slack</b> again."), "text/html");
      }
    }
    if (where === "POST /slack/events" || where === "POST /slack/interactive") {
      const body = await readBody(req);
      if (body === null) return send(res, 413, "");
      /** Slack's address check is echoed even before the signature: Slack sends it when the app is first made, before
       *  its signing secret is in the relay's keys file, and the answer is only the words Slack sent. Nothing else is. */
      if (url.pathname === "/slack/events") { try { const v = JSON.parse(body); if (v?.type === "url_verification" && typeof v.challenge === "string") return send(res, 200, JSON.stringify({ challenge: v.challenge })); } catch { /* not JSON: judged below */ } }
      if (!fromSlack(s.app, req.headers, body, now())) return send(res, 401, "");
      if (url.pathname === "/slack/interactive") {
        let payload: Record<string, any>;
        try { payload = JSON.parse(new URLSearchParams(body).get("payload") ?? ""); } catch { return send(res, 400, ""); }
        send(res, 200, "");
        const action = String(payload.actions?.[0]?.action_id ?? "");
        if (action.startsWith("relay.link|")) return void linkPress(payload, action);
        return toTeam(String(payload.team?.id ?? ""), "interactive", payload);
      }
      let e: Record<string, any>;
      try { e = JSON.parse(body); } catch { return send(res, 400, ""); }
      send(res, 200, "");
      if (e.type !== "event_callback") return;
      const team = String(e.team_id ?? "");
      if (e.event?.type === "app_uninstalled" || e.event?.type === "tokens_revoked") {
        const w = store.workspace(team);
        if (store.dropWorkspace(team)) log(`relay: ${team} removed the app; its key is deleted`);
        if (w?.device) toDevice(w.device, { type: "relay", event: "uninstalled", team });
        return;
      }
      return toTeam(team, "events_api", e);
    }
    send(res, 404, JSON.stringify({ ok: false, error: "no such page" }));
  }

  /** The link that adds `app` for `device`: Discord's add page, or Telegram's chat with the bot and its code. */
  function addLinkFor(app: ChatApp, device: string): string {
    const state = store.startInstall(device, now(), app);
    return app === "discord" ? addPage(s.discord!, `${s.publicUrl}/discord/install`, state) : startLink(s.telegram!, state);
  }

  /** One Telegram update: a pairing, the bot taken out of a chat, a press (answered at once) or a message. */
  async function telegramUpdate(u: Record<string, any>): Promise<void> {
    const chat = chatOf(u);
    if (!chat || chat.id === undefined) return;
    const id = String(chat.id);
    const code = u.message ? pairingCode(s.telegram!, u.message.text) : null;
    if (code) {
      const device = store.finishInstall(code, now(), "telegram");
      if (!device) { await telegramWeb(s.telegram!, "sendMessage", { chat_id: chat.id, text: "This link is old. Open Superpower and press Telegram again." }).catch(() => {}); return; }
      const name = chat.type === "private" ? "your chat with Superpower" : String(chat.title ?? "your group");
      linked("telegram", { app: "telegram", id, name, device, installer: String(u.message.from?.id ?? ""), installedAt: now() });
      await telegramWeb(s.telegram!, "sendMessage", { chat_id: chat.id, text: "Paired with your Superpower. Your team will talk with you here." }).catch(() => {});
      return;
    }
    const status = u.my_chat_member?.new_chat_member?.status;
    if (status === "left" || status === "kicked") return unlinked("telegram", id);
    if (u.callback_query) await telegramWeb(s.telegram!, "answerCallbackQuery", { callback_query_id: u.callback_query.id }).catch(() => {});
    if (u.message || u.callback_query) toChat("telegram", id, u);
  }

  /** (#601) A press on Max's "Link this computer?" card: only the person who added Superpower may say yes. */
  async function linkPress(payload: Record<string, any>, action: string): Promise<void> {
    const [, id = "", answer] = action.split("|");
    const w = store.workspace(String(payload.team?.id ?? ""));
    if (!w) return;
    const presser = String(payload.user?.id ?? ""), channel = String(payload.channel?.id ?? ""), ts = String(payload.message?.ts ?? "");
    if (presser !== w.installer) {
      await slackWeb(s.app.api, "chat.postEphemeral", { channel, user: presser, text: `Only <@${w.installer}>, who added Superpower here, can say yes to this.`, username: speaker.name, icon_url: speaker.icon }, w.token);
      return;
    }
    const ask = store.takeAsk(id, now());
    if (!ask || ask.team !== w.team) { await slackWeb(s.app.api, "chat.update", { channel, ts, text: "This ask is too old. Press Add to Slack in Superpower again.", blocks: [] }, w.token); return; }
    if (answer !== "yes") {
      toDevice(ask.device, { type: "relay", event: "not_added", why: "the person who added Superpower said no" });
      await slackWeb(s.app.api, "chat.update", { channel, ts, text: `Not linked: <@${presser}> said no.`, blocks: [] }, w.token);
      return;
    }
    const was = w.device;
    store.linkDevice(w.team, ask.device);
    if (was && was !== ask.device) toDevice(was, { type: "relay", event: "uninstalled", team: w.team });
    await slackWeb(s.app.api, "chat.update", { channel, ts, text: `✅ <@${presser}> linked <@${ask.asker}>'s computer.`, blocks: [] }, w.token);
    log(`relay: ${w.team} linked to ${ask.device} by its adder's press`);
    await slackLinked(store.workspace(w.team)!, ask.device, !was);
  }

  /** A desktop's connection: its hello first (device and secret), then its calls. */
  function desktop(c: LiveConnection): void {
    let device = "";
    const hello = setTimeout(() => { if (!device) c.close(4001, "no hello"); }, HELLO_MS);
    c.onClose(() => { clearTimeout(hello); if (device && conns.get(device) === c) conns.delete(device); });
    c.onMessage(async (text) => {
      let m: Record<string, any>;
      try { m = JSON.parse(text); } catch { return; }
      if (!device) {
        if (m.type !== "hello" || typeof m.device !== "string" || typeof m.secret !== "string" || (!store.deviceOk(m.device, m.secret) && relaySeams.breakFor !== "any_device")) { c.close(4003, "not a known device"); return; }
        device = m.device;
        clearTimeout(hello);
        conns.get(device)?.close(4000, "the same device connected again");
        conns.set(device, c);
        c.send(JSON.stringify({ type: "relay", event: "hello", workspace: about(store.workspaceOfDevice(device)), chats: chatsOf(device) }));
        for (const q of (queued.get(device) ?? []).filter((x) => now() - x.at < QUEUE_MS)) c.send(q.text);
        queued.delete(device);
        return;
      }
      /** the desktop's heartbeat: answered, so both sides keep the connection busy enough to stay open */
      if (m.type === "ping") { c.send(JSON.stringify({ type: "relay", event: "pong" })); return; }
      if (typeof m.id !== "number" || typeof m.call !== "string") return;
      const w = store.workspaceOfDevice(device);
      const answer = async (): Promise<Record<string, any>> => {
        if (m.call === "relay.workspace") return { ok: true, workspace: about(w) };
        /** Discord and Telegram: each call only into this device's own server or chat */
        if (m.call === "relay.chats") return { ok: true, chats: chatsOf(device) };
        if (m.call === "relay.addLink") {
          const app = m.params?.app;
          if (app !== "discord" && app !== "telegram") return { ok: false, error: "relay.addLink: app must be discord or telegram" };
          if (app === "discord" ? !discordOn : !telegramOn) return { ok: false, error: `not_ready: Superpower's ${app === "discord" ? "Discord" : "Telegram"} bot is being set up` };
          return { ok: true, url: addLinkFor(app, device) };
        }
        if (String(m.call).startsWith("discord.") || (m.call === "relay.makeChannel" && m.params?.app === "discord")) {
          const mine = store.chatOfDevice("discord", device);
          if (!mine || !s.discord || !servers) return { ok: false, error: "not_installed: press Discord first" };
          if (m.call === "relay.makeChannel") return { ok: true, ...(await makeDiscordChannel(s.discord, mine.id, String(m.params?.name ?? "team-superpower"))) };
          return desktopDiscordCall(s.discord, servers, mine.id, new Set(pressesOf(mine.id).keys()), m.call, m.params ?? {});
        }
        if (String(m.call).startsWith("telegram.")) {
          const mine = store.chatOfDevice("telegram", device);
          if (!mine || !s.telegram) return { ok: false, error: "not_installed: press Telegram first" };
          return desktopTelegramCall(s.telegram, mine.id, m.call, m.params ?? {});
        }
        if (!w) return { ok: false, error: "not_installed: press Add to Slack first" };
        if (m.call === "relay.makeChannel") { const c = await makeChannel(s.app.api, w.token, String(m.params?.name ?? "team-superpower"), w.installer); store.setChannel(w.team, c.channel); return { ok: true, ...c }; }
        return desktopCall(s.app.api, w.token, m.call, m.params ?? {});
      };
      let a: Record<string, any>;
      try { a = await answer(); } catch (e) { a = { ok: false, error: (e as Error).message }; }
      c.send(JSON.stringify({ id: m.id, answer: a }));
    });
  }

  const server: Server = createServer((req, res) => { handle(req, res).catch((e) => { log(`relay: ${(e as Error).message}`); if (!res.headersSent) send(res, 500, ""); }); });
  server.on("upgrade", (req, socket) => {
    if (new URL(req.url ?? "/", "http://relay").pathname !== "/connect") { socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n"); return; }
    const c = acceptUpgrade(req, socket);
    if (c) desktop(c);
  });
  await new Promise<void>((r) => server.listen(s.port, s.host, () => r()));
  const port = (server.address() as { port: number }).port;
  log(`relay: listening on ${s.host}:${port} for ${s.publicUrl}`);
  return {
    port,
    store,
    online: () => [...conns.keys()],
    close: () => new Promise<void>((r) => { bot?.close(); for (const c of conns.values()) c.close(1001, "the relay is stopping"); server.closeAllConnections(); server.close(() => { store.close(); r(); }); }),
  };
}
