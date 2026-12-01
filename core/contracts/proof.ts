/**
 * ═══ THE RECEIPT: PROOF THAT WORK WAS CHECKED (architecture §2) ═══
 *
 * A worker's "done" always carries a receipt: the exact checks it ran and their counts, and, where the project's setup
 * asks for them (ProjectSetup.proof), the mistakes it planted on purpose to show each check catches what it says it
 * catches, and pictures of the result. Every report, done or not, lists the second-brain notes the work used; an
 * empty list says "none found" (the owner's second-brain-first rule).
 *
 * `reportProblem` is the one home of that rule: the board refuses a report by it, before the work reaches review.
 */

export interface Receipt {
  /** Each command run, as typed, and how many of its checks passed and failed. */
  checks: { command: string; passed: number; failed: number }[];
  /** The planted mistakes: each must be caught. */
  faults: { name: string; caught: boolean }[];
  /** Pictures of the result, where the work is something people look at. */
  pictures?: string[];
  /** Whether it was checked on real data (another product: the real-coin dev check). */
  realData?: boolean;
}

/** What a project asks of a done report's proof, besides the checks every one needs (ProjectSetup.proof). */
export interface ProofNeeds { faults: boolean; pictures: boolean }
export const NO_EXTRA_PROOF: ProofNeeds = { faults: false, pictures: false };

/** What a report is missing under `needs`, in plain words, or null when it will do. */
export function reportProblem(r: { status: "done" | "failed"; notesUsed?: unknown; receipt?: Receipt }, needs: ProofNeeds): string | null {
  if (!Array.isArray(r.notesUsed) || !r.notesUsed.every((n) => typeof n === "string" && n.trim() !== "")) return "a report lists the vault notes it used (an empty list says none were found)";
  if (r.status !== "done") return null;
  const p = r.receipt;
  if (!p || !Array.isArray(p.checks) || p.checks.length === 0) return "a done report says what was checked: at least one check, as run, with its counts";
  const failing = p.checks.find((c) => !(c.failed === 0 && c.passed > 0));
  if (failing) return `the check "${failing.command}" did not pass (${failing.passed} passed, ${failing.failed} failed)`;
  const faults = Array.isArray(p.faults) ? p.faults : [];
  if (needs.faults && faults.length === 0) return "this project asks for planted faults: name each one and whether it was caught";
  const missed = faults.find((f) => !f.caught);
  if (missed) return `the planted fault "${missed.name}" was not caught`;
  if (needs.pictures && !(Array.isArray(p.pictures) && p.pictures.length > 0)) return "this project asks for pictures of the result";
  return null;
}
