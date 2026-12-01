/**
 * ═══ STAND-IN DISCORD AND TELEGRAM, FOR THE CHECKS ═══
 *
 * Small web services that answer the way Discord and Telegram answer the relay (relay/discord.ts, relay/telegram.ts),
 * on this machine only, and keep every call they were sent so the checks can read them. Until the owner makes the real
 * Superpower Discord bot and Telegram bot, these are what the relay is proven against.
 *
 * Discord: the add page's way back (a code per server, "code-<server>"), the code turned into its server and the person
 * who added it, the bot's live connection (hello, who the bot is, its heartbeat, then events the check sends with
 * emit()), a press's answer, a channel's server, posting, editing, a line only the presser sees, and a server's channels.
 * Telegram: every call (/bot<key>/<method>) kept and answered: the updates address, sendMessage (each message a new id),
 * editMessageText, answerCallbackQuery.
 */
import { createServer, type IncomingMessage, type Server } from "node:http";
import { acceptUpgrade, type LiveConnection } from "../../common/websocket.ts";

export interface Call { method: string; path: string; auth: string; body: any; /** what the stand-in answered */ answer?: any }

const read = (req: IncomingMessage): Promise<string> => new Promise((r) => { const c: Buffer[] = []; req.on("data", (b: Buffer) => c.push(b)); req.on("end", () => r(Buffer.concat(c).toString("utf8"))); });
const parse = (text: string, type: string | undefined): any => {
  if (!text) return {};
  if (String(type ?? "").includes("application/x-www-form-urlencoded")) return Object.fromEntries(new URLSearchParams(text));
  try { return JSON.parse(text); } catch { return text; }
};
const listen = (server: Server) => new Promise<number>((r) => server.listen(0, "127.0.0.1", () => r((server.address() as { port: number }).port)));

/** The servers and their channels the stand-in Discord knows: server id → its channels (id → name). */
export type Servers = Record<string, { name: string; channels: Record<string, string> }>;

