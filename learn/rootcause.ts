/**
 * ═══ THE DAILY ROOT CAUSE ═══
 *
 * Reads the lessons since the last run (the owner sending work back, kept by the board) by area, and puts one
 * task per area on the board for the manager, with its plan written first:
 *   - the strongest fix that holds, in this order: a guard (the mistake cannot be written again), then a check (it is
 *     caught when it is), then a rule (the team is told), then a skill; at SKILL_AT lessons or more in one area, a skill,
 *     since the same kind of miss keeps coming back;
 *   - proven by planting the old mistake: the new guard or check must fail on it;
 *   - tightening only. A lesson asking for less (a rule loosened, a step skipped) is never turned into a fix: it becomes
 *     a held task that waits for the owner's own call, as every loosening does (learn/README.md).
 * It acts only by putting tasks on the board; it changes no rule, guard or skill itself.
 */
import { isFinished, type BoardClient, type Lesson } from "../core/index.ts";

export const FIX_LADDER = ["guard", "check", "rule", "skill"] as const;
export type FixKind = (typeof FIX_LADDER)[number];
/** About this many lessons in one area, and the fix is a skill. */
export const SKILL_AT = 3;
/** Words of a lesson that asks for less, not more. */
const LOOSEN = /\b(too strict|loosen|relax|less strict|stop asking|don'?t ask|skip (the|this)|let (it|them|this) through|without (the )?(check|review|proof))\b/i;

export interface Proposal { area: string; project?: string; kind: FixKind; tighten: boolean; lessons: Lesson[]; title: string; description: string }

const listOf = (ls: Lesson[]) => ls.map((l) => `- #${l.task} ${l.title}: "${l.feedback}"`).join("\n");

/** The fixes the lessons call for, one per area (and one owner's call per area for the lessons that ask to loosen). */
export function proposeFixes(lessons: Lesson[], names: Record<string, string> = {}): Proposal[] {
  const byArea = new Map<string, Lesson[]>();
  for (const l of lessons) byArea.set(l.area, [...(byArea.get(l.area) ?? []), l]);
  const out: Proposal[] = [];
  for (const [area, ls] of byArea) {
    const project = ls.find((l) => l.project)?.project;
    const name = (project && names[project]) || project || "the test machine";
    const loosen = ls.filter((l) => LOOSEN.test(l.feedback));
    const tighten = ls.filter((l) => !loosen.includes(l));
    if (tighten.length) {
      const kind: FixKind = tighten.length >= SKILL_AT ? "skill" : "guard";
      out.push({
        area, ...(project ? { project } : {}), kind, tighten: true, lessons: tighten,
        title: `${name}: root cause in ${area}: ${kind === "skill" ? "a skill" : "a guard"} so it does not happen again`,
        description: [
          `The owner sent work back in ${area} ${tighten.length === 1 ? "once" : `${tighten.length} times`} since the last root cause:`, listOf(tighten), "",
          kind === "skill"
            ? `That is ${SKILL_AT} or more in one area: write a skill for ${area} that holds what these misses had in common, and a guard or check for each one that can be caught by code.`
            : `Find the one cause behind it and fix it with the strongest that holds: ${FIX_LADDER.join(", then ")}. Step down the list only saying why the stronger one cannot hold.`,
          "Prove the fix by planting the old mistake: the new guard or check must fail on it, and every existing one still pass.",
          "The fix may only tighten: nothing that lets more through. Anything that would loosen waits for the owner's own call.",
        ].join("\n"),
      });
    }
    if (loosen.length) {
      out.push({
        area, ...(project ? { project } : {}), kind: "rule", tighten: false, lessons: loosen,
        title: `${name}: the owner's call: loosen something in ${area}?`,
        description: [`These lessons ask for less, not more. Root cause never loosens by itself; this waits on hold for the owner:`, listOf(loosen)].join("\n"),
      });
    }
  }
  return out;
}

/**
 * One run: the lessons recorded after `since`, proposed, and each proposal put on the board unless an unfinished task
 * with the same title is already there. Gives back the new tasks' numbers.
 */
export async function runRootCause(board: BoardClient, since: number, names: Record<string, string> = {}): Promise<number[]> {
  const lessons = (await board.lessons()).filter((l) => l.at > since);
  const open = new Set((await board.tasks()).filter((t) => !isFinished(t.status)).map((t) => t.title));
  const made: number[] = [];
  for (const p of proposeFixes(lessons, names)) {
    if (open.has(p.title)) continue;
    const t = await board.create({ title: p.title, description: p.description, area: p.area, ...(p.project ? { project: p.project } : {}), by: "learn", ...(p.tighten ? { planFirst: true } : { hold: true }) });
    made.push(t.id);
  }
  return made;
}
