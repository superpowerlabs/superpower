// The start part: the one command. It wires the parts together; nothing imports a start file (proof/guards).
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { boardClient } from "../core/index.ts";
import { checkInstall, importToday, install, installFile, InstallError, readInstall, safetyPlaces, statsFile, statsFolder, summary } from "../config/index.ts";
import { countCallsIn } from "../common/counted.ts";
import { readJsonOr } from "../common/files.ts";
import { emptyStore, serviceWords } from "../core/index.ts";
import { lineSocket } from "../common/socket.ts";
import { clockTime } from "../common/time.ts";
import { resumeAll, stopAll, stopWords } from "../fronts/stop.ts";
import { runningWords, shutdown } from "./running.ts";
import { gatherHealth, healthWords } from "../fronts/health.ts";
import { release } from "./release.ts";
import { update } from "./update.ts";
import { writeJsonSafe } from "../common/files.ts";
import { connect } from "./connect.ts";
import { doctor } from "./doctor.ts";
import { door } from "./install.ts";
import { onboard } from "./onboard-serve.ts";
import { start } from "./start.ts";
import { slack } from "./slack.ts";
import { chatApp } from "./chats.ts";

const COMMANDS = ["init", "onboard", "connect", "doctor", "start", "shutdown", "status", "update", "config", "stop", "resume", "slack", "discord", "telegram"] as const;
const USAGE = `usage: superpower init [--answers <file>] [--no-start] | onboard --serve | onboard status | connect [<service> [--project <name>] | --needed] | doctor | start [--background] | shutdown | status [--services] | update [--to <version>] [--no-start] | stop | resume | config check | config import [--write] | slack add [--channel] | slack status | discord add [--channel] | discord status | telegram add | telegram status`;

export async function main(args: string[]): Promise<number> {
  const [command, sub, ...rest] = args;
  if (!COMMANDS.includes(command as (typeof COMMANDS)[number])) {
    console.log(USAGE);
    return command === undefined || command === "--help" ? 0 : 1;
  }
  /** Every outside call a command makes (connect, doctor) is counted too, once there is an install. */
  try { countCallsIn(statsFolder(install().paths)); } catch { /* no install yet: nothing to count into */ }
  if (command === "config") return configCommand(sub, rest);
  if (command === "init") return door([sub, ...rest].filter((a): a is string => a !== undefined));
  if (command === "onboard") return onboard([sub, ...rest].filter((a): a is string => a !== undefined));
  if (command === "connect") return connect([sub, ...rest].filter((a): a is string => a !== undefined));
  if (command === "doctor") return doctor();
  if (command === "slack") return slack([sub, ...rest].filter((a): a is string => a !== undefined));
  if (command === "discord" || command === "telegram") return chatApp(command, [sub, ...rest].filter((a): a is string => a !== undefined));
  if (command === "start") return start([sub, ...rest].filter((a): a is string => a !== undefined));
  if (command === "shutdown") return shutdownCommand();
  if (command === "stop" || command === "resume") return stopCommand(command);
  if (command === "update") return update([sub, ...rest].filter((a): a is string => a !== undefined));
  return sub === "--services" ? servicesCommand() : statusCommand();
}

/** `superpower status --services`: the services' one stats store, as the "services" card shows it. */
function servicesCommand(): number {
  let inst;
  try { inst = install(); } catch (e) { console.log((e as Error).message); return 1; }
  const store = readJsonOr(statsFile(inst.paths), emptyStore());
  console.log(serviceWords(store, (at) => clockTime(at, inst.timeZone)));
  return 0;
}

/** `superpower status`: the one health summary (fronts/health.ts), as the home card shows it. */
async function statusCommand(): Promise<number> {
  let inst;
  try { inst = install(); } catch (e) { console.log((e as Error).message); return 1; }
  const wire = lineSocket(inst.board.socket, { name: `board ${inst.board.name}`, timeoutMs: 3_000, retryMs: 0 });
  const board = (await wire.call("ping").then(() => true, () => false)) ? boardClient(inst.board.name, wire) : null;
  const h = await gatherHealth(board, safetyPlaces(inst), inst.caps.agentsAtOnce, release, Date.now(), statsFile(inst.paths));
  console.log(runningWords(inst, board !== null, (at) => clockTime(at, inst.timeZone)));
  console.log(healthWords(h, (at) => clockTime(at, inst.timeZone)));
  return 0;
}

/** `superpower shutdown`: the background run stopped (`superpower stop` is the emergency stop of every agent). */
async function shutdownCommand(): Promise<number> {
  let inst;
  try { inst = install(); } catch (e) { console.log((e as Error).message); return 1; }
  const answers = await lineSocket(inst.board.socket, { name: `board ${inst.board.name}`, timeoutMs: 2_000, retryMs: 0 }).call("ping").then(() => true, () => false);
  return shutdown(inst, answers);
}

/** `superpower stop`: every agent's processes gone within 5 s, their tasks on hold; `resume` lets them go. */
async function stopCommand(command: "stop" | "resume"): Promise<number> {
  let inst;
  try { inst = install(); } catch (e) { console.log((e as Error).message); return 1; }
  const wire = lineSocket(inst.board.socket, { name: `board ${inst.board.name}`, timeoutMs: 3_000, retryMs: 0 });
  const board = (await wire.call("ping").then(() => true, () => false)) ? boardClient(inst.board.name, wire) : null;
  const places = safetyPlaces(inst);
  {
    if (command === "stop") {
      const r = await stopAll(places, board, "superpower stop");
      console.log(stopWords(r.mark, (at) => clockTime(at, inst.timeZone)));
      if (!board) console.log("The task list did not answer, so the tasks were not put on hold; the stop mark still keeps every worker from starting one.");
      for (const l of r.boardSaid) console.log(`The task list said: ${l}`);
      return r.left.length ? 1 : 0;
    }
    const r = await resumeAll(places, board);
    console.log(`Resumed: agents may start again${r.released.length ? `; let go ${r.released.map((x) => `#${x}`).join(", ")}` : ""}.${board ? "" : " The task list did not answer, so stopped tasks are still on hold: let them go with \"let go #<task>\"."}`);
    for (const l of r.boardSaid) console.log(`The task list said: ${l}`);
    return 0;
  }
}

function configCommand(sub: string | undefined, rest: string[]): number {
  if (sub === "check") {
    try {
      const r = readInstall();
      console.log(`The install is good, read from ${r.source === "install file" ? `the install file ${r.file}` : `the earlier task runner's and chat front's settings (no install file at ${r.file} yet)`}:\n${summary(r.install)}`);
      return 0;
    } catch (e) {
      if (e instanceof InstallError) { console.log(e.message); return 1; }
      throw e;
    }
  }
  if (sub === "import") {
    const { install, from } = importToday();
    const r = checkInstall(install);
    console.log(`Read ${from.length} file${from.length === 1 ? "" : "s"}: ${from.join(", ") || "none"}.\n${summary(install)}`);
    if (!r.install) { console.log(`Not written: ${r.problems.length} problem${r.problems.length === 1 ? "" : "s"}:\n${r.problems.map((p) => `  - ${p}`).join("\n")}`); return 1; }
    const file = installFile();
    if (!rest.includes("--write")) { console.log(`Checked and good. Nothing written; add --write to write ${file} (readable by its owner only).`); return 0; }
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeJsonSafe(file, install);
    console.log(`Wrote ${file}. Older tools read their old files until each moves to it.`);
    return 0;
  }
  console.log(USAGE);
  return 1;
}

/** Run directly too (`node bin/superpower.ts onboard --serve`, as the desktop app starts it), not only through bin/superpower. */
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
