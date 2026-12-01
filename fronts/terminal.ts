/**
 * ═══ THE TERMINAL FRONT ═══
 *
 * The team from a terminal, for local use and for checks: lines in, lines out, behind the same ChatAdapter as Slack.
 * Everything is in one channel, "terminal"; each new ask starts its own thread (t1, t2…), and every line about it
 * comes back under that thread's name. On the terminal a person is named by their key in the install.
 *
 *   <words>                    a new ask, from the owner
 *   t3: <words>                written in thread t3
 *   press <card> <n>           presses choice n (1, 2…) of a card
 *   as <person>: <any of those>   the same, written by someone else in the install
 *
 * Out:
 *   [t3] <words>
 *   [t3] card <id>: <words> | 1) <choice> | 2) <choice>
 *   [t3] (only <person> sees) <words>
 */
import { createInterface } from "node:readline";
import type { ChatAdapter, ChatPlace } from "../core/index.ts";

export const TERMINAL_CHANNEL = "terminal";

export function terminalFront({ input, output, owner }: { input: NodeJS.ReadableStream; output: NodeJS.WritableStream; owner: string }): ChatAdapter {
  let n = 0, lines: ReturnType<typeof createInterface> | undefined;
  const write = (place: ChatPlace, text: string) => output.write(`[${place.thread ?? place.channel}] ${text.replace(/\n/g, "\n    ")}\n`);
  return {
    name: "terminal",
    async start(on) {
      lines = createInterface({ input });
      lines.on("line", (raw) => {
        let line = raw.trim(), user = owner;
        const as = /^as\s+([\w-]+):\s*(.*)$/s.exec(line);
        if (as) { user = as[1]!; line = as[2]!; }
        if (!line) return;
        const press = /^press\s+(\S+)\s+(\d+)$/.exec(line);
        const at = Date.now();
        if (press) {
          on.press({ card: press[1]!, choice: Number(press[2]) - 1, user, place: { channel: TERMINAL_CHANNEL }, at });
          return;
        }
        const reply = /^(t\d+):\s*(.*)$/s.exec(line);
        if (reply) { on.message({ place: { channel: TERMINAL_CHANNEL, thread: reply[1]! }, id: `m${++n}`, user, text: reply[2]!, at }); return; }
        on.message({ place: { channel: TERMINAL_CHANNEL }, id: `t${++n}`, user, text: line, at });
      });
    },
    async post(place, p) {
      const id = p.card?.id ?? `m${++n}`;
      write(place, p.card ? `card ${p.card.id}: ${p.text} | ${p.card.choices.map((c, i) => `${i + 1}) ${c}`).join(" | ")}` : p.text);
      return id;
    },
    async close(place, card, text) { write(place, `card ${card} closed: ${text}`); },
    async tell(place, user, text) { write(place, `(only ${user} sees) ${text}`); },
    async stop() { lines?.close(); },
  };
}
