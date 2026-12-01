/**
 * ═══ ONBOARDING IN CHAT ═══
 *
 * What a new person meets in chat once the desktop app (or `superpower onboard finish`) has started the team:
 *   - the team's first message: "Hi <name>, I'm your team… What should we work on first?" with three suggested asks as
 *     buttons, made from the project's one line (core firstAsks). A press starts that ask as a task, in its own thread;
 *   - the "ask later" questions, each asked once, one at a time, with buttons, when it first matters:
 *       time zone, what matters most, goals: when the owner gives the team work (one per new ask, until all are asked);
 *       notes backup: when the first piece of work comes back for review;
 *       a service: when an ask names one the install does not have (GitHub, Cloudflare…).
 *     "I'll write it" (or a reply in the card's thread) takes the owner's own words. Each answer keeps the meaning
 *     today's `superpower init` gave it: the about note in the second brain, git for the notes, the project's services,
 *     the install's time zone. The start part applies them (hooks.answer); this part only asks and hears;
 *   - the problem cards: one card with one fix button for each problem found now (bin/problems.ts), posted once, closed
 *     when the problem is gone.
 * Remembered in onboarding.json next to the install file (config/onboarding.ts), so nothing is asked twice, even after
 * a restart.
 */
import { changeOnboarding, readOnboarding, DEFAULTS, type OnboardingState } from "../config/index.ts";
import { firstAsks, welcomeText, type ChatAdapter, type ChatMessage, type ChatPlace, type ChatPress, type Install, type ProblemCard } from "../core/index.ts";
import { clockTime, zoneWords } from "../common/time.ts";

/** The questions asked later, by their key. */
export type AskKey = "timezone" | "matters" | "goals" | "backup" | "backup-remote" | `service:${string}`;

/** What only the start part can do (it may reach memory, config's writers and the services' tests). */
export interface OnboardHooks {
  problems(): Promise<ProblemCard[]>;
  fix(cardId: string): Promise<{ openUrl?: string; said: string }>;
  /** Applies an answer; gives back the words the closed card shows (or throws with what is wrong). */
  answer(key: AskKey, words: string): Promise<string>;
  /** The outside service an ask names that the install does not have yet, if any. */
  serviceNamed(words: string, project: string): Promise<{ name: string; title: string } | null>;
}

export interface OnboardFront {
  press(p: ChatPress, who: { name: string }): Promise<void>;
  /** A message in an "ask later" card's thread is its answer: true when it was taken. */
  reply(m: ChatMessage): Promise<boolean>;
  /** The owner gave the team work (`words`, in `project`). */
  asked(words: string, project: string): Promise<void>;
  /** A piece of work came back for review. */
  reviewed(): Promise<void>;
  stop(): void;
}

/** The choices of each question; the last one, where it says "write", takes the owner's own words. */
const QUESTIONS: Record<"timezone" | "matters" | "goals" | "backup", { text: (zone: string) => string; choices: string[] }> = {
  timezone: { text: (zone) => `I guessed your time zone is ${zone}, from your computer. Every time I show you, and your 8 AM summary, uses it. Is that right?`, choices: ["Yes, that's right", "No, I'll write it"] },
  matters: { text: () => "So I never get it wrong: what matters most to you in this project?", choices: ["Quality first", "Speed first", "Keep costs low", "I'll write it"] },
  goals: { text: () => "What are your goals for the next few months?", choices: ["Ship a first version", "Get first users", "Grow revenue", "I'll write it"] },
  backup: { text: () => "Your notes (your second brain) are kept on this computer only. Should I keep every change saved in git, so nothing is lost?", choices: ["Keep in git", "Not now"] },
};
const LATER_ORDER = ["timezone", "matters", "goals"] as const;
const WRITE = /write/i;

