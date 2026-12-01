// `superpower connect`: every outside service set up from one place (config/services/, one file each).
//
//   bin/superpower connect                 each service: connected, missing or broken (what is kept, tested)
//   bin/superpower connect <service>       one service: what it is for, the page where its key is made (opened in
//                                          the browser when there is one) and what to tick, the key asked for without
//                                          showing it, one read-only test, and only then kept
//   bin/superpower connect --needed        each service this install needs that is not connected yet, in turn
//   bin/superpower connect <service> --project <name>
// the project lists the service in the install file (so the install
//                                          needs it), then the service is connected as above unless it already is
//
// Keys are kept in ONE file, secrets.env next to the install file (Slack's where the Slack front reads them, which a
// new install points at that same file), written whole and readable by its owner only (common/files.ts). A key whose
// test fails is never kept. Running it again replaces the key. No key is ever printed: every line goes through the
// secret hider (common/secrets.ts) with the typed and kept values added to what it hides.
import { spawn } from "node:child_process";
import { answers, type Answers } from "../common/answers.ts";
import { hideSecrets } from "../common/secrets.ts";
import { install, installFile, neededServices, services, writeProject, type Service } from "../config/index.ts";
import type { Install } from "../core/index.ts";
import { run, serviceFound, signInFound, testAndKeep } from "./services.ts";
/** onboarding imports it from here; its one home is bin/services.ts */
export { keepKeys } from "./services.ts";

/** Every value the hider must hide, besides the shapes it knows. */
const known: string[] = [];
const say = (text: string) => console.log(hideSecrets(text, { env: Object.fromEntries(known.map((v, i) => [`SECRET_${i}`, v])) }));


/** The page opened in the person's browser, when this is a person at a screen (never in a check or over ssh alone). */
function openPage(url: string): boolean {
  if (!process.stdin.isTTY || !process.stdout.isTTY || process.env.SUPERPOWER_NO_OPEN) return false;
  const opener = process.platform === "darwin" ? "open" : process.env.DISPLAY || process.env.WAYLAND_DISPLAY ? "xdg-open" : null;
  if (!opener) return false;
  try { spawn(opener, [url], { stdio: "ignore", detached: true }).on("error", () => {}).unref(); return true; } catch { return false; }
}

const installOrNull = (): Install | null => { try { return install(); } catch { return null; } };
const STATE_WORDS = { connected: "connected", missing: "missing  ", broken: "broken   " } as const;
/** The services no project needs are grouped apart and dim on a terminal: none of them is "missing". */
const dim = (t: string) => (process.stdout.isTTY && !process.env.NO_COLOR ? `\x1b[2m${t}\x1b[0m` : t);

/** The list: the services this install needs, each connected, missing or broken; then the ones no project needs. */
async function list(inst: Install | null, all: Record<string, Service>): Promise<number> {
  const needed = inst ? neededServices(inst, all) : [];
  say(inst ? "Outside services your install needs (SERVICES.md says what each one is for and where its key is made):" : "There is no install yet (run superpower init), so no service is needed yet.");
  let wrong = 0;
  for (const name of needed) {
    const s = all[name]!;
    const f = await serviceFound(s, inst);
    if (f.state !== "connected") wrong += 1;
    say(`  ${STATE_WORDS[f.state]}  ${s.title}: ${f.said}`);
    if (f.state !== "connected") say(`             what to do: ${f.state === "missing" && s.kind !== "sign-in" ? `superpower connect ${name}` : f.fix ?? `superpower connect ${name}`}`);
  }
  const others = Object.keys(all).filter((n) => !needed.includes(n));
  if (others.length) {
    const found = await Promise.all(others.map(async (n) => [n, await serviceFound(all[n]!, inst)] as const));
    const unset = found.filter(([, f]) => f.state === "missing").map(([n]) => all[n]!.title);
    say(dim(`Not needed by your projects${inst ? " (a project lists one with: superpower connect <service> --project <name>)" : ""}:`));
    if (unset.length) say(dim(`  not set up: ${unset.join(", ")}`));
    for (const [n, f] of found.filter(([, x]) => x.state !== "missing")) {
      say(dim(`  ${STATE_WORDS[f.state]}  ${all[n]!.title}: ${f.said}`));
      if (f.state === "broken") say(dim(`             what to do: ${f.fix ?? `superpower connect ${n}`}`));
    }
  }
  say(wrong ? `${wrong} needed service${wrong === 1 ? " is" : "s are"} not connected yet.` : needed.length ? "Every service your install needs is connected." : "");
  return wrong ? 1 : 0;
}

/** The project lists the service, written into the install file (checked whole first, config/write.ts). */
function addToProject(name: string, wanted: string, inst: Install | null): boolean {
  if (!inst) { say("There is no install yet: run superpower init first."); return false; }
  const hit = Object.entries(inst.projects).find(([id, p]) => id.toLowerCase() === wanted.toLowerCase() || p.name.toLowerCase() === wanted.toLowerCase());
  if (!hit) { say(`There is no project "${wanted}". There are: ${Object.keys(inst.projects).join(", ")}.`); return false; }
  const [id, p] = hit;
  const have = p.services ?? [];
  if (have.includes(name)) { say(`Project ${id} already lists ${name}.`); return true; }
  try { writeProject(id, { services: [...have, name] }); } catch (e) { say(`Not added: ${(e as Error).message}`); return false; }
  say(`Project ${id} now lists ${name} (written in ${installFile()}), so your install needs it.`);
  return true;
}

