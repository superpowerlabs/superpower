/**
 * ═══ THE RELAY'S TELEGRAM SIDE ═══
 *
 * One Superpower Telegram bot for every customer, made once with Telegram's @BotFather. Its key is the relay's own
 * (the secrets file); no customer copies one.
 *   - Pairing: the desktop's link is t.me/<bot>?start=<a one-time code>. Telegram opens the chat with the bot; pressing
 *     Start sends the bot "/start <code>", and the relay links that chat to the code's desktop. (?startgroup= does the
 *     same for a group the person adds the bot to.)
 *   - Hearing: Telegram sends the bot's updates to the relay's address, each carrying a secret word the relay gave
 *     Telegram when it set that address; an update without it is refused. A button press is answered at once (so the
 *     button stops spinning) and passed on.
 *   - The short list of calls a desktop may make with the bot's key: send a message into its own chat and edit the bot's
 *     message there. Anything else, or any other chat, is refused without asking Telegram.
 * Every call goes out through common/counted.ts, retried when Telegram says to slow down (common/retry.ts).
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { countedFetch } from "../common/counted.ts";
import { httpSlowDown, withRetry } from "../common/retry.ts";

/** The bot's settings, from the relay's secrets file (never in code). */
export interface TelegramBot {
  /** @BotFather's key for the bot */
  token: string;
  /** the bot's username, without the @ (for its t.me links) */
  name: string;
  /** Telegram's web calls (https://api.telegram.org), or a stand-in's in the checks */
  api: string;
  /** where its t.me links go (https://t.me), or a stand-in's */
  links: string;
}

/** The updates the bot asks Telegram for. */
export const TELEGRAM_UPDATES = ["message", "callback_query", "my_chat_member"] as const;

/** Breaks the checks plant (proof/checks/relay-chats.ts). Never set in the service. */
export const telegramSeams = { breakFor: "" as "" | "any_secret" | "any_chat" };

/** One Telegram call; Telegram's answer (ok false is an answer, not a throw). */
export async function telegramWeb(bot: Pick<TelegramBot, "api" | "token">, method: string, params: Record<string, unknown>): Promise<Record<string, any>> {
  const res = await withRetry(() => countedFetch("telegram", `${bot.api.replace(/\/+$/, "")}/bot${bot.token}/${method}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(params) }), httpSlowDown);
  return (await res.json().catch(() => ({ ok: false, description: `status ${res.status}` }))) as Record<string, any>;
}

/** The secret word Telegram puts on each update, made from the relay's own key (the same every start, so the address
 *  set earlier keeps working). Telegram allows letters, digits, _ and -. */
export const updateSecret = (relayKey: Buffer): string => createHmac("sha256", relayKey).update("telegram updates").digest("base64url");

/** True when an update carries the secret word. */
export function fromTelegram(secret: string, headers: Record<string, string | string[] | undefined>): boolean {
  if (telegramSeams.breakFor === "any_secret") return true;
  const got = String(headers["x-telegram-bot-api-secret-token"] ?? "");
  return got.length === secret.length && timingSafeEqual(Buffer.from(got), Buffer.from(secret));
}

/** Sets the address Telegram sends the bot's updates to. */
export async function setUpdatesAddress(bot: TelegramBot, url: string, secret: string): Promise<Record<string, any>> {
  return telegramWeb(bot, "setWebhook", { url, secret_token: secret, allowed_updates: TELEGRAM_UPDATES, drop_pending_updates: false });
}

/** The link that opens the chat with the bot and pairs it with the code's desktop (a group, with `group`). */
export const startLink = (bot: TelegramBot, code: string, group = false): string => `${bot.links.replace(/\/+$/, "")}/${bot.name}?${group ? "startgroup" : "start"}=${encodeURIComponent(code)}`;

/** A pairing message's code ("/start <code>", or "/start@<bot> <code>" in a group), or null. */
export function pairingCode(bot: TelegramBot, text: unknown): string | null {
  const m = /^\/start(?:@(\w+))?\s+([\w-]{8,64})\s*$/.exec(String(text ?? ""));
  if (!m || (m[1] && m[1].toLowerCase() !== bot.name.toLowerCase())) return null;
  return m[2]!;
}

/** The chat an update is in, or null. */
export const chatOf = (u: Record<string, any>): Record<string, any> | null => u.message?.chat ?? u.callback_query?.message?.chat ?? u.my_chat_member?.chat ?? null;

/** A desktop's Telegram call for its chat `chat`, made with the bot's key when it is on the list and goes into that
 *  chat; otherwise refused without asking Telegram. */
export async function desktopTelegramCall(bot: TelegramBot, chat: string, call: string, params: Record<string, any>): Promise<Record<string, any>> {
  const method = call.replace(/^telegram\./, "");
  if (call === method || !["sendMessage", "editMessageText"].includes(method)) return { ok: false, error: `not_allowed: the relay does not make "${call}" for a desktop` };
  if (String(params.chat_id ?? "") !== chat && telegramSeams.breakFor !== "any_chat") return { ok: false, error: "not_allowed: that chat is not this computer's" };
  return telegramWeb(bot, method, params);
}
