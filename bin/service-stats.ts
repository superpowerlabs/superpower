// The services' one stats store, read and written by the back every 15 minutes (bin/back.ts). For each service
// the install needs, or has a key kept for: whether it is connected (the same test `superpower connect` makes,
// bin/services.ts), its use (the provider's own usage answer where its file says how, else our counted calls,
// common/counted.ts; Claude Code and Codex from the board's runs), speed and failures from the counted calls, cost, and
// the open issues (core/contracts/service-stats.ts says which). The store is one file in the install's data folder,
// written whole; every view reads it. New issues come back too, for the caller to log; the fronts post them.
import { countedCalls, countedFetch, pruneCounted } from "../common/counted.ts";
import { readJsonOr, writeJsonSafe } from "../common/files.ts";
import { dayOf, longText } from "../common/time.ts";
import { apiOf, keysFileFor, neededServices, services, statsFile, statsFolder, type Service } from "../config/index.ts";
import { callsPart, emptyStore, issuesNow, keepIssues, lastDays, percentOf, type CountedCall, type Install, type ServiceIssue, type ServiceStat, type ServiceStore, type WireTask } from "../core/index.ts";
import { fieldOf, keptIn, serviceFound } from "./services.ts";

const DAY = 86_400_000;
/** The provider's readings by day, kept in the store so a month's bill can be split into days. */
type Stored = ServiceStore & { readings?: Record<string, Record<string, number>> };

