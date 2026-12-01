/**
 * What a run is handed: the task, its notes, and the rules of how to hand the work back. The engine adapter
 * turns it into what its engine reads (for Claude Code, the prompt).
 */
import type { Brief, WireTask } from "../core/index.ts";

/** The vault notes that match the task's ask: the owner's own words when there are some, else its title and description. */
export function notesFor(vault: { search(words: string, limit: number): Brief["vault"]; limit: number }, t: WireTask): Brief["vault"] {
  if (vault.limit <= 0) return [];
  return vault.search(t.ask?.words ?? `${t.title}\n${t.description}`, vault.limit);
}

/** Who looks at a run's work and answers its questions: the project's manager, or the owner, as in a new
 *  person's install, where no manager program runs and the owner answers by pressing a card's choices. */
export type Reviewer = "manager" | "owner";

/** How every run ends: one line the adapter reads back (engines/claude-code.ts). The words follow who reviews. */
export const outcomeRules = (by: Reviewer = "manager"): string => [
  "When you stop, end your last message with one line: OUTCOME followed by one JSON object, and nothing after it.",
  `Finished or not: {"kind":"done" or "failed","changed":"what changed","verified":"how you checked it","left":"what is left","notesUsed":["the vault notes you used, by path; [] when none were found"],"receipt":{"checks":[{"command":"the command as run","passed":12,"failed":0}],"faults":[{"name":"a mistake planted on purpose","caught":true}],"pictures":["a picture file"]}} (a done report goes to ${by === "owner" ? "the owner's review, an Accept card they press" : "the manager's review"}, never accepted by you; it is refused without a receipt naming at least one passing check, and where the project asks, its planted faults and pictures).`,
  "If your folder is a git work copy, commit your work on the branch it is on before you report done (a done report with changes not committed is refused); never switch branches, merge into the project's main branch or push: the owner's Accept brings your branch in, and the push to GitHub waits for their button.",
  'Waiting on something that runs by itself: {"kind":"wake","at":"20m" or a time,"why":"what to look at then"}.',
  by === "owner"
    ? 'A decision you cannot make: the owner answers it by pressing one of your choices on a card, so give 2 to 4 choices of a few words each: {"kind":"ask","to":"gm","about":"…","known":"…","question":"…","options":["…"],"default":"what you do if nobody answers"}.'
    : 'A decision you cannot make: the manager answers it: {"kind":"ask","to":"gm","about":"…","known":"…","question":"…","options":["…"],"default":"what you do if nobody answers"}.',
].join("\n");
/** The manager's words, as . */
export const OUTCOME_RULES = outcomeRules("manager");

/** The owner's standing rules, as a run reads them: numbered, before how to hand the work back. */
export const standingWords = (rules: string[]): string =>
  rules.length ? `The owner's standing rules. Follow every one; when one stops you doing the task, say so in your report:\n${rules.map((r, i) => `${i + 1}. ${r}`).join("\n")}` : "";

export function brief(board: string, t: WireTask, vault: Brief["vault"] = [], standing: string[] = [], by: Reviewer = "manager"): Brief {
  return {
    task: { board, id: t.id },
    title: t.title,
    description: t.description,
    notes: t.notes.map((n) => ({ kind: n.kind, author: n.author, text: n.text })),
    vault,
    rules: [standingWords(standing), outcomeRules(by)].filter(Boolean).join("\n\n"),
  };
}
