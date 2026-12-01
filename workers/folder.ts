/**
 * The folder a task's run works in. A task of a project whose code is a git folder runs in a work copy of that
 * code of its own (a git worktree on the branch superpower/<board>-<id>, as the test machine' agents each work in their own), so
 * runs never step on each other or on the owner's checkout; a project whose code is a plain folder runs in it; a task
 * with no project's code runs in an empty folder of its own. Before this, every run got the empty folder, and a first
 * customer's first task could not find their code at all.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

const git = (args: string[]) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
/** Whether the folder's git has at least one commit to copy from. */
const hasCommit = (folder: string) => spawnSync("git", ["-C", folder, "rev-parse", "--verify", "-q", "HEAD"], { stdio: "ignore" }).status === 0;
const isGit = (folder: string) => { try { return git(["-C", folder, "rev-parse", "--is-inside-work-tree"]) === "true"; } catch { return false; } };

/** The run's folder for task `id` on `board`, made when missing; `code` is the task's project's code folder, if any. */
export function taskFolder(work: string, board: string, id: number, code?: string): string {
  const own = join(work, `${board}-${id}`);
  if (code && existsSync(code)) {
    /** a git folder with no commit yet (just `git init`) has nothing to copy from: it runs in the folder itself,
     *  as a plain folder does. Before, the copy was left half made and every try of the task failed on it, for ever. */
    if (!isGit(code) || !hasCommit(code)) return code;
    if (existsSync(own) && isGit(own) && hasCommit(own)) return own; // a run started again keeps its work
    if (existsSync(own)) rmSync(own, { recursive: true, force: true }); // a copy left half made by an earlier try
    mkdirSync(work, { recursive: true });
    const branch = `superpower/${board}-${id}`;
    try { git(["-C", code, "worktree", "add", "-q", "-b", branch, own]); } catch { git(["-C", code, "worktree", "add", "-q", own, branch]); }
    return own;
  }
  mkdirSync(own, { recursive: true });
  return own;
}

/** The branch a task's run works on. */
export const taskBranch = (board: string, id: number): string => `superpower/${board}-${id}`;

/** The branch accepted work lands on: the project's `into` (main unless set) when the code has it, else the branch
 *  the owner's copy is on (a project kept on master, set up with the default). */
export function landingBranch(code: string, into: string): string {
  if (spawnSync("git", ["-C", code, "rev-parse", "--verify", "-q", `refs/heads/${into}`]).status === 0) return into;
  try { const here = git(["-C", code, "symbolic-ref", "--short", "HEAD"]); return here || into; } catch { return into; }
}

/** Why a done report from `folder` cannot go to review yet, or null. Only for a run's own work copy of a git
 *  project (`folder` is not the code folder itself): its changes must be committed on its branch, and the branch must
 *  still merge into `into` without conflicts, so the owner's Accept can bring it in. */
export function notReadyToLand(folder: string, code: string | undefined, wanted: string): string | null {
  if (!code || folder === code || !isGit(folder) || !isGit(code)) return null;
  const into = landingBranch(code, wanted);
  const changed = git(["-C", folder, "status", "--porcelain", "--untracked-files=normal"]).split("\n").filter(Boolean).map((l) => l.slice(3));
  if (changed.length) return `the work is not committed on its branch (${changed.slice(0, 5).join(", ")}${changed.length > 5 ? ", …" : ""}): commit it there (never on ${into}, never push), then report again`;
  const branch = git(["-C", folder, "rev-parse", "--abbrev-ref", "HEAD"]);
  const trial = spawnSync("git", ["-C", code, "merge-tree", "--write-tree", "--name-only", into, branch], { encoding: "utf8" });
  /** Exit 1 with a tree written is a clash; anything else (an old git without merge-tree) leaves it to the Accept. */
  if (trial.status === 1 && /^[0-9a-f]{40}/.test(trial.stdout)) {
    const files = trial.stdout.split("\n\n")[0]!.split("\n").slice(1).filter(Boolean);
    return `your branch no longer merges cleanly into ${into} (conflicts in ${files.slice(0, 5).join(", ") || "some files"}): merge ${into} into your branch, settle them, run the checks again, then report`;
  }
  return null;
}
