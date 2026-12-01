// The ONE home of time helpers: every time a person reads, in the install's zone, with its label worked out from
// the date ("PST" in winter, "PDT" in summer), never written by hand and never UTC; reading a time back; durations.
// The zone always comes in as a parameter: it is the install's, read from config by the caller, never written here
// (proof/guards/hard-wired.mjs). Behaviour checks: proof/checks/common.ts.
//
// Moved, not rewritten:
//   - the formatting (zoneLabel … whenText) from the earlier chat front src/pacific.mjs;
//   - the Pacific readers (daysFrom, whenShort, longText, readTime, wallNowIn, wallTimeIn, span) from am
//     src/swarm/claims.ts;
//   - the reset-time reading (resetFrom, knownZone) from am src/swarm/service.ts limitUntil;
//   - the days step of a duration from the earlier chat front src/running.mjs age, so one duration wording serves both.

type Opts = Intl.DateTimeFormatOptions;
const fmt = (ms: number, timeZone: string, o: Opts, locale = "en-US"): string => new Intl.DateTimeFormat(locale, { ...o, timeZone }).format(new Date(ms));
const partsOf = (ms: number, timeZone: string, o: Opts, locale = "en-US"): Record<string, string> =>
  Object.fromEntries(new Intl.DateTimeFormat(locale, { ...o, timeZone }).formatToParts(new Date(ms)).map((p) => [p.type, p.value]));

/** "PST" or "PDT" (whatever the zone is called on that date). */
export function zoneLabel(ms: number, timeZone: string): string {
  return partsOf(ms, timeZone, { timeZoneName: "short" }).timeZoneName ?? "PT";
}

/** Hour and minute of `ms` in the zone, for quiet hours. */
export function localHM(ms: number, timeZone: string): { h: number; m: number } {
  const p = partsOf(ms, timeZone, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }, "en-GB");
  return { h: Number(p.hour ?? 0), m: Number(p.minute ?? 0) };
}

/** "19 Nov 14:02", no label: for records a person may still read (add `zoneLabel` beside it). */
export function stamp(ms: number, timeZone: string): string {
  return fmt(ms, timeZone, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }, "en-GB").replace(",", "");
}

/** "19 Nov 14:02 PST". */
export function stampZ(ms: number, timeZone: string): string { return `${stamp(ms, timeZone)} ${zoneLabel(ms, timeZone)}`; }

/** "1:15 PM", no label. */
export function timeOf(ms: number, timeZone: string): string { return fmt(ms, timeZone, { hour: "numeric", minute: "2-digit" }); }

/** "7:55 PM PST". */
export function clockTime(ms: number, timeZone: string): string { return `${timeOf(ms, timeZone)} ${zoneLabel(ms, timeZone)}`; }

/** "Mon 23 Nov, 7:30 PM", no label; "" when there is none. */
export function etaText(ms: number, timeZone: string): string {
  if (!Number.isFinite(ms)) return "";
  return fmt(ms, timeZone, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).replace(/^(\w+), (\w+) (\d+), /, "$1 $3 $2, ");
}

/** The zone's calendar day, "2026-11-19", for daily counts. */
export function dayOf(ms: number, timeZone: string): string { return fmt(ms, timeZone, { year: "numeric", month: "2-digit", day: "2-digit" }, "en-CA"); }

/** "7:30 PM PST" today, else "Mon 23 Nov, 7:30 PM PST": for an ETA or a reset time a person reads. */
export function whenText(ms: number, timeZone: string, now = Date.now()): string {
  if (!Number.isFinite(ms)) return "";
  return `${dayOf(ms, timeZone) === dayOf(now, timeZone) ? timeOf(ms, timeZone) : etaText(ms, timeZone)} ${zoneLabel(ms, timeZone)}`;
}

/** Whole days in the zone from `now`'s day to `ms`'s day: 0 today, 1 tomorrow, -1 yesterday. */
export function daysFrom(ms: number, timeZone: string, now = Date.now()): number {
  const utc = (x: number) => { const [y, m, d] = dayOf(x, timeZone).split("-").map(Number); return Date.UTC(y!, m! - 1, d!); };
  return Math.round((utc(ms) - utc(now)) / 864e5);
}

const weekday = (ms: number, timeZone: string) => fmt(ms, timeZone, { weekday: "short" });
const dayMonth = (ms: number, timeZone: string) => fmt(ms, timeZone, { day: "numeric", month: "short" }, "en-GB");

/** Always with the day: "Mon 24 Nov 11:13 AM PST". */
export function longText(ms: number, timeZone: string): string {
  return `${weekday(ms, timeZone)} ${dayMonth(ms, timeZone)} ${timeOf(ms, timeZone)} ${zoneLabel(ms, timeZone)}`;
}

