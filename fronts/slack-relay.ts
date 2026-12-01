/**
 * ═══ SLACK THROUGH THE RELAY ═══
 *
 * The second way into the one Slack front (fronts/slack.ts): the one published Superpower Slack app, reached through
 * its relay (relay/server.ts), so a person never makes a Slack app or copies a key. This computer dials the relay and
 * keeps that connection open; nothing here ever accepts a connection.
 *
 *   pairDevice(relay)        asks the relay for this computer's device: an id, a secret (kept in a file only its
 *                            owner can read) and this device's own "Add to Slack" link
 *   relayLink(device)        the SlackLink the front uses: envelopes from the relay, calls made through it
 *   waitForSlack(link)       resolves once the person has pressed Allow on Slack's page (or at once, if they had)
 *   makeTeamChannel(link)    #team-superpower made, with the person who installed it invited
 * The desktop app and the onboarding core call these; `superpower slack add` does the same from a terminal.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { writeJsonSafe } from "../common/files.ts";
import { countedFetch } from "../common/counted.ts";
import { hideSecrets } from "../common/secrets.ts";
import type { SlackLink } from "./slack.ts";

/** This computer's device at the relay, as kept in its file. */
export interface RelayDevice { relay: string; connect: string; device: string; secret: string; add: string }
/** The workspace the relay has for this device. */
export interface RelayWorkspace { team: string; teamName: string; botUser: string; installer: string }

/** Asks the relay at `relay` (its address, no slash at the end) for a new device, and keeps it in `file`. */
export async function pairDevice(relay: string, file: string): Promise<RelayDevice> {
  const res = await countedFetch("superpower-relay", `${relay}/devices`, { method: "POST" });
  const a = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!a.ok) throw new Error(`the relay did not make a device: ${String(a.error ?? `status ${res.status}`)}`);
  const d: RelayDevice = { relay, connect: String(a.connect), device: String(a.device), secret: String(a.secret), add: String(a.add) };
  writeJsonSafe(file, d);
  return d;
}

/** This computer's device from its file; refused when others can read the file. */
export function readDevice(file: string): RelayDevice {
  let mode: number;
  try { mode = statSync(file).mode; } catch { throw new Error(`the relay device file ${file} does not exist yet: run superpower slack add`); }
  if (process.platform !== "win32" && (mode & 0o077)) throw new Error(`${file} must be readable by its owner only (chmod 600)`);
  const d = JSON.parse(readFileSync(file, "utf8")) as RelayDevice;
  for (const k of ["connect", "device", "secret"] as const) if (!d[k]) throw new Error(`${file}: ${k} is missing`);
  return d;
}

export interface RelayLink extends SlackLink {
  /** The workspace, once the relay has said (null before an install). */
  workspace(): RelayWorkspace | null;
  /** Called with each of the relay's own news: installed, not_added, uninstalled. */
  onNews(fn: (news: Record<string, any>) => void): void;
}

const CALL_MS = 30_000;
/** A ping every 30 s keeps a quiet connection open (Cloudflare closes one after about 100 s with nothing on it);
 *  nothing heard for 75 s means the connection is dead, and it is dialled again. */
const BEAT_MS = 30_000, HEARD_WITHIN_MS = 75_000;
/** How long one dial may take to be greeted by the relay before it is dropped and dialled again. */
const DIAL_MS = 10_000;

/** A Discord server or Telegram chat the relay has linked to this computer. */
export interface RelayChat { app: "discord" | "telegram"; id: string; name: string; installer: string }

/**
 * ONE connection to the relay per computer, shared by every front that goes through it (Slack, Discord,
 * Telegram): the relay keeps one connection per device and closes the older one when a second dials in. Each front
 * listens for its own app's messages on it and makes its calls through it; it closes when the last front stops.
 */
interface Shared {
  listen(fn: (e: Record<string, any>) => void): void;
  call(method: string, params: Record<string, unknown>): Promise<Record<string, any>>;
  ready(): Promise<void>;
  onNews(fn: (n: Record<string, any>) => void): void;
  onSay(fn: (l: string) => void): void;
  workspace(): RelayWorkspace | null;
  chat(app: RelayChat["app"]): RelayChat | null;
  use(): void;
  stop(): void;
}
const shared = new Map<string, Shared>();

