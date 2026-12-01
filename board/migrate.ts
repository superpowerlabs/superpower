/**
 * ═══ THE BOARD'S DATA STEPS ═══
 *
 * A board folder carries the number of its data's shape in version.json ({"version": n}); a folder with tasks and no
 * such file is shape 1 (every release before 0.2.0), a new empty folder starts at the newest. Each step takes the
 * folder from one number to the next, one step each, and stamps it when it is done; `superpower update` runs the steps
 * the new release brings (bin/migrate.ts), on a copy it can put back. The board will not open a folder whose shape is
 * not the one it knows: an older one is brought up to date by `superpower update`, a newer one was written by a newer
 * release.
 *
 * The steps touch only the board's own folder: never the vault, never a project's folder.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readJsonOr, writeJsonSafe } from "../common/files.ts";

export interface BoardStep { to: number; what: string; run(folder: string): void }

const tasksIn = (folder: string): string[] => (existsSync(join(folder, "tasks")) ? readdirSync(join(folder, "tasks")).filter((f) => /^\d+\.json$/.test(f)) : []);

/** Every step, oldest first. A step's `to` is the shape it leaves the folder in. */
export const BOARD_STEPS: BoardStep[] = [
  {
    to: 2,
    what: "each run keeps its own tokens and cost (0.2.0); a task with one run gets its total, others' older runs stay unknown",
    run(folder) {
      for (const f of tasksIn(folder)) {
        const file = join(folder, "tasks", f);
        const t = JSON.parse(readFileSync(file, "utf8")) as { runs?: { tokens?: number; usd?: number }[]; usage?: { tokens: number; usd: number } };
        const runs = t.runs ?? [];
        if (runs.length === 1 && runs[0]!.tokens === undefined && t.usage) { runs[0]!.tokens = t.usage.tokens; runs[0]!.usd = t.usage.usd; writeJsonSafe(file, t); }
      }
    },
  },
];

/** The newest shape this release knows. */
export const boardShape = (): number => Math.max(1, ...BOARD_STEPS.map((s) => s.to));

/** The folder's shape: its stamp, 1 for a folder with tasks and no stamp, the newest for a folder with neither. */
export function shapeOf(folder: string): number {
  const stamp = readJsonOr<{ version?: unknown }>(join(folder, "version.json"), {});
  if (Number.isInteger(stamp.version)) return stamp.version as number;
  return tasksIn(folder).length ? 1 : boardShape();
}

export const stampShape = (folder: string, version: number): void => writeJsonSafe(join(folder, "version.json"), { version });

/** Why the board may not open this folder now; null when it may. */
export function shapeProblem(folder: string): string | null {
  const have = shapeOf(folder), know = boardShape();
  if (have < know) return `the task list's data in ${folder} is shape ${have}; this release reads shape ${know}. Run superpower update to bring it up to date (it keeps a copy to put back).`;
  if (have > know) return `the task list's data in ${folder} is shape ${have}, written by a newer Superpower than this one (it reads shape ${know}). Go back to the newer release, or put back the copy superpower update kept.`;
  return null;
}

/** Runs the steps from the folder's shape to the newest, stamping after each. Gives back what each did. */
export function runBoardSteps(folder: string): string[] {
  const done: string[] = [];
  for (const s of BOARD_STEPS) {
    if (s.to <= shapeOf(folder)) continue;
    s.run(folder);
    stampShape(folder, s.to);
    done.push(`board shape ${s.to}: ${s.what}`);
  }
  return done;
}
