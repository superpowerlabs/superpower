#!/usr/bin/env node
/**
 * ═══ ACCEPTED WORK REACHES THE PROJECT, THE PUSH WAITS FOR THE OWNER ═══
 *
 * The back (bin/back.ts) from an install written here: a project whose code is a git folder with a stand-in GitHub
 * (a bare folder as origin), and a stand-in for Claude Code that works by the task's title, in the run's own work copy.
 * It proves, as the first customer run needed (accepting a review used to bring nothing into the code):
 *   - a done report whose work is not committed is refused, and the next run's commit goes to review;
 *   - a done report whose branch no longer merges cleanly is refused, and goes to review once it does;
 *   - the owner's Accept brings the branch into main in the owner's copy; nothing is pushed until the owner's "Push";
 *     "Not now" and a press by anyone but the owner push nothing;
 *   - an owner's copy with unsaved changes is left alone until it is clean; an owner's copy on another branch is not
 *     touched, main is brought up to date beside it;
 *   - a branch that clashes with main after the review is not merged: main stays as it was, and a task brings it in.
 * proof may not import workers/ or board/: everything goes through the programs and core's client.
 * proof/guards/faults.mjs plants the mistakes this must catch ("land: …").
 *
 *   node proof/checks/land.ts
 */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boardClient, type WireTask } from "../../core/index.ts";
import { lineSocket } from "../../common/socket.ts";