function connectionFor(d: RelayDevice): Shared {
  const known = shared.get(d.device);
  if (known) return known;
  let ws: WebSocket | undefined, stopped = false, wait = 1000, ready = false, ids = 0, users = 0, space: RelayWorkspace | null = null;
  const chats: Partial<Record<RelayChat["app"], RelayChat | null>> = {};
  const pending = new Map<number, (a: Record<string, any>) => void>();
  const waiting: Array<() => void> = [];
  const news: Array<(n: Record<string, any>) => void> = [];
  const hearers: Array<(e: Record<string, any>) => void> = [];
  const sayers: Array<(l: string) => void> = [];
  const say = (l: string) => { for (const f of sayers) f(hideSecrets(l)); };
  const open = () => {
    if (stopped) return;
    const sock = new WebSocket(d.connect);
    ws = sock;
    /**
     * Dialled again after ANY end: a dial refused at the handshake (the relay restarting, so its address answers
     * with an error page) fires only an error, never a close, and a desktop left that way never came back (seen on
     * the test machine, 30 Nov 1:00 AM PST). Once per connection, whichever comes first. And since a refused dial did not always
     * say so at all (on a test machine, a second refusal in a row fired nothing), each dial has its own watchdog: no hello from
     * the relay within DIAL_MS, and it is dropped and dialled again.
     */
    let ended = false, heard = Date.now();
    const watchdog = setTimeout(() => { if (!ended && !greeted) { try { sock.close(); } catch { /* not open */ } again(1006); } }, DIAL_MS);
    let greeted = false;
    const beat = setInterval(() => {
      if (Date.now() - heard > HEARD_WITHIN_MS) { try { sock.close(); } catch { /* already closing */ } again(1006); return; }
      if (ready) sock.send(JSON.stringify({ type: "ping" }));
    }, BEAT_MS);
    const again = (code: number) => {
      if (ended) return;
      ended = true;
      clearInterval(beat);
      clearTimeout(watchdog);
      ready = false;
      for (const [, give] of pending) give({ ok: false, error: "the connection to the relay closed" });
      pending.clear();
      if (stopped) return;
      if (code === 4003) { say("relay: the relay does not know this computer's device; add the chat app again"); return; }
      setTimeout(open, wait);
      wait = Math.min(wait * 2, 60_000);
    };
    sock.onopen = () => { sock.send(JSON.stringify({ type: "hello", device: d.device, secret: d.secret })); };
    sock.onclose = (ev) => again(ev.code);
    sock.onerror = () => again(1006);
    sock.onmessage = (msg) => {
      heard = Date.now();
      let m: Record<string, any>;
      try { m = JSON.parse(String(msg.data)); } catch { return; }
      if (m.type === "relay" && m.event === "pong") return;
      if (typeof m.id === "number") { pending.get(m.id)?.(m.answer ?? { ok: false }); pending.delete(m.id); return; }
      if (m.type === "relay") {
        const app = m.app as RelayChat["app"] | undefined;
        if (m.event === "hello") {
          greeted = true;
          clearTimeout(watchdog);
          ready = true; wait = 1000; say("relay: connected through the relay");
          for (const a of ["discord", "telegram"] as const) chats[a] = (m.chats?.[a] as RelayChat | undefined) ?? null;
          waiting.splice(0).forEach((f) => f());
        }
        /** Slack's own news carries `workspace`; the other apps' carry `app` and `chat` */
        if (!app && "workspace" in m) space = m.workspace ?? null;
        if (!app && m.event === "uninstalled") space = null;
        if (app && m.event === "installed") chats[app] = (m.chat as RelayChat | undefined) ?? null;
        if (app && m.event === "uninstalled") chats[app] = null;
        for (const f of news) f(m);
        return;
      }
      for (const f of hearers) f(m);
    };
  };
  const whenReady = () => ready ? Promise.resolve() : new Promise<void>((r, no) => {
    const t = setTimeout(() => no(new Error("the relay did not answer within 30 s")), CALL_MS);
    waiting.push(() => { clearTimeout(t); r(); });
  });
  const me: Shared = {
    listen(fn) { hearers.push(fn); },
    async call(method, params) {
      if (!ws) open();
      await whenReady();
      const id = ++ids;
      return new Promise((resolve) => {
        const t = setTimeout(() => { pending.delete(id); resolve({ ok: false, error: "the relay did not answer within 30 s" }); }, CALL_MS);
        pending.set(id, (a) => { clearTimeout(t); resolve(a); });
        ws!.send(JSON.stringify({ id, call: method, params }));
      });
    },
    ready() { if (!ws) open(); return whenReady(); },
    onNews(fn) { news.push(fn); },
    onSay(fn) { sayers.push(fn); },
    workspace: () => space,
    chat: (app) => chats[app] ?? null,
    use() { users += 1; },
    stop() { users -= 1; if (users <= 0) { stopped = true; ws?.close(); shared.delete(d.device); } },
  };
  shared.set(d.device, me);
  return me;
}

/** The Slack front's way in through the relay, for `d`. Dials again (up to a minute apart) whenever the connection ends. */
export function relayLink(d: RelayDevice): RelayLink {
  const c = connectionFor(d);
  c.use();
  let stopped = false;
  return {
    async listen(on, s) {
      c.onSay(s);
      c.listen((e) => { if (e.type === "events_api" || e.type === "interactive") on(e); });
      await c.ready();
    },
    async call(method, params, s) { c.onSay(s); return c.call(method, params); },
    stop() { if (!stopped) { stopped = true; c.stop(); } },
    workspace: () => c.workspace(),
    onNews(fn) { c.onNews(fn); },
  };
}

