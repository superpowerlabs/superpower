// Superpower in the background: `superpower start --background` runs the back (and any Slack front) with no
// terminal, writing what it says to a log in the data folder; `superpower shutdown` stops it; `superpower status`
// says how it runs. A later `superpower start` in a terminal talks to the running team instead of starting a second
// one (Ctrl-C there closes only that terminal). It works the same on Linux and Mac: no service manager is needed.
//
// The run is written down in <data>/running.json: its process, when it started and its log. A record whose process
// is gone (the machine restarted) is read as "not running" and cleaned away.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, openSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { writeJsonSafe } from "../common/files.ts";
import type { Install } from "../core/index.ts";

export interface Running { pid: number; since: number; log: string }

export const runFile = (inst: Pick<Install, "paths">) => join(inst.paths.data, "running.json");
export const logFile = (inst: Pick<Install, "paths">) => join(inst.paths.data, "superpower.log");

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; } };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The background run, if one is up; a record left by a run that is gone is removed. */
export function readRunning(inst: Pick<Install, "paths">): Running | null {
  const f = runFile(inst);
  if (!existsSync(f)) return null;
  let r: Running;
  try { r = JSON.parse(readFileSync(f, "utf8")) as Running; } catch { rmSync(f, { force: true }); return null; }
  if (Number.isInteger(r.pid) && alive(r.pid)) return r;
  rmSync(f, { force: true });
  return null;
}

/** Starts Superpower with no terminal and waits until it says it runs (or why it did not). */
export async function startBackground(inst: Install, superpower: string, when: (ms: number) => string): Promise<number> {
  const up = readRunning(inst);
  if (up) { console.log(`Superpower already runs in the background (since ${when(up.since)}). \`superpower start\` in a terminal talks to it; \`superpower shutdown\` stops it.`); return 0; }
  mkdirSync(inst.paths.data, { recursive: true, mode: 0o700 });
  const log = logFile(inst), from = existsSync(log) ? readFileSync(log, "utf8").length : 0;
  const out = openSync(log, "a", 0o600);
  const child = spawn(process.execPath, [superpower, "start", "--in-background"], { detached: true, stdio: ["ignore", out, out], env: process.env });
  const since = Date.now();
  writeJsonSafe(runFile(inst), { pid: child.pid!, since, log } satisfies Running);
  child.unref();
  const said = () => (existsSync(log) ? readFileSync(log, "utf8").slice(from) : "");
  for (let i = 0; i < 600; i++) {
    if (/Superpower is running/.test(said())) {
      console.log(`Superpower runs in the background (process ${child.pid}); closing this terminal does not stop it.\n  Talk to it: \`superpower start\` in a terminal${hasSlack(inst) ? ", or in Slack" : ""}.\n  How it is doing: \`superpower status\`; what it says: ${log}\n  Stop it: \`superpower shutdown\`.`);
      return 0;
    }
    if (!alive(child.pid!)) break;
    await wait(100);
  }
  rmSync(runFile(inst), { force: true });
  console.log(`Not started in the background. What it said (${log}):\n${said().trim().split("\n").slice(-8).map((l) => `  ${l}`).join("\n")}`);
  return 1;
}

const hasSlack = (inst: Pick<Install, "projects">) => Object.values(inst.projects).some((p) => p.places.some((pl) => pl.front === "slack"));

/** Stops the background run: asked to stop, then waited for (its agents and fronts first), at most 20 s. */
export async function shutdown(inst: Install, boardAnswers: boolean): Promise<number> {
  const up = readRunning(inst);
  if (!up) {
    console.log(boardAnswers ? "Superpower runs in a terminal, not in the background: press Ctrl-C there to stop it." : "Superpower is not running.");
    return boardAnswers ? 1 : 0;
  }
  process.kill(up.pid, "SIGTERM");
  for (let i = 0; i < 200 && alive(up.pid); i++) await wait(100);
  if (alive(up.pid)) { console.log(`Superpower (process ${up.pid}) has not stopped after 20 s; what it says is in ${up.log}.`); return 1; }
  rmSync(runFile(inst), { force: true });
  console.log("Superpower stopped. `superpower start` (or `superpower start --background`) starts it again.");
  return 0;
}

/** One line on how Superpower runs, for `superpower status`. */
export function runningWords(inst: Install, boardAnswers: boolean, when: (ms: number) => string): string {
  const up = readRunning(inst);
  if (up) return `Running in the background since ${when(up.since)} (process ${up.pid}); stop it with \`superpower shutdown\`; what it says: ${up.log}`;
  return boardAnswers ? "Running in a terminal (Ctrl-C there stops it)." : "Not running: `superpower start` (or `superpower start --background`) starts it.";
}