/** One provider usage answer: what is used (and the limit, when it says), or why not. */
async function providerRead(s: Service, inst: Install): Promise<{ used: number; limit?: number } | null> {
  const r = s.stats?.read;
  if (!r) return null;
  const key = keptIn(keysFileFor(s, inst))[s.keys[0]?.name ?? ""];
  if (!key) return null;
  try {
    const res = await countedFetch(s.name, r.url.replace("{api}", apiOf(s)), { headers: { authorization: `Bearer ${key}`, accept: "application/json", "user-agent": "superpower-stats" }, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return null;
    const j = await res.json();
    const used = Number(fieldOf(j, r.used)), limit = r.limit ? Number(fieldOf(j, r.limit)) : undefined;
    return Number.isFinite(used) ? { used, ...(limit !== undefined && Number.isFinite(limit) ? { limit } : {}) } : null;
  } catch { return null; }
}

/** The per-day sums of `value` over the last 7 days, oldest first. */
const perDay = <T>(xs: T[], at: (x: T) => number, value: (x: T) => number, days: string[], day: (ms: number) => string) =>
  days.map((d) => xs.filter((x) => day(at(x)) === d).reduce((n, x) => n + value(x), 0));

export async function readServiceStats(inst: Install, tasks: () => Promise<WireTask[] | null>, now = Date.now()): Promise<{ store: ServiceStore; fresh: ServiceIssue[] }> {
  const file = statsFile(inst.paths), folder = statsFolder(inst.paths);
  const before = readJsonOr<Stored>(file, { ...emptyStore(), readings: {} });
  const all = services();
  const day = (ms: number) => dayOf(ms, inst.timeZone);
  const days = lastDays(now, day), today = day(now), month = today.slice(0, 7);
  const calls = countedCalls(folder, now - 35 * DAY);
  const readings = { ...(before.readings ?? {}) };
  const names = [...new Set([...neededServices(inst, all), ...Object.values(all).filter((s) => s.kind !== "sign-in" && s.keys.some((k) => keptIn(keysFileFor(s, inst))[k.name])).map((s) => s.name)])];
  const runs = names.some((n) => all[n]?.kind === "sign-in") ? ((await tasks().catch(() => null)) ?? []).flatMap((t) => t.runs ?? []) : [];

  const out: ServiceStat[] = [];
  for (const name of names) {
    const s = all[name];
    if (!s) continue;
    const found = await serviceFound(s, inst);
    const mine: CountedCall[] = calls.filter((c) => c.s === name);
    const lim = inst.serviceLimits?.[name] ?? {};
    const base = { name, title: s.title, state: found.state, said: found.said, checkedAt: now, ...callsPart(mine, now), ...(found.ends !== undefined ? { keyEnds: found.ends } : {}) };

    if (s.kind === "sign-in") {
      const tok = perDay(runs, (r) => r.startedAt, (r) => Number(r.tokens) || 0, days, day), usd = perDay(runs, (r) => r.startedAt, (r) => Number(r.usd) || 0, days, day);
      const monthUsd = runs.filter((r) => day(r.startedAt).startsWith(month)).reduce((n, r) => n + (Number(r.usd) || 0), 0);
      out.push({ ...base, use: { unit: "tokens", source: "the task list's runs", today: tok.at(-1) ?? 0, month: runs.filter((r) => day(r.startedAt).startsWith(month)).reduce((n, r) => n + (Number(r.tokens) || 0), 0), days: tok, share: "the subscription's weekly share is unknown (shown only inside its own app)" },
        cost: { monthUsd, todayUsd: usd.at(-1) ?? 0, days: usd, source: "the task list's runs, at list prices; the subscription is paid already" } });
      continue;
    }

    const perCall = lim.perCall ?? 1;
    const counted = perDay(mine, (c) => c.at, () => perCall, days, day);
    const countedMonth = mine.filter((c) => day(c.at).startsWith(month)).length * perCall;
    const read = found.state === "connected" ? await providerRead(s, inst) : null;
    const spec = s.stats?.read;
    let use: ServiceStat["use"], cost: ServiceStat["cost"];
    if (read && spec?.isCost) {
      /** A bill so far this month: each day's part is today's reading less the day before's (0 at a month's start). */
      const r = (readings[name] = { ...(readings[name] ?? {}), [today]: read.used });
      const val = (d: string) => r[d] ?? 0;
      const daily = days.map((d, i) => (i === 0 ? 0 : d.slice(0, 7) !== days[i - 1]!.slice(0, 7) ? val(d) : r[d] === undefined || r[days[i - 1]!] === undefined ? 0 : Math.max(0, val(d) - val(days[i - 1]!))));
      const limit = lim.limit;
      use = { unit: spec.unit, source: "the provider", today: daily.at(-1) ?? 0, month: read.used, days: days.map((d) => r[d] ?? 0), ...(limit !== undefined ? { limit, per: "month", inPeriod: read.used, pct: percentOf(read.used, limit) } : {}) };
      cost = { monthUsd: read.used, todayUsd: daily.at(-1) ?? 0, days: daily, source: "the provider's bill so far" };
    } else {
      const fromProvider = read && spec ? { limit: read.limit ?? lim.limit, per: spec.per, inPeriod: read.used } : null;
      const per = fromProvider?.per ?? lim.per;
      const limit = fromProvider?.limit ?? lim.limit;
      const inPeriod = fromProvider?.inPeriod ?? (per === "hour" ? mine.filter((c) => c.at > now - 3_600_000).length * perCall : per === "day" ? counted.at(-1) ?? 0 : per === "week" ? counted.reduce((a, b) => a + b, 0) : countedMonth);
      use = { unit: fromProvider ? spec!.unit : lim.unit ?? s.stats?.counted?.unit ?? "calls", source: fromProvider ? "the provider" : "counted by us", today: counted.at(-1) ?? 0, month: countedMonth, days: counted,
        ...(limit !== undefined && per ? { limit, per, inPeriod, pct: percentOf(inPeriod, limit) } : {}) };
      cost = lim.usdPerUnit !== undefined ? { monthUsd: countedMonth * lim.usdPerUnit, todayUsd: (counted.at(-1) ?? 0) * lim.usdPerUnit, days: counted.map((n) => n * lim.usdPerUnit!), source: "counted by us, at the plan's price" }
        : lim.planUsd !== undefined ? { monthUsd: lim.planUsd, todayUsd: null, days: [], source: "the plan's monthly price" }
          : { monthUsd: null, todayUsd: null, days: [], source: "no price set; add one under serviceLimits in the install" };
    }
    out.push({ ...base, use, cost });
  }

  /** Readings older than 40 days go. */
  for (const r of Object.values(readings)) for (const d of Object.keys(r)) if (d < day(now - 40 * DAY)) delete r[d];
  const kept = keepIssues(before.issues ?? [], issuesNow(out, (ms) => longText(ms, inst.timeZone), now), now);
  const store: Stored = { at: now, services: out, issues: kept.issues, readings };
  writeJsonSafe(file, store);
  pruneCounted(folder, 36, now);
  return { store, fresh: kept.fresh };
}

/** The back's reading every `everyMs` (15 minutes), the first soon after it starts. */
export function startServiceStats(inst: Install, tasks: () => Promise<WireTask[] | null>, log: (line: string) => void, everyMs = 15 * 60_000): { stop(): void } {
  let busy = false;
  const tick = () => {
    if (busy) return;
    busy = true;
    readServiceStats(inst, tasks).then((r) => { for (const i of r.fresh) log(`service alert: ${i.words}`); }).catch((e) => log(`service stats: ${(e as Error).message}`)).finally(() => { busy = false; });
  };
  const first = setTimeout(tick, Math.min(5_000, everyMs));
  const timer = setInterval(tick, everyMs);
  return { stop: () => { clearTimeout(first); clearInterval(timer); } };
}
