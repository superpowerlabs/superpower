#!/usr/bin/env node
/**
 * ═══ THE DOOR, A SECOND ENGINE AND A FRESH MACHINE ═══
 *
 * A clean copy of Superpower in a folder of its own (the files git holds, or, in a copy with no git, everything but
 * node_modules), with a home folder of its own, run with Node only: no install step, no build step. It proves:
 *   - the door (bin/install.ts) writes nothing while an answer is wrong, and says what;
 *   - with good answers it writes an install every part reads, with the first project set up with every rule;
 *   - it starts the back and the front, and one task goes end to end on the second engine (a stand-in Codex);
 *   - stopping stops both: the board no longer answers;
 *   - in the background it outlives the terminal, a terminal talks to it, and shutdown stops it;
 *   - a start missing a secret refuses, names what is missing, and never prints a secret;
 *   - a new second brain is made from the person's answers, with nothing of the owner's vault in it or the
 *     install; an ask no note matches is told "none found"; a research task reads their first note, and once approved
 *     its report is a note in their own vault, listed in its index and committed.
 * proof may not import bin/, config/ or workers/: everything goes through the programs and core's client.
 * proof/guards/faults.mjs plants the mistakes this must catch ("door: …").
 *
 *   node proof/checks/door.ts
 */
import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { boardClient } from "../../core/index.ts";
import { lineSocket } from "../../common/socket.ts";

