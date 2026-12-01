// Answers to the questions `superpower init` and `superpower connect` ask: one reader of the person's
// input for both, so init can run connect's steps itself and nothing typed or piped is lost between them.
//
// Lines are kept when they come before their question (pasted or piped). A key is read on a terminal with nothing
// shown: the line reader is let go first (a terminal echoes what it reads in lines) and made again for the next line.
import { createInterface } from "node:readline";

export interface Answers {
  /** One answer; `given` when the line is blank; null when the input ended. */
  ask(words: string, given?: string): Promise<string | null>;
  /** A key: nothing shown on a terminal. */
  secret(words: string): Promise<string | null>;
  close(): void;
}

/** `echo`: write each piped answer after its question, so a piped run reads like the questions answered (init). */
export function answers(o: { echo?: boolean } = {}): Answers {
  const queue: string[] = [];
  let waiting: ((l: string | null) => void) | undefined, ended = false, rl: ReturnType<typeof createInterface> | undefined;
  const lines = () => {
    if (rl) return;
    const me = createInterface({ input: process.stdin, terminal: false });
    rl = me;
    me.on("line", (l) => { if (waiting) { const w = waiting; waiting = undefined; w(l); } else queue.push(l); });
    me.on("close", () => { if (rl !== me) return; ended = true; waiting?.(null); });   // let go on purpose: not the end
  };
  const line = async (): Promise<string | null> => { lines(); return queue.length ? queue.shift()! : ended ? null : new Promise((r) => { waiting = r; }); };
  /** On a terminal: each letter taken as it is typed and none shown. */
  const hidden = () => new Promise<string | null>((resolve) => {
    const input = process.stdin;
    let got = "";
    input.setRawMode(true); input.resume(); input.setEncoding("utf8");
    const done = (v: string | null) => { input.setRawMode(false); input.pause(); input.off("data", on); process.stdout.write("\n"); resolve(v); };
    const on = (c: string) => {
      for (const ch of c) {
        if (ch === "\r" || ch === "\n") return done(got);
        if (ch === "\u0003" || ch === "\u0004") return done(null);
        if (ch === "\u007f" || ch === "\b") got = got.slice(0, -1); else got += ch;
      }
    };
    input.on("data", on);
  });
  const shown = (l: string | null, echo: boolean) => { if (l !== null && !process.stdin.isTTY) process.stdout.write(echo ? `${l}\n` : "\n"); };
  return {
    async ask(words, given = "") {
      process.stdout.write(given ? `${words} [${given}]: ` : `${words}: `);
      const l = await line();
      shown(l, o.echo === true);
      return l === null ? null : l.trim() || given;
    },
    async secret(words) {
      process.stdout.write(`${words} (it is not shown): `);
      if (process.stdin.isTTY && !queue.length) {
        if (rl) { const r = rl; rl = undefined; r.close(); }
        return (await hidden())?.trim() ?? null;
      }
      const v = await line();
      shown(v, false);
      return v === null ? null : v.trim();
    },
    close: () => { const r = rl; rl = undefined; r?.close(); },
  };
}
