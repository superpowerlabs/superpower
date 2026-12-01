/**
 * ═══ THE RELAY'S DISCORD SIDE ═══
 *
 * One Superpower Discord bot for every customer. Its keys are the relay's own (the secrets file); no customer copies one.
 *   - The "Add to server" link: Discord's own page, asking for the bot with the smallest set of permissions it needs (see
 *     channels, send messages, read message history, make its #team-superpower channel) and the person's own id (so the
 *     team knows who its owner is). Discord sends the person back to the relay with a one-time code, which the relay
 *     turns, with the app's secret, into Discord's word on which server it was added to and by whom.
 *   - Hearing: Discord tells bots about messages and button presses only over one live connection the bot keeps open
 *     (Discord's "gateway"). The relay keeps that one connection (gateway(), below) and hands each event on by its
 *     server; a button press is acknowledged at once (Discord gives three seconds).
 *   - The short list of calls a desktop may make with the bot's key: post into a channel of its own server, edit the
 *     bot's message there, a line only the presser sees after a press of its own server's card, and making the team's
 *     channel. Anything else, or any other server, is refused without asking Discord.
 * Every call goes out through common/counted.ts, retried when Discord says to slow down (common/retry.ts).
 */
import { countedFetch } from "../common/counted.ts";
import { httpSlowDown, withRetry } from "../common/retry.ts";

/** The app's settings, from the relay's secrets file (never in code). */
export interface DiscordApp {
  /** the application's id (Discord calls it the client id too) */
  applicationId: string;
  clientSecret: string;
  botToken: string;
  /** Discord's web calls (https://discord.com/api/v10/), or a stand-in's in the checks */
  api: string;
  /** Discord's add page (https://discord.com/oauth2/authorize), or a stand-in's */
  authorize: string;
}

/** The bot's permissions, and nothing more: View Channels (1024), Send Messages (2048), Read Message History (65536) and
 *  Manage Channels (16, only to make #team-superpower). Discord's own sum of the four. */
export const DISCORD_PERMISSIONS = String(1024 + 2048 + 65536 + 16);
/** What the add page asks for: the bot, and the person's own id. */
export const DISCORD_SCOPES = ["bot", "identify"] as const;
/** What the bot hears over its connection: servers (to hear being removed), their messages, and those messages' words
 *  (Discord's "Message Content" switch, turned on once in the app's settings). */
export const DISCORD_INTENTS = (1 << 0) | (1 << 9) | (1 << 15);

/** Breaks the checks plant (proof/checks/relay-chats.ts). Never set in the service. */
export const discordSeams = { breakFor: "" as "" | "any_server" | "no_ack" };

/** One Discord web call; Discord's answer and whether it was fine. */
export async function discordWeb(app: Pick<DiscordApp, "api" | "botToken">, method: "GET" | "POST" | "PATCH", path: string, body?: unknown, auth = `Bot ${app.botToken}`): Promise<{ ok: boolean; status: number; json: any }> {
  const res = await withRetry(() => countedFetch("discord", app.api.replace(/\/+$/, "") + path, {
    method, headers: { authorization: auth, ...(body !== undefined ? { "content-type": "application/json" } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  }), httpSlowDown);
  const json = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, json };
}

/** The link to Discord's own add page for an install whose state is `state`. */
export function addPage(app: DiscordApp, redirect: string, state: string): string {
  const u = new URL(app.authorize);
  u.searchParams.set("client_id", app.applicationId);
  u.searchParams.set("scope", DISCORD_SCOPES.join(" "));
  u.searchParams.set("permissions", DISCORD_PERMISSIONS);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("redirect_uri", redirect);
  u.searchParams.set("state", state);
  return u.toString();
}

/** Discord's one-time code turned into the server the bot was added to and the person who added it. */
export async function finishAdd(app: DiscordApp, code: string, redirect: string): Promise<{ id: string; name: string; installer: string }> {
  const body = new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirect });
  const res = await withRetry(() => countedFetch("discord", app.api.replace(/\/+$/, "") + "/oauth2/token", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", authorization: `Basic ${Buffer.from(`${app.applicationId}:${app.clientSecret}`).toString("base64")}` }, body,
  }), httpSlowDown);
  const a = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok || !a.guild?.id) throw new Error(`Discord did not finish adding the bot: ${String(a.error_description ?? a.error ?? `status ${res.status}`)}`);
  let installer = "";
  if (a.access_token) {
    const me = await discordWeb(app, "GET", "/users/@me", undefined, `Bearer ${a.access_token}`);
    if (me.ok) installer = String(me.json.id ?? "");
  }
  return { id: String(a.guild.id), name: String(a.guild.name ?? ""), installer };
}

