// `superpower start`: the back and the fronts as one, from the install.
//
//   node bin/superpower start
//
// First what a start needs is checked, and nothing starts while any of it is missing: the subscription's engine is
// one Superpower runs, and a Slack front's keys file holds both keys (shown, when it does not, with every key hidden).
// Then the back (bin/back.ts), and once it says it is ready, the fronts (bin/fronts.ts) on this terminal. Stopping
// (Ctrl-C, or the terminal's input ending) stops both, the fronts first.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { delimiter, join } from "node:path";
import { clockTime } from "../common/time.ts";
import { lineSocket } from "../common/socket.ts";
import { install } from "../config/index.ts";
import type { Install } from "../core/index.ts";
import { readDevice, slackKeysProblem } from "../fronts/index.ts";
import { ENGINES, SIGN_IN } from "../workers/index.ts";
import { readRunning, runFile, startBackground } from "./running.ts";
import { holdAtStart } from "./signed-out-hold.ts";

/** The fronts the install's projects talk in. */
export const frontsOf = (inst: Pick<Install, "projects">): string[] => [...new Set(Object.values(inst.projects).flatMap((p) => p.places.map((pl) => pl.front)))];

/** What would stop a start, in plain words; empty when nothing would. */
export function startProblems(inst: Install): string[] {
  const out: string[] = [];
  const account = inst.accounts[0];
  if (!account) out.push("there is no subscription in the install (accounts): the team has nothing to work with");
  else if (!ENGINES[account.engine]) out.push(`the subscription's engine "${account.engine}" is not one Superpower runs yet; there are ${Object.keys(ENGINES).join(", ")}`);
  else {
    // the engine's program and its sign-in folder, checked here, not on the first task (it ended "spawn claude ENOENT")
    // from the engine's own list (workers SIGN_IN), the one superpower doctor uses
    const setup = SIGN_IN[account.engine];
    const program = account.command?.[0] ?? setup?.program;
    if (program && !onPath(program)) out.push(`the engine's program "${program}" is not on this machine${setup ? `: ${setup.install}, then sign in: ${setup.signIn(account.home, setup.program)}` : ""}; then start again`);
    else if (account.home && !existsSync(account.home)) out.push(`the subscription is not signed in here: there is no ${account.home}${setup ? `; sign in: ${setup.signIn(account.home, setup.program)}` : ""} (or run \`superpower init --replace\` and give the folder it is signed in at)`);
  }
  /** Discord and Telegram go only through the relay, with this computer's device */
  for (const app of ["discord", "telegram"] as const) {
    if (!frontsOf(inst).includes(app)) continue;
    const file = inst.front.relayDevice ?? inst.front.slackRelayDevice;
    if (!file) out.push(`${app === "discord" ? "Discord" : "Telegram"}: this computer is not paired with Superpower's relay yet; run superpower ${app} add`);
    else { try { readDevice(file); } catch (e) { out.push(`${app === "discord" ? "Discord" : "Telegram"}: ${(e as Error).message}`); } }
  }
  if (frontsOf(inst).includes("slack")) {
    if (inst.front.slackRelayDevice) { try { readDevice(inst.front.slackRelayDevice); } catch (e) { out.push(`Slack: ${(e as Error).message}`); } }
    else { const p = slackKeysProblem(inst.front.slackKeysFile); if (p) out.push(`Slack: ${p}`); }
  }
  return out;
}

/** Whether a program can be run: a path that is there, or a name found on PATH. */
function onPath(name: string): boolean {
  if (name.includes("/")) return existsSync(name);
  return (process.env.PATH ?? "").split(delimiter).some((d) => d && existsSync(join(d, name)));
}

const program = (f: string) => new URL(`./${f}`, import.meta.url).pathname;
const stopped = (c: ChildProcess) => new Promise<void>((r) => { if (c.exitCode !== null || c.signalCode !== null) return r(); c.on("exit", () => r()); c.kill("SIGTERM"); });

