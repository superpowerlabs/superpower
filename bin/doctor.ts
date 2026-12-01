// `superpower doctor`: checks each step of setting Superpower up (docs/setup.md), in order, and for each one
// that is wrong prints the one thing to do about it.
//
//   bin/superpower doctor
//
// The steps: Node is new enough; the install file reads; the subscription's program is there and signed in; the Slack
// keys file holds both keys, Slack takes each one, the bot has every permission the Slack front uses and is in each of
// the projects' channels; every other service a project lists is connected and its key still works (the same
// tests `superpower connect` makes, bin/services.ts); each project's folder is there and is a git folder; the second brain's folder is there and
// can be written; the front's port is free (or it is Superpower itself using it). A step that needs an earlier one is
// skipped while that one is wrong. Nothing is changed and nothing is posted. No key is ever printed: every line goes
// through the secret hider (common/secrets.ts), and of Slack's answers only the refusal's name is shown.
import { accessSync, constants, existsSync, readFileSync, statSync } from "node:fs";
import { createConnection, createServer } from "node:net";
import { hideSecrets } from "../common/secrets.ts";
import { installFile, InstallError, neededServices, readInstall, services } from "../config/index.ts";
import type { Install } from "../core/index.ts";
import { readSlackKeys, slackCall, slackKeysProblem } from "../fronts/index.ts";
import { run, serviceFound, signInFound, slackAppFound, slackBotFound } from "./services.ts";
import { frontsOf } from "./start.ts";

/** One step: right or not, what was found, the one fix; a skipped step waits on an earlier one; a warning is said but
 *  does not stop the start. */
export interface Step { name: string; ok: boolean; said: string; fix?: string; skipped?: boolean; warn?: boolean }

const SETUP = "docs/setup.md";

/** The Node version package.json asks for ("engines"), and whether this one is at least that. */
export function nodeStep(version: string): Step {
  const want = String((JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { engines?: { node?: string } }).engines?.node ?? ">=22.18").replace(/^>=\s*/, "");
  const parts = (v: string) => v.replace(/^v/, "").split(".").map((n) => Number.parseInt(n, 10) || 0);
  const [a, b] = [parts(version), parts(want)];
  let newer = true;
  for (let i = 0; i < 3; i++) { if ((a[i] ?? 0) !== (b[i] ?? 0)) { newer = (a[i] ?? 0) > (b[i] ?? 0); break; } }
  return newer
    ? { name: "Node", ok: true, said: `Node ${version} (needs ${want} or newer)` }
    : { name: "Node", ok: false, said: `Node ${version} is too old; Superpower needs ${want} or newer`, fix: `install Node ${want.split(".")[0]} or newer from https://nodejs.org (or: nvm install 22), then run superpower doctor again` };
}

async function engineSteps(inst: Install): Promise<Step[]> {
  const account = inst.accounts[0];
  if (!account) return [{ name: "subscription", ok: false, said: "the install names no subscription (accounts)", fix: "run superpower init --replace and answer which engine your subscription runs" }];
  return [{ name: "subscription", ...await signInFound(account) }].map(({ name, ok, said, fix }) => ({ name, ok, said, ...(fix && !ok ? { fix } : {}) }));
}

