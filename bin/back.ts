// The back process: the board and the standing workers, from the install's settings. Memory, proof and the
// learning loop join here as their steps come.
//
//   node bin/back.ts
//
// The board runs as its own program (bin/board.ts) on the install's board folder and socket, so the board's one
// writer is never this process; when a board already answers on that socket it is used as it is. Then as many
// workers as caps.agentsAtOnce take tasks from it, on the engine of the install's first account. It says
// "back ready: <n> workers on board <name>" once they stand, and stops the workers and the board it started on SIGTERM.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { lineSocket } from "../common/socket.ts";
import { install, limitsFor, readInstall, safetyPlaces, standingRulesNow, statsFolder } from "../config/index.ts";
import { countCallsIn } from "../common/counted.ts";
import { startServiceStats } from "./service-stats.ts";
import { boardClient, WORKER_PREFIX } from "../core/index.ts";
import { openVault, startNoteStep } from "../memory/index.ts";
import { engineFor, startLanding, startPool, startRoutines } from "../workers/index.ts";
import { dayOf, localHM } from "../common/time.ts";
import { rootCauseNow } from "./learn.ts";

const say = (line: string) => console.log(line);
let inst;
try { inst = install(); } catch (e) { say((e as Error).message); process.exit(1); }
const { board, workers, caps, accounts, paths, memory, timeZone } = inst;
const account = accounts[0];
if (!account) { say("no account in the install: the workers have no engine to run on (add one to accounts)"); process.exit(1); }

const wire = lineSocket(board.socket, { name: `board ${board.name}`, timeoutMs: 20_000, retryMs: 5_000 });
const answers = () => wire.call("ping").then(() => true, () => false);

/** The board program on the install's folder and socket; resolves once it says it is ready. */
function startBoard(): Promise<ChildProcess> {
  const program = new URL("./board.ts", import.meta.url).pathname;
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [program, board.name, board.folder, board.socket], { stdio: ["ignore", "pipe", "pipe"] });
    let said = "";
    const hear = (chunk: Buffer) => {
      for (const l of chunk.toString().split("\n")) if (l.trim()) say(l);
      said += chunk.toString();
      if (/ready on/.test(said)) resolve(child);
    };
    child.stdout!.on("data", hear);
    child.stderr!.on("data", hear);
    child.on("exit", (code) => reject(new Error(`the task list stopped (exit ${code}): ${said.trim()}`)));
  });
}

let boardChild: ChildProcess | undefined;
if (!(await answers())) {
  try { boardChild = await startBoard(); } catch (e) { say((e as Error).message); process.exit(1); }
}
/** The task list this team uses may go away under it: a start right after Ctrl-C finds the old one still
 *  answering and uses it, then it ends with the old team. Two missed pings in a row and this team starts its own. */
let missed = 0, restarting = false, asking = false;
const keepBoard = setInterval(() => {
  if (restarting || asking) return;
  asking = true;
  void answers().then(async (ok) => {
    asking = false;
    missed = ok ? 0 : missed + 1;
    if (missed < 2 || restarting) return;
    restarting = true;
    say(`the task list stopped answering; starting it again`);
    try { boardChild = await startBoard(); missed = 0; } catch (e) { say((e as Error).message); }
    restarting = false;
  });
}, Number(process.env.SUPERPOWER_BOARD_CHECK_MS) || 5_000);

/** The second brain: brought up to date, then read for every run; written only by the note step. */
const vault = existsSync(memory.vault) ? openVault(memory.vault, memory.search) : null;
if (!vault) say(`memory: no second brain at ${memory.vault}; runs get no vault notes and research notes are not saved`);
else { try { say(`memory: ${vault.refresh()}`); } catch (e) { say(`memory: could not bring the second brain up to date (${(e as Error).message}); read as it is`); } }
const stopNotes = vault ? startNoteStep(boardClient(board.name, wire, { log: say }), vault.folder, timeZone, say) : () => {};

