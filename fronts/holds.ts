/**
 * ═══ THE OWNER'S SAFETY CONTROLS IN A FRONT ═══
 *
 * Out:
 *   - each held action (workers/gate.ts writes holds/<id>.json) as a card in its task's thread: what it would do and
 *     why it waits, with "Allow once" and "Don't" (card h.<id>);
 *   - each stop, once it is done, in every place of the install's projects on this front (fronts/stop.ts writes the
 *     mark; whoever stopped, the words come from here).
 * In, from the owner only (fronts/front.ts refuses anyone else's press and these words):
 *   - "Allow once" / "Don't": the decision is written next to the hold and SIGNED with the key only the fronts read,
 *     so the gate can tell it from one a run wrote; the task gets a note to try the same action again;
 *   - "home": a card with the health summary (health.ts: what runs, what is late, what waits for the owner, the last
 *     failure, this week's use) and one button, "Stop the team…", which asks to confirm first (or "Resume the team"
 *     while stopped), cards x.;
 *   - "stop all" and "resume all" typed.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ensureKeyPair, signText } from "../common/sign.ts";
import { clockTime } from "../common/time.ts";
import { cutWords } from "../common/words.ts";
import { decisionText, type BoardClient, type ChatAdapter, type ChatPlace, type ChatPress, type Hold, type HoldDecision, type Install, type WireTask } from "../core/index.ts";
import { signedDecision, statsFile, type SafetyPlaces } from "../config/index.ts";
import { gatherHealth, healthWords } from "./health.ts";
import { resumeAll, stopAll, stopMarkOf, stopWords } from "./stop.ts";

const RISK_WORDS: Record<string, string> = { spend: "spend money", send: "send something outside", delete: "delete outside its folder", release: "push to main or release", keys: "type into another program", unclear: "run something the gate cannot read" };
export const STOP_WORDS = /^\s*(stop all|resume all|home)\s*$/i;
/** What the home card's "Stop the team…" asks before anything stops. */
export const STOP_ASK = "Stop the team now? Every agent stops at once; each task it was on waits on hold, its work so far kept, and nothing new starts until you resume (\"resume all\", or the home card's Resume the team).";

/** The words on a hold's card. */
export function holdText(h: Hold): string {
  const what = h.tool === "Bash" ? String(h.input.command ?? "") : `${h.tool} ${JSON.stringify(h.input)}`;
  return `#${h.task} wants to ${RISK_WORDS[h.risk] ?? h.risk}, and waits for you.\nWhy it waits: ${h.why}\nThe action: ${cutWords(what, 400)}\n"Allow once" lets this exact action run one time; the agent is told to try it again.`;
}

export interface SafetyFront {
  press(p: ChatPress, who: { name: string }): Promise<void>;
  words(text: string, place: ChatPlace, who: { name: string }): Promise<void>;
  stop(): void;
}

