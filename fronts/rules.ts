/**
 * ═══ THE RULES CARD ═══
 *
 * The owner's standing rules (approvals, times, tone, what agents must never do), in their own words, and each
 * project's settings for outside actions, shown and changed from chat. From the owner only (fronts/front.ts):
 *   "rules"                  the list: the standing rules, numbered, and each project's action settings;
 *   "rule add <words>"       a new rule;
 *   "rule 3: <words>"        rule 3 in new words;
 *   "rule drop 3"            rule 3 taken out;
 * "daily update off", "daily update on", "daily update at 8" (or 8:30, 8 pm, 20:00), and the same for
 *   "nightly clean-up": the project's routine, for the project this place belongs to. Read by the routines every
 *   minute, so it counts from the next minute with no restart.
 * A change is shown first on a card with "Write it" / "Not now" (card u.<n>), as the set-up card does; written, it goes
 * into the install file whole and checked (config/write.ts), and every run from then on is handed it in its brief.
 * The rules are read fresh from the install file each time, so a change made in another place is never lost.
 */
import { readInstall, standingRulesNow, writeProject, writeStandingRules } from "../config/index.ts";
import { clockTime } from "../common/time.ts";
import { ACTIONS, routineChanged, ruleFor, STANDING_RULES, type ChatAdapter, type ChatPlace, type ChatPress, type Install, type Routine, type Rules } from "../core/index.ts";

/** The words for each outside action and its setting; the one home (the set-up card uses them too). */
export const RULE_WORDS: Record<string, string> = { deploy: "Deploy", spend: "Spending", "touch-live-data": "Live data", "go-live": "Going live", delete: "Deleting", "change-scope": "Changing the scope", "loosen-rule": "Loosening a rule" };
export const SETTING_WORDS = (action: string, v: string): string =>
  action === "touch-live-data" && v === "off" ? "read only" : action === "deploy" && v === "ask-first" ? "waits for the owner's go" : v === "ask-first" ? "asks the owner first" : v;

export const RULE_TEXT = /^\s*(rules|rule add\s+[\s\S]+|rule drop\s+\d+|rule\s+\d+\s*:\s*[\s\S]+)\s*$/i;

/** The whole list, as the card shows it. */
export function rulesText(standing: string[], projects: Install["projects"]): string {
  const own = standing.length ? standing.map((r, i) => `${i + 1}. ${r}`).join("\n") : "None yet.";
  const proj = Object.entries(projects).map(([, p]) => `${p.name}: ${ACTIONS.map((a) => `${RULE_WORDS[a] ?? a} ${SETTING_WORDS(a, ruleFor((p.rules ?? {}) as Rules, a))}`).join("; ")}`).join("\n");
  return [`Your standing rules (every agent is handed these):\n${own}`, `What each project's agents may do outside:\n${proj || "No project yet."}`,
    `To change: "rule add <words>", "rule 3: <new words>", "rule drop 3". Going live, spending and deleting for good always ask you first. Project settings change with "set up project <name> …".`].join("\n\n");
}

/** The rules after one change, or why the change cannot be made. */
export function changed(standing: string[], text: string): { rules: string[]; said: string } | { problem: string } {
  const t = text.trim();
  const add = /^rule add\s+([\s\S]+)$/i.exec(t), drop = /^rule drop\s+(\d+)$/i.exec(t), put = /^rule\s+(\d+)\s*:\s*([\s\S]+)$/i.exec(t);
  const at = (n: string) => Number(n) - 1;
  const fits = (w: string) => (w.length > STANDING_RULES.wordsMax ? `a rule may be at most ${STANDING_RULES.wordsMax} letters; this one is ${w.length}` : null);
  if (add) {
    const w = add[1]!.trim(), bad = fits(w);
    if (bad) return { problem: bad };
    if (standing.length >= STANDING_RULES.max) return { problem: `there are already ${STANDING_RULES.max} rules; drop one first` };
    return { rules: [...standing, w], said: `Add rule ${standing.length + 1}: ${w}` };
  }
  const n = drop ? at(drop[1]!) : put ? at(put[1]!) : -1;
  if (n < 0 || n >= standing.length) return { problem: `there is no rule ${n + 1}; there ${standing.length === 1 ? "is 1 rule" : `are ${standing.length} rules`} (write "rules" to see them)` };
  if (drop) return { rules: standing.filter((_, i) => i !== n), said: `Drop rule ${n + 1}: ${standing[n]}` };
  const w = put![2]!.trim(), bad = fits(w);
  if (bad) return { problem: bad };
  return { rules: standing.map((r, i) => (i === n ? w : r)), said: `Rule ${n + 1} becomes: ${w}\n(was: ${standing[n]})` };
}