/** Acknowledges a button press at once, changing nothing yet (the desktop edits the card when it has acted). */
export async function ackPress(app: DiscordApp, d: Record<string, any>): Promise<void> {
  if (discordSeams.breakFor === "no_ack") return;
  await discordWeb(app, "POST", `/interactions/${encodeURIComponent(String(d.id))}/${encodeURIComponent(String(d.token))}/callback`, { type: 6 });
}

/** The server a channel belongs to, asked of Discord once and kept. */
export function channelServers(app: DiscordApp): { serverOf(channel: string): Promise<string | null>; learn(channel: string, server: string): void } {
  const known = new Map<string, string>();
  return {
    learn(channel, server) { known.set(channel, server); },
    async serverOf(channel) {
      if (!/^\d{5,25}$/.test(channel)) return null;
      const k = known.get(channel);
      if (k) return k;
      const r = await discordWeb(app, "GET", `/channels/${channel}`);
      if (!r.ok || !r.json.guild_id) return null;
      known.set(channel, String(r.json.guild_id));
      return String(r.json.guild_id);
    },
  };
}

/** Who may be named in the bot's messages: people only (never @everyone or a role). */
const MENTIONS = { parse: ["users"] };

/**
 * A desktop's Discord call for its server `server`, made with the bot's key when it is on the list and goes into that
 * server; otherwise refused without asking Discord. `pressTokens` are this server's recent presses (for a line only the
 * presser sees).
 */
export async function desktopDiscordCall(app: DiscordApp, servers: ReturnType<typeof channelServers>, server: string, pressTokens: Set<string>, call: string, params: Record<string, any>): Promise<Record<string, any>> {
  const inMine = async (channel: unknown) => discordSeams.breakFor === "any_server" || (typeof channel === "string" && (await servers.serverOf(channel)) === server);
  const answer = (r: { ok: boolean; status: number; json: any }) => r.ok ? { ok: true, message: r.json } : { ok: false, error: `Discord said ${r.status}: ${String(r.json?.message ?? "no reason given")}` };
  if (call === "discord.send") {
    if (!(await inMine(params.channel))) return { ok: false, error: "not_allowed: that channel is not in this computer's server" };
    return answer(await discordWeb(app, "POST", `/channels/${params.channel}/messages`, {
      content: String(params.content ?? "").slice(0, 2000), allowed_mentions: MENTIONS,
      ...(Array.isArray(params.components) ? { components: params.components } : {}),
      ...(typeof params.reply_to === "string" && /^\d+$/.test(params.reply_to) ? { message_reference: { message_id: params.reply_to, fail_if_not_exists: false } } : {}),
    }));
  }
  if (call === "discord.edit") {
    if (!(await inMine(params.channel)) || !/^\d+$/.test(String(params.message ?? ""))) return { ok: false, error: "not_allowed: that message is not in this computer's server" };
    return answer(await discordWeb(app, "PATCH", `/channels/${params.channel}/messages/${params.message}`, {
      content: String(params.content ?? "").slice(0, 2000), allowed_mentions: MENTIONS, ...(Array.isArray(params.components) ? { components: params.components } : {}),
    }));
  }
  if (call === "discord.followup") {
    if (!pressTokens.has(String(params.token ?? "")) && discordSeams.breakFor !== "any_server") return { ok: false, error: "not_allowed: that press was not in this computer's server" };
    return answer(await discordWeb(app, "POST", `/webhooks/${app.applicationId}/${encodeURIComponent(String(params.token))}`, { content: String(params.content ?? "").slice(0, 2000), flags: params.only_them ? 64 : 0, allowed_mentions: MENTIONS }));
  }
  return { ok: false, error: `not_allowed: the relay does not make "${call}" for a desktop` };
}