async function slackSteps(inst: Install): Promise<Step[]> {
  const out: Step[] = [];
  const file = inst.front.slackKeysFile, api = inst.front.slackApi;
  const keysProblem = slackKeysProblem(file);
  if (keysProblem) {
    out.push({ name: "Slack keys file", ok: false, said: keysProblem, fix: `run superpower connect slack: it asks for both keys, tests them and keeps them in ${file}, readable by you only (${SETUP} step 4 shows where each one is)` });
    return [...out, ...["Slack bot", "Slack app", "Slack channel"].map((name) => ({ name, ok: false, skipped: true, said: "skipped until the keys file is right" }))];
  }
  out.push({ name: "Slack keys file", ok: true, said: `${file} holds both keys and only you can read it` });
  const keys = readSlackKeys(file);

  // the bot key, then the app key (bin/services.ts: the same tests connect makes before it keeps them)
  const bot = await slackBotFound(api, keys.bot, file);
  out.push({ name: "Slack bot", ok: bot.ok, said: bot.said, ...(bot.fix ? { fix: bot.fix } : {}) });
  const botOk = bot.ok, botName = bot.bot ?? "";
  const app = await slackAppFound(api, keys.app, file);
  out.push({ name: "Slack app", ok: app.ok, said: app.said, ...(app.fix ? { fix: app.fix } : {}) });

  // the bot is in each place the projects talk in
  const places = [...new Set(Object.values(inst.projects).flatMap((p) => [...p.places, ...(p.alerts ? [p.alerts] : [])]).filter((pl) => pl.front === "slack").map((pl) => pl.channel))];
  if (!botOk) out.push({ name: "Slack channel", ok: false, skipped: true, said: "skipped until the bot key is right" });
  else for (const channel of places) {
    const { answer } = await slackCall(api, keys.bot, "conversations.info", { channel }).catch((e: Error) => ({ answer: { ok: false, error: e.message } as Record<string, any> }));
    const name = answer.channel?.name ? `#${String(answer.channel.name)}` : channel;
    if (answer.ok && answer.channel?.is_member === true) out.push({ name: "Slack channel", ok: true, said: `the bot is in ${name}` });
    else if (answer.ok) out.push({ name: "Slack channel", ok: false, said: `the bot is not in ${name}, so it hears nothing there`, fix: `in Slack, open ${name} and write: /invite @${botName || "your app's name"}` });
    else out.push({ name: "Slack channel", ok: false, said: `Slack cannot find the channel ${channel} (${String(answer.error ?? "refused")}): the id is wrong, or it is a private channel the bot is not in`, fix: `in Slack, open the channel, press its name at the top, copy the Channel ID at the bottom, and run superpower init --replace with it; for a private channel, /invite the bot first` });
  }
  return out;
}

/** Every other service the projects list (config/services/), tested from what `superpower connect` kept. */
async function serviceSteps(inst: Install): Promise<Step[]> {
  const all = services();
  const out: Step[] = [];
  for (const name of neededServices(inst, all)) {
    const s = all[name];
    if (!s || s.kind !== "key") continue;
    const f = await serviceFound(s, inst);
    out.push({ name: s.title, ok: f.ok, said: f.state === "missing" ? `not connected (${f.said})` : f.said, ...(f.ok ? {} : { fix: f.state === "missing" ? `superpower connect ${s.name}` : f.fix ?? `superpower connect ${s.name}` }) });
  }
  return out;
}

function folderSteps(inst: Install): Promise<Step[]> {
  const steps: Promise<Step>[] = [];
  for (const [id, p] of Object.entries(inst.projects)) for (const [kind, folder] of Object.entries(p.folders)) {
    const name = `project ${id} (${kind})`;
    if (!existsSync(folder) || !statSync(folder).isDirectory()) { steps.push(Promise.resolve({ name, ok: false, said: `the folder ${folder} is not there`, fix: p.repo ? `git clone ${p.repo} ${folder}` : `mkdir -p ${folder} && git -C ${folder} init` })); continue; }
    steps.push(run("git", ["-C", folder, "rev-parse", "--is-inside-work-tree"], {}).then((r) =>
      r.code === "missing" ? { name, ok: false, said: "git is not installed", fix: "install git (https://git-scm.com), then run superpower doctor again" }
        : r.code === 0 && r.printed.trim() === "true" ? { name, ok: true, said: `${folder} is a git folder` }
          : { name, ok: false, said: `${folder} is not a git folder, so the team cannot keep its changes apart`, fix: `git -C ${folder} init (or clone the project there)` }));
  }
  return Promise.all(steps);
}