let failed = 0;
function same(name: string, got: unknown, want: unknown): void {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed += 1;
  console.log(ok ? `ok    ${name}` : `FAIL  ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ── a clean copy, as a fresh machine would get it ──
const repo = new URL("../../", import.meta.url).pathname.replace(/\/$/, "");
const dir = mkdtempSync(join(tmpdir(), "superpower-door-"));
const copy = join(dir, "superpower"), home = join(dir, "home");
mkdirSync(home);
if (existsSync(join(repo, ".git"))) {
  const files = execFileSync("git", ["-C", repo, "ls-files", "-co", "--exclude-standard", "-z"], { encoding: "utf8" }).split("\0").filter(Boolean);
  for (const f of files) { if (!existsSync(join(repo, f))) continue; mkdirSync(dirname(join(copy, f)), { recursive: true }); copyFileSync(join(repo, f), join(copy, f)); }
} else cpSync(repo, copy, { recursive: true, filter: (src) => !/\/(node_modules|\.superpower)(\/|$)/.test(src.slice(repo.length)) });
chmodSync(join(copy, "bin", "superpower"), 0o755);

// ── a stand-in Codex: the lines `codex exec --json` prints, ending with the run's report ──
const standIn = join(dir, "stand-in-codex.mjs");
writeFileSync(standIn, `
import { writeFileSync } from "node:fs";
// \`codex login status\`, as superpower doctor asks it: signed in
if (process.argv[2] === "login" && process.argv[3] === "status") { process.stdout.write("Logged in using ChatGPT\\n"); process.exit(0); }
const prompt = process.argv.at(-1) ?? "";
const title = (prompt.match(/^Task \\S+: (.*)$/m) ?? [])[1] ?? "";
writeFileSync(${JSON.stringify(join(dir, "brief-"))} + title.replace(/\\W+/g, "-") + ".txt", prompt);
const used = [...prompt.matchAll(/^- (\\S+\\.md):/gm)].map((m) => m[1]);
const report = { kind: "done", changed: "the cart page", verified: "the cart check", left: "nothing", notesUsed: used, receipt: { checks: [{ command: "npm test", passed: 3, failed: 0 }], faults: [{ name: "empty cart", caught: true }] } };
const say = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
(await import("node:fs")).appendFileSync(${JSON.stringify(join(dir, "ran-in"))}, process.cwd() + "\\n");
say({ type: "thread.started", thread_id: "th-1" });
const ask = { kind: "ask", to: "gm", about: "the colour", known: "two colours fit", question: "Which colour for the button?", options: ["Blue", "Green, the brand colour from the style guide we all agreed on"], default: "Blue" };
const asks = process.argv.join(" ").includes("Ask me first") && !process.argv.join(" ").includes("Green");
say({ type: "item.completed", item: { id: "i1", type: "agent_message", text: "Fixed it.\\nOUTCOME " + JSON.stringify(asks ? ask : report) } });
say({ type: "turn.completed", usage: { input_tokens: 10, cached_input_tokens: 0, output_tokens: 5 } });
`);

const shop = join(home, "projects", "shop");
mkdirSync(shop, { recursive: true });
execFileSync("git", ["-C", shop, "init", "-q"]); // the customer's code, a git folder with one commit
writeFileSync(join(shop, "README.md"), "# shop\n");
execFileSync("git", ["-C", shop, "add", "README.md"]);
execFileSync("git", ["-C", shop, "-c", "user.name=Pat", "-c", "user.email=pat@example.com", "commit", "-qm", "readme"]);
mkdirSync(join(home, ".codex")); // where the subscription is signed in (a start checks it is there)
const file = join(home, ".superpower", "superpower.json");
const vault = join(home, "second-brain");
const brief = (title: string) => { try { return readFileSync(join(dir, `brief-${title.replace(/\W+/g, "-")}.txt`), "utf8"); } catch { return ""; } };
const vaultGit = (...args: string[]) => { try { return execFileSync("git", ["-C", vault, ...args], { encoding: "utf8" }).trim(); } catch { return "no git"; } };
/** Every file of the new vault, and the install, read for the owner's own vault layout and tools. */
const ownerLayout = /\b(00-persona|04-topics|06-theses|10-social-intel|08-conversations|99-meta|brain-note)\b/;
const allText = (folder: string): string => (existsSync(folder) ? execFileSync("grep", ["-rh", "--exclude-dir=.git", "", folder], { encoding: "utf8" }) : "");
const env = { ...process.env, HOME: home, SUPERPOWER_INSTALL: file, SUPERPOWER_ROOT: copy, TZ: "UTC", SUPERPOWER_BOARD_CHECK_MS: "500" }; // a person far from Pacific time
const answers = (more: Record<string, unknown>, name: string) => {
  const f = join(dir, name);
  writeFileSync(f, JSON.stringify({ name: "Pat Lee", engine: "codex", engineHome: join(home, ".codex"), engineCommand: [process.execPath, standIn], front: "terminal", vault, about: { building: "An online shoe shop for runners", matters: "Pages load fast and every size is in stock", goals: "Double the shop's sales by spring" }, vaultGit: true, project: { id: "shop", goal: "Sell more shoes", folder: shop }, github: "pat", ...more }));
  return f;
};
const run = (args: string[], e = env) => spawnSync(process.execPath, args, { cwd: copy, env: e, encoding: "utf8", timeout: 30_000 });
function started(args: string[], ready: RegExp, ms = 20_000): Promise<{ child: ChildProcess; said: () => string; ready: boolean }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd: copy, env, stdio: ["pipe", "pipe", "pipe"] });
    let said = "";
    const timer = setTimeout(() => resolve({ child, said: () => said, ready: false }), ms);
    const hear = (c: Buffer) => { said += c.toString(); if (ready.test(said)) { clearTimeout(timer); resolve({ child, said: () => said, ready: true }); } };
    child.stdout!.on("data", hear);
    child.stderr!.on("data", hear);
    child.on("exit", () => { clearTimeout(timer); resolve({ child, said: () => said, ready: false }); });
  });
}
async function until(read: () => string, ok: RegExp, ms = 15_000): Promise<boolean> {
  const end = Date.now() + ms;
  for (;;) { if (ok.test(read())) return true; if (Date.now() > end) return false; await wait(100); }
}

let door: Awaited<ReturnType<typeof started>> | undefined;
try {
  same("door: the copy holds no installed packages (Node only)", existsSync(join(copy, "node_modules")), false);

  // ── a wrong answer: nothing written ──
  const bad = run(["bin/install.ts", "--answers", answers({ project: { id: "shop", folder: join(home, "projects", "not-there") } }, "bad.json")]);
  same("door: with a wrong answer nothing is written, and it says what to fix", [bad.status, existsSync(file), /Nothing written[\s\S]*projects\.shop\.folders\.code: the folder .*not-there is not there/.test(bad.stdout)], [1, false, true]);
  const engine = run(["bin/install.ts", "--answers", answers({ engine: "grok-build" }, "engine.json")]);
  same("door: an engine Superpower does not run yet is named, with the ones it does", [engine.status, existsSync(file), /"grok-build" is not one Superpower runs yet; there are claude-code, codex/.test(engine.stdout)], [1, false, true]);

  // ── good answers: written, read back, started ──
  door = await started(["bin/install.ts", "--answers", answers({}, "good.json")], /front terminal ready/);
  same("door: after install it says where to change the project's set-up: in this terminal, and how to press the card", [/type "set up project shop folder=\S+ branch=main" \(with what you want changed\) in this terminal while Superpower runs, then type "press <the card's name> 1"/.test(door.said()), /in its place and press Write it/.test(door.said())], [true, false]);
  same("door: good answers write the install and start the back and the front", [door.ready, existsSync(file), /back ready: \d+ workers on board superpower/.test(door.said())], [true, true, true]);
  const written = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  same("door: the first project is set up as the set-up card sets one up, with every rule", [written.projects?.shop?.rules?.spend, written.projects?.shop?.rules?.deploy, written.projects?.shop?.rules?.delete, written.projects?.shop?.goal, written.accounts?.[0]?.engine], ["off", "ask-first", "ask-first", "Sell more shoes", "codex"]);
  same("door: the install takes this machine's time zone", written.timeZone, "UTC");
  same("door: the install is readable by its owner only, and every part reads it", [existsSync(file) ? statSync(file).mode & 0o77 : -1, /The install is good/.test(run(["bin/superpower", "config", "check"]).stdout)], [0, true]);
  // ── the new person's own second brain ──
  same("door: a new second brain is made: its folders, each saying what goes in it, an index and the first note", ["about", "projects", "topics", "sources", "decisions", "research"].map((f) => existsSync(join(vault, f, "README.md"))).concat(existsSync(join(vault, "index.md")), existsSync(join(vault, "about", "me.md"))), [true, true, true, true, true, true, true, true]);
  const me = existsSync(join(vault, "about", "me.md")) ? readFileSync(join(vault, "about", "me.md"), "utf8") : "";
  same("door: the first note is the person's own answers", [/# About Pat Lee/.test(me), me.includes("An online shoe shop for runners"), me.includes("every size is in stock"), me.includes("Double the shop's sales")], [true, true, true, true]);
  same("door: kept in git as asked, one first commit, nothing linked", [vaultGit("log", "--format=%s"), vaultGit("remote")], ["A new second brain: its folders, index and first note", ""]);
  same("door: nothing in the install or the new vault assumes the owner's vault (no owner folders, no owner tools)", [ownerLayout.exec(readFileSync(file, "utf8"))?.[0] ?? null, ownerLayout.exec(allText(vault))?.[0] ?? null, written.memory?.search ?? "the new vault's folders"], [null, null, "the new vault's folders"]);
  const again = run(["bin/install.ts", "--answers", answers({}, "good.json")]);
  same("door: run again, it does not write over the install", [again.status, /already an install/.test(again.stdout)], [1, true]);

  // ── one task end to end, on the second engine ──
  door.child.stdin!.write("Fix the cart page\n");
  const reviewed = await until(door.said, /#1 is done and waits for review/);
  same("door: the owner's ask goes on the board, the Codex run reports it done, and it waits for review", [/On the task list as #1: Shop: Fix the cart page/.test(door.said()), reviewed], [true, true]);
  door.child.stdin!.write("approve #1\n");
  same("door: the owner reviews a new person's work: an Accept card comes with the report", /card r\.1: [\s\S]*1\) Accept \| 2\) Send back/.test(door.said()), true);
  same("door: the owner's pass makes it done", await until(door.said, /Done: approved #1/), true);

  const sock = join(home, ".superpower", "data", "board.sock"); // a new install keeps its data next to its settings
  const c = boardClient("superpower", lineSocket(sock, { name: "board", timeoutMs: 3000, retryMs: 60_000 }));
  const ranIn = existsSync(join(dir, "ran-in")) ? readFileSync(join(dir, "ran-in"), "utf8").trim().split("\n")[0]! : "";
  /** a folder that is not a git work copy is a failed check here, not a crash (the planted fault crashed it) */
  const common = ranIn ? spawnSync("git", ["-C", ranIn, "rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" }).stdout?.trim() ?? "" : "";
  same("door: the run works in its own work copy of the project's code, not an empty folder", [ranIn !== shop, common === join(shop, ".git"), existsSync(join(ranIn, "README.md"))], [true, true, true]);
  same("door: on the board it is done, with the run's report", await c.task(1).then((t) => [t.status, t.report?.changed], () => ["unreachable", ""]), ["done", "the cart page"]);
  /** a new person's install has no manager: the run is told the owner answers and reviews, by card */
  const told = brief("Shop: Fix the cart page");
  same("door: the run's brief says the owner answers its questions by card and reviews its work, never a manager", [/the owner answers it by pressing one of your choices on a card/.test(told), /the owner's review, an Accept card/.test(told), /manager/i.test(told)], [true, true, false]);
  same("door: an ask no note matches is told \"none found\" and still goes through", [/Second-brain notes that match the ask: none found\./.test(brief("Shop: Fix the cart page")), await c.task(1).then((t) => t.report?.notesUsed, () => null)], [true, []]);

  // ── a research task on the new vault: reads the first note, then its report becomes a note there ──
  door.child.stdin!.write("Research what makes runners trust a shoe shop\n");
  same("door: the research waits for review", await until(door.said, /#2 is done and waits for review/), true);
  same("door: it was handed the person's first note, and lists it as used", [/- about\/me\.md: About Pat Lee/.test(brief("Shop: Research what makes runners trust a shoe shop")), await c.task(2).then((t) => t.report?.notesUsed, () => null)], [true, ["about/me.md"]]);
  door.child.stdin!.write("approve #2\n");
  const noted = await until(() => vaultGit("log", "-1", "--format=%s"), /Research note for #2/);
  const notes = existsSync(join(vault, "research")) ? readdirSync(join(vault, "research")).filter((n) => n !== "README.md") : [];
  const index = existsSync(join(vault, "index.md")) ? readFileSync(join(vault, "index.md"), "utf8") : "";
  const kept = notes[0] ? readFileSync(join(vault, "research", notes[0]), "utf8") : "";
  same("door: once approved, the report is a note in the person's own vault, built on their note, listed in its index and committed", [noted, notes.length, /## Vault notes used\n\n- \[\[me\]\] \(about\/me\.md\)/.test(kept), notes[0] ? index.includes(`[[${notes[0].replace(/\.md$/, "")}]]`) : false, vaultGit("status", "--porcelain")], [true, 1, true, true, ""]);

  // ── a worker's question: the owner manages a new person's project, so it reaches them as a card ──
  door.child.stdin!.write("Ask me first about the buy button\n");
  const asked = await until(door.said, /card q\.3\.\S+: Question on #3: Which colour for the button\?[\s\S]*2\) Green, the brand colour from the style guide we all agreed on[\s\S]*1\) Blue \| 2\) Green, the brand colour from the style…/);
  same("door: a worker's question for the manager reaches the owner as a card, a long choice shortened on its button and written out in full", asked, true);
  const card = /card (q\.3\.\S+): /.exec(door.said())?.[1] ?? "q.3.none";
  door.child.stdin!.write(`press ${card} 2\n`);
  same("door: pressing a choice answers it", await until(door.said, /card q\.3\.\S+ closed: Which colour for the button\?\n\s*✅ Pat Lee chose Green, the brand colour from the style guide we all agreed on/), true);

  // ── the task list it uses goes away (a start right after Ctrl-C used the old team's): it starts its own ──
  const boardPid = execFileSync("pgrep", ["-f", `bin/board.ts superpower .* ${sock}$`], { encoding: "utf8" }).trim().split("\n")[0];
  process.kill(Number(boardPid), "SIGKILL");
  const restarted = await until(door.said, /the task list stopped answering; starting it again[\s\S]*board superpower ready on/, 30_000);
  same("door: when the task list it uses goes away, the team starts it again and it answers", [restarted, await c.tasks().then(() => "answers", () => "gone")], [true, "answers"]);

  // ── stopping stops both ──
  door.child.kill("SIGTERM");
  await new Promise<void>((r) => { if (door!.child.exitCode !== null) return r(); door!.child.on("exit", () => r()); });
  const after = lineSocket(sock, { name: "board", timeoutMs: 1000, retryMs: 60_000 });
  same("door: stopping stops the front and the back: the board no longer answers", [/Superpower stopped/.test(door.said()), await after.call("ping").then(() => "answers", () => "gone")], [true, "gone"]);

  // ── in the background: closing the terminal does not stop it; a terminal talks to it; shutdown stops it ──
  const bg = run(["bin/superpower", "start", "--background"]);
  const up = lineSocket(sock, { name: "board", timeoutMs: 2000, retryMs: 60_000 });
  same("door: start --background returns at once and the team keeps running", [bg.status, /runs in the background \(process \d+\); closing this terminal does not stop it/.test(bg.stdout), await up.call("ping").then(() => "answers", () => "gone")], [0, true, "answers"]);
  same("door: status says it runs in the background, and how to stop it", /Running in the background since .*superpower shutdown/.test(run(["bin/superpower", "status"]).stdout), true);
  const here = await started(["bin/superpower", "start"], /this terminal talks to it/);
  here.child.stdin!.write("Tidy the footer\n");
  const heard = await until(here.said, /On the task list as #\d+: Shop: Tidy the footer/);
  here.child.kill("SIGTERM");
  await new Promise<void>((r) => { if (here.child.exitCode !== null) return r(); here.child.on("exit", () => r()); });
  same("door: a start in a terminal talks to the running team, and Ctrl-C there closes only that terminal", [here.ready, heard, await up.call("ping").then(() => "answers", () => "gone")], [true, true, "answers"]);
  const down = run(["bin/superpower", "shutdown"]);
  same("door: shutdown stops the background run: the board no longer answers, and status says it is not running", [down.status, /Superpower stopped/.test(down.stdout), await lineSocket(sock, { name: "board", timeoutMs: 1000, retryMs: 60_000 }).call("ping").then(() => "answers", () => "gone"), /Not running/.test(run(["bin/superpower", "status"]).stdout)], [0, true, "gone", true]);

  // ── a start missing a secret ──
  const bot = "xox" + "b-4711-0815-pretendvalue";
  const keys = join(home, "slack.env");
  writeFileSync(keys, `SLACK_BOT_TOKEN=${bot}\n`, { mode: 0o600 });
  const slackFile = join(home, "slack-install.json");
  const slackEnv = { ...env, SUPERPOWER_INSTALL: slackFile };
  const written2 = run(["bin/install.ts", "--no-start", "--answers", answers({ front: "slack", slack: { keysFile: keys, channel: "C" + "0SHOPCHAN1", member: "U" + "0PATLEE01" } }, "slack.json")], slackEnv);
  same("door: a second install pointed at a vault that holds notes leaves it exactly as it is", [/second brain at .* is left as it is \(it already holds notes/.test(written2.stdout), vaultGit("rev-list", "--count", "HEAD"), vaultGit("status", "--porcelain"), readFileSync(join(vault, "index.md"), "utf8").includes("research-what-makes-runners")], [true, "2", "", true]);
  const linkEnv = { ...env, SUPERPOWER_INSTALL: join(home, "link-install.json") }, linked = join(home, "brain-two");
  const badLink = run(["bin/install.ts", "--no-start", "--answers", answers({ vault: linked, vaultRemote: "my-brain" }, "badlink.json")], linkEnv);
  same("door: a private repository that is no address git can use is refused, and nothing is written", [badLink.status, existsSync(linked), /Nothing written[\s\S]*second brain: "my-brain" is not a repository address/.test(badLink.stdout)], [1, false, true]);
  const goodLink = run(["bin/install.ts", "--no-start", "--answers", answers({ vault: linked, vaultRemote: "git@example.com:pat/brain.git" }, "link.json")], linkEnv);
  const linkedRemote = (() => { try { return execFileSync("git", ["-C", linked, "remote", "get-url", "origin"], { encoding: "utf8" }).trim(); } catch { return "none"; } })();
  same("door: a new vault linked to the person's own private repository, nothing pushed", [goodLink.status, linkedRemote, /linked to your repository as origin \(nothing pushed\)/.test(goodLink.stdout)], [0, "git@example.com:pat/brain.git", true]);
  const refused = run(["bin/superpower", "start"], slackEnv);
  const out = `${refused.stdout}${refused.stderr}`;
  /** the door writes the install, then doctor names the missing key and the door does not call it ready */
  same("door: with a key missing, the door writes the install but doctor says what to fix", [written2.status, existsSync(slackFile), /FIX\s+Slack keys file: [^\n]*SLACK_APP_TOKEN is missing[\s\S]*what to do: run superpower connect slack/.test(written2.stdout)], [1, true, true]);
  same("door: a start missing a secret refuses and names what is missing", [refused.status, /Not started[\s\S]*SLACK_APP_TOKEN is missing/.test(out)], [1, true]);
  same("door: and never prints the secret it does have", [out.includes(bot) || written2.stdout.includes(bot), out.includes("4711") || written2.stdout.includes("4711")], [false, false]);

  // ── a start on a machine without the engine, or not signed in: refused before the first task, with what to do ──
  const noEngine = join(home, "no-engine.json");
  run(["bin/install.ts", "--no-start", "--answers", answers({ engineCommand: [join(home, "not-installed", "codex")] }, "no-engine-answers.json")], { ...env, SUPERPOWER_INSTALL: noEngine });
  const missing = run(["bin/superpower", "start"], { ...env, SUPERPOWER_INSTALL: noEngine });
  same("door: a start without the engine's program refuses and says how to get it", [missing.status, /Not started[\s\S]*is not on this machine: install Codex/.test(missing.stdout)], [1, true]);
  const unsigned = join(home, "unsigned.json");
  run(["bin/install.ts", "--no-start", "--answers", answers({ engineHome: join(home, ".codex-never") }, "unsigned-answers.json")], { ...env, SUPERPOWER_INSTALL: unsigned });
  const notIn = run(["bin/superpower", "start"], { ...env, SUPERPOWER_INSTALL: unsigned });
  same("door: a start whose subscription is not signed in refuses and says how to sign in", [notIn.status, /Not started[\s\S]*not signed in here[\s\S]*codex login/.test(notIn.stdout)], [1, true]);
} finally {
  spawnSync(process.execPath, ["bin/superpower", "shutdown"], { cwd: copy, env, encoding: "utf8", timeout: 30_000 }); // never leave a background run behind
  if (door && door.child.exitCode === null) { door.child.kill("SIGTERM"); await wait(1500); }
  rmSync(dir, { recursive: true, force: true });
}

console.log(failed ? `${failed} door check(s) failed` : "all door checks passed");
process.exit(failed ? 1 : 0);
