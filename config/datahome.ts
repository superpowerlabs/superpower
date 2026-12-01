/**
 * ═══ THE DATA HOME ═══
 *
 * Superpower's own data lives under ~/.superpower (work copies, the board and its state, its secrets), next to the
 * install file. Installs made before 0.3 wrote ~/.superpower-old, the test machine' own name, into their settings. Settings shape 2
 * moves such an install to ~/.superpower once, through `superpower update`'s data steps (bin/migrate.ts):
 *   - the settings step (dataHomeStep) rewrites the three folders, and the front's secret file when it sat in the old
 *     secrets folder, only when all three are exactly the old defaults, and never on a machine that keeps the earlier task runner's own data
 *     (the test machine itself, whose ~/.superpower-old holds much more than Superpower);
 *   - then moveDataHome moves only what Superpower itself made there, one item at a time, writing each move down as it
 *     goes; a task's work copy is moved by git, so its link to the project's repository stays whole;
 *   - moveBack undoes the written-down moves, newest first, when anything after them fails (the update's put-back).
 * Nothing else in the old folders is touched, and the vault never moves (the install names it).
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { moveInto, writeJsonSafe } from "../common/files.ts";
import { DEFAULTS } from "./defaults.ts";
/** A settings step's shape (config/migrate.ts ConfigStep), written here so the two files do not import each other. */
type ConfigStep = { to: number; what: string; run(raw: Record<string, unknown>): Record<string, unknown> };

type Raw = Record<string, unknown>;
type Folders = { work: string; data: string; secrets: string };

/** The folders installs  were given. */
export const oldDefaults = (home = homedir()): Folders => ({ work: join(home, ".labs", "work"), data: join(home, ".labs", "data"), secrets: join(home, ".labs", "secrets") });

/** What Superpower itself keeps in each folder (a task's work copy is <board>-<task id> in the work folder). */
const OURS = { data: ["board", "safety", "routines.json", "learn.json", "services"], secrets: ["front-secret", "superpower-holds.key"] } as const;

/** A machine that keeps the earlier task runner's own data is the test machine: its ~/.superpower-old stays as it is. */
const keepsAm = (env: NodeJS.ProcessEnv = process.env) => existsSync(env.AGENT_MANAGER_HOME || join(homedir(), ".agent-manager"));

const foldersOf = (raw: Raw): Partial<Folders> => (typeof raw.paths === "object" && raw.paths ? raw.paths as Partial<Folders> : {});

export const dataHomeStep: ConfigStep = {
  to: 2,
  what: "Superpower's data moves from ~/.superpower-old to ~/.superpower",
  run(raw) {
    const was = foldersOf(raw), old = oldDefaults(), now = DEFAULTS.paths();
    if (keepsAm() || was.work !== old.work || was.data !== old.data || was.secrets !== old.secrets) return raw;
    const front = typeof raw.front === "object" && raw.front ? raw.front as Raw : undefined;
    const secretFile = front?.secretFile === join(old.secrets, "front-secret") ? { secretFile: join(now.secrets, "front-secret") } : {};
    return { ...raw, paths: { ...was, ...now }, ...(front ? { front: { ...front, ...secretFile } } : {}) };
  },
};

interface Move { from: string; to: string; git: boolean }
const readMoves = (record: string): Move[] => (existsSync(record) ? JSON.parse(readFileSync(record, "utf8")) as Move[] : []);
/** A git work copy (worktree) has a .git file pointing at its repository, not a .git folder. */
const isWorkCopy = (folder: string) => existsSync(join(folder, ".git")) && statSync(join(folder, ".git")).isFile();

function moveOne(from: string, to: string, git: boolean): void {
  mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
  if (git) { execFileSync("git", ["-C", from, "worktree", "move", from, to], { stdio: ["ignore", "pipe", "pipe"] }); return; }
  moveInto(from, to);
}

/**
 * Moves Superpower's own items from the folders `before` names to the ones `after` names, when they differ, writing
 * each move to `record` as it is made. Refuses (before moving anything) when an item is already at its new place.
 * Gives back one line per folder moved.
 */
export function moveDataHome(before: Raw, after: Raw, board: string, record: string): string[] {
  const a = foldersOf(before), b = foldersOf(after);
  const plan: Move[] = [];
  for (const k of ["data", "secrets"] as const) {
    if (!a[k] || !b[k] || a[k] === b[k]) continue;
    for (const n of OURS[k]) if (existsSync(join(a[k]!, n))) plan.push({ from: join(a[k]!, n), to: join(b[k]!, n), git: false });
  }
  if (a.work && b.work && a.work !== b.work && existsSync(a.work)) {
    for (const n of readdirSync(a.work)) if (new RegExp(`^${board}-\\d+$`).test(n)) plan.push({ from: join(a.work, n), to: join(b.work, n), git: isWorkCopy(join(a.work, n)) });
  }
  const taken = plan.find((m) => existsSync(m.to));
  if (taken) throw new Error(`${taken.to} is already there, so nothing was moved; move it aside and update again`);
  const done: Move[] = [];
  for (const m of plan) { moveOne(m.from, m.to, m.git); done.push(m); writeJsonSafe(record, done); }
  return plan.length ? [`moved ${plan.length} item${plan.length === 1 ? "" : "s"} of Superpower's data to ${dirname(b.data ?? b.work ?? "")}`] : [];
}

/** Undoes the moves `record` lists, newest first; a move already undone is skipped. */
export function moveBack(record: string): number {
  let n = 0;
  for (const m of readMoves(record).reverse()) {
    if (!existsSync(m.to) || existsSync(m.from)) continue;
    if (m.git) execFileSync("git", ["-C", m.to, "worktree", "move", m.to, m.from], { stdio: ["ignore", "pipe", "pipe"] });
    else moveInto(m.to, m.from);
    n += 1;
  }
  return n;
}
