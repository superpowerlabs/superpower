/**
 * ═══ THE SLACK FRONT ═══
 *
 * Slack behind the same ChatAdapter as the terminal (core/contracts/front.ts). It hears through Slack's live
 * connection for apps (asked for with the app key, every envelope acknowledged at once, dialled again when Slack
 * closes it) and posts through Slack's web calls with the bot key, as the earlier chat front does.
 * Behaviour read from the earlier chat front, not copied: a card is a message with one button per choice; after a press the card is
 * edited to say what was chosen, with no buttons left; a refusal is a line only the presser sees; a message from a
 * bot (this one included), an edit or a repeat of an envelope Slack sent twice is not heard again.
 *
 * The web address comes from the install (front.slackApi), so a check points it at a stand-in Slack.
 *
 * One front, two ways in (a SlackLink): the developer's own Slack app with its two keys (socketLink, below), or
 * the one published Superpower app through its relay (fronts/slack-relay.ts), which passes the same envelopes and makes
 * the same calls. Everything after the way in is shared.
 */
import { readFileSync, statSync } from "node:fs";
import { signedName, type ChatAdapter, type ChatPlace } from "../core/index.ts";
import { httpSlowDown, withRetry } from "../common/retry.ts";
import { hideSecrets, keysIn } from "../common/secrets.ts";
import { countedFetch } from "../common/counted.ts";
import { choiceKey, readChoice } from "./chat-words.ts";

/** The keys file: SLACK_BOT_TOKEN and SLACK_APP_TOKEN. Refused when others can read it. */
export function readSlackKeys(file: string): { bot: string; app: string } {
  let mode: number;
  try { mode = statSync(file).mode; } catch { throw new Error(`the Slack keys file ${file} does not exist yet`); }
  if (process.platform !== "win32" && (mode & 0o077)) throw new Error(`${file} must be readable by its owner only (chmod 600)`);
  const env = keysIn(readFileSync(file, "utf8"));
  const bot = env.SLACK_BOT_TOKEN ?? "", app = env.SLACK_APP_TOKEN ?? "";
  if (!bot) throw new Error(`${file}: SLACK_BOT_TOKEN is missing`);
  if (!app) throw new Error(`${file}: SLACK_APP_TOKEN is missing`);
  return { bot, app };
}

/**
 * What is wrong with the Slack keys file before start-up, or null: the file named, the missing key named, and
 * what the file holds shown with every key hidden (common/secrets.ts), so a person can see what is there without a
 * secret ever being printed.
 */
export function slackKeysProblem(file: string): string | null {
  try { readSlackKeys(file); return null; } catch (e) {
    let holds = "";
    try { holds = readFileSync(file, "utf8").trim(); } catch { /* not there */ }
    return `${(e as Error).message}${holds ? `. The file holds:\n${hideSecrets(holds)}` : ""}`;
  }
}

/** Plain words in Slack's text: &, < and > escaped. */
export const toSlack = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** Slack's text back to plain words: links to their address, escapes undone. */
export const fromSlack = (s: string): string =>
  s.replace(/<((?:https?|mailto):[^|>]+)(?:\|[^>]*)?>/g, "$1").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/**
 * One Slack web call: its answer, and the permissions the key was given (Slack lists them on every answer).
 * The front and `superpower doctor` both call Slack through this. A refusal is an answer with ok false, not a throw.
 */
