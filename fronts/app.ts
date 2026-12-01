/**
 * ═══ THE APP FRONT: THE TEAM IN THE DESKTOP APP'S OWN WINDOW ═══
 *
 * For a person who picked "In this app" instead of a chat app. It is a chat app adapter like terminal.ts and
 * slack.ts (core/contracts/front.ts): the shared part (front.ts) does everything else exactly as for Slack: an ask
 * becomes a task, one ask one thread, question and Go cards with their choices, the owner-only presses, and's
 * welcome with its three suggested asks and its problem cards.
 *
 * Everything is in one channel, "app"; each new ask starts its own thread (its own message's id), as on the terminal.
 * The conversation is kept in a file next to the install (`app-chat.jsonl` in the data folder), one line per entry
 * (core AppChatEntry), so the window shows it again after a restart. The onboarding core, which talks to the window,
 * reaches this front over a socket file beside it (`app-chat.sock`, readable by this user only; no network port), one
 * JSON line each way in common/socket.ts's shape:
 *   history                        → the whole conversation, oldest first
 *   send { text, thread? }         the person wrote (a new ask, or a reply in a thread)
 *   press { card, choice }         the person pressed choice `choice` (from 0) of card `card`
 *   follow                         → { event: "chat", data: entry } for every entry so far, then each new one as it happens
 * On the app the person is named by their key in the install (people.<key>.ids.app), and only the owner uses it.
 */
import net from "node:net";
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { APP_CHAT, type AppChatEntry, type ChatAdapter, type ChatMessage, type ChatPress } from "../core/index.ts";

export const APP_CHANNEL = "app";
/** Where the conversation and the socket live, in the install's data folder. */
export const appChatFiles = (dataFolder: string) => ({ log: join(dataFolder, "app-chat.jsonl"), socket: join(dataFolder, "app-chat.sock") });

/** The conversation kept in `file`, oldest first; a damaged line is skipped, never fatal. */
export function readAppChat(file: string): AppChatEntry[] {
  if (!existsSync(file)) return [];
  const out: AppChatEntry[] = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line) as AppChatEntry); } catch { /* a half-written last line after a crash */ }
  }
  return out;
}

export interface AppFrontOptions { dataFolder: string; owner: string; log?: (line: string) => void; now?: () => number }

export function appFront({ dataFolder, owner, log = () => {}, now = Date.now }: AppFrontOptions): ChatAdapter {
  const files = appChatFiles(dataFolder);
  mkdirSync(dirname(files.log), { recursive: true });
  const followers = new Set<net.Socket>();
  let server: net.Server | null = null;
  /** Ids go on from the kept conversation, so a restart never reuses one. */
  let n = readAppChat(files.log).reduce((m, e) => Math.max(m, Number(/\d+$/.exec(e.id)?.[0] ?? 0)), 0);
  const nextId = (prefix: string) => `${prefix}${++n}`;
  const keep = (e: AppChatEntry) => {
    appendFileSync(files.log, JSON.stringify(e) + "\n", { mode: 0o600 });
    for (const s of followers) if (!s.destroyed) s.write(JSON.stringify({ event: APP_CHAT.pushed, data: e }) + "\n");
  };
  let hear: { message(m: ChatMessage): void; press(p: ChatPress): void } | null = null;

  /** One request from the onboarding core; gives back the answer's `result`. */
  const handle = (method: string, params: Record<string, unknown>): unknown => {
    if (method === APP_CHAT.history) return readAppChat(files.log);
    if (!hear) throw new Error("the team is still starting");
    if (method === APP_CHAT.send) {
      const text = String(params.text ?? "").trim();
      if (!text) throw new Error("there are no words to send");
      if (text.length > 8_000) throw new Error("that is too long for one message; keep it under 8,000 characters");
      const thread = typeof params.thread === "string" && params.thread ? params.thread : undefined;
      const id = nextId("a");
      const at = now();
      keep({ kind: "person", id, at, ...(thread ? { thread } : {}), text });
      // a new ask starts its own thread, named by its own id (one ask, one thread)
      hear.message({ place: { channel: APP_CHANNEL, ...(thread ? { thread } : {}) }, id, user: owner, text, at, direct: true });
      return { ok: true };
    }
    if (method === APP_CHAT.press) {
      const card = String(params.card ?? ""), choice = Number(params.choice);
      const posted = readAppChat(files.log).find((e) => e.kind === "team" && e.card?.id === card);
      if (!posted || posted.kind !== "team" || !posted.card) throw new Error(`there is no card "${card}"`);
      if (!Number.isInteger(choice) || choice < 0 || choice >= posted.card.choices.length) throw new Error(`card "${card}" has no choice ${choice + 1}`);
      if (readAppChat(files.log).some((e) => e.kind === "closed" && e.card === card)) throw new Error("that card was already answered");
      hear.press({ card, choice, user: owner, place: { channel: APP_CHANNEL, ...(posted.thread ? { thread: posted.thread } : {}) }, at: now() });
      return { ok: true };
    }
    throw new Error(`unknown method ${method}`);
  };

  return {
    name: "app",
    async start(on) {
      hear = on;
      rmSync(files.socket, { force: true });
      server = net.createServer((s) => {
        s.setEncoding("utf8");
        let buf = "";
        const send = (m: unknown) => { if (!s.destroyed) s.write(JSON.stringify(m) + "\n"); };
        s.on("data", (chunk: string) => {
          buf += chunk;
          let nl: number;
          while ((nl = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, nl);
            buf = buf.slice(nl + 1);
            if (!line.trim()) continue;
            let req: { id?: number; method?: string; params?: Record<string, unknown> };
            try { req = JSON.parse(line); } catch { send({ id: 0, error: { message: "a line that is not a request", code: "bad_request" } }); continue; }
            // a follower gets the conversation so far first, so nothing said before it came is missed (the window skips
            // lines it already has), then every new line as it happens
            if (req.method === APP_CHAT.follow) { send({ id: req.id, result: true }); for (const e of readAppChat(files.log)) send({ event: APP_CHAT.pushed, data: e }); followers.add(s); continue; }
            try { send({ id: req.id, result: handle(String(req.method), req.params ?? {}) ?? null }); } catch (e) { send({ id: req.id, error: { message: (e as Error).message, code: "error" } }); }
          }
        });
        const gone = () => followers.delete(s);
        s.on("close", gone);
        s.on("error", gone);
      });
      /** made owner-only from the start (no moment where anyone else could open it), then said again */
      const mask = process.umask(0o177);
      try { await new Promise<void>((resolve, reject) => { server!.once("error", reject); server!.listen(files.socket, () => resolve()); }); } finally { process.umask(mask); }
      chmodSync(files.socket, 0o600);
      log(`app: the window's conversation is served at ${files.socket}`);
    },
    async post(place, p) {
      const id = p.card?.id ?? nextId("m");
      keep({ kind: "team", id, at: now(), ...(place.thread ? { thread: place.thread } : {}), text: p.text, ...(p.card ? { card: { id: p.card.id, choices: p.card.choices } } : {}), ...(p.layout ? { layout: p.layout } : {}) });
      return id;
    },
    async close(_place, card, text) { keep({ kind: "closed", id: nextId("c"), at: now(), card, text }); },
    async tell(place, _user, text) { keep({ kind: "note", id: nextId("n"), at: now(), ...(place.thread ? { thread: place.thread } : {}), text }); },
    async stop() {
      for (const s of followers) s.destroy();
      followers.clear();
      await new Promise<void>((resolve) => { if (!server) resolve(); else server.close(() => resolve()); });
      rmSync(files.socket, { force: true });
    },
  };
}
