// Money, numbers and wording: the one copy of each small phrase helper.
//
// Moved, not rewritten:
//   - usd, tokens, listPhrase from am src/ui/format.ts;
//   - plural from am src/commands/memory.ts;
//   - cutWords from the earlier chat front src/taskthread.mjs (cuts at a word; the earlier chat front's inline `cut` copies cut mid-word).
// Behaviour checks: proof/checks/common.ts.

/** Dollars for a person: "$0", "<$0.01", "$4.27" under $100, else whole dollars, "$312". */
export function usd(n: number): string {
  if (n === 0) return "$0";
  if (n < 0.01) return "<$0.01";
  if (n < 100) return `$${n.toFixed(2)}`;
  return `$${Math.round(n)}`;
}

/** A large count, short: "950", "12K", "3.4M", "1.2B". */
export function tokens(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(0)}K`;
  return String(n);
}

/** "1 note", "3 notes", "2 people" (with `many`). */
export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** "a", "a and b", "a, b, and c". */
export function listPhrase(items: string[]): string {
  if (items.length < 3) return items.join(" and ");
  return `${items.slice(0, -1).join(", ")}, and ${items[items.length - 1]!}`;
}

/** The text on one line, at most `n` characters, cut at a word with "…" when it is longer. */
export function cutWords(text: unknown, n: number): string {
  const s = String(text ?? "").replace(/\s+/g, " ").trim();
  if (s.length <= n) return s;
  const at = s.lastIndexOf(" ", n - 1);
  return `${s.slice(0, at > n * 0.6 ? at : n - 1).replace(/[\s,;:.–-]+$/, "")}…`;
}