export function onboardFront(chat: ChatAdapter, inst: Pick<Install, "projects" | "timeZone">, hooks: OnboardHooks, ask: (project: string, words: string, place: ChatPlace, by: string, at: number) => Promise<void>, ownerId: string, log: (line: string) => void, problemsEveryMs: number = DEFAULTS.onboarding.problemsEveryMs): OnboardFront {
  const mine = Object.entries(inst.projects).filter(([, p]) => p.places.some((pl) => pl.front === chat.name));
  const placeOf = (project?: string): ChatPlace | null => {
    const p = (project ? inst.projects[project] : undefined) ?? mine[0]?.[1];
    const pl = p?.places.find((x) => x.front === chat.name);
    return pl ? { channel: pl.channel } : null;
  };
  const when = (at: number) => clockTime(at, inst.timeZone);
  let busy = Promise.resolve();
  const once = (f: () => Promise<void>) => { busy = busy.then(f).catch((e) => log(`front ${chat.name}: onboarding: ${(e as Error).message}`)); return busy; };

  /** The welcome, once. */
  const welcome = () => once(async () => {
    const w = readOnboarding().welcome;
    const place = placeOf(w?.project);
    if (!w || w.posted || !place) return;
    const asks = firstAsks(w.oneLine);
    const ts = await chat.post(place, { text: welcomeText(w.name, w.oneLine, w.manager), card: { id: "w.first", choices: asks.map((a) => a.label) } });
    changeOnboarding((s) => { if (s.welcome) s.welcome.posted = ts; });
  });

  /** One "ask later" card, posted top level where the project talks, its thread kept for a written answer. */
  async function post(key: AskKey, text: string, choices: string[], project?: string): Promise<void> {
    const place = placeOf(project);
    if (!place || readOnboarding().asked?.[key]) return;
    const card = `a.${key}`;
    const ts = await chat.post(place, { text, card: { id: card, choices } });
    changeOnboarding((s) => { s.asked = { ...s.asked, [key]: { at: Date.now(), channel: place.channel, card: ts } }; });
  }
  const waiting = (s: OnboardingState) => Object.entries(s.asked ?? {}).some(([, a]) => a.answer === undefined);

  async function take(key: AskKey, words: string, place: ChatPlace, card: string, by: string): Promise<void> {
    let said: string;
    try { said = await hooks.answer(key, words); } catch (e) { await chat.tell(place, ownerId, `Not kept: ${(e as Error).message}. Try again in this thread.`); return; }
    changeOnboarding((s) => { const a = s.asked?.[key]; if (a) { a.answer = words; a.answeredAt = Date.now(); } });
    await chat.close(place, card, `✅ ${said} (${by} · ${when(Date.now())})`);
    if (key === "backup" && /git/i.test(words)) await post("backup-remote", "Saved in git. To keep a copy online too, write your own private repository's address in this thread (https://… or git@…). Or leave it: it stays on this computer.", ["Leave it on this computer", "I'll write it"]);
  }

  // ── problems ──
  async function problems(): Promise<void> {
    const place = placeOf();
    if (!place) return;
    const now = (await hooks.problems()).filter((p) => p.id !== "slack-removed" || chat.name !== "slack");
    const up = readOnboarding().problems ?? {};
    for (const p of now) if (!up[p.id]) {
      const card = `p.${p.id}`;
      await chat.post(place, { text: `⚠️ *${p.title}*\n${p.body}`, card: { id: card, choices: [p.fixLabel] } });
      changeOnboarding((s) => { s.problems = { ...s.problems, [p.id]: { channel: place.channel, card, at: Date.now() } }; });
    }
    for (const [id, was] of Object.entries(up)) if (!now.some((p) => p.id === id)) {
      await chat.close({ channel: was.channel }, was.card, `✅ Fixed: ${id.startsWith("folder-moved") ? "the project's folder is found again" : id === "weekly-limit" ? "the limit has reset" : id === "slack-removed" ? "Superpower is back in Slack" : "signed in again"} · ${when(Date.now())}`);
      changeOnboarding((s) => { if (s.problems) delete s.problems[id]; });
    }
  }
  const timer = setInterval(() => void once(problems), problemsEveryMs);
  timer.unref();

  void welcome().then(() => once(problems));

  return {
    async press(p, who) {
      const [kind, ...rest] = p.card.split(".");
      const key = rest.join(".");
      const place = { channel: p.place.channel, ...(p.place.thread ? { thread: p.place.thread } : {}) };
      if (kind === "w") {
        const w = readOnboarding().welcome;
        const picked = w ? firstAsks(w.oneLine)[p.choice] : undefined;
        if (!w || !picked) return;
        await chat.close(place, p.card, `${welcomeText(w.name, w.oneLine, w.manager).split("\n")[0]}\n✅ ${who.name} picked: ${picked.label} · ${when(p.at)}`);
        const ts = await chat.post({ channel: p.place.channel }, { text: `${who.name}: ${picked.ask}` });
        await ask(w.project, picked.ask, { channel: p.place.channel, thread: ts }, p.user, p.at);
        return;
      }
      if (kind === "p") {
        const r = await hooks.fix(key).catch((e: Error) => ({ said: e.message } as { openUrl?: string; said: string }));
        await chat.post({ channel: p.place.channel, ...(p.place.thread ? { thread: p.place.thread } : {}) }, { text: r.openUrl ? `${r.said}\n${r.openUrl}` : r.said });
        return;
      }
      if (kind === "a") {
        const k = key as AskKey;
        /** a service's and the online copy's cards: the first button says yes or leave, the second no or write */
        const choices = k.startsWith("service:") ? ["connect", "not now"] : k === "backup-remote" ? ["leave", "I'll write it"] : QUESTIONS[k as keyof typeof QUESTIONS]?.choices;
        const label = choices?.[p.choice];
        if (!label) return;
        if (WRITE.test(label)) { await chat.post(place, { text: "Write it here in this thread, in your own words." }); return; }
        await take(k, k === "timezone" ? inst.timeZone : label, place, p.card, who.name);
      }
    },
    async reply(m) {
      if (!m.place.thread) return false;
      const s = readOnboarding();
      const hit = Object.entries(s.asked ?? {}).find(([, a]) => a.card === m.place.thread && a.channel === m.place.channel && a.answer === undefined);
      if (!hit) return false;
      await take(hit[0] as AskKey, m.text.trim(), { channel: m.place.channel, thread: m.place.thread }, `a.${hit[0]}`, "you");
      return true;
    },
    async asked(words, project) {
      await once(async () => {
        const s = readOnboarding();
        /** an install `superpower init` made asked these up front already */
        if (!s.welcome) return;
        const service = await hooks.serviceNamed(words, project);
        if (service && !s.asked?.[`service:${service.name}`]) {
          await post(`service:${service.name}`, `That sounds like it needs ${service.title}, which isn't connected yet. Connect it?`, [`Connect ${service.title}`.slice(0, 40), "Not now"], project);
          return;
        }
        if (waiting(s)) return;
        const next = LATER_ORDER.find((k) => !s.asked?.[k]);
        if (next) await post(next, QUESTIONS[next].text(zoneWords(inst.timeZone)), QUESTIONS[next].choices, project);
      });
    },
    async reviewed() {
      await once(async () => { const s = readOnboarding(); if (s.welcome && !s.asked?.backup) await post("backup", QUESTIONS.backup.text(""), QUESTIONS.backup.choices); });
    },
    stop() { clearInterval(timer); },
  };
}
