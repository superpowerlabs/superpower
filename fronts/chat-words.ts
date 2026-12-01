/**
 * ═══ WHAT EVERY CHAT APP SHARES ═══
 *
 * One home for the parts of a card and a thread that are the same in every chat app, so Slack, Discord and Telegram
 * show the same card with the same buttons and follow a task's thread alike:
 *   - choiceKey / readChoice: the words a button carries back (the card's id and the choice's number), and reading them
 *     back. Slack's buttons, Discord's and Telegram's all carry these (fronts/slack.ts, discord.ts, telegram.ts).
 *   - cardWords: a card's words for an app that lays a card out as text (Discord, Telegram): its laid-out parts one
 *     after another with a blank line between, then the small print; a card with no layout is its own words. *Bold*
 *     (the one mark a layout may use, core/contracts/front.ts ChatLayout) is kept for the app to draw as its own bold.
 *   - replyThreads: a thread as the front means it (the message that started it) in an app where a thread is a chain
 *     of replies (Discord's replies, Telegram's): a reply to any message of a thread is in that thread.
 * It knows nothing of any one app.
 */
import type { ChatPost } from "../core/index.ts";

/** What a button for choice `i` of card `card` carries. */
export const choiceKey = (card: string, i: number): string => `${card}|${i}`;

/** A button's words read back: the card and the choice, or null when they are not a card's. */
export function readChoice(key: string): { card: string; choice: number } | null {
  const cut = key.lastIndexOf("|");
  if (cut <= 0) return null;
  const choice = Number(key.slice(cut + 1));
  return Number.isInteger(choice) && choice >= 0 ? { card: key.slice(0, cut), choice } : null;
}

/** A card's words for an app that shows a card as text. */
export function cardWords(post: ChatPost): string {
  if (!post.layout) return post.text;
  const parts = post.layout.parts.map((p) => p.trim()).filter(Boolean);
  return [...parts, ...(post.layout.foot.trim() ? [post.layout.foot.trim()] : [])].join("\n\n");
}

/** The *bold* marks in a card's words, for an app to draw as its own bold: each bold run, in order. */
export function boldRuns(words: string): Array<{ text: string; bold: boolean }> {
  const out: Array<{ text: string; bold: boolean }> = [];
  const re = /\*([^*\n]+)\*/g;
  let last = 0;
  for (let m = re.exec(words); m; m = re.exec(words)) {
    if (m.index > last) out.push({ text: words.slice(last, m.index), bold: false });
    out.push({ text: m[1]!, bold: true });
    last = m.index + m[0].length;
  }
  if (last < words.length) out.push({ text: words.slice(last), bold: false });
  return out;
}

export interface ReplyThreads {
  /** The thread a message is in, given the message it replies to (none: it starts its own). */
  threadOf(replyTo: string | undefined): string | undefined;
  /** Remembers that message `id` is in thread `thread`. */
  keep(id: string, thread: string): void;
}

/** Threads followed through replies: the newest `max` messages are remembered (an older reply starts from the message
 *  it replies to, which is right for any reply to a thread's first message). */
export function replyThreads(max = 5000): ReplyThreads {
  const root = new Map<string, string>();
  return {
    threadOf: (replyTo) => (replyTo === undefined ? undefined : root.get(replyTo) ?? replyTo),
    keep(id, thread) {
      root.set(id, thread);
      if (root.size > max) root.delete(root.keys().next().value!);
    },
  };
}
