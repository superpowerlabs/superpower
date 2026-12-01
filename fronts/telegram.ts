/**
 * ═══ THE TELEGRAM FRONT ═══
 *
 * Telegram behind the same ChatAdapter as Slack and Discord (core/contracts/front.ts), reached only through the one
 * Superpower Telegram bot's relay (relay/telegram.ts): Telegram sends the bot's updates to the relay, which passes this
 * computer's chat's messages and button presses here over the relay connection (fronts/slack-relay.ts relayChat), and
 * makes this computer's calls with the bot's key, only into this computer's own chat. This computer holds no Telegram key.
 *
 * As in Slack: a card is a message with one button per choice (Telegram's buttons under a message); after a press the
 * card is edited to say what was chosen, with no buttons left. Telegram has no line only one person sees in a chat, so a
 * refusal is posted in the place (the contract allows that). A thread is a chain of replies (fronts/chat-words.ts).
 * Words go as Telegram's formatted text with *bold* drawn as bold, and as plain words if Telegram refuses the formatting
 * (the way the earlier chat front's Telegram front does it, #12; read, not copied). A card's words and buttons are the shared ones.
 */
import type { ChatAdapter, ChatPlace } from "../core/index.ts";
import { hideSecrets } from "../common/secrets.ts";
import { boldRuns, cardWords, choiceKey, readChoice, replyThreads } from "./chat-words.ts";
import type { RelayChatLink } from "./slack-relay.ts";

/** Telegram's longest message, and the most a button may carry back (64 bytes). */
const TEXT_MAX = 4096, KEY_MAX = 64;

/** Plain words in Telegram's formatted text: &, < and > escaped. */
export const escHtml = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** A card's words in Telegram's formatted text: *bold* drawn as bold, everything else escaped. */
export const telegramWords = (words: string): string => boldRuns(words).map((r) => (r.bold ? `<b>${escHtml(r.text)}</b>` : escHtml(r.text))).join("");
/** A card's words as plain text, for when Telegram refuses the formatted ones. */
const plainWords = (words: string): string => boldRuns(words).map((r) => r.text).join("");

export function telegramFront({ link, log = () => {} }: { link: RelayChatLink; log?: (line: string) => void }): ChatAdapter {
  const say = (line: string) => log(hideSecrets(line));
  async function call(method: string, params: Record<string, unknown>): Promise<Record<string, any>> {
    const a = await link.call(method, params);
    if (!a.ok) throw new Error(`telegram ${method}: ${hideSecrets(String(a.description ?? a.error ?? "refused"))}`);
    return a;
  }
  /** Sends formatted words, or the same words plain when Telegram refuses the formatting. */
  async function send(method: "telegram.sendMessage" | "telegram.editMessageText", words: string, params: Record<string, unknown>): Promise<Record<string, any>> {
    const formatted = await link.call(method, { ...params, text: telegramWords(words).slice(0, TEXT_MAX) || " ", parse_mode: "HTML" });
    if (formatted.ok) return formatted;
    if (!/parse|entit/i.test(String(formatted.description ?? formatted.error ?? ""))) throw new Error(`telegram ${method}: ${hideSecrets(String(formatted.description ?? formatted.error ?? "refused"))}`);
    return call(method, { ...params, text: plainWords(words).slice(0, TEXT_MAX) || " " });
  }
  const threads = replyThreads();
  const cards = new Map<string, { chat: string; message: string }>();
  /** A card id too long for a button's 64 bytes goes by a short one (k1, k2…). */
  const short = new Map<string, string>(), long = new Map<string, string>();
  const keyFor = (card: string, i: number): string => {
    if (Buffer.byteLength(choiceKey(card, i)) <= KEY_MAX) return choiceKey(card, i);
    let k = short.get(card);
    if (!k) { k = `k${short.size + 1}`; short.set(card, k); long.set(k, card); }
    return choiceKey(k, i);
  };

  return {
    name: "telegram",
    async start(on) {
      await link.listen((u) => {
        const m = u.message;
        if (m && typeof m.text === "string" && m.from && !m.from.is_bot && m.text.trim()) {
          const replyTo = m.reply_to_message?.message_id !== undefined ? String(m.reply_to_message.message_id) : undefined;
          const thread = threads.threadOf(replyTo);
          threads.keep(String(m.message_id), thread ?? String(m.message_id));
          on.message({ place: { channel: String(m.chat.id), ...(thread ? { thread } : {}) }, id: String(m.message_id), user: String(m.from.id), text: m.text, at: Number(m.date) * 1000 || Date.now(), ...(m.chat.type === "private" ? { direct: true } : {}) });
          return;
        }
        const q = u.callback_query;
        if (q?.message && q.from) {
          const picked = readChoice(String(q.data ?? ""));
          if (!picked) return;
          const card = long.get(picked.card) ?? picked.card;
          const thread = threads.threadOf(String(q.message.message_id)) ?? String(q.message.message_id);
          on.press({ card, choice: picked.choice, user: String(q.from.id), place: { channel: String(q.message.chat.id), thread }, at: Date.now() });
        }
      }, say);
    },
    async post(place: ChatPlace, post) {
      const keyboard = post.card ? { reply_markup: { inline_keyboard: post.card.choices.map((c, i) => [{ text: c, callback_data: keyFor(post.card!.id, i) }]) } } : {};
      const reply = place.thread ? { reply_parameters: { message_id: Number(place.thread), allow_sending_without_reply: true } } : {};
      const r = await send("telegram.sendMessage", cardWords(post), { chat_id: place.channel, link_preview_options: { is_disabled: true }, ...reply, ...keyboard });
      const id = String(r.result?.message_id ?? "");
      threads.keep(id, place.thread ?? id);
      if (post.card) cards.set(post.card.id, { chat: place.channel, message: id });
      return id;
    },
    async close(place, card, text) {
      const c = cards.get(card);
      if (!c) { await this.post(place, { text }); return; }
      await send("telegram.editMessageText", text, { chat_id: c.chat, message_id: Number(c.message), reply_markup: { inline_keyboard: [] } });
    },
    async tell(place, _user, text) { await this.post(place, { text }); },
    async stop() { link.stop(); },
  };
}
