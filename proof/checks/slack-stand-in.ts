/**
 * ═══ THE STAND-IN SLACK, FOR CHECKS (, made shared ) ═══
 *
 * A web server on this machine that answers the Slack calls the Slack front makes (every call is kept, to read back),
 * and the live connection, written by hand: the handshake, then messages and button presses sent to the front as
 * Slack sends them. Used by proof/checks/fronts.ts and proof/checks/step11.ts; one home, so both send the same.
 */
import { createServer, type IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { acceptUpgrade, type LiveConnection } from "../../common/websocket.ts";

export interface SlackCall { method: string; params: Record<string, any>; /** the key the call was made with */ token?: string }

export interface StandInSlack {
  calls: SlackCall[];
  port: number;
  /** The address the install's front.slackApi points at. */
  api: string;
  connected(): boolean;
  /** A person's message; `direct` makes it a direct message to the bot. */
  message(m: { user: string; text: string; ts: string; channel: string; thread?: string; direct?: boolean }): void;
  /** A button pressed on a card posted at `ts` (in `thread`, when the card is in a thread). */
  press(p: { user: string; value: string; ts: string; thread?: string; channel: string }): void;
  close(): Promise<void>;
}

/**
 * The calls the relay makes for an install. An install code "code-<team>" gives that workspace, its own bot key
 * (keyOf) and an installer; "code-bad" is refused. Making a channel answers with its id; a name in `taken` is taken.
 */
export const keyOf = (team: string) => "xox" + `b-${team}`;
const taken = new Set<string>();
const installAnswers: Record<string, (p: Record<string, any>) => Record<string, any>> = {
  "oauth.v2.access": (p) => {
    /** (#601) "code-<team>~<person>": someone other than the workspace's usual installer pressed Allow */
    const [team = "", person] = String(p.code ?? "").replace(/^code-/, "").split("~");
    if (team === "bad" || !team) return { ok: false, error: "invalid_code" };
    return { access_token: keyOf(team), bot_user_id: "U" + `0BOT${team}`, team: { id: team, name: `Workspace ${team}` }, authed_user: { id: person ?? "U" + `0PAT${team}` } };
  },
  "conversations.create": (p) => (taken.has(String(p.name)) ? { ok: false, error: "name_taken" } : { channel: { id: "C" + `0${String(p.name).replace(/\W/g, "").toUpperCase().slice(0, 10)}`, name: p.name } }),
  "conversations.list": () => ({ channels: listed }),
  "conversations.invite": () => ({}),
};
/** The workspace's public channels the stand-in lists (none unless a check names some). */
let listed: { id: string; name: string }[] = [];
export function listChannels(channels: { id: string; name: string }[]): void { listed = channels; }
/** Marks a channel name as taken by someone else's channel. */
export function takeName(name: string): void { taken.add(name); }

export async function standInSlack(): Promise<StandInSlack> {
  const calls: SlackCall[] = [];
  let ts = 1000, socket: LiveConnection | undefined, envelopes = 0, port = 0;
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => {
      const method = (req.url ?? "").replace(/^\/api\//, "");
      const params: Record<string, any> = {};
      for (const [k, v] of new URLSearchParams(body)) params[k] = k === "blocks" ? JSON.parse(v) : v;
      const token = String(req.headers.authorization ?? "").replace(/^Bearer /, "") || undefined;
      calls.push({ method, params, ...(token ? { token } : {}) });
      const answer = method === "auth.test" ? { user_id: "U" + "0STANDBOT" } : method === "apps.connections.open" ? { url: `ws://127.0.0.1:${port}/live` } : method === "chat.postMessage" ? { ts: `${++ts}.0` }
        : method in installAnswers ? installAnswers[method]!(params) : method === "conversations.info" ? { channel: { id: params.channel, name: "team-superpower", is_member: true } } : {};
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ ok: true, ...answer }));
    });
  });
  server.on("upgrade", (req: IncomingMessage, s: Duplex) => {
    socket = acceptUpgrade(req, s) ?? undefined; // the handshake's one home
  });
  const send = (data: unknown) => { socket!.send(JSON.stringify(data)); };
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  port = (server.address() as { port: number }).port;
  return {
    calls, port, api: `http://127.0.0.1:${port}/api/`,
    connected: () => socket !== undefined,
    message: ({ user, text, ts: msgTs, channel, thread, direct }) =>
      send({ envelope_id: `e${++envelopes}`, type: "events_api", payload: { event_id: `ev${envelopes}`, event: { type: "message", channel, user, text, ts: msgTs, ...(thread ? { thread_ts: thread } : {}), ...(direct ? { channel_type: "im" } : {}) } } }),
    press: ({ user, value, ts: msgTs, thread, channel }) =>
      send({ envelope_id: `e${++envelopes}`, type: "interactive", payload: { type: "block_actions", user: { id: user }, channel: { id: channel }, actions: [{ value }], message: { ts: msgTs, ...(thread ? { thread_ts: thread } : {}) } } }),
    close: () => new Promise<void>((r) => { socket?.close(); server.closeAllConnections?.(); server.close(() => r()); }),
  };
}
