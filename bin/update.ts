// `superpower update`: a newer release, with the person's data kept, or everything put back as it was.
//
//   bin/superpower update [--to <version>] [--no-start]
//
// For a copy of Superpower made with git clone (README.md), the way the door installs it:
//   1. it refuses while Superpower runs (the board answers), while the copy has edits of its own, or when there is
//      no newer release (a tag v<x.y.z> above package.json's version) and the data is already up to date;
//   2. it copies the install file and the board's folder aside (next to the install file, in backups/);
//   3. it checks out the new release's tag, then runs that release's data steps (bin/migrate.ts) and its health
//      check: the settings read back (`config check`), the board opens its folder and answers, and every task is
//      still there;
//   4. if any of that fails, it puts back the old release's code and the copied data, and says what failed;
//   5. otherwise it says what changed and starts the new release (unless --no-start).
// It never opens the vault or a project's folder: only the install file and the board's folder are copied and changed.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { boardClient } from "../core/index.ts";
import { backupsFolder, checkInstall, configShape, installFile, moveBack } from "../config/index.ts";
import { lineSocket } from "../common/socket.ts";
import { release } from "./release.ts";

/** The copy of Superpower this runs from. */
const ROOT = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
const git = (...args: string[]) => execFileSync("git", ["-C", ROOT, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

/** "1.2.3" as numbers, or null. */
const parts = (v: string): number[] | null => (/^v?(\d+)\.(\d+)\.(\d+)$/.exec(v) ? v.replace(/^v/, "").split(".").map(Number) : null);
const newer = (a: number[], b: number[]) => a[0]! !== b[0]! ? a[0]! > b[0]! : a[1]! !== b[1]! ? a[1]! > b[1]! : a[2]! > b[2]!;

/** The release to move to: the one asked for, else the newest tag above this one; null when there is none. */
export function pickRelease(tags: string[], current: string, asked?: string): string | null {
  const have = parts(current);
  if (!have) return null;
  if (asked) {
    const want = tags.find((t) => t === asked || t === `v${asked}`);
    /** the release this already is: nothing to move to, only its data steps */
    return want && want.replace(/^v/, "") === current ? null : want ?? null;
  }
  return tags.filter((t) => { const p = parts(t); return p !== null && newer(p, have); })
    .sort((a, b) => (newer(parts(a)!, parts(b)!) ? -1 : 1))[0] ?? null;
}

const node = (args: string[], env: NodeJS.ProcessEnv = process.env) => spawnSync(process.execPath, args, { cwd: ROOT, env, encoding: "utf8", timeout: 120_000 });
const taskFiles = (folder: string) => (existsSync(join(folder, "tasks")) ? readdirSync(join(folder, "tasks")).filter((f) => /^\d+\.json$/.test(f)).length : 0);

/** The new release's own health check: its board opens the folder, answers, and holds `tasks` tasks. */
async function boardHealth(name: string, folder: string, socket: string, tasks: number): Promise<string | null> {
  const child = spawn(process.execPath, [join(ROOT, "bin", "board.ts"), name, folder, socket], { cwd: ROOT, env: process.env, stdio: ["ignore", "pipe", "pipe"] });
  let said = "";
  const ready = await new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(false), 30_000);
    const hear = (c: Buffer) => { said += c.toString(); if (/ready on/.test(said)) { clearTimeout(timer); resolve(true); } };
    child.stdout!.on("data", hear);
    child.stderr!.on("data", hear);
    child.on("exit", () => { clearTimeout(timer); resolve(false); });
  });
  try {
    if (!ready) return `the new release's task list did not start: ${said.trim().split("\n").at(-1) ?? "it said nothing"}`;
    const got = await boardClient(name, lineSocket(socket, { name: "board", timeoutMs: 5_000, retryMs: 0 })).tasks().then((t) => t.length, () => -1);
    return got === tasks ? null : got < 0 ? "the new release's task list did not answer" : `the new release's task list holds ${got} tasks, not the ${tasks} it had`;
  } finally {
    await new Promise<void>((r) => { if (child.exitCode !== null) return r(); child.on("exit", () => r()); child.kill("SIGTERM"); });
  }
}

/** The install as it is before its data steps: an older shape is read as this release reads it, since each
 *  settings step so far only changes values (where the data lives), never what a setting means. */
function asFound() {
  if (!existsSync(installFile())) throw new Error(`there is no install at ${installFile()} (run superpower init first)`);
  const raw = JSON.parse(readFileSync(installFile(), "utf8")) as Record<string, unknown>;
  const r = checkInstall({ ...raw, version: configShape() });
  if (!r.install) throw new Error(`the settings cannot be read: ${r.problems.slice(0, 3).join("; ")}`);
  return r.install;
}

/** The board a settings file names: its own board settings, else its place in the data folder. */
function boardOf(raw: Record<string, unknown>, was: { name: string; folder: string; socket: string }): { name: string; folder: string; socket: string } {
  const b = (typeof raw.board === "object" && raw.board ? raw.board : {}) as Partial<typeof was>;
  const data = (raw.paths as { data?: string } | undefined)?.data;
  return { name: b.name ?? was.name, folder: b.folder ?? (data ? join(data, "board") : was.folder), socket: b.socket ?? (data ? join(data, "board.sock") : was.socket) };
}

