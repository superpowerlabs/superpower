/**
 * ═══ THE SERVICES CARD AND THEIR ALERTS, IN CHAT ═══
 *
 * Both read the services' one stats store (written by the back, bin/service-stats.ts; its shape and rules in
 * core/contracts/service-stats.ts):
 *   - "services", written by anyone in a place the team talks: a short card in Slack (each service's badge and use;
 *     the alerts with what to do;); elsewhere the same words as `superpower status --services`;
 *   - each open issue (near a limit, failing, a key refused or ending, a spend jump) is posted ONCE to the owner's
 *     alert place on this front (the first project's alerts place here, else its first place here). Which ones were
 *     posted is kept in a file per front next to the store; an issue that clears is forgotten, so if it comes back it is
 *     posted again.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { readJsonOr, writeJsonSafe } from "../common/files.ts";
import { clockTime } from "../common/time.ts";
import { hideSecrets } from "../common/secrets.ts";
import { statsFile, statsFolder } from "../config/index.ts";
import { emptyStore, issueLine, serviceWords, statWords, type ChatAdapter, type ChatPlace, type ChatPost, type Install, type ServiceIssue, type ServiceStore } from "../core/index.ts";
import { badgeOf } from "./page.ts";

export const SERVICE_WORDS = /^\s*services\s*$/i;

const MARK: Record<ServiceIssue["kind"], string> = { limit: "⚠️", spend: "⚠️", failing: "❌", key: "❌" };
export const alertText = (i: ServiceIssue, clock: (ms: number) => string): string =>
  `${MARK[i.kind]} ${issueLine(i, clock)} Sent once; said again only if it clears and comes back. Write "services" for every service.`;

const TONE: Record<ReturnType<typeof badgeOf>["tone"], string> = { good: "🟢", warn: "🟡", bad: "🔴", none: "⚪" };
/** A use bar of 10 steps, for a phone. */
export const useBar = (pct: number): string => { const n = Math.max(0, Math.min(10, Math.round(pct / 10))); return "▰".repeat(n) + "▱".repeat(10 - n); };

/** The "services" card, short for a phone: per service with a limit, an alert or a problem, its name, its badge by
 *  the page's rule and, where it has a limit, a use bar with its one line; an alert's detail and what to do are in the
 *  alerts below, never repeated by the service. Healthy services with no limit share one line, as do the ones not
 *  connected. Speed and cost are left to `superpower status --services` and the page (the small print says so).
 *  `text` is the terminal's words, for apps that cannot lay a card out. */
export function servicesCard(store: ServiceStore, timeZone: string): ChatPost {
  const clock = (ms: number) => clockTime(ms, timeZone);
  const text = serviceWords(store, clock);
  if (!store.at) return { text };
  const quiet: string[] = [], missing: string[] = [], rows: string[] = [];
  for (const s of store.services) {
    const b = badgeOf(s, store.issues, timeZone);
    if (s.state === "missing") { missing.push(s.name); continue; }
    if (b.words === "healthy") { quiet.push(s.title); continue; }
    rows.push(`*${s.title}*   ${TONE[b.tone]} ${b.words}`);
    if (s.state !== "broken" && s.use.pct !== undefined) rows.push(`${useBar(s.use.pct)}  ${statWords(s).amount}`);
  }
  const head = [`*Outside services*`, quiet.length ? `${TONE.good} ${quiet.join(", ")}: healthy` : "", missing.length ? `${TONE.none} Not connected: ${missing.join(", ")}` : "", ...rows].filter(Boolean).join("\n");
  const alerts = store.issues.length ? [`*Open alerts*`, ...store.issues.map((i) => `${MARK[i.kind]} ${issueLine(i)}`)].join("\n") : "No open alerts.";
  return { text, layout: { parts: [head, alerts], foot: `Read ${clock(store.at)}. Speed and cost of each: superpower status --services, or the services page on this computer.` } };
}

export interface ServicesFront { words(place: ChatPlace): Promise<void>; tick(): Promise<void>; stop(): void }

export function servicesFront(chat: ChatAdapter, inst: Pick<Install, "projects" | "timeZone" | "paths">, log: (line: string) => void, everyMs = 30_000): ServicesFront {
  const clock = (ms: number) => clockTime(ms, inst.timeZone);
  const store = () => readJsonOr(statsFile(inst.paths), emptyStore());
  const postedFile = join(statsFolder(inst.paths), `alerts-posted.${chat.name}.json`);
  const alertPlace = (): ChatPlace | null => {
    for (const p of Object.values(inst.projects)) {
      if (p.alerts?.front === chat.name) return { channel: p.alerts.channel };
      const pl = p.places.find((x) => x.front === chat.name);
      if (pl) return { channel: pl.channel };
    }
    return null;
  };

  async function tick(): Promise<void> {
    if (!existsSync(statsFile(inst.paths))) return;
    const open = store().issues;
    const posted = readJsonOr<{ ids: string[] }>(postedFile, { ids: [] }).ids;
    const place = alertPlace();
    const now: string[] = posted.filter((id) => open.some((i) => i.id === id));
    for (const i of open) {
      if (now.includes(i.id) || !place) continue;
      await chat.post(place, { text: hideSecrets(alertText(i, clock)) });
      now.push(i.id);
      log(`front ${chat.name}: alert posted: ${i.id}`);
    }
    if (JSON.stringify(now) !== JSON.stringify(posted)) writeJsonSafe(postedFile, { ids: now });
  }

  let busy = false;
  const timer = setInterval(() => {
    if (busy) return;
    busy = true;
    tick().catch((e) => log(`front ${chat.name}: service alerts: ${(e as Error).message}`)).finally(() => { busy = false; });
  }, everyMs);

  return {
    async words(place) {
      const c = servicesCard(store(), inst.timeZone);
      await chat.post(place, { text: hideSecrets(c.text), ...(c.layout ? { layout: { parts: c.layout.parts.map((p) => hideSecrets(p)), foot: hideSecrets(c.layout.foot) } } : {}) });
    },
    tick,
    stop: () => clearInterval(timer),
  };
}
