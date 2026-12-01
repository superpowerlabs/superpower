/**
 * ═══ HOW EACH OUTSIDE SERVICE IS DOING: THE ONE STORE'S SHAPE AND RULES ═══
 *
 * One store (written by the back every 15 minutes, bin/service-stats.ts) holds, per connected service: whether it is
 * connected and healthy, its use against the plan's limit (today, this month, the last 7 days), how fast our calls to it
 * were (the middle and the slow end), how many failed or were refused, and its cost this month; and the open issues,
 * each one alerted once. Every view reads it: `superpower status --services`, the "services" card and the home card
 * (fronts/health.ts), and the web page (fronts/page.ts). Pure: the calls, readings and clock come in.
 *
 * Where the use comes from, said on every card: "the provider" (its own usage answer: DigitalOcean's bill so far,
 * GitHub's hourly allowance), "counted by us" (our own calls, common/counted.ts, times what one call costs in the plan's
 * unit), or "the board's runs" (Claude Code or Codex: tokens and list-price cost; their weekly share of the
 * subscription is not handed to other programs, so it is "unknown").
 *
 * The issues, each with an id so it is alerted once and again only after it cleared:
 *   - near the limit: 80% and 95% (two ids, so 95% is said even after 80% was);
 *   - failing: more than 10% of the last hour's calls failed or were refused, with at least 20 calls;
 *   - the key refused, or ending within 7 days where the provider says when;
 *   - spend: today's cost more than 3 times the 7 days' daily average, and over $1.
 */

/** One counted call (common/counted.ts): never its address or anything sent. */
export interface CountedCall { s: string; at: number; ms: number; status: number; refused?: boolean; failed?: boolean }

/** What the install says of a service's plan: its limit per period, in the plan's unit, and its price. */
export interface ServiceLimit { limit?: number; per?: "hour" | "day" | "week" | "month"; unit?: string; perCall?: number; planUsd?: number; usdPerUnit?: number }

export type UseSource = "the provider" | "counted by us" | "the task list's runs";

export interface ServiceStat {
  name: string; title: string;
  state: "connected" | "missing" | "broken";
  said: string;
  checkedAt: number;
  use: { unit: string; source: UseSource; today: number; month: number; days: number[]; limit?: number; per?: string; inPeriod?: number; pct?: number; share?: string };
  speed: { calls: number; middleMs: number | null; slowMs: number | null };
  errors: { calls: number; failed: number; refused: number; rate: number; lastHour: { calls: number; bad: number } };
  cost: { monthUsd: number | null; todayUsd: number | null; days: number[]; source: string };
  keyEnds?: number;
}

/** `words` say what is wrong, `todo` what to do about it: shown as "<words> (since …). What to do: <todo>." */
export interface ServiceIssue { id: string; service: string; kind: "limit" | "failing" | "key" | "spend"; words: string; todo?: string; since: number }

/** One issue in words, the same everywhere it is shown (the alert, the services card, the web page). Without a
 *  clock it leaves out since when (the services card, whose small print says when it was read). */
export function issueLine(i: Pick<ServiceIssue, "words" | "todo" | "since">, clock?: (ms: number) => string): string {
  return `${i.words}${clock ? ` (since ${clock(i.since)})` : ""}.${i.todo ? ` What to do: ${i.todo}.` : ""}`;
}

export interface ServiceStore { at: number; services: ServiceStat[]; issues: ServiceIssue[] }
export const emptyStore = (): ServiceStore => ({ at: 0, services: [], issues: [] });

const HOUR = 3_600_000, DAY = 24 * HOUR;
export const NEAR = [80, 95] as const;
export const FAILING = { share: 0.1, atLeast: 20 } as const;
export const KEY_ENDS_SOON = 7 * DAY;
export const SPEND_JUMP = { times: 3, overUsd: 1 } as const;

/** The middle value and the slow end (the 95th of each 100) of the times. */
export function middleAndSlow(ms: number[]): { middleMs: number | null; slowMs: number | null } {
  if (!ms.length) return { middleMs: null, slowMs: null };
  const s = [...ms].sort((a, b) => a - b);
  const at = (q: number) => s[Math.min(s.length - 1, Math.floor(q * s.length))]!;
  return { middleMs: at(0.5), slowMs: at(0.95) };
}

/** Speed and errors from the counted calls of one service over the last day. */
export function callsPart(calls: CountedCall[], now: number): Pick<ServiceStat, "speed" | "errors"> {
  const day = calls.filter((c) => c.at > now - DAY), hour = day.filter((c) => c.at > now - HOUR);
  const failed = day.filter((c) => c.failed).length, refused = day.filter((c) => c.refused).length;
  return {
    speed: { calls: day.length, ...middleAndSlow(day.filter((c) => !c.failed).map((c) => c.ms)) },
    errors: { calls: day.length, failed, refused, rate: day.length ? (failed + refused) / day.length : 0, lastHour: { calls: hour.length, bad: hour.filter((c) => c.failed || c.refused).length } },
  };
}

/** The last 7 days' names, oldest first, ending today. */
export function lastDays(now: number, dayOf: (ms: number) => string, n = 7): string[] {
  return Array.from({ length: n }, (_, i) => dayOf(now - (n - 1 - i) * DAY));
}

/** The percent of the limit used in its period, when there is a limit. */
export function percentOf(used: number, limit: number | undefined): number | undefined {
  return limit && limit > 0 ? Math.round((used / limit) * 1000) / 10 : undefined;
}

