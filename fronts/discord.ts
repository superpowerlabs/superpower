/**
 * ═══ THE DISCORD FRONT ═══
 *
 * Discord behind the same ChatAdapter as Slack and the terminal (core/contracts/front.ts), reached only through the
 * one Superpower Discord bot's relay (relay/discord.ts): the relay holds the bot's one connection to Discord, passes this
 * computer's server's messages and button presses here over the relay connection (fronts/slack-relay.ts relayChat), and
 * makes this computer's calls with the bot's key, only into this computer's own server. This computer holds no Discord
 * key at all.
 *
 * As in Slack: a card is a message with one button per choice; after a press the card is edited to say what was chosen,
 * with no buttons left; a refusal after a press is a line only the presser sees (Discord's own "only you can see this");
 * a message from a bot (this one included) is not heard. A thread is a chain of replies (fronts/chat-words.ts), and the
 * front answers in a thread by replying to it. A card's words and buttons are the shared ones (chat-words.ts).
 */
import type { ChatAdapter, ChatPlace } from "../core/index.ts";
import { hideSecrets } from "../common/secrets.ts";
import { boldRuns, cardWords, choiceKey, readChoice, replyThreads } from "./chat-words.ts";
import type { RelayChatLink } from "./slack-relay.ts";

/** Discord's longest message and button label. */
const TEXT_MAX = 2000, LABEL_MAX = 80;
/** How long Discord lets a press be answered with a line only the presser sees (15 minutes; kept a little shorter). */
const FOLLOW_MS = 14 * 60_000;

/** Plain words in Discord's text: its marks escaped, so a name with an underscore never turns into italics; a heading,
 *  list or quote mark only where Discord reads one (at a line's start, before a space), so "#7" stays "#7". */
export const toDiscord = (s: string): string => s.replace(/([\\*_~`|])/g, "\\$1").replace(/^(\s*)(#{1,3} |[>-] )/gm, "$1\\$2").replace(/@(everyone|here)/g, "@\u200b$1");
/** A card's words in Discord's text: *bold* drawn as Discord's bold, everything else escaped. */
export const discordWords = (words: string): string => boldRuns(words).map((r) => (r.bold ? `**${toDiscord(r.text)}**` : toDiscord(r.text))).join("");

export function discordFront({ link, log = () => {} }: { link: RelayChatLink; log?: (line: string) => void }): ChatAdapter {
  const say = (line: string) => log(hideSecrets(line));
  async function call(method: string, params: Record<string, unknown>): Promise<Record<string, any>> {
    const a = await link.call(method, params);
    if (!a.ok) throw new Error(`discord ${method}: ${hideSecrets(String(a.error ?? "refused"))}`);
    return a;
  }
  const threads = replyThreads();
  const cards = new Map<string, { channel: string; message: string }>();
  /** The newest press of each person, for a line only they see. */
  const presses = new Map<string, { token: string; at: number }>();
  const seen = new Set<string>();

  return {
    name: "discord",
    async start(on) {
      await link.listen((p) => {
        const d = p.d ?? {};
        if (p.t === "MESSAGE_CREATE") {
          if (seen.has(String(d.id)) || d.author?.bot || d.webhook_id || !d.author?.id || typeof d.content !== "string" || !d.content.trim()) return;
          seen.add(String(d.id));
          const thread = threads.threadOf(d.message_reference?.message_id ? String(d.message_reference.message_id) : undefined);
          threads.keep(String(d.id), thread ?? String(d.id));
          on.message({ place: { channel: String(d.channel_id), ...(thread ? { thread } : {}) }, id: String(d.id), user: String(d.author.id), text: d.content, at: Date.parse(String(d.timestamp ?? "")) || Date.now(), ...(d.guild_id ? {} : { direct: true }) });
        } else if (p.t === "INTERACTION_CREATE" && d.type === 3) {
          const picked = readChoice(String(d.data?.custom_id ?? ""));
          const user = String(d.member?.user?.id ?? d.user?.id ?? "");
          if (!picked || !user) return;
          presses.set(user, { token: String(d.token ?? ""), at: Date.now() });
          const m = d.message ?? {};
          const thread = threads.threadOf(String(m.id ?? "")) ?? String(m.id ?? "");
          on.press({ card: picked.card, choice: picked.choice, user, place: { channel: String(d.channel_id ?? ""), thread }, at: Date.now() });
        }
      }, say);
    },
    async post(place: ChatPlace, post) {
      const content = discordWords(cardWords(post)).slice(0, TEXT_MAX) || " ";
      const components = post.card ? [{ type: 1, components: post.card.choices.slice(0, 5).map((c, i) => ({ type: 2, style: i === 0 ? 1 : 2, label: c.slice(0, LABEL_MAX), custom_id: choiceKey(post.card!.id, i) })) }] : undefined;
      const r = await call("discord.send", { channel: place.channel, content, ...(components ? { components } : {}), ...(place.thread ? { reply_to: place.thread } : {}) });
      const id = String(r.message?.id ?? r.id ?? "");
      threads.keep(id, place.thread ?? id);
      if (post.card) cards.set(post.card.id, { channel: place.channel, message: id });
      return id;
    },
    async close(place, card, text) {
      const c = cards.get(card);
      if (!c) { await this.post(place, { text }); return; }
      await call("discord.edit", { channel: c.channel, message: c.message, content: toDiscord(text).slice(0, TEXT_MAX) || " ", components: [] });
    },
    async tell(place, user, text) {
      const p = presses.get(user);
      if (p && Date.now() - p.at < FOLLOW_MS) { await call("discord.followup", { token: p.token, content: toDiscord(text).slice(0, TEXT_MAX), only_them: true }); return; }
      await this.post(place, { text: `<@${user}> ${text}` });
    },
    async stop() { link.stop(); },
  };
}