export async function update(args: string[]): Promise<number> {
  const at = args.indexOf("--to");
  const asked = at >= 0 ? args[at + 1] : undefined;
  let inst;
  try { inst = asFound(); } catch (e) { console.log(`Not updated: ${(e as Error).message}`); return 1; }
  if (!existsSync(join(ROOT, ".git"))) { console.log(`Not updated: ${ROOT} is not a git copy (made with git clone), so it cannot fetch a new release. Download the new release beside it and run its bin/superpower update.`); return 1; }
  const wire = lineSocket(inst.board.socket, { name: "board", timeoutMs: 2_000, retryMs: 0 });
  if (await wire.call("ping").then(() => true, () => false)) { console.log("Not updated: Superpower is running. Stop it first (`superpower shutdown`, or Ctrl-C where it runs in a terminal), then update."); return 1; }
  if (git("status", "--porcelain", "--untracked-files=no")) { console.log(`Not updated: the copy at ${ROOT} has edits of its own (git status shows them); keep them elsewhere first.`); return 1; }
  try { if (git("remote")) git("fetch", "--tags", "--quiet"); } catch (e) { console.log(`Not updated: could not fetch the releases (${(e as Error).message.split("\n")[0]}).`); return 1; }
  const tags = git("tag", "--list", "v*").split("\n").filter(Boolean);
  const target = pickRelease(tags, release, asked);
  if (asked && !target && !tags.some((t) => t.replace(/^v/, "") === asked.replace(/^v/, ""))) { console.log(`Not updated: there is no release ${asked} (there are ${tags.join(", ") || "none"}).`); return 1; }

  const from = (() => { const b = git("rev-parse", "--abbrev-ref", "HEAD"); return b === "HEAD" ? git("rev-parse", "HEAD") : b; })();
  const file = installFile(), folder = inst.board.folder;
  const tasks = taskFiles(folder);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backup = join(backupsFolder(), `${release}-${stamp}`);
  mkdirSync(backup, { recursive: true, mode: 0o700 });
  cpSync(file, join(backup, "superpower.json"));
  if (existsSync(folder)) cpSync(folder, join(backup, "board"), { recursive: true, filter: (src) => !src.endsWith("writer.lock") });
  if (taskFiles(join(backup, "board")) !== tasks) { console.log(`Not updated: the copy of the task list in ${backup} is not whole; nothing was changed.`); return 1; }

  /** where the data steps write each move of Superpower's data, so a put-back can undo it */
  const moves = join(backup, "moves.json");
  const putBack = (why: string): number => {
    try {
      git("checkout", "--quiet", from);
      moveBack(moves);
      cpSync(join(backup, "superpower.json"), file);
      rmSync(folder, { recursive: true, force: true });
      if (existsSync(join(backup, "board"))) cpSync(join(backup, "board"), folder, { recursive: true });
      console.log(`Not updated: ${why}\nPut back as it was: release ${release}, its settings and its task list (${tasks} task${tasks === 1 ? "" : "s"}), from ${backup}.`);
    } catch (e) {
      console.log(`Not updated: ${why}\nPUTTING IT BACK FAILED (${(e as Error).message}). Your settings and task list are copied in ${backup}; the old release is ${from}.`);
    }
    return 1;
  };

  if (target) {
    try { git("checkout", "--quiet", "--detach", target); } catch (e) { return putBack(`could not check out ${target} (${(e as Error).message.split("\n")[0]})`); }
  }
  const to = target ? JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version as string : release;
  const steps = node([join(ROOT, "bin", "migrate.ts")], { ...process.env, SUPERPOWER_MOVES: moves });
  if (steps.status !== 0) return putBack(`${to}'s data steps failed: ${`${steps.stdout}${steps.stderr}`.trim().split("\n").at(-1)}`);
  const ran = steps.stdout.split("\n").filter((l) => l.startsWith("step ")).map((l) => l.slice(5));
  if (!target && !ran.length) { rmSync(backup, { recursive: true, force: true }); console.log(`Up to date: release ${release}, and its data is in the shape it reads. Nothing changed.`); return 0; }
  const settings = node([join(ROOT, "bin", "superpower"), "config", "check"]);
  if (settings.status !== 0) return putBack(`${to} cannot read the settings: ${settings.stdout.trim().split("\n").slice(0, 3).join(" ")}`);
  /** the board where the brought-up-to-date settings put it (its data may have moved). Read from the file as it
   *  is: this program is the older release, whose reader may not know the new shape (the new one checked it above). */
  const now = boardOf(JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>, inst.board);
  const health = await boardHealth(now.name, now.folder, now.socket, tasks);
  if (health) return putBack(health);

  console.log(`Updated: ${target && to !== release ? `${release} → ${to}` : `release ${to}, its data brought up to date`}. ${ran.length ? `Data steps:\n${ran.map((r) => `  - ${r}`).join("\n")}` : "No data step was needed."}\nThe task list's ${tasks} task${tasks === 1 ? "" : "s"} and your settings are kept; the copy from before is in ${backup}. What changed: CHANGES.md.`);
  if (args.includes("--no-start")) return 0;
  const started = spawn(process.execPath, [join(ROOT, "bin", "superpower"), "start"], { cwd: ROOT, env: process.env, stdio: "inherit" });
  /** a stop for the update is a stop for the release it started */
  for (const sig of ["SIGTERM", "SIGINT"] as const) process.on(sig, () => { started.kill(sig); });
  return new Promise((r) => started.on("exit", (code) => r(code ?? 0)));
}
