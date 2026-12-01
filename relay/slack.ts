/**
 * ═══ THE RELAY'S SLACK SIDE ═══
 *
 * - Whether a request really came from Slack: its signature, made with the app's signing secret over the time it was
 *   sent and the exact body, and a time within five minutes (so an old request cannot be sent again).
 * - The install step: the link to Slack's own Allow page, and turning Slack's one-time code into the workspace's key.
 * - The short list of Slack calls a desktop may make through the relay, with its workspace's key. Anything else is
 *   refused, so a desktop can post and edit its own messages and make its channel, and nothing more.
 * Every call goes out through common/counted.ts, retried when Slack says to slow down (common/retry.ts).
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { countedFetch } from "../common/counted.ts";
import { httpSlowDown, withRetry } from "../common/retry.ts";

/** The app's own settings, from its keys file (never in code). */
export interface SlackApp {
  clientId: string;
  clientSecret: string;
  signingSecret: string;
  /** Slack's web calls (https://slack.com/api/), or a stand-in's in the checks */
  api: string;
  /** Slack's Allow page (https://slack.com/oauth/v2/authorize), or a stand-in's */
  authorize: string;
}

/** What the relay's app asks for: the Slack front's own needs (fronts/slack.ts SLACK_NEEDS) plus making its channel.
 *  slack-app-relay-manifest.yaml asks for exactly these; proof/checks/relay.ts keeps the two the same. */
export const RELAY_SCOPES = ["chat:write", "chat:write.customize", "channels:history", "groups:history", "im:history", "channels:read", "groups:read", "channels:manage"] as const;
export const RELAY_EVENTS = ["message.channels", "message.groups", "message.im", "app_uninstalled", "tokens_revoked"] as const;

/** The Slack calls a desktop may make with its workspace's key. conversations.list: the workspace's public
 *  channels, so the person can pick one they already have for the team (names and ids only; it reads no messages). */
export const ALLOWED_CALLS = new Set(["auth.test", "chat.postMessage", "chat.update", "chat.postEphemeral", "conversations.info", "conversations.list"]);

/** Breaks the checks plant (proof/checks/relay.ts). Never set in the service. */
export const slackSeams = { breakFor: "" as "" | "any_signature" | "any_call" };

/** True when `body` came from Slack: signature and time both right. */
export function fromSlack(app: Pick<SlackApp, "signingSecret">, headers: Record<string, string | string[] | undefined>, body: string, now = Date.now()): boolean {
  if (slackSeams.breakFor === "any_signature") return true;
  if (!app.signingSecret) return false;
  const ts = String(headers["x-slack-request-timestamp"] ?? ""), sig = String(headers["x-slack-signature"] ?? "");
  if (!/^\d+$/.test(ts) || Math.abs(now / 1000 - Number(ts)) > 300 || !sig.startsWith("v0=")) return false;
  const want = "v0=" + createHmac("sha256", app.signingSecret).update(`v0:${ts}:${body}`).digest("hex");
  return want.length === sig.length && timingSafeEqual(Buffer.from(want), Buffer.from(sig));
}

/** The signature Slack would put on `body` sent at `ts` (seconds): for the checks' stand-in Slack. */
export function signFor(signingSecret: string, ts: number, body: string): Record<string, string> {
  return { "x-slack-request-timestamp": String(ts), "x-slack-signature": "v0=" + createHmac("sha256", signingSecret).update(`v0:${ts}:${body}`).digest("hex") };
}

/** The link to Slack's own Allow page for an install whose state is `state`. */
export function allowPage(app: SlackApp, redirect: string, state: string): string {
  const u = new URL(app.authorize);
  u.searchParams.set("client_id", app.clientId);
  u.searchParams.set("scope", RELAY_SCOPES.join(","));
  u.searchParams.set("redirect_uri", redirect);
  u.searchParams.set("state", state);
  return u.toString();
}

/** One Slack web call; Slack's answer (ok false is an answer, not a throw). */
export async function slackWeb(api: string, method: string, params: Record<string, unknown>, token?: string): Promise<Record<string, any>> {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) body.set(k, typeof v === "object" ? JSON.stringify(v) : String(v));
  const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded" };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await withRetry(() => countedFetch("slack", api + method, { method: "POST", headers, body }), httpSlowDown);
  return (await res.json().catch(() => ({ ok: false, error: `status ${res.status}` }))) as Record<string, any>;
}

/** Slack's one-time install code turned into the workspace's key, its bot and the person who installed it. */
export async function finishInstall(app: SlackApp, code: string, redirect: string): Promise<{ team: string; teamName: string; botUser: string; installer: string; token: string }> {
  const a = await slackWeb(app.api, "oauth.v2.access", { client_id: app.clientId, client_secret: app.clientSecret, code, redirect_uri: redirect });
  if (!a.ok) throw new Error(`Slack did not finish the install: ${String(a.error ?? "no reason given")}`);
  if (!a.access_token || !a.team?.id) throw new Error("Slack's answer had no key or no workspace");
  return { team: String(a.team.id), teamName: String(a.team.name ?? ""), botUser: String(a.bot_user_id ?? ""), installer: String(a.authed_user?.id ?? ""), token: String(a.access_token) };
}

/** A desktop's call, made with its workspace's key when it is on the list; otherwise refused without calling Slack. */
export async function desktopCall(api: string, token: string, method: string, params: Record<string, unknown>): Promise<Record<string, any>> {
  if (!ALLOWED_CALLS.has(method) && slackSeams.breakFor !== "any_call") return { ok: false, error: `not_allowed: the relay does not make "${method}" for a desktop` };
  return slackWeb(api, method, params, token);
}

/**
 * The team's channel: #`name` made (public) with the person who installed the app invited. When the name is taken by
 * a channel the bot is already in, that one is used; when taken by another, the next free "<name>-2", "-3"… is made.
 */
export async function makeChannel(api: string, token: string, name: string, installer: string): Promise<{ channel: string; name: string; made: boolean }> {
  for (let n = 1; n <= 9; n++) {
    const want = n === 1 ? name : `${name}-${n}`;
    const made = await slackWeb(api, "conversations.create", { name: want }, token);
    if (made.ok) {
      if (installer) await slackWeb(api, "conversations.invite", { channel: made.channel.id, users: installer }, token);
      return { channel: String(made.channel.id), name: want, made: true };
    }
    if (made.error !== "name_taken") throw new Error(`Slack did not make #${want}: ${String(made.error ?? "no reason given")}`);
    const list = await slackWeb(api, "conversations.list", { types: "public_channel", exclude_archived: true, limit: 1000 }, token);
    const mine = (list.channels ?? []).find((c: Record<string, any>) => c.name === want && c.is_member);
    if (mine) return { channel: String(mine.id), name: want, made: false };
  }
  throw new Error(`#${name} and the next eight names after it are all taken`);
}