function vaultStep(inst: Install): Step {
  const v = inst.memory.vault;
  if (!existsSync(v) || !statSync(v).isDirectory()) return { name: "second brain", ok: false, said: `the second-brain folder ${v} is not there`, fix: `mkdir -p ${v} (or run superpower init --replace, which makes it)` };
  try { accessSync(v, constants.R_OK | constants.W_OK); } catch { return { name: "second brain", ok: false, said: `${v} is there but you cannot read and write it`, fix: `chmod u+rw ${v}` }; }
  return { name: "second brain", ok: true, said: `the second-brain folder ${v} is there` };
}

const answers = (socket: string) => new Promise<boolean>((resolve) => {
  if (!existsSync(socket)) return resolve(false);
  const c = createConnection(socket);
  c.once("connect", () => { c.end(); resolve(true); });
  c.once("error", () => resolve(false));
});

async function portStep(inst: Install): Promise<Step> {
  const port = inst.front.port;
  const free = await new Promise<boolean>((resolve) => {
    const s = createServer();
    s.once("error", () => resolve(false));
    s.listen(port, "127.0.0.1", () => s.close(() => resolve(true)));
  });
  if (free) return { name: "port", ok: true, said: `port ${port} is free for the services page` };
  if (await answers(inst.board.socket)) return { name: "port", ok: true, said: `port ${port} is in use by Superpower itself, which is running` };
  /** Nothing listens on it yet (the web page comes later), so this does not stop a start. */
  return { name: "port", ok: false, warn: true, said: `port ${port} is used by another program; the services page (http://127.0.0.1:${port}/) needs it`, fix: `set front.port to a free port in ${installFile()}, or stop that program (see it with: lsof -i :${port})` };
}

/** Every step, in the order docs/setup.md takes them. */
export async function doctorSteps(version = process.versions.node): Promise<Step[]> {
  const steps: Step[] = [nodeStep(version)];
  let inst: Install;
  try {
    const r = readInstall();
    inst = r.install;
    steps.push({ name: "install", ok: true, said: `the install reads, from ${r.source === "install file" ? r.file : "the earlier task runner's and chat front's settings (no install file yet)"}` });
  } catch (e) {
    steps.push({ name: "install", ok: false, said: e instanceof InstallError ? e.message : `the install could not be read: ${(e as Error).message}`, fix: existsSync(installFile()) ? `fix what is listed in ${installFile()}, or run superpower init --replace` : "run superpower init" });
    return steps;
  }
  steps.push(...await engineSteps(inst));
  if (frontsOf(inst).includes("slack")) steps.push(...await slackSteps(inst));
  steps.push(...await serviceSteps(inst), ...await folderSteps(inst), vaultStep(inst), await portStep(inst));
  return steps;
}

/** Whether a step stops the team from starting. */
export const blocks = (s: Step): boolean => !s.ok && !s.skipped && !s.warn;

/** The steps as a person reads them, every key hidden. */
export function doctorText(steps: Step[]): string {
  const lines = ["Superpower doctor: checking each step of the set-up."];
  for (const s of steps) {
    lines.push(`  ${s.ok ? "ok  " : s.skipped ? "--  " : s.warn ? "note" : "FIX "}  ${s.name}: ${s.said}`);
    if (!s.ok && s.fix) lines.push(`        what to do: ${s.fix}`);
  }
  const wrong = steps.filter(blocks).length;
  lines.push(wrong ? `${wrong} thing${wrong === 1 ? "" : "s"} to fix. Do the first one, then run superpower doctor again.` : "Everything is ready. Start the team with: bin/superpower start");
  if (steps.some((s) => s.name.startsWith("Slack") && s.ok)) lines.push(`(What doctor cannot see from here: the app's events and buttons. If the bot never answers in its channel, check Event Subscriptions and Interactivity in ${SETUP} step 3.)`);
  return hideSecrets(lines.join("\n"));
}

export async function doctor(): Promise<number> {
  const steps = await doctorSteps();
  console.log(doctorText(steps));
  return steps.some(blocks) ? 1 : 0;
}