/** #`name` in the server: the bot's text channel of that name, made when there is none. */
export async function makeDiscordChannel(app: DiscordApp, server: string, name: string): Promise<{ channel: string; name: string; made: boolean }> {
  const list = await discordWeb(app, "GET", `/guilds/${server}/channels`);
  if (!list.ok) throw new Error(`Discord did not list the server's channels: ${String(list.json?.message ?? list.status)}`);
  const have = (list.json as Array<Record<string, any>>).find((c) => c.type === 0 && c.name === name);
  if (have) return { channel: String(have.id), name, made: false };
  const made = await discordWeb(app, "POST", `/guilds/${server}/channels`, { name, type: 0, topic: "Where your Superpower team talks with you." });
  if (!made.ok) throw new Error(`Discord did not make #${name}: ${String(made.json?.message ?? made.status)}`);
  return { channel: String(made.json.id), name: String(made.json.name ?? name), made: true };
}

export interface Gateway { close(): void; readonly up: boolean }

/**
 * The bot's one live connection to Discord: it says who it is, keeps time (Discord's heartbeat), takes up where it left
 * off after a drop, and hands every event to `on` (its name and its contents). `dial` is the address to dial (asked of
 * Discord when not given).
 */
export function gateway(app: DiscordApp, on: (t: string, d: Record<string, any>) => void, log: (l: string) => void, dial?: string): Gateway {
  let ws: WebSocket | undefined, beat: ReturnType<typeof setInterval> | undefined, seq: number | null = null, session = "", resumeAt = "", stopped = false, up = false, wait = 1000, acked = true;
  const go = async () => {
    if (stopped) return;
    let url = resumeAt || dial;
    if (!url) {
      const g = await discordWeb(app, "GET", "/gateway/bot").catch(() => null);
      if (!g?.ok) { log(`relay: Discord's address for bots was not given (${g?.status ?? "no answer"}); again in ${wait / 1000} s`); setTimeout(go, wait = Math.min(wait * 2, 60_000)); return; }
      url = String(g.json.url);
    }
    ws = new WebSocket(`${url}${url.includes("?") ? "&" : "?"}v=10&encoding=json`);
    ws.onmessage = (msg) => {
      let m: Record<string, any>;
      try { m = JSON.parse(String(msg.data)); } catch { return; }
      if (typeof m.s === "number") seq = m.s;
      if (m.op === 10) {
        clearInterval(beat);
        acked = true;
        beat = setInterval(() => {
          if (!acked) { ws?.close(4009, "no heartbeat answer"); return; }
          acked = false;
          ws?.send(JSON.stringify({ op: 1, d: seq }));
        }, Number(m.d?.heartbeat_interval ?? 41_250));
        ws!.send(JSON.stringify(session && resumeAt
          ? { op: 6, d: { token: app.botToken, session_id: session, seq } }
          : { op: 2, d: { token: app.botToken, intents: DISCORD_INTENTS, properties: { os: "linux", browser: "superpower-relay", device: "superpower-relay" } } }));
      } else if (m.op === 11) acked = true;
      else if (m.op === 1) ws?.send(JSON.stringify({ op: 1, d: seq }));
      else if (m.op === 7) ws?.close(4000, "Discord asked to reconnect");
      else if (m.op === 9) { if (!m.d) { session = ""; resumeAt = ""; seq = null; } ws?.close(4000, "the session ended"); }
      else if (m.op === 0) {
        if (m.t === "READY") { session = String(m.d?.session_id ?? ""); resumeAt = String(m.d?.resume_gateway_url ?? ""); up = true; wait = 1000; log("relay: Discord's bot is connected"); }
        if (m.t === "RESUMED") { up = true; wait = 1000; }
        on(String(m.t), m.d ?? {});
      }
    };
    ws.onerror = () => {};
    ws.onclose = (ev) => {
      up = false;
      clearInterval(beat);
      if (stopped) return;
      /** Discord's "never again" codes: a wrong key, or the Message Content switch off */
      if ([4004, 4010, 4011, 4012, 4013, 4014].includes(ev.code)) { log(`relay: Discord refused the bot's connection (${ev.code}: ${ev.reason || "see the app's settings"}); not dialling again`); return; }
      setTimeout(go, wait);
      wait = Math.min(wait * 2, 60_000);
    };
  };
  void go();
  return { close() { stopped = true; clearInterval(beat); ws?.close(1000, "the relay is stopping"); }, get up() { return up; } };
}