/** Short, for a cell: "today 11:13 AM", "tomorrow 9:12 AM", "yesterday 4:00 PM", "Mon 3:00 PM" (this week), else "1 Dec". */
export function whenShort(ms: number, timeZone: string, now = Date.now()): string {
  const days = daysFrom(ms, timeZone, now);
  const at = timeOf(ms, timeZone);
  if (days === 0) return `today ${at}`;
  if (days === 1) return `tomorrow ${at}`;
  if (days === -1) return `yesterday ${at}`;
  if (days > 1 && days < 7) return `${weekday(ms, timeZone)} ${at}`;
  return dayMonth(ms, timeZone);
}

/** The calendar day and time it is at `ms` in `timeZone`. */
export function wallNowIn(timeZone: string, ms: number): { year: number; month: number; day: number; hour: number; minute: number } {
  const p = partsOf(ms, timeZone, { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  return { year: Number(p.year), month: Number(p.month), day: Number(p.day), hour: Number(p.hour), minute: Number(p.minute) };
}

/** The moment a wall-clock time in `timeZone` falls on (month 1–12; a day past the month's end rolls over).
 *  The zone's offset is worked out twice, for a time beside a summer-time change. */
export function wallTimeIn(timeZone: string, year: number, month: number, day: number, hour: number, minute = 0, second = 0): number {
  const wall = Date.UTC(year, month - 1, day, hour, minute, second);
  const offset = (ms: number) => {
    const p = partsOf(ms, timeZone, { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
    return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second)) - ms;
  };
  let at = wall - offset(wall);
  at = wall - offset(at);
  return at;
}

/** Whether the zone name is one this machine knows. */
export function knownZone(z: string): boolean {
  try { new Intl.DateTimeFormat("en-US", { timeZone: z }); return true; } catch { return false; }
}

/**
 * A typed time: "2026-11-24 18:00" (or with a T, or a day alone) with no zone is in `timeZone`; anything with a zone or
 * an offset, or any other form Date reads, as written. NaN when it cannot be read.
 */
export function readTime(s: string, timeZone: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s.trim());
  if (!m) return new Date(s).getTime();
  return wallTimeIn(timeZone, Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0), Number(m[6] ?? 0));
}

/**
 * When a usage limit lifts, from the engine's words, e.g. "resets 4pm (<zone name>)". The hour is read in the
 * zone the words name when this machine knows it, else in `timeZone`; never on the machine's own clock. No time named:
 * 15 minutes from now. A reset that reads as just past (under 30 minutes) is this window's: 2 minutes, not a day.
 */
export function resetFrom(said: string, timeZone: string, now: number): number {
  const at = /resets?\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i.exec(said);
  if (!at) return now + 15 * 60_000;
  let hour = Number(at[1]);
  const min = Number(at[2] ?? 0);
  const ampm = at[3]?.toLowerCase();
  if (ampm === "pm" && hour < 12) hour += 12;
  if (ampm === "am" && hour === 12) hour = 0;
  const named = /\(([A-Za-z_]+\/[A-Za-z_\/+-]+)\)/.exec(said)?.[1];
  const zone = named && knownZone(named) ? named : timeZone;
  const today = wallNowIn(zone, now);
  let when = wallTimeIn(zone, today.year, today.month, today.day, hour, min);
  if (when <= now) {
    if (now - when < 30 * 60_000) return now + 2 * 60_000;
    when = wallTimeIn(zone, today.year, today.month, today.day + 1, hour, min);
  }
  return when;
}

/** A length of time: "45 min", "2 h", "3 h 10 min", "3 days" (from 48 hours). */
export function span(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60_000));
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (!h) return `${m} min`;
  if (h >= 48) return `${Math.floor(h / 24)} days`;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** "just now", "5 min ago", "in 2 h": a time against now, in the same words as `span`. */
export function ago(ms: number, now = Date.now()): string {
  const d = now - ms;
  if (Math.abs(d) < 60_000) return "just now";
  return d > 0 ? `${span(d)} ago` : `in ${span(-d)}`;
}

/** This machine's time zone, as Node reads it (honours TZ); `fallback` when it cannot be read. */
export function machineTimeZone(fallback: string): string {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || fallback; } catch { return fallback; }
}

/** A zone in words: its long name, then the zone ("Pacific time (Area/City)"). */
export function zoneWords(zone: string, at = Date.now()): string {
  const long = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "long" }).formatToParts(at).find((p) => p.type === "timeZoneName")?.value ?? zone;
  return `${long.replace(/ (Standard|Daylight) Time$/, " time")} (${zone})`;
}

/** What is wrong with `zone` as a time zone a person typed, or null when this computer knows it. */
export function zoneProblem(zone: string): string | null {
  try { new Intl.DateTimeFormat("en-US", { timeZone: zone }); } catch { return `"${zone}" is not a time zone this computer knows; write it as Area/City`; }
  return zone.includes("/") || zone === "UTC" ? null : `"${zone}" is not written as Area/City`;
}