let failed = 0;
function same(name: string, got: unknown, want: unknown): void {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed += 1;
  console.log(ok ? `ok    ${name}` : `FAIL  ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const dir = mkdtempSync(join(tmpdir(), "superpower-land-"));
const code = join(dir, "projects", "shop"), origin = join(dir, "origin.git");
const who = ["-c", "user.name=Pat", "-c", "user.email=pat@example.com"];
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, ...who, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

// ── the customer's code, and a stand-in GitHub ──
mkdirSync(code, { recursive: true });
execFileSync("git", ["init", "-q", "-b", "main", code]);
writeFileSync(join(code, "README.md"), "# shop\nsells shoes\n");
git(code, "add", "README.md");
git(code, "commit", "-qm", "readme");
execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
/** a second project, a folder that is only "git init" (no commit yet), as a stranger's new folder often is */
const fresh = join(dir, "projects", "notes");
mkdirSync(fresh, { recursive: true });
execFileSync("git", ["init", "-q", "-b", "main", fresh]);
writeFileSync(join(fresh, "README.md"), "# notes\n");
git(code, "remote", "add", "origin", origin);
git(code, "push", "-q", "origin", "main");

// ── the stand-in engine: what it does in its folder, by the task's title ──
const standIn = join(dir, "stand-in-claude.mjs");
writeFileSync(standIn, `
import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2), prompt = args[args.indexOf("-p") + 1] ?? "";
// start checks the sign-in first: the stand-in is signed in, as Claude Code's own status says it
if (args[0] === "auth" && args[1] === "status") { process.stdout.write(JSON.stringify({ loggedIn: true, subscriptionType: "max" })); process.exit(0); }
const title = (prompt.match(/^Task \\S+: (.*)$/m) ?? [])[1] ?? "";
const slug = title.replace(/\\W+/g, "-");
const g = (...a) => execFileSync("git", ["-c", "user.name=Run", "-c", "user.email=run@example.com", ...a], { encoding: "utf8" });
const again = existsSync(slug + ".txt");
if (title.includes("clash on main")) {
  // the owner's main moves under the run, clashing with what the run then commits; the next run merges main in
  if (!again) {
    g("-C", ${JSON.stringify(code)}, "commit", "-qam", "owner edit", "--allow-empty");
    writeFileSync(${JSON.stringify(join(code, "README.md"))}, "# shop\\nsells boots\\n"); g("-C", ${JSON.stringify(code)}, "commit", "-qam", "owner: boots");
    writeFileSync("README.md", "# shop\\nsells sandals\\n"); writeFileSync(slug + ".txt", "1"); g("add", "-A"); g("commit", "-qm", "sandals");
  } else { g("merge", "-q", "-X", "ours", "-m", "main in", "main"); }
} else if (title.includes("after review")) {
  writeFileSync("README.md", "# shop\\nsells socks\\n"); writeFileSync(slug + ".txt", "1"); g("add", "-A"); g("commit", "-qm", "socks");
} else {
  writeFileSync(slug + ".txt", "work\\n");
  // "forgets to commit" leaves its first run's work unsaved; its next run commits it
  if (!title.includes("forgets to commit") && !title.includes("never commits") || title.includes("forgets to commit") && again && existsSync(slug + ".seen")) { g("add", "-A"); g("commit", "-qm", title); }
  else writeFileSync(slug + ".seen", "1");
}
const report = { kind: "done", changed: title, verified: "the shop check", left: "nothing", notesUsed: [], receipt: { checks: [{ command: "npm test", passed: 2, failed: 0 }], faults: [] } };
process.stdout.write(JSON.stringify({ type: "assistant", session_id: "s", message: { content: [{ type: "text", text: "OUTCOME " + JSON.stringify(report) }] } }) + "\\n");
process.stdout.write(JSON.stringify({ type: "result", session_id: "s", result: "", total_cost_usd: 0.1, usage: {} }) + "\\n");
`);

// ── the install ──
const file = join(dir, "install.json"), sock = join(dir, "b.sock");
writeFileSync(file, JSON.stringify({
  version: 2, owner: "pat", people: { pat: { name: "Pat", level: "owner", ids: {} } }, github: { owner: "acme" },
  paths: { projects: join(dir, "projects"), work: join(dir, "work"), data: join(dir, "data"), secrets: join(dir, "secrets") },
  projects: { shop: { name: "Shop", goal: "Sell more shoes", manager: "lead", board: "superpower", folders: { code }, places: [{ front: "terminal", channel: "terminal" }] },
    notes: { name: "Notes", goal: "Keep notes", manager: "lead", board: "superpower", folders: { code: fresh }, places: [{ front: "terminal", channel: "terminal" }] } },
  front: { secretFile: join(dir, "secret"), slackKeysFile: join(dir, "slack.env") },
  accounts: [{ name: "stand-in", engine: "claude-code", home: join(dir, "claude"), command: [process.execPath, standIn] }],
  caps: { agentsAtOnce: 1 },
  board: { name: "superpower", folder: join(dir, "board"), socket: sock },
  workers: { quietMinutes: 0.1, runHours: 0.01, restartsOnHang: 0 },
  memory: { vault: join(dir, "no-vault"), notesPerBrief: 0 },
}));

const back: { child: ChildProcess; said: string; ready: boolean } = await new Promise((resolve) => {
  const child = spawn(process.execPath, [new URL("../../bin/back.ts", import.meta.url).pathname], { env: { ...process.env, SUPERPOWER_INSTALL: file, SUPERPOWER_LANDING_EVERY_MS: "200" }, stdio: ["ignore", "pipe", "pipe"] });
  const out = { child, said: "", ready: false };
  const hear = (c: Buffer) => { out.said += c.toString(); if (/back ready/.test(out.said)) { out.ready = true; resolve(out); } };
  child.stdout!.on("data", hear);
  child.stderr!.on("data", hear);
  child.on("exit", () => resolve(out));
});
if (!back.ready) { console.log(`FAIL  land: the back did not start: ${back.said}`); rmSync(dir, { recursive: true, force: true }); process.exit(1); }
const wire = lineSocket(sock, { name: "board", timeoutMs: 5000, retryMs: 60_000 });
const c = boardClient("superpower", wire);
const call = (m: string, p: Record<string, unknown>) => wire.call(m, p);
const create = async (title: string) => ((await call("task.create", { title, project: "shop", by: "manager" })) as { id: number }).id;
async function until(id: number, ok: (t: WireTask) => boolean, ms = 15_000): Promise<WireTask> {
  const end = Date.now() + ms;
  for (;;) { const t = await c.task(id); if (ok(t) || Date.now() > end) return t; await wait(150); }
}
const notes = (t: WireTask) => t.notes.map((n) => n.text).join("\n");
const pushCard = (t: WireTask) => t.questions.find((q) => /^Push main to GitHub now\?$/.test(q.question) && !q.answer);
const accept = async (id: number) => { await c.approve(id, "owner"); };
const head = (ref: string, at = code) => git(at, "rev-parse", ref);

try {
  // ── committed work: to review; accepted, it is in main; the push waits for the owner's press ──
  const a = await create("Shop: add the size guide");
  const ta = await until(a, (t) => t.status === "review");
  same("land: a run's committed work goes to review, nothing in main yet", [ta.status, git(code, "log", "--oneline", "main").split("\n").length], ["review", 1]);
  await accept(a);
  const la = await until(a, (t) => !!pushCard(t));
  same("land: ACCEPT brings the branch into main in the owner's copy, and says so", [git(code, "ls-files").includes("Shop-add-the-size-guide.txt"), /Brought into main as [0-9a-f]{7}/.test(notes(la))], [true, true]);
  same("land: nothing is pushed before the owner presses; the card offers Push or Not now", [head("main", origin) !== head("main"), pushCard(la)?.options], [true, ["Push", "Not now"]]);
  await c.answer(a, "Push", "owner", pushCard(la)!.id);
  const pa = await until(a, (t) => /Pushed main to GitHub/.test(notes(t)));
  same("land: the owner's Push pushes main to GitHub, once", [head("main", origin) === head("main"), /Pushed main to GitHub/.test(notes(pa))], [true, true]);

  // ── "Not now", and a press by someone else ──
  const b = await create("Shop: add the returns page");
  await until(b, (t) => t.status === "review");
  await accept(b);
  const lb = await until(b, (t) => !!pushCard(t));
  await c.answer(b, "Not now", "owner", pushCard(lb)!.id);
  const nb = await until(b, (t) => /Not pushed/.test(notes(t)));
  same("land: Not now pushes nothing and says so", [head("main", origin) !== head("main"), /Not pushed/.test(notes(nb))], [true, true]);
  const d = await create("Shop: add the gift card page");
  await until(d, (t) => t.status === "review");
  await accept(d);
  const ld = await until(d, (t) => !!pushCard(t));
  await c.answer(d, "Push", "sam", pushCard(ld)!.id);
  const nd = await until(d, (t) => /only the owner/.test(notes(t)));
  same("land: a Push pressed by anyone but the owner pushes nothing", [head("main", origin) !== head("main"), /only the owner/.test(notes(nd))], [true, true]);

  // ── not committed: refused, the next run commits it ──
  const e = await create("Shop: forgets to commit the shoe list");
  const re = await until(e, (t) => t.status === "review");
  same("land: a done report with work not committed is not taken: the run is told why, commits, and goes to review", [re.status, /Your done report could not go to review: the work is not committed on its branch \([^)]*Shop-forgets-to-commit-the-shoe-list\.txt/.test(notes(re))], ["review", true]);
  const k = await create("Shop: never commits the price list");
  const fk = await until(k, (t) => t.report?.status === "failed");
  same("land: a run that never commits is handed back as not finished after two tries, saying why", [fk.status, fk.runs.length, /not committed on its branch/.test(fk.report?.left ?? "")], ["open", 3, true]);

  // ── no longer merging before review: refused; merged with main, to review ──
  const f = await create("Shop: clash on main before review");
  const ff = await until(f, (t) => t.status === "review");
  same("land: a branch that no longer merges cleanly is not taken (naming the file); with main merged in, it goes to review", [ff.status, /could not go to review: your branch no longer merges cleanly into main \(conflicts in README\.md\)/.test(notes(ff))], ["review", true]);

  // ── the owner's copy with unsaved changes: left alone until clean ──
  writeFileSync(join(code, "README.md"), "# shop\nsells boots\nunsaved line\n");
  await accept(f);
  const wf = await until(f, (t) => /Not brought into main yet/.test(notes(t)));
  same("land: an owner's copy with unsaved changes is not touched; the task says why", [/Not brought into main yet: your copy of main .* has changes not saved/.test(notes(wf)), git(code, "status", "--porcelain").trim()], [true, "M README.md"]);
  git(code, "checkout", "--", "README.md");
  same("land: once it is clean, the work is brought in", /Brought into main as/.test(notes(await until(f, (t) => /Brought into main as/.test(notes(t))))), true);

  // ── the owner's copy on another branch: main is brought up to date beside it ──
  git(code, "checkout", "-q", "-b", "owner-trial");
  const trialHead = head("HEAD");
  const g = await create("Shop: add the store hours");
  await until(g, (t) => t.status === "review");
  await accept(g);
  await until(g, (t) => /Brought into main as/.test(notes(t)));
  same("land: with the owner's copy on another branch, main gets the work and the owner's branch is untouched", [git(code, "ls-tree", "--name-only", "main").includes("Shop-add-the-store-hours.txt"), head("HEAD"), git(code, "rev-parse", "--abbrev-ref", "HEAD")], [true, trialHead, "owner-trial"]);
  git(code, "checkout", "-q", "main");

  // ── a clash found after the review: main stays, a task brings it in ──
  const h = await create("Shop: after review, socks");
  await until(h, (t) => t.status === "review");
  writeFileSync(join(code, "README.md"), "# shop\nsells hats\n");
  git(code, "commit", "-qam", "owner: hats");
  const before = head("main");
  await accept(h);
  const ch = await until(h, (t) => /clashes with what is there now/.test(notes(t)));
  const follow = (await c.tasks({ whole: true })).find((t) => t.title === `Shop: bring #${h} into main`);
  same("land: a clash after review merges nothing: main is as it was, and a new task brings the work in", [head("main"), /README\.md/.test(notes(ch)), !!follow, /git merge superpower\/superpower-\d+/.test(follow?.description ?? "")], [before, true, true, true]);

  // ── a project whose folder is only "git init": nothing to copy from, so its task runs in the folder itself ──
  const fr = ((await call("task.create", { title: "Notes: tidy the readme", project: "notes", by: "manager" })) as { id: number }).id;
  const tf = await until(fr, (t) => t.status === "review" || t.status === "done");
  same("land: a project whose git has no commit yet (just git init) runs its task in the folder itself and finishes, not trying for ever", [tf.status, existsSync(join(fresh, "Notes-tidy-the-readme.txt"))], ["review", true]);

  // ── a project kept on master, set up with the default (main): its work lands on master ──
  git(code, "branch", "-m", "main", "master");
  const m = await create("Shop: add the sitemap");
  await until(m, (t) => t.status === "review");
  await accept(m);
  const lm = await until(m, (t) => /Brought into master as/.test(notes(t)));
  same("land: a project kept on master gets its accepted work on master", [/Brought into master as/.test(notes(lm)), git(code, "ls-tree", "--name-only", "master").includes("Shop-add-the-sitemap.txt")], [true, true]);
} finally {
  back.child.kill("SIGTERM");
  await new Promise<void>((r) => { if (back.child.exitCode !== null) return r(); back.child.on("exit", () => r()); setTimeout(r, 4000); });
  rmSync(dir, { recursive: true, force: true });
}
if (failed) { console.log(`${failed} land check(s) FAILED`); process.exit(1); }
console.log("all land checks passed");