const quietMs = workers.quietMinutes * 60_000;
/** A task's why names its project by name or by id. */
const projectIdOf = (p: string): string | undefined => (inst.projects[p] ? p : Object.entries(inst.projects).find(([, x]) => x.name === p)?.[0]);
const pool = startPool(board.name, wire, engineFor(account), {
  count: caps.agentsAtOnce,
  quietMs,
  runMs: workers.runHours * 3_600_000,
  restartsOnHang: workers.restartsOnHang,
  tickMs: Math.max(200, Math.min(10_000, Math.round(quietMs / 5))),
  claimMs: 30 * 60_000,
  work: paths.work,
  reviewerOf: (project) => (project && inst.projects[project]?.reviewBy === "owner" ? "owner" : "manager"),
  intoOf: (project) => projectSetup(project)?.branch ?? "main",
  codeOf: (project) => { const f = project ? inst.projects[project]?.folders : undefined; return f ? (f.code ?? Object.values(f)[0]) : undefined; },
  account,
  prefix: WORKER_PREFIX,
  ...(vault ? { vault: { search: (w: string, n: number) => vault.search(w, n), limit: memory.notesPerBrief } } : {}),
  standing: () => standingRulesNow(),
  /** Every run kept to its folders, held for the owner on risky actions, and stoppable. */
  safety: { ...safetyPlaces(inst), limits: (folder: string, project?: string) => limitsFor(inst, folder, project && projectIdOf(project)) },
}, say);
/** Each project's routines, looked at every minute (every second in a check that asks). */
/** Every outside call this process makes is counted, and the services' one stats store is read every 15 minutes. */
countCallsIn(statsFolder(inst.paths));
const serviceStats = startServiceStats(inst, () => boardClient(board.name, wire, { log: say }).tasks({ whole: true }), say, Number(process.env.SUPERPOWER_SERVICE_STATS_EVERY_MS) || 15 * 60_000);
/** Accepted work brought into each project's branch; the push to GitHub waits for the owner's press. */
const projectSetup = (p: string | undefined) => { const id = p ? projectIdOf(p) : undefined; return id ? inst.projects[id] : undefined; };
const landing = startLanding(board.name, wire, {
  projectOf: (p) => { const x = projectSetup(p); if (!x) return undefined; const f = x.folders; return { code: f.code ?? Object.values(f)[0], into: x.branch ?? "main", name: x.name ?? p! }; },
  /** The front records the owner's press as "owner", and lets nobody else press. */
  mayPush: (by) => by === "owner" || (!!by && inst.people[by]?.level === "owner"),
  work: paths.work, file: `${paths.data}/landed.json`,
}, say, Number(process.env.SUPERPOWER_LANDING_EVERY_MS) || 10_000);
const routines = startRoutines(board.name, wire, inst, `${paths.data}/routines.json`, say, Number(process.env.SUPERPOWER_ROUTINES_EVERY_MS) || 60_000, () => readInstall().install.projects);
say(`back ready: ${pool.workers.length} workers on board ${board.name}`);

/** The root cause of the day's lessons, once a day at the install's time (checked every minute). */
let rootCauseDay = "";
/** (#600) An agent added to the team ("team add …", caps.agentsAtOnce raised) starts working within the minute. */
const growing = setInterval(() => { try { pool.grow(readInstall().install.caps.agentsAtOnce); } catch { /* an install that cannot be read: keep the workers there are */ } }, Number(process.env.SUPERPOWER_TEAM_EVERY_MS) || 60_000);
const daily = setInterval(() => {
  const now = Date.now(), { h, m } = localHM(now, timeZone), [H, M] = inst.learn.rootCauseAt.split(":").map(Number);
  if (h !== H || m !== M || rootCauseDay === dayOf(now, timeZone)) return;
  rootCauseDay = dayOf(now, timeZone);
  rootCauseNow(inst, say).catch((e) => say(`root cause: ${(e as Error).message}`));
}, 60_000);

let stopping = false;
const stop = async () => {
  if (stopping) return;
  stopping = true;
  clearInterval(keepBoard);
  await pool.stop();
  stopNotes();
  clearInterval(daily);
  routines.stop();
  clearInterval(growing);
  landing.stop();
  serviceStats.stop();
  if (boardChild && boardChild.exitCode === null) { boardChild.removeAllListeners("exit"); boardChild.kill("SIGTERM"); }
  process.exit(0);
};
process.on("SIGTERM", () => void stop());
process.on("SIGINT", () => void stop());