/** A Discord or Telegram front's way in through the relay: that app's messages, and calls through the relay. */
export interface RelayChatLink {
  app: RelayChat["app"];
  listen(on: (payload: Record<string, any>) => void, say: (line: string) => void): Promise<void>;
  call(method: string, params: Record<string, unknown>): Promise<Record<string, any>>;
  /** The server or chat linked to this computer (null before it is added). */
  chat(): RelayChat | null;
  onNews(fn: (news: Record<string, any>) => void): void;
  stop(): void;
}

export function relayChat(d: RelayDevice, app: RelayChat["app"]): RelayChatLink {
  const c = connectionFor(d);
  c.use();
  let stopped = false;
  return {
    app,
    async listen(on, s) { c.onSay(s); c.listen((e) => { if (e.type === app) on(e.payload ?? {}); }); await c.ready(); },
    call: (method, params) => c.call(method, params),
    chat: () => c.chat(app),
    onNews(fn) { c.onNews((n) => { if (n.app === app) fn(n); }); },
    stop() { if (!stopped) { stopped = true; c.stop(); } },
  };
}

/**
 * (the connectChat) The link that adds the app for this computer: Discord's own "Add to server" page, or the
 * Telegram link (t.me/<bot>?start=<a one-time pairing code>) that opens the chat with Superpower's bot. Made fresh each
 * time (a code lasts 15 minutes).
 */
export async function addLink(link: RelayChatLink): Promise<string> {
  const a = await link.call("relay.addLink", { app: link.app });
  if (!a.ok) throw new Error(`the relay did not give a link to add ${link.app === "discord" ? "Discord" : "Telegram"}: ${String(a.error ?? "refused")}`);
  return String(a.url);
}

/**
 * (the connectChat, for the onboarding core) The link that adds Discord or Telegram on this computer, in one call:
 * pairs this computer with the relay at `relay` when it has no device yet (kept in `deviceFile`, shared with Slack's),
 * then asks the relay for that app's link. The core gives `url` to the desktop app; it then shows the app as waiting
 * until relayChat(device, app).chat() is set (waitForChat resolves).
 */
export async function chatAddLink(app: RelayChat["app"], { relay, deviceFile }: { relay: string; deviceFile: string }): Promise<{ url: string; device: RelayDevice }> {
  const device = existsSync(deviceFile) ? readDevice(deviceFile) : await pairDevice(relay.replace(/\/+$/, ""), deviceFile);
  const link = relayChat(device, app);
  try { return { url: await addLink(link), device }; } finally { link.stop(); }
}

/** Resolves with the server or chat once the person has added the app (at once when they had). */
export function waitForChat(link: RelayChatLink, ms = 15 * 60_000): Promise<RelayChat> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`Superpower was not added to ${link.app === "discord" ? "Discord" : "Telegram"} within the time given`)), ms);
    const check = (n?: Record<string, any>) => {
      const c = link.chat();
      if (c) { clearTimeout(t); resolve(c); return; }
      if (n?.event === "not_added") { clearTimeout(t); reject(new Error(`Superpower was not added (${String(n.why ?? "cancelled")})`)); }
    };
    link.onNews(check);
    link.listen(() => {}, () => {}).then(() => check(), (e) => { clearTimeout(t); reject(e); });
  });
}

/** Discord: #`name` made (or found) in the linked server; its id and final name. Telegram has no such step: the
 *  chat with the bot, or the group it was added to, is the place. */
export async function makeDiscordChannel(link: RelayChatLink, name = "team-superpower"): Promise<{ channel: string; name: string; made: boolean }> {
  const a = await link.call("relay.makeChannel", { app: "discord", name });
  if (!a.ok) throw new Error(`the channel was not made: ${String(a.error ?? "refused")}`);
  return { channel: String(a.channel), name: String(a.name), made: Boolean(a.made) };
}

/** Resolves with the workspace once Slack's Allow page was pressed (at once when it already was); rejects when the
 *  person did not add it, or after `ms`. */
export function waitForSlack(link: RelayLink, ms = 15 * 60_000): Promise<RelayWorkspace> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("Superpower was not added to Slack within the time given")), ms);
    const check = (n?: Record<string, any>) => {
      const w = link.workspace();
      if (w) { clearTimeout(t); resolve(w); return; }
      if (n?.event === "not_added") { clearTimeout(t); reject(new Error(`Superpower was not added to Slack (${String(n.why ?? "cancelled")})`)); }
    };
    link.onNews(check);
    link.listen(() => {}, () => {}).then(() => check(), (e) => { clearTimeout(t); reject(e); });
  });
}

/** #`name` made in the workspace with the person who installed the app invited; its id and final name. */
export async function makeTeamChannel(link: RelayLink, name = "team-superpower"): Promise<{ channel: string; name: string; made: boolean }> {
  const a = await link.call("relay.makeChannel", { name }, () => {});
  if (!a.ok) throw new Error(`the channel was not made: ${String(a.error ?? "refused")}`);
  return { channel: String(a.channel), name: String(a.name), made: Boolean(a.made) };
}