export interface RulesFront {
  words(text: string, place: ChatPlace, user: string): Promise<void>;
  /** A routine change for project `id`, shown on a card first. */
  routine(text: string, id: string, place: ChatPlace, user: string): Promise<void>;
  press(p: ChatPress, who: { name: string }): Promise<void>;
}

export function rulesFront(chat: ChatAdapter, inst: Pick<Install, "projects" | "timeZone">): RulesFront {
  const pending = new Map<string, { rules: string[]; said: string; place: ChatPlace; before: string[] }>();
  const routinePending = new Map<string, { id: string; routines: Routine[]; said: string; place: ChatPlace; before: string }>();
  const routinesNow = (id: string): Routine[] => readInstall().install.projects[id]?.routines ?? [];
  let cards = 0;
  return {
    async routine(text, id, place, user) {
      const now = routinesNow(id);
      const c = routineChanged(now, text);
      if ("problem" in c) { await chat.tell(place, user, `Nothing changed: ${c.problem}.`); return; }
      const card = `u.${++cards}`;
      routinePending.set(card, { id, ...c, place, before: JSON.stringify(now) });
      await chat.post(place, { text: `${c.said}\nTimes are in ${inst.timeZone}. It counts from the next minute; nothing needs starting again.`, card: { id: card, choices: ["Write it", "Not now"] } });
    },
    async words(text, place, user) {
      const now = standingRulesNow();
      if (/^\s*rules\s*$/i.test(text)) { await chat.post(place, { text: rulesText(now, inst.projects) }); return; }
      const c = changed(now, text);
      if ("problem" in c) { await chat.tell(place, user, `Nothing changed: ${c.problem}.`); return; }
      const id = `u.${++cards}`;
      pending.set(id, { ...c, place, before: now });
      await chat.post(place, { text: `${c.said}\nEvery agent's next run is handed the rules as they will then be.`, card: { id, choices: ["Write it", "Not now"] } });
    },
    async press(p, who) {
      const r = routinePending.get(p.card);
      if (r) {
        routinePending.delete(p.card);
        const at = clockTime(p.at, inst.timeZone);
        if (p.choice !== 0) { await chat.close(r.place, p.card, `${r.said}\nNot written (${who.name} · ${at}).`); return; }
        if (JSON.stringify(routinesNow(r.id)) !== r.before) { await chat.close(r.place, p.card, `${r.said}\nNot written: the routines changed since this card was shown. Write the change again.`); return; }
        try {
          writeProject(r.id, { routines: r.routines });
          await chat.close(r.place, p.card, `${r.said}\n✅ Written by ${who.name} · ${at}.`);
        } catch (e) { await chat.tell(r.place, p.user, `The change was not written: ${(e as Error).message}`); }
        return;
      }
      const c = pending.get(p.card);
      if (!c) { await chat.tell(p.place, p.user, "That rules card is no longer open; write the change again."); return; }
      pending.delete(p.card);
      const at = clockTime(p.at, inst.timeZone);
      if (p.choice !== 0) { await chat.close(c.place, p.card, `${c.said}\nNot written (${who.name} · ${at}).`); return; }
      /** Changed elsewhere since the card was shown: written over nothing, shown again. */
      if (JSON.stringify(standingRulesNow()) !== JSON.stringify(c.before)) { await chat.close(c.place, p.card, `${c.said}\nNot written: the rules changed since this card was shown. Write "rules" to see them now.`); return; }
      try {
        writeStandingRules(c.rules);
        await chat.close(c.place, p.card, `${c.said}\n✅ Written by ${who.name} · ${at}. Agents are handed it from their next run.`);
      } catch (e) {
        await chat.tell(c.place, p.user, `The rules were not written: ${(e as Error).message}`);
      }
    },
  };
}