export function safetyFront(board: BoardClient, chat: ChatAdapter, inst: Pick<Install, "projects" | "timeZone"> & Partial<Pick<Install, "caps" | "paths">> & { release?: string }, places: SafetyPlaces, threadOf: (t: WireTask) => ChatPlace | null, log: (line: string) => void, everyMs = 1_000): SafetyFront {
  ensureKeyPair(places.privateKey, places.publicKey);
  const clock = (at: number) => clockTime(at, inst.timeZone);
  const homePlaces = (): ChatPlace[] => [...new Set(Object.values(inst.projects).flatMap((p) => p.places.filter((pl) => pl.front === chat.name).map((pl) => pl.channel)))].map((channel) => ({ channel }));
  const cards = new Map<string, ChatPlace>();
  let homeCards = 0;

  /** Where a hold's card goes: its task's thread on this front, else its project's first place here. */
  async function placeOf(h: Hold): Promise<ChatPlace | null> {
    if (h.board !== board.board) return null;
    const t = await board.task(h.task).catch(() => null);
    if (!t) return null;
    if (t.ask?.place.front === chat.name) return threadOf(t);
    if (t.ask) return null;
    const p = Object.values(inst.projects).find((x) => x.name === t.why?.project);
    const pl = p?.places.find((x) => x.front === chat.name);
    return pl ? { channel: pl.channel } : null;
  }

  async function postHolds(): Promise<void> {
    if (!existsSync(places.holds)) return;
    for (const f of readdirSync(places.holds)) {
      if (!/^[0-9a-f]{16}\.json$/.test(f)) continue;
      const id = f.slice(0, 16);
      const posted = join(places.holds, `${id}.${chat.name}.posted`);
      if (cards.has(`h.${id}`) || existsSync(posted) || signedDecision(places.holds, id, places.publicKey)) continue;
      let h: Hold;
      try { h = JSON.parse(readFileSync(join(places.holds, f), "utf8")) as Hold; } catch { continue; }
      const where = await placeOf(h);
      if (!where) continue;
      await chat.post(where, { text: holdText(h), card: { id: `h.${id}`, choices: ["Allow once", "Don't"] } });
      cards.set(`h.${id}`, where);
      writeFileSync(posted, String(Date.now()));
    }
  }

  let lastStop = 0;
  /** the pause seen last was Superpower's own for a signed-out engine: its end is said too */
  let signedOutPause: number | null = null;
  async function postStop(): Promise<void> {
    const m = stopMarkOf(places);
    if (!m && signedOutPause !== null) {
      const at = signedOutPause; signedOutPause = null;
      const seen = join(places.holds, `stop-${at}.${chat.name}.lifted`);
      if (!existsSync(seen)) { mkdirSync(places.holds, { recursive: true }); writeFileSync(seen, String(Date.now())); for (const pl of homePlaces()) await chat.post(pl, { text: `Claude is signed in again: the team carries on (${clock(Date.now())}).` }); }
      return;
    }
    if (m?.why === "signed-out") signedOutPause = m.at;
    if (!m?.done || m.at === lastStop) return;
    lastStop = m.at;
    const seen = join(places.holds, `stop-${m.at}.${chat.name}.posted`);
    if (existsSync(seen)) return;
    mkdirSync(places.holds, { recursive: true });
    writeFileSync(seen, String(Date.now()));
    for (const pl of homePlaces()) await chat.post(pl, { text: stopWords(m, clock) });
  }

  async function decide(p: ChatPress, who: { name: string }, id: string): Promise<void> {
    const file = join(places.holds, `${id}.json`);
    const where = cards.get(p.card) ?? p.place;
    if (!existsSync(file)) { await chat.tell(where, p.user, "That held action is no longer waiting."); return; }
    const h = JSON.parse(readFileSync(file, "utf8")) as Hold;
    const decision: HoldDecision["decision"] = p.choice === 0 ? "allow" : "refuse";
    const d = { id, decision, by: who.name, at: p.at };
    writeFileSync(join(places.holds, `${id}.decision.json`), JSON.stringify({ ...d, sig: signText(decisionText(d), places.privateKey) } satisfies HoldDecision, null, 2));
    await chat.close(where, p.card, `${holdText(h).split("\n").slice(0, 3).join("\n")}\n${decision === "allow" ? "✅ Allowed once" : "⛔ Not allowed"} by ${who.name} · ${clock(p.at)}`);
    await board.note(h.task, "owner", "context", decision === "allow"
      ? `The owner allowed held action ${id} once: run exactly the same action again now.`
      : `The owner did not allow held action ${id} (${h.why}); do not do it another way.`).catch((e) => log(`hold ${id}: ${(e as Error).message}`));
  }

  /** The home card: the one health summary (health.ts). One button: "Stop the team…", which asks first
   *  (card x.ask-stop-<n>); while stopped, "Resume the team" (card x.resume-<n>). Two buttons side by side, "Stop all"
   *  and "Leave running", looked like an alarm on a card someone opened only to see how things are. */
  async function home(place: ChatPlace): Promise<void> {
    const h = await gatherHealth(board, places, inst.caps?.agentsAtOnce ?? 0, inst.release ?? "(release not known)", Date.now(), inst.paths ? statsFile(inst.paths) : undefined);
    await chat.post(place, { text: healthWords(h, clock), card: h.stopped ? { id: `x.resume-${++homeCards}`, choices: ["Resume the team"] } : { id: `x.ask-stop-${++homeCards}`, choices: ["Stop the team…"] } });
  }

  /** The question "Stop the team…" asks: what a stop does, then the stop itself (card x.stop-<n>) or nothing. */
  async function askStop(place: ChatPlace): Promise<void> {
    await chat.post(place, { text: STOP_ASK, card: { id: `x.stop-${++homeCards}`, choices: ["Stop the team", "Keep it running"] } });
  }

  async function doStop(by: string): Promise<void> { await stopAll(places, board, by); await postStop(); }
  async function doResume(place: ChatPlace, by: string): Promise<void> {
    const r = await resumeAll(places, board);
    await chat.post(place, { text: `Resumed by ${by} at ${clock(Date.now())}: agents may start again${r.released.length ? `; let go ${r.released.map((x) => `#${x}`).join(", ")}` : ""}.${r.boardSaid.length ? `\nThe task list said: ${r.boardSaid.join("; ")}` : ""}` });
  }

  let busy = false;
  const timer = setInterval(() => {
    if (busy) return;
    busy = true;
    Promise.resolve().then(postStop).then(postHolds).catch((e) => log(`front ${chat.name}: safety: ${(e as Error).message}`)).finally(() => { busy = false; });
  }, everyMs);

  return {
    async press(p, who) {
      const [kind, rest] = [p.card.slice(0, 1), p.card.slice(2)];
      if (kind === "h") return decide(p, who, rest);
      if (p.choice !== 0) { await chat.close(p.place, p.card, `Nothing changed; the team keeps running (${who.name} · ${clock(p.at)}).`); return; }
      if (rest.startsWith("ask-stop")) return askStop(p.place);
      if (rest.startsWith("stop")) { await chat.close(p.place, p.card, `Stopping everything (${who.name} · ${clock(p.at)})…`); return doStop(who.name); }
      if (rest.startsWith("resume")) { await chat.close(p.place, p.card, `Resuming (${who.name} · ${clock(p.at)}).`); return doResume(p.place, who.name); }
    },
    async words(text, place, who) {
      const w = text.trim().toLowerCase();
      if (w === "home") return home(place);
      if (w === "stop all") return doStop(who.name);
      if (w === "resume all") return doResume(place, who.name);
    },
    stop() { clearInterval(timer); },
  };
}
