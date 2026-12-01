// The ONE home of hiding secrets in text, with the one list of what a key looks like. Every place that shows or
// logs text a secret could be in uses this: a Go card's output, an agent's sentence on its live card, the fronts' logs,
// common/log.ts.
//
// Moved, not rewritten, from the earlier chat front plugin/secrets.mjs (, which had already folded the earlier chat front's five lists into one).
// the earlier chat front's test switch (PORTAL_FAULT=secret_no_app_key) stays behind: here a planted fault edits a copy of this file
// instead (proof/guards/faults.mjs, "behaviour: secrets …"). Behaviour checks: proof/checks/common.ts.

/** Key- and token-shaped strings, each as a regular expression source (no flags). */
const SHAPES = [
  "xox[abposr]-[A-Za-z0-9-]{8,}", // Slack bot and user keys
  "xapp-[A-Za-z0-9-]{8,}", // Slack app keys
  "sk-[A-Za-z0-9_-]{16,}", "sk_(?:live|test)_[A-Za-z0-9]{16,}", // model and payment keys
  "gh[pousr]_[A-Za-z0-9]{20,}", "github_pat_[A-Za-z0-9_]{20,}", // GitHub
  "dop_v1_[a-f0-9]{20,}", "e2b_[A-Za-z0-9]{16,}", "AKIA[0-9A-Z]{16}", // hosting
  "eyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}", // signed web tokens
  "\\d{5,12}:[A-Za-z0-9_-]{30,}", // Telegram bot keys
  "bot\\d{5,12}:[A-Za-z0-9_-]{30,}", // a Telegram bot key in a web address ("…/bot<key>/sendMessage")
  "[MNO][A-Za-z0-9_-]{23,27}\\.[A-Za-z0-9_-]{6}\\.[A-Za-z0-9_-]{27,}", // Discord bot keys
];
/** The start of a key, enough to say the text holds one. */
const PREFIX = /\b(?:xox[abposr]-|xapp-|ghp_|github_pat_|dop_v1_)/;

/** A fresh global expression for every key shape (a new one each call, so no shared position between callers). */
export const keyShapes = (): RegExp => new RegExp(`\\b(?:${SHAPES.join("|")})`, "g");
/** "NAME=value" or "NAME: value" for a name with KEY, TOKEN, SECRET or PASSWORD in it. */
export const SECRET_SETTING = /\b([A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD)[A-Z0-9_]*)\s*([=:])\s*("?)[^\s"]+\3/gi;
/** An authorization header's value. */
export const BEARER = /(Bearer|Authorization:)\s+[A-Za-z0-9._~+/=-]{12,}/gi;

/** Which kind of Slack key a key is, by how it starts, so a person can be told they put one in the other's
 *  place (superpower doctor). Only the kind is ever said, never the key. */
export function slackKeyKind(key: string): "bot" | "person" | "app" | "other" {
  return /^xoxb-/.test(key) ? "bot" : /^xoxp-/.test(key) ? "person" : /^xapp-/.test(key) ? "app" : "other";
}

/** A keys file's text ("NAME=value" a line, "export " and quotes allowed) as its values by name: the one reader
 *  of the secrets file and the Slack keys file. */
export function keysIn(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const m = /^\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=\s*["']?([^"'\s]*)["']?\s*$/.exec(line);
    if (m) out[m[1]!] = m[2]!;
  }
  return out;
}

/** The keys file's text with these values put in: a name already there is replaced on its own line, a new one
 *  added at the end; every other line is kept as it was. */
export function withKeys(text: string, values: Record<string, string>): string {
  const left = new Map(Object.entries(values));
  const lines = text.split("\n").filter((l, i, a) => !(i === a.length - 1 && l === "")).map((line) => {
    const m = /^\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=/.exec(line);
    if (!m || !left.has(m[1]!)) return line;
    const v = left.get(m[1]!)!; left.delete(m[1]!);
    return `${m[1]}=${v}`;
  });
  for (const [k, v] of left) lines.push(`${k}=${v}`);
  return lines.join("\n") + "\n";
}

/** The keys file's text with these names taken out (each name's own line); every other line is kept as it was. */
export function withoutKeys(text: string, names: readonly string[]): string {
  const gone = new Set(names);
  const lines = text.split("\n").filter((l, i, a) => !(i === a.length - 1 && l === "")).filter((line) => {
    const m = /^\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=/.exec(line);
    return !(m && gone.has(m[1]!));
  });
  return lines.length ? lines.join("\n") + "\n" : "";
}

/** Whether the text holds anything shaped like a key (the start of one is enough). */
export function hasKey(text: unknown): boolean {
  const t = String(text ?? "");
  return keyShapes().test(t) || PREFIX.test(t);
}

/**
 * The text with every secret replaced by `mark`: key shapes, "NAME=value" settings, authorization headers, and the
 * exact values of any setting in `env` whose name says it is a key (KEY, TOKEN, SECRET, PASSWORD, PASS, AUTH).
 */
export function hideSecrets(text: unknown, { mark = "•••", env = null }: { mark?: string; env?: Record<string, string | undefined> | null } = {}): string {
  let t = String(text ?? "");
  if (env) for (const [k, v] of Object.entries(env)) if (/KEY|TOKEN|SECRET|PASSWORD|PASS\b|AUTH/i.test(k) && v && v.length >= 8) t = t.split(v).join(mark);
  return t.replace(keyShapes(), mark).replace(SECRET_SETTING, `$1$2${mark}`).replace(BEARER, `$1 ${mark}`);
}