export async function standInDiscord(servers: Servers, app: { id: string; secret: string; bot: string }) {
  const calls: Call[] = [];
  const conns: LiveConnection[] = [];
  let identified: any = null, nextId = 9_000_000_000_000_000;
  const serverOf = (channel: string) => Object.entries(servers).find(([, s]) => channel in s.channels)?.[0] ?? null;
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    const body = parse(await read(req), req.headers["content-type"]);
    const auth = String(req.headers.authorization ?? "");
    const call: Call = { method: req.method ?? "", path: url.pathname, auth, body };
    calls.push(call);
    const json = (status: number, v: unknown) => { call.answer = v; res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(v)); };
    const p = url.pathname.replace(/^\/api\/v10/, "");
    const bot = auth === `Bot ${app.bot}`;
    if (req.method === "POST" && p === "/oauth2/token") {
      if (auth !== `Basic ${Buffer.from(`${app.id}:${app.secret}`).toString("base64")}`) return json(401, { error: "invalid_client" });
      const m = /^code-(\d+)$/.exec(String(body.code ?? ""));
      if (!m || !servers[m[1]!]) return json(400, { error: "invalid_grant", error_description: "Invalid code" });
      return json(200, { access_token: `user-${m[1]}`, token_type: "Bearer", scope: "bot identify", guild: { id: m[1], name: servers[m[1]!]!.name } });
    }
    if (req.method === "GET" && p === "/users/@me") { const m = /^Bearer user-(\d+)$/.exec(auth); return m ? json(200, { id: `7${m[1]}`, username: "pat" }) : json(401, { message: "401: Unauthorized" }); }
    if (!bot && !p.startsWith("/interactions/") && !p.startsWith("/webhooks/")) return json(401, { message: "401: Unauthorized" });
    if (req.method === "GET" && p === "/gateway/bot") return json(200, { url: `ws://127.0.0.1:${port}/gateway` });
    if (req.method === "POST" && /^\/interactions\/[^/]+\/[^/]+\/callback$/.test(p)) { res.writeHead(204); return void res.end(); }
    if (req.method === "POST" && p.startsWith("/webhooks/")) return json(200, { id: String(++nextId), content: body.content, flags: body.flags });
    let m = /^\/channels\/(\d+)$/.exec(p);
    if (req.method === "GET" && m) { const g = serverOf(m[1]!); return g ? json(200, { id: m[1], guild_id: g, type: 0 }) : json(404, { message: "Unknown Channel" }); }
    m = /^\/channels\/(\d+)\/messages$/.exec(p);
    if (req.method === "POST" && m) return serverOf(m[1]!) ? json(200, { id: String(++nextId), channel_id: m[1], content: body.content }) : json(404, { message: "Unknown Channel" });
    m = /^\/channels\/(\d+)\/messages\/(\d+)$/.exec(p);
    if (req.method === "PATCH" && m) return json(200, { id: m[2], channel_id: m[1], content: body.content });
    m = /^\/guilds\/(\d+)\/channels$/.exec(p);
    if (m && servers[m[1]!]) {
      const s = servers[m[1]!]!;
      if (req.method === "GET") return json(200, Object.entries(s.channels).map(([id, name]) => ({ id, name, type: 0 })));
      const id = String(++nextId);
      s.channels[id] = String(body.name);
      return json(201, { id, name: body.name, type: 0 });
    }
    json(404, { message: "404: Not Found" });
  });
  server.on("upgrade", (req, socket) => {
    if (!String(req.url).startsWith("/gateway")) { socket.end("HTTP/1.1 404 Not Found\r\n\r\n"); return; }
    const c = acceptUpgrade(req, socket);
    if (!c) return;
    conns.push(c);
    c.send(JSON.stringify({ op: 10, d: { heartbeat_interval: 1000 } }));
    c.onMessage((text) => {
      const m = JSON.parse(text);
      if (m.op === 1) c.send(JSON.stringify({ op: 11 }));
      if (m.op === 2) {
        if (m.d?.token !== app.bot) { c.close(4004, "Authentication failed."); return; }
        identified = m.d;
        c.send(JSON.stringify({ op: 0, s: 1, t: "READY", d: { session_id: "s1", resume_gateway_url: `ws://127.0.0.1:${port}/gateway` } }));
      }
    });
  });
  const port = await listen(server);
  let s = 1;
  return {
    port,
    api: `http://127.0.0.1:${port}/api/v10`,
    authorize: `http://127.0.0.1:${port}/oauth2/authorize`,
    calls,
    identified: () => identified,
    /** Sends the bot an event, as Discord would over its connection. */
    emit(t: string, d: Record<string, unknown>) { for (const c of conns) if (c.open) c.send(JSON.stringify({ op: 0, s: ++s, t, d })); },
    close: () => new Promise<void>((r) => { for (const c of conns) c.close(1001); server.closeAllConnections(); server.close(() => r()); }),
  };
}

export async function standInTelegram(token: string) {
  const calls: Array<{ method: string; body: any; answer?: any }> = [];
  let nextId = 500;
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    const body = parse(await read(req), req.headers["content-type"]);
    const m = /^\/bot([^/]+)\/(\w+)$/.exec(url.pathname);
    const call: { method: string; body: any; answer?: any } = { method: m?.[2] ?? "", body };
    const json = (status: number, v: unknown) => { call.answer = v; res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(v)); };
    if (!m || m[1] !== token) return json(401, { ok: false, error_code: 401, description: "Unauthorized" });
    calls.push(call);
    if (m[2] === "sendMessage") {
      /** Telegram refuses formatted text it cannot read; the check makes it refuse words with "refuse-format" in them */
      if (body.parse_mode === "HTML" && /refuse-format/.test(String(body.text))) return json(400, { ok: false, error_code: 400, description: "Bad Request: can't parse entities: unclosed tag" });
      return json(200, { ok: true, result: { message_id: ++nextId, chat: { id: Number(body.chat_id) }, text: body.text } });
    }
    if (m[2] === "editMessageText") return json(200, { ok: true, result: { message_id: Number(body.message_id), text: body.text } });
    return json(200, { ok: true, result: true });
  });
  const port = await listen(server);
  return {
    port,
    api: `http://127.0.0.1:${port}`,
    calls,
    close: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }),
  };
}