/** One service, walked through. 0 when it ends connected. */
export async function one(s: Service, inst: Install | null, a: Answers): Promise<number> {
  say(`${s.title}: ${s.for}`);
  if (s.kind === "sign-in") return signIn(s, inst);
  const opened = openPage(s.page);
  say(`Make the key here${opened ? " (opened in your browser)" : ""}: ${s.page}`);
  say(`What to tick: ${s.tick}`);
  const values: Record<string, string> = {};

  /** A program already signed in may hand the key over (`gh auth token`). */
  if (s.fromProgram && s.keys.length === 1) {
    const r = await run(s.fromProgram[0]!, s.fromProgram.slice(1), {}, 10_000);
    const v = r.code === 0 ? r.printed.trim().split("\n").at(-1)?.trim() ?? "" : "";
    if (v) {
      known.push(v);
      const take = await a.ask(`${s.fromProgram[0]} is signed in on this machine: use its key (yes or no)`, "yes");
      if (take === null) return ended();
      if (/^y/i.test(take)) values[s.keys[0]!.name] = v;
    }
  }
  for (const k of s.keys) {
    if (values[k.name]) continue;
    const v = await a.secret(`Paste ${k.ask}`);
    if (v === null) return ended();
    if (!v) { say(`Nothing kept: no ${k.name} was given.`); return 1; }
    known.push(v);
    values[k.name] = v;
  }

  say("Testing it with one read-only call…");
  const r = await testAndKeep(s, values, inst);
  if (!r.kept) {
    say(`Not kept: ${r.said.replace(/^not kept: /, "")}.`);
    if (r.fix) say(`  what to do: ${r.fix}`);
    return 1;
  }
  say(`${r.said}.`);
  say(`${r.replaced ? "Replaced" : "Kept"} ${s.keys.map((k) => k.name).join(" and ")} in ${r.file} (readable by you only).`);
  return 0;
}

/** A sign-in: the engine's own login, run for the person, then asked again. */
async function signIn(s: Service, inst: Install | null): Promise<number> {
  const account = inst?.accounts.find((x) => x.engine === s.engine);
  if (!account) { say(inst ? `Your install runs another engine; to use ${s.title}, run superpower init --replace and pick ${s.engine}.` : "There is no install yet: run superpower init first; it asks which engine your subscription runs."); return 1; }
  const before = await signInFound(account);
  if (before.ok) { say(`Already connected: ${before.said}.`); return 0; }
  if (!before.login) { say(`Not connected: ${before.said}.`); if (before.fix) say(`  what to do: ${before.fix}`); return 1; }
  say(`Signing in with ${s.title}'s own sign-in (${s.tick}) …`);
  await new Promise<void>((resolve) => {
    const child = spawn(before.login!.command, before.login!.args, { env: { ...process.env, ...before.login!.env }, stdio: "inherit" });
    child.on("error", () => resolve()); child.on("close", () => resolve());
  });
  const after = await signInFound(account);
  say(after.ok ? `Connected: ${after.said}.` : `Not connected yet: ${after.said}.${after.fix ? `\n  what to do: ${after.fix}` : ""}`);
  return after.ok ? 0 : 1;
}

function ended(): number { say("\nNothing kept: the answers ended before the key was given."); return 1; }

export async function connect(args: string[]): Promise<number> {
  const all = services();
  const inst = installOrNull();
  const at = args.indexOf("--project");
  const project = at >= 0 ? args[at + 1] : undefined;
  if (at >= 0 && !project) { say("Name the project after --project: superpower connect <service> --project <name>."); return 1; }
  const [what] = args.filter((x, i) => at < 0 || (i !== at && i !== at + 1));
  if (!what) return project ? (say("Name the service too: superpower connect <service> --project <name>."), 1) : list(inst, all);
  const a = answers();
  try {
    if (what === "--needed") {
      if (!inst) { say("There is no install yet: run superpower init first."); return 1; }
      let wrong = 0;
      for (const name of neededServices(inst, all)) {
        const s = all[name]!;
        if ((await serviceFound(s, inst)).state === "connected") { say(`${s.title}: already connected.`); continue; }
        say("");
        if (await one(s, inst, a)) wrong += 1;
      }
      return wrong ? 1 : 0;
    }
    const s = all[what];
    if (!s) { say(`There is no service "${what}". There are: ${Object.keys(all).join(", ")} (one file each in config/services/).`); return 1; }
    if (project) {
      if (!addToProject(what, project, inst)) return 1;
      const now = installOrNull();
      if ((await serviceFound(s, now)).state === "connected") { say(`${s.title}: already connected.`); return 0; }
      return await one(s, now, a);
    }
    return await one(s, inst, a);
  } finally { a.close(); }
}