/**
 * `superpower start [--background]`. With --background it runs with no terminal (bin/running.ts). While the team
 * already runs, a start in a terminal talks to it: only the terminal front starts, and Ctrl-C closes only it.
 * `--in-background` is the background run itself: everything but the terminal front, its words going to the log.
 */
export async function start(args: string[] = []): Promise<number> {
  let inst: Install;
  try { inst = install(); } catch (e) { console.log((e as Error).message); return 1; }
  const problems = startProblems(inst);
  if (problems.length) { console.log(`Not started:\n${problems.map((p) => `  - ${p}`).join("\n")}`); return 1; }
  /** signed out: held, not refused, so the chat side can still tell the person */
  if (!args.includes("--background")) { const held = await holdAtStart(inst); if (held) console.log(held); }
  const when = (ms: number) => clockTime(ms, inst.timeZone);
  if (args.includes("--background")) return startBackground(inst, program("superpower"), when);
  const inBackground = args.includes("--in-background");
  const answers = await lineSocket(inst.board.socket, { name: "board", timeoutMs: 2_000, retryMs: 0 }).call("ping").then(() => true, () => false);
  if (answers && !inBackground) {
    const up = readRunning(inst);
    if (!frontsOf(inst).includes("terminal")) { console.log(`Superpower already runs${up ? ` in the background (since ${when(up.since)})` : ""}; talk to it in Slack. \`superpower status\` says how it is doing.`); return 0; }
    console.log(`Superpower already runs${up ? ` in the background (since ${when(up.since)})` : " in another terminal"}: this terminal talks to it. Ctrl-C closes only this terminal; the team keeps working.`);
    const here = spawn(process.execPath, [program("fronts.ts"), "terminal"], { stdio: ["inherit", "inherit", "inherit"] });
    return new Promise((resolve) => {
      for (const sig of ["SIGTERM", "SIGINT"] as const) process.on(sig, () => { here.kill("SIGTERM"); });
      here.on("exit", (code) => resolve(code ?? 0));
    });
  }
  if (answers) { console.log("Not started: Superpower is already running."); return 1; }

  const back = spawn(process.execPath, [program("back.ts")], { stdio: ["ignore", "pipe", "pipe"] });
  const ready = await new Promise<boolean>((resolve) => {
    let said = "";
    const hear = (c: Buffer) => { process.stdout.write(c); said += c.toString(); if (/back ready/.test(said)) resolve(true); };
    back.stdout!.on("data", hear);
    back.stderr!.on("data", hear);
    back.on("exit", () => resolve(false));
  });
  if (!ready) { console.log("Not started: the back stopped before it was ready (above is what it said)"); return 1; }

  const names = frontsOf(inst).filter((n) => !inBackground || n !== "terminal");
  const fronts = names.length ? spawn(process.execPath, [program("fronts.ts"), ...names], { stdio: [inBackground ? "ignore" : "inherit", "inherit", "inherit"] }) : null;
  console.log(inBackground ? `Superpower is running in the background${names.length ? `: ${names.join(" and ")}` : ""}` : `Superpower is running: ${names.join(" and ")}${names.includes("terminal") ? "; write to the team here, Ctrl-C stops it" : "; Ctrl-C stops it"}`);
  return new Promise((resolve) => {
    let stopping = false;
    const stopAll = async (code: number) => {
      if (stopping) return;
      stopping = true;
      if (fronts) await stopped(fronts);
      await stopped(back);
      if (inBackground) rmSync(runFile(inst), { force: true });
      console.log("Superpower stopped");
      resolve(code);
    };
    process.on("SIGTERM", () => void stopAll(0));
    process.on("SIGINT", () => void stopAll(0));
    fronts?.on("exit", (code) => void stopAll(code ?? 0));
    back.on("exit", () => { if (!stopping) console.log("the back stopped; stopping the fronts too"); void stopAll(1); });
  });
}
