/**
 * ═══ WHAT EVERY FRONT AGREES ON (architecture §3 and step 8) ═══
 *
 * A front is where people reach the team (Slack, the terminal, later Telegram and others). Each one is two pieces:
 *   - a chat app adapter (`ChatAdapter`): it only hears messages and button presses and posts into a place. It knows
 *     nothing of tasks;
 *   - the shared part (fronts/front.ts), the same for every app: an owner's message becomes a task with the owner's
 *     words and its why; a reply in a task's thread answers it; questions go out as one card with choices; status
 *     lines and reports go back into the thread the ask came from; the owner's own steps are refused from anyone else.
 * Fronts reach the back only through the board's client (client.ts).
 *
 * Here, each with its one home: the rule a question's choices follow, the rule a task's why follows, and the steps
 * only the owner may take.
 */
import type { WhyChain } from "./task.ts";

/** A place in a chat app: a channel, and the thread in it (none: the channel itself). */
export interface ChatPlace { channel: string; thread?: string }

/** A message someone wrote. `id` is the message's own id; a message that starts a thread is that thread's id.
 *  `direct`: written to the bot in a direct message, not in a channel. */
export interface ChatMessage { place: ChatPlace; id: string; user: string; text: string; at: number; direct?: boolean }

/** A button pressed on a card: which card (the id the front gave it when posting), which choice, by whom, where. */
export interface ChatPress { card: string; choice: number; user: string; place: ChatPlace; at: number }

/** What a front posts: words, and for a card, its id and its choices (each a button). */
export interface ChatPost { text: string; card?: { id: string; choices: string[] }; layout?: ChatLayout; /** (#600) the agent saying it, by its team name (core/contracts/team.ts); the manager when not given */ as?: string }

/** A card laid out in parts, for apps that can draw one (Slack): each part a few lines (*bold* allowed), and a
 *  line in small print at the bottom. An app that cannot lay one out posts `text`, which says the same. */
export interface ChatLayout { parts: string[]; foot: string }

/** One chat app, as the shared part of a front uses it. */
export interface ChatAdapter {
  /** The front's name, as the install's places and people's ids name it ("slack", "terminal"). */
  name: string;
  /** Starts hearing; every message and press is handed on. */
  start(on: { message(m: ChatMessage): void; press(p: ChatPress): void }): Promise<void>;
  /** Posts into the place, and gives back the posted message's id. */
  post(place: ChatPlace, post: ChatPost): Promise<string>;
  /** Replaces a card's words and takes its buttons away (after a press). */
  close(place: ChatPlace, message: string, text: string): Promise<void>;
  /** A line only `user` sees (a refusal); an app without such lines posts it in the place. */
  tell(place: ChatPlace, user: string, text: string): Promise<void>;
  stop(): Promise<void>;
}

// ---- choices ------------------------------------------------------------------------------------------------------

/** A card's choices: 2 to 4 short labels, none the same (the earlier chat front's choices.mjs). */
export const CHOICES = { min: 2, max: 4, labelMax: 40 } as const;

/** What is wrong with `choices` as a card's buttons, or null when they will do. */
export function choicesProblem(choices: unknown): string | null {
  if (!Array.isArray(choices)) return `give ${CHOICES.min} to ${CHOICES.max} choices as a list`;
  const labels = choices.map((c) => String(c ?? "").replace(/\s+/g, " ").trim());
  if (labels.length < CHOICES.min || labels.length > CHOICES.max) return `give ${CHOICES.min} to ${CHOICES.max} choices, not ${labels.length}`;
  if (labels.some((l) => !l)) return "a choice has no words";
  const long = labels.find((l) => l.length > CHOICES.labelMax);
  if (long) return `"${long.slice(0, 50)}" is longer than ${CHOICES.labelMax} characters; keep each choice to a few words`;
  if (new Set(labels.map((l) => l.toLowerCase())).size !== labels.length) return "two choices have the same words";
  return null;
}

// ---- the why ------------------------------------------------------------------------------------------------------

/** What is missing from a task's why (prd-front-to-back.md §2: the goal, the project, the task), or null. */
export function whyProblem(why: unknown): string | null {
  const w = (why ?? {}) as Partial<WhyChain>;
  const missing = (["goal", "project", "task"] as const).filter((k) => typeof w[k] !== "string" || w[k]!.trim() === "");
  return missing.length ? `a task asked by a person needs its why; missing: ${missing.join(", ")}` : null;
}

// ---- research and areas -----------------------------------------------------------------------------------

/** The first words that make an ask a research job (its report becomes a second-brain note once accepted). */
/** "look over" and "plan the" too: the welcome's first asks ("Look over the code, list 5 fixes", "Plan the next week of
 *  work") change nothing, so they are research, held to passing checks, not planted faults. */
export const RESEARCH_OPENERS = ["research", "rea into", "look into", "look over", "plan the", "deep dive", "find out", "compare", "investigate", "study"] as const;
export const isResearchAsk = (words: string): boolean => {
  const w = words.trim().toLowerCase();
  return RESEARCH_OPENERS.some((o) => w.startsWith(o));
};
/** The project's area the words name (the first of its areas found as a word), else null. */
export function areaOf(words: string, areas: readonly string[] | undefined): string | null {
  const w = words.toLowerCase();
  return (areas ?? []).find((a) => new RegExp(`\\b${a.toLowerCase().replace(/[^a-z0-9 -]/g, "")}\\b`).test(w)) ?? null;
}

// ---- the owner's own steps ----------------------------------------------------------------------------------------

/**
 * The steps a front takes only for the owner: accepting work and plans, sending work back, cancelling, holding and
 * letting go, and pressing a card's choice (a choice can be a go-live, a spend or a delete). Anyone else is refused
 * with a line only they see (architecture §6, the floors in rules.ts; the earlier chat front's choices.mjs).
 */
export const OWNER_STEPS = ["approve", "reject", "cancel", "hold", "release", "press", "setup"] as const;
export type OwnerStep = (typeof OWNER_STEPS)[number];

/** Whether a person of `level` may take `step`. */
export const mayTake = (level: string | undefined, _step: OwnerStep): boolean => level === "owner";