/** The issues the stats show now. Ids are stable, so an issue that lasts keeps its id (and is alerted once). */
export function issuesNow(stats: ServiceStat[], clock: (ms: number) => string, now: number): Omit<ServiceIssue, "since">[] {
  const out: Omit<ServiceIssue, "since">[] = [];
  for (const s of stats) {
    if (s.state === "broken") out.push({ id: `${s.name}:key`, service: s.name, kind: "key", words: s.said.startsWith(s.title) ? s.said : `${s.title}: ${s.said}`, todo: `make a new key on ${s.title}'s site, then run superpower connect ${s.name} (it tests the key before keeping it)` });
    if (s.keyEnds !== undefined && s.keyEnds - now < KEY_ENDS_SOON) out.push({ id: `${s.name}:key-ends`, service: s.name, kind: "key", words: `${s.title}'s key ${s.keyEnds <= now ? "has ended" : `ends ${clock(s.keyEnds)}`}`, todo: `make a new one with superpower connect ${s.name}` });
    const pct = s.use.pct;
    if (pct !== undefined) {
      const top = [...NEAR].reverse().find((n) => pct >= n);
      if (top) out.push({ id: `${s.name}:limit:${top}`, service: s.name, kind: "limit", words: `${s.title} passed ${top}% of its ${s.use.per ?? ""} limit: ${fmtNum(s.use.inPeriod ?? 0)} of ${fmtNum(s.use.limit ?? 0)} ${s.use.unit} (${s.use.source})`, todo: `move to a bigger plan on ${s.title}'s site, or have the team call it less` });
    }
    const h = s.errors.lastHour;
    if (h.calls >= FAILING.atLeast && h.bad / h.calls > FAILING.share) out.push({ id: `${s.name}:failing`, service: s.name, kind: "failing", words: `${s.title} is failing: ${h.bad} of the last hour's ${h.calls} calls failed or were refused`, todo: `check ${s.title}'s status page; if it is up, superpower connect ${s.name} tests the key again` });
    const days = s.cost.days;
    const today = days.at(-1) ?? 0, before = days.slice(0, -1);
    const avg = before.length ? before.reduce((a, b) => a + b, 0) / before.length : 0;
    if (today > SPEND_JUMP.overUsd && avg > 0 && today > SPEND_JUMP.times * avg) out.push({ id: `${s.name}:spend`, service: s.name, kind: "spend", words: `${s.title}'s spend jumped: $${today.toFixed(2)} today, against $${avg.toFixed(2)} a day this week`, todo: `look at today's charges on ${s.title}'s billing page and stop what you did not mean to run` });
  }
  return out;
}

/** The issues kept: the ones still there keep when they began; new ones begin now; cleared ones go (and may come again). */
export function keepIssues(before: ServiceIssue[], now: Omit<ServiceIssue, "since">[], at: number): { issues: ServiceIssue[]; fresh: ServiceIssue[] } {
  const issues = now.map((i) => ({ ...i, since: before.find((b) => b.id === i.id)?.since ?? at }));
  return { issues, fresh: issues.filter((i) => !before.some((b) => b.id === i.id)) };
}

export function fmtNum(n: number): string {
  return n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${+(n / 1e3).toFixed(1)}k` : String(Math.round(n * 100) / 100);
}

/** One service's use (its amount alone, and with its share and source), speed and cost in words: the one wording the
 *  terminal and the chat card both say. */
export function statWords(s: ServiceStat): { amount: string; use: string; speed: string; cost: string } {
  const u = s.use;
  const amount = u.limit !== undefined ? `${fmtNum(u.inPeriod ?? 0)} of ${fmtNum(u.limit)} ${u.unit} this ${u.per}` : `${fmtNum(u.today)} ${u.unit} today, ${fmtNum(u.month)} this month`;
  return {
    amount,
    use: `${amount}${u.limit !== undefined ? ` (${u.pct}%)` : ""}${u.share ? `; ${u.share}` : ""} (${u.source})`,
    speed: `${s.speed.middleMs === null ? "no calls today" : `${s.speed.middleMs} ms middle, ${s.speed.slowMs} ms slow end, ${s.speed.calls} calls today`}; failed or refused: ${(s.errors.rate * 100).toFixed(1)}%${s.errors.refused ? ` (${s.errors.refused} refused)` : ""}`,
    cost: `${s.cost.monthUsd === null ? "not known" : `$${s.cost.monthUsd.toFixed(2)}`} (${s.cost.source})`,
  };
}

/** The stats in words, for the terminal (and the words under a chat card, for apps that cannot lay one out). */
export function serviceWords(store: ServiceStore, clock: (ms: number) => string): string {
  if (!store.at) return "Outside services: not read yet (the back reads them every 15 minutes after it starts).";
  const lines = [`Outside services, read ${clock(store.at)}:`];
  for (const s of store.services) {
    const mark = s.state === "connected" ? "ok  " : s.state === "broken" ? "FIX " : "--  ";
    lines.push(`  ${mark}  ${s.title}: ${s.state === "connected" ? "connected" : s.said}`);
    if (s.state === "missing") continue;
    const w = statWords(s);
    lines.push(`        use: ${w.use}`, `        speed: ${w.speed}`, `        cost this month: ${w.cost}`);
  }
  lines.push(store.issues.length ? `Alerts (each sent once): ${store.issues.length}` : "Alerts: none.");
  for (const i of store.issues) lines.push(`  - ${issueLine(i, clock)}`);
  return lines.join("\n");
}