export async function slackCall(api: string, token: string, method: string, params: Record<string, unknown> = {}, onWait?: (s: number) => void): Promise<{ answer: Record<string, any>; scopes: string[] | null }> {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) body.set(k, typeof v === "object" ? JSON.stringify(v) : String(v));
  const res = await withRetry(() => countedFetch("slack", api + method, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/x-www-form-urlencoded" }, body }), httpSlowDown, onWait ? { onWait } : {});
  const answer = (await res.json().catch(() => ({ ok: false, error: `status ${res.status}` }))) as Record<string, any>;
  const given = res.headers.get("x-oauth-scopes");
  return { answer, scopes: given === null ? null : given.split(",").map((s) => s.trim()).filter(Boolean) };
}

/** What the Slack front needs of the app: the bot's permissions, the events it hears, and the app key's own
 *  permission. slack-app-manifest.yaml asks for exactly these; proof/checks/doctor.ts keeps the two the same. */
export const SLACK_NEEDS = {
  /** posting, editing its cards and private lines (chat:write); hearing messages in public and private channels and
   *  direct messages to it (the history ones; direct messages are's); and finding whether it is in a channel
   *  (the read ones) */
  botScopes: ["chat:write", "chat:write.customize", "channels:history", "groups:history", "im:history", "channels:read", "groups:read"],
  botEvents: ["message.channels", "message.groups", "message.im"],
  appScopes: ["connections:write"],
} as const;

/** A way into Slack: where envelopes come from (in the shape Slack's own app connection sends them) and how
 *  calls go out. `call` gives Slack's answer; ok false is an answer, not a throw. */
export interface SlackLink {
  listen(on: (envelope: Record<string, any>) => void, say: (line: string) => void): Promise<void>;
  call(method: string, params: Record<string, unknown>, say: (line: string) => void): Promise<Record<string, any>>;
  stop(): void;
}

/** The developer's way in: their own Slack app's two keys, Slack's live app connection dialled with the app key (every
 *  envelope acknowledged at once, dialled again when Slack closes it), calls made with the bot key. */
export function socketLink({ keys, api }: { keys: { bot: string; app: string }; api: string }): SlackLink {
  let ws: WebSocket | undefined, stopped = false, wait = 1000;
  const callWith = async (token: string, method: string, params: Record<string, unknown>, say: (l: string) => void) =>
    (await slackCall(api, token, method, params, (s) => say(`slack ${method}: slowed down ${s} s`))).answer;
  return {
    call: (method, params, say) => callWith(keys.bot, method, params, say),
    async listen(on, say) {
      const open = async () => {
        if (stopped) return;
        const got: Record<string, any> = await callWith(keys.app, "apps.connections.open", {}, say).catch((e) => ({ ok: false, error: (e as Error).message }));
        if (!got.ok) { say(`slack: slack apps.connections.open: ${hideSecrets(String(got.error ?? "refused"))}; again in ${wait / 1000} s`); setTimeout(open, wait = Math.min(wait * 2, 60_000)); return; }
        ws = new WebSocket(String(got.url));
        ws.onopen = () => { wait = 1000; say("slack: connected"); };
        ws.onclose = () => { if (!stopped) setTimeout(open, wait); };
        ws.onmessage = (msg) => {
          let env: Record<string, any>;
          try { env = JSON.parse(String(msg.data)); } catch { return; }
          if (env.envelope_id) ws?.send(JSON.stringify({ envelope_id: env.envelope_id })); // within Slack's 3 seconds
          if (env.type === "disconnect") { ws?.close(); return; }
          on(env);
        };
      };
      await open();
    },
    stop() { stopped = true; ws?.close(); },
  };
}

/** (#600) Who speaks in Slack: the manager's name now (for posts that name no one), and a name's picture address. */
export interface SlackSpeakers { manager: () => string; picture: (name: string) => string }

export function slackFront({ link, log = () => {}, speakers }: { link: SlackLink; log?: (line: string) => void; speakers: SlackSpeakers }): ChatAdapter {
  /** (#600) Every post, edit-by-post and private line is signed: one app, each agent under its own name and picture. */
  const signed = (name?: string) => { const n = name || speakers.manager(); return { username: signedName(n), icon_url: speakers.picture(n) }; };
  const say = (line: string) => log(hideSecrets(line));
  async function call(method: string, params: Record<string, unknown>): Promise<Record<string, any>> {
    const j = await link.call(method, params, say);
    if (!j.ok) throw new Error(`slack ${method}: ${hideSecrets(String(j.error ?? "refused"))}`);
    return j;
  }
  const cards = new Map<string, { channel: string; ts: string; as?: string }>();
  const seen = new Set<string>();
  let me = "";

  return {
    name: "slack",
    async start(on) {
      me = String((await call("auth.test", {})).user_id ?? "");
      await link.listen((env) => {
        const p = env.payload ?? {};
        if (env.type === "events_api") {
          const e = p.event ?? {};
          const key = String(p.event_id ?? `${e.channel}:${e.ts}`);
          if (seen.has(key)) return;
          seen.add(key);
          if (e.type !== "message" || e.subtype || e.bot_id || !e.user || e.user === me) return;
          on.message({ place: { channel: e.channel, ...(e.thread_ts ? { thread: e.thread_ts } : {}) }, id: e.ts, user: e.user, text: fromSlack(String(e.text ?? "")), at: Math.round(Number(e.ts) * 1000), ...(e.channel_type === "im" ? { direct: true } : {}) });
        } else if (env.type === "interactive" && p.type === "block_actions") {
          const picked = readChoice(String(p.actions?.[0]?.value ?? ""));
          if (!picked) return;
          const m = p.message ?? {};
          on.press({ card: picked.card, choice: picked.choice, user: String(p.user?.id ?? ""), place: { channel: String(p.channel?.id ?? ""), thread: m.thread_ts ?? m.ts }, at: Date.now() });
        }
      }, say);
    },
    async post(place: ChatPlace, post) {
      const text = toSlack(post.text);
      /** a laid-out card: one section per part, a line between them, the small print at the bottom */
      const laid = post.layout ? [
        ...post.layout.parts.slice(0, 22).flatMap((p, i) => [...(i ? [{ type: "divider" }] : []), { type: "section", text: { type: "mrkdwn", text: toSlack(p).slice(0, 2900) } }]),
        { type: "context", elements: [{ type: "mrkdwn", text: toSlack(post.layout.foot).slice(0, 2900) }] },
      ] : undefined;
      const blocks = post.card ? [
        ...(laid ?? [{ type: "section", text: { type: "mrkdwn", text: text.slice(0, 2900) } }]),
        { type: "actions", elements: post.card.choices.map((c, i) => ({ type: "button", text: { type: "plain_text", text: c }, value: choiceKey(post.card!.id, i), action_id: choiceKey(post.card!.id, i) })) },
      ] : laid;
      const r = await call("chat.postMessage", { channel: place.channel, thread_ts: place.thread, text: text.slice(0, 3900), unfurl_links: false, ...(blocks ? { blocks } : {}), ...signed(post.as) });
      if (post.card) cards.set(post.card.id, { channel: place.channel, ts: String(r.ts), ...(post.as ? { as: post.as } : {}) });
      return String(r.ts);
    },
    async close(place, card, text) {
      const c = cards.get(card);
      if (!c) { await call("chat.postMessage", { channel: place.channel, thread_ts: place.thread, text: toSlack(text), ...signed() }); return; }
      await call("chat.update", { channel: c.channel, ts: c.ts, text: toSlack(text), blocks: [] });
    },
    async tell(place, user, text) { await call("chat.postEphemeral", { channel: place.channel, user, thread_ts: place.thread, text: toSlack(text), ...signed() }); },
    async stop() { link.stop(); },
  };
}
