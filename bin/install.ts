#!/usr/bin/env node
// The door: one command for a new person, with Node only.
//
//   node bin/install.ts [--answers <file>] [--no-start] [--replace]      (or: bin/superpower init …)
//
// It asks the few questions (config/door.ts DoorAnswers): who they are, which engine their own Claude or Codex
// subscription runs and where it is signed in, Slack or the terminal, their second brain (a new one is made from a
// few more answers: what they are building, what matters, their goals; kept in git if they like), their first project. Or it
// reads the answers from a file. The install is built and checked whole before anything is written: while anything is
// wrong it says what and writes nothing. Then it writes the install (readable by its owner only), reads it back as
// every part will, and starts the back and the fronts (bin/start.ts). The first project is set up as the "set up
// project" card sets one up, with every engineering rule; the card changes it later.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { answers as answersReader, type Answers } from "../common/answers.ts";
import { fileURLToPath } from "node:url";
import { writeJsonSafe } from "../common/files.ts";
import { DEFAULTS, doorInstall, installFile, neededServices, services, readInstall, resetInstall, summary, type DoorAnswers } from "../config/index.ts";
import { machineTimeZone } from "../common/time.ts";
import { ABOUT_NOTE, holdsNotes, makeFreshVault, remoteProblem } from "../memory/index.ts";
import { ENGINES } from "../workers/index.ts";
import { one } from "./connect.ts";
import { blocks, doctorSteps, doctorText } from "./doctor.ts";
import { serviceFound } from "./services.ts";
import { start } from "./start.ts";

const whole = (p: string) => (p.startsWith("~/") ? join(homedir(), p.slice(2)) : p === "~" ? homedir() : resolve(p));

/** The questions, one at a time, each with the answer taken when none is given. */
async function ask(a: Answers): Promise<DoorAnswers> {
  // Answers are read as lines, kept when they come before their question (pasted or piped), and an input that
  // ends early says so (before, pasted answers were lost and an early end left without a word). The same reader
  // goes on to connect Slack, so the keys are asked for, tested and kept by connect's own steps.
  const q = async (words: string, given = ""): Promise<string> => {
    const line = await a.ask(words, given);
    if (line === null) throw new Error("the answers ended before every question had one; answer them in a terminal, or give them as a file with --answers <file>");
    return line;
  };
  try {
    console.log("Superpower: a few questions, then your team starts. Your own subscription does the work; nothing is bought.");
    const name = await q("Your name");
    const engine = await q(`Which engine your subscription runs (${Object.keys(ENGINES).join(", ")})`, "claude-code");
    const engineHome = whole(await q("Where it is signed in (its settings folder)", engine === "codex" ? "~/.codex" : "~/.claude"));
    const front = (await q("Talk to the team in slack or terminal", "terminal")) === "slack" ? "slack" : "terminal";
    const slack = front === "slack" ? {
      channel: await q("The project's Slack channel id (in Slack: press the channel's name; the id is at the bottom)"),
      member: await q("Your Slack member id (in Slack: your picture, Profile, the three dots, Copy member ID)"),
    } : undefined;
    const vault = whole(await q("Your second-brain folder (notes the team reads first; a new one is made if it is empty)", "~/second-brain"));
    const fresh = !holdsNotes(vault);
    const about = fresh ? {
      building: await q("For your second brain's first note: what you are building, in a line or two"),
      matters: await q("What matters most to you in it (what the team should never get wrong)"),
      goals: await q("Your goals for the next few months"),
    } : undefined;
    const vaultGit = fresh ? /^y/i.test(await q("Keep your second brain in git, so every change is saved (yes or no)", "yes")) : false;
    const vaultRemote = fresh && vaultGit ? await q("Your own private repository to link it to (https://… or git@…; blank for none)") : "";
    const folder = whole(await q("Your first project: the folder its code is in"));
    const id = await q("Its short name (a-z, 0-9 and -)", basename(folder).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""));
    const goal = await q("What it is for, in a line (Enter to skip)");
    const github = await q("Your GitHub account");
    // Asked, not taken silently: a cloud machine says UTC, and every time the team shows would be off.
    const zone = await q("Your time zone (every time the team shows is in it, as Area/City)", machineTimeZone(DEFAULTS.timeZone));
    return { name, timeZone: zone, engine, engineHome, front, ...(slack ? { slack } : {}), vault, ...(about ? { about } : {}), vaultGit, ...(vaultRemote ? { vaultRemote } : {}), project: { id, folder, ...(goal ? { goal } : {}) }, github };
  } catch (e) { a.close(); throw e; }
}

/** Where to change the first project's set-up, in the place the person talks to the team. */
export function setupHint(front: "slack" | "terminal" | "app", id: string, folder: string): string {
  const words = `set up project ${id} folder=${folder} branch=main`;
  if (front === "app") return `To change its branch, dev site, proof or routines, write "${words}" (with what you want changed) to your team in the Superpower window, then press Write it on the card it answers with.`;
  return front === "slack"
    ? `To change its branch, dev site, proof or routines, write "${words}" (with what you want changed) in the project's Slack channel, then press Write it on the card the team answers with.`
    : `To change its branch, dev site, proof or routines, type "${words}" (with what you want changed) in this terminal while Superpower runs, then type "press <the card's name> 1" to write it (the team shows the card's name, like s.${id}-1).`;
}

/**
 * The answers made into the install and written, then the second brain made: the one way an install is written
 * from answers, used by `superpower init` (its questions) and by onboarding (bin/onboard.ts, its defaults). While
 * anything is wrong nothing is written, and the problems say what.
 */
export function writeAnswers(answers: DoorAnswers, replace: boolean): { ok: false; problems: string[] } | { ok: true; file: string; back: ReturnType<typeof readInstall>; vault: ReturnType<typeof makeFreshVault> } {
  /** A vault that already holds notes keeps its layout: every folder at its top is searched. */
  if (answers.vault && holdsNotes(answers.vault) && !answers.vaultSearch) {
    answers.vaultSearch = readdirSync(answers.vault).filter((n) => !n.startsWith(".") && statSync(join(answers.vault, n)).isDirectory());
    if (!answers.vaultSearch.length) answers.vaultSearch = ["."];
  }
  const r = doorInstall(answers);
  const remote = answers.vaultRemote ? remoteProblem(answers.vaultRemote) : null;
  const problems = [...(ENGINES[answers.engine] ? [] : [`engine: "${answers.engine}" is not one Superpower runs yet; there are ${Object.keys(ENGINES).join(", ")}`]), ...(remote ? [`second brain: ${remote}`] : []), ...r.problems];
  if (problems.length) return { ok: false, problems };
  const file = installFile();
  if (existsSync(file) && !replace) return { ok: false, problems: [`Nothing written: there is already an install at ${file} (add --replace to write over it).`] };
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeJsonSafe(file, r.raw);
  resetInstall();
  const back = readInstall();
  const vault = makeFreshVault(answers.vault, { name: answers.name, ...answers.about }, { git: answers.vaultGit, ...(answers.vaultRemote ? { remote: answers.vaultRemote } : {}), timeZone: back.install.timeZone });
  return { ok: true, file, back, vault };
}

export async function door(args: string[]): Promise<number> {
  const at = args.indexOf("--answers");
  /** One reader for the questions and for connecting Slack after them (with --answers, only Slack's keys are read). */
  const reader = answersReader({ echo: true });
  try { return await doorWith(args, at, reader); } finally { reader.close(); }
}

async function doorWith(args: string[], at: number, reader: Answers): Promise<number> {
  let answers: DoorAnswers;
  try { answers = at < 0 ? await ask(reader) : JSON.parse(readFileSync(args[at + 1] ?? "", "utf8")) as DoorAnswers; } catch (e) { console.log(`Could not read the answers: ${(e as Error).message}`); return 1; }

  const w = writeAnswers(answers, args.includes("--replace"));
  if (!w.ok) { console.log(w.problems.length === 1 && w.problems[0]!.startsWith("Nothing written") ? w.problems[0] : `Nothing written. ${w.problems.length} thing${w.problems.length === 1 ? "" : "s"} to fix:\n${w.problems.map((p) => `  - ${p}`).join("\n")}`); return 1; }
  const { file, back, vault } = w;
  console.log(vault.made
    ? `Made your second brain at ${answers.vault}: ${vault.files.length} files (its folders, index.md and ${ABOUT_NOTE}, your first note), ${vault.git}.`
    : `Your second brain at ${answers.vault} is left as it is (${vault.why}); its folders searched: ${back.install.memory.search.join(", ") || "none"}.`);
  console.log(`Wrote ${file}, and read it back as every part will:\n${summary(back.install)}`);
  console.log(`Your first project "${answers.project.id}" is set up with every engineering rule (deploying, going live and deleting ask you first; spending is off). ${setupHint(answers.front, answers.project.id, answers.project.folder)}`);
  /** Then the services it needs that are not connected yet. Slack first, at once, by connect's own steps
   *  (its keys asked for without showing them, tested, kept in the secrets file): init no longer asks where a keys file
   *  is. The others are offered at once on a terminal, and named otherwise. */
  const all = services();
  const notYet = async (name: string) => (await serviceFound(all[name]!, back.install)).state !== "connected";
  if (answers.front === "slack" && all.slack && await notYet("slack")) {
    console.log("\nNow Slack's two keys, so the team can talk to you there:");
    await one(all.slack, back.install, reader);
  }
  const left: string[] = [];
  for (const name of neededServices(back.install, all)) if (await notYet(name)) left.push(name);
  if (left.length) {
    console.log(`Your install needs ${left.length === 1 ? "one outside service" : `${left.length} outside services`} not connected yet: ${left.map((n) => all[n]!.title).join(", ")} (SERVICES.md says what each is for).`);
    const now = process.stdin.isTTY && at < 0 ? /^y/i.test(await reader.ask("Connect them now, one at a time (yes or no)", "yes") ?? "no") : false;
    if (now) for (const name of left) { console.log(""); await one(all[name]!, back.install, reader); }
    else console.log(`Connect them with: ${left.map((n) => `bin/superpower connect ${n}`).join(", then ")}`);
  }
  /** Then every step is checked, and the team starts only when all of them are right. */
  const steps = await doctorSteps();
  console.log(doctorText(steps));
  if (steps.some(blocks)) { console.log("Not started yet. Your answers are saved: fix the above, run bin/superpower doctor until it is all ok, then bin/superpower start."); return 1; }
  reader.close();   // the team's own front reads this input from here on (the terminal front)
  return args.includes("--no-start") ? 0 : start();
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) door(process.argv.slice(2)).then((code) => { process.exitCode = code; });
