#!/usr/bin/env node
/**
 * ═══ AN UPDATE, AND ONE PUT BACK ═══
 *
 * A throwaway upstream with four releases, and a person's copy cloned from it, with a home folder of its own:
 *   v0.1.0  step 11's code as it shipped (commit e23c79f, before updates existed);
 *   v0.2.0  this copy's code (the update, the health summary, board shape 2);
 *   v0.3.0  v0.2.0 with one more good data step for the board (shape 3) and one for the settings (shape 2);
 *   v0.3.1  v0.3.0 with a planted bad board step (shape 4) that writes into a task, then fails.
 * The person installs v0.1.0 and its board gets tasks (one with a run that cost something). Then:
 *   - v0.2.0's board refuses the old folder and names `superpower update`; the update brings the data up to date,
 *     every task kept and the run given its own use, and the settings untouched;
 *   - `superpower status` shows the run in this week's use;
 *   - `update --to 0.3.0` moves the code, runs both new steps, keeps the person's values, and starts it;
 *   - plain `update` picks v0.3.1, its bad step fails, and everything is put back: the code at v0.3.0, the board's
 *     files and the settings exactly as before;
 *   - it refuses while Superpower runs, and while the copy has edits of its own;
 *   - the vault and the project's folder are never touched.
 * proof may not import bin/, config/ or workers/: everything goes through the programs and core's client.
 *
 *   node proof/checks/update.ts
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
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
const STEP_11 = "e23c79f";

const repo = new URL("../../", import.meta.url).pathname.replace(/\/$/, "");
const dir = mkdtempSync(join(tmpdir(), "superpower-update-"));
const up = join(dir, "upstream"), copy = join(dir, "superpower"), home = join(dir, "home");
mkdirSync(up); mkdirSync(home);
const g = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=check", "-c", "user.email=check@localhost", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

/** Every file under a folder with its hash (dot folders left out), to show nothing in it changed. */
const hashes = (folder: string): Record<string, string> => {
  const out: Record<string, string> = {};
  const walk = (d: string) => { for (const n of readdirSync(d).sort()) { if (n.startsWith(".") || n === "node_modules") continue; const f = join(d, n); if (statSync(f).isDirectory()) walk(f); else out[f.slice(folder.length)] = createHash("sha256").update(readFileSync(f)).digest("hex"); } };
  if (existsSync(folder)) walk(folder);
  return out;
};
const edit = (rel: string, from: string, to: string) => { const f = join(up, rel), s = readFileSync(f, "utf8"); if (!s.includes(from)) throw new Error(`${rel}: "${from}" is not there`); writeFileSync(f, s.replace(from, to)); };
const release = (v: string) => { edit("package.json", /"version": "[^"]+"/.exec(readFileSync(join(up, "package.json"), "utf8"))![0], `"version": "${v}"`); g(up, "add", "-A"); g(up, "commit", "-q", "-m", `release ${v}`); g(up, "tag", `v${v}`); };

let started: ReturnType<typeof spawn> | undefined;
/**
 * A copy whose history starts after step 11 (a fresh clone of the public repository, whose history begins at its first
 * public release) has no step 11 to update from: the update from it is a step only installs made before then ever take.
 * Said plainly and skipped, never passed in silence; with SUPERPOWER_HISTORY set, that history is used as before.
 */
if (existsSync(join(repo, ".git")) && !process.env.SUPERPOWER_HISTORY) {
  try { execFileSync("git", ["-C", repo, "cat-file", "-e", `${STEP_11}^{commit}`], { stdio: "ignore" }); }
  catch {
    console.log(`SKIP  update: this copy's history has no step 11 (commit ${STEP_11}), so the update from it is not tried; set SUPERPOWER_HISTORY to a history that has it`);
    rmSync(dir, { recursive: true, force: true });
    process.exit(0);
  }
}
try {
  // ── the upstream's releases ──
  g(up, "init", "-q");
  /** step 11's code from this copy's history, or, in a copy with no git (the planted faults' copies), from the
   *  history the fault runner names */
  const history = existsSync(join(repo, ".git")) ? `-C "${repo}"` : process.env.SUPERPOWER_HISTORY ? `--git-dir="${process.env.SUPERPOWER_HISTORY}"` : null;
  if (!history) throw new Error("no git history to take step 11's code from (set SUPERPOWER_HISTORY to a git folder)");
  execFileSync("sh", ["-c", `git ${history} archive ${STEP_11} | tar -x -C "${up}"`]);
  g(up, "add", "-A"); g(up, "commit", "-q", "-m", "release 0.1.0 (step 11)"); g(up, "tag", "v0.1.0");
  for (const n of readdirSync(up)) if (n !== ".git") rmSync(join(up, n), { recursive: true, force: true });
  const ours = existsSync(join(repo, ".git"))
    ? execFileSync("git", ["-C", repo, "ls-files", "-co", "--exclude-standard", "-z"], { encoding: "utf8" }).split("\0").filter(Boolean)
    : Object.keys(hashes(repo)).map((f) => f.slice(1)).filter((f) => !/^(node_modules|\.superpower)\//.test(f));
  for (const f of ours) {
    if (!existsSync(join(repo, f)) || f.startsWith("node_modules")) continue;
    mkdirSync(dirname(join(up, f)), { recursive: true }); copyFileSync(join(repo, f), join(up, f));
  }
  g(up, "add", "-A"); g(up, "commit", "-q", "-m", "release 0.2.0"); g(up, "tag", "v0.2.0");
  edit("board/migrate.ts", "\n];\n", `
  { to: 3, what: "the check's good step: each task says kept", run(folder) { for (const f of tasksIn(folder)) { const file = join(folder, "tasks", f); writeJsonSafe(file, { ...JSON.parse(readFileSync(file, "utf8")), kept: true }); } } },
];
`);
  edit("config/migrate.ts", "export const CONFIG_STEPS: ConfigStep[] = [dataHomeStep];", `export const CONFIG_STEPS: ConfigStep[] = [dataHomeStep, { to: 3, what: "the check's good step: the settings say which releases to take", run: (raw) => ({ ...raw, updates: { take: "releases" } }) }];`);
  release("0.3.0");
  edit("board/migrate.ts", "\n];\n", `
  { to: 4, what: "the check's planted bad step", run(folder) { const f = tasksIn(folder)[0]!; writeJsonSafe(join(folder, "tasks", f), { broken: true }); throw new Error("planted bad step"); } },
];
`);
  release("0.3.1");

  // ── the person's copy, at step 11, with a board that has work on it ──
  execFileSync("git", ["clone", "-q", up, copy]);
  g(copy, "checkout", "-q", "v0.1.0");
  const shop = join(home, "projects", "shop"), vault = join(home, "second-brain");
  mkdirSync(shop, { recursive: true });
  writeFileSync(join(shop, "index.html"), "<h1>shoes</h1>\n");
  /** a start checks the engine is signed in: its settings folder is there */
  mkdirSync(join(home, ".codex"), { recursive: true });
  const file = join(home, ".superpower", "superpower.json");
  const env = { ...process.env, HOME: home, SUPERPOWER_INSTALL: file };
  const run = (args: string[]) => spawnSync(process.execPath, args, { cwd: copy, env, encoding: "utf8", timeout: 120_000 });
  writeFileSync(join(dir, "answers.json"), JSON.stringify({ name: "Pat Lee", engine: "codex", engineHome: join(home, ".codex"), engineCommand: [process.execPath, "-e", "process.exit(0)"], front: "terminal", vault, about: { building: "A shoe shop" }, project: { id: "shop", goal: "Sell more shoes", folder: shop }, github: "pat" }));
  const installed = run(["bin/install.ts", "--no-start", "--answers", join(dir, "answers.json")]);
  same("update: step 11's door installs the person's copy", [installed.status, existsSync(file)], [0, true]);
  const inst = JSON.parse(readFileSync(file, "utf8"));
  /** step 11 kept its data in an older data folder; from 0.2.0 on it is under ~/.superpower */
  let boardFolder = join(home, ".labs", "data", "board"), sock = join(home, ".labs", "data", "board.sock");
  const boardAt = (args: string[]) => new Promise<{ child: ReturnType<typeof spawn>; said: () => string; ready: boolean }>((resolve) => {
    const child = spawn(process.execPath, ["bin/board.ts", ...args], { cwd: copy, env, stdio: ["ignore", "pipe", "pipe"] });
    let said = "";
    const hear = (c: Buffer) => { said += c.toString(); if (/ready on/.test(said)) resolve({ child, said: () => said, ready: true }); };
    child.stdout!.on("data", hear); child.stderr!.on("data", hear);
    child.on("exit", () => resolve({ child, said: () => said, ready: false }));
  });
  const stop = (c: ReturnType<typeof spawn>) => new Promise<void>((r) => { if (c.exitCode !== null) return r(); c.on("exit", () => r()); c.kill("SIGTERM"); });
  const old = await boardAt(["superpower", boardFolder, sock]);
  const wire = lineSocket(sock, { name: "board", timeoutMs: 5_000, retryMs: 0 });
  const call = (m: string, p: Record<string, unknown>) => wire.call(m, p) as Promise<{ id?: number; n?: number }>;
  const one = (await call("task.create", { title: "Shop: faster cart", project: "shop", by: "manager" })).id!;
  await call("task.create", { title: "Shop: new shoes page", project: "shop", by: "manager" });
  await call("task.claim", { id: one, worker: "worker-1", ms: 600_000 });
  const n = (await call("task.run.start", { id: one, agent: "worker-1" })).n!;
  await call("task.run.end", { id: one, n, exit: "done", tokens: 1200, usd: 0.5 });
  await stop(old.child);
  same("update: step 11's board holds the person's two tasks, the run's cost on its task only", [old.ready, readdirSync(join(boardFolder, "tasks")).length, JSON.parse(readFileSync(join(boardFolder, "tasks", `${one}.json`), "utf8")).runs[0].tokens ?? null], [true, 2, null]);
  const vaultBefore = hashes(vault), shopBefore = hashes(shop);
  const shapeNow = (): number | null => { try { return JSON.parse(readFileSync(join(boardFolder, "version.json"), "utf8")).version; } catch { return null; } };

  // ── what else step 11 kept in an older data folder: a task's work copy, the front's secret, and something not ours ──
  const app = join(dir, "app");
  mkdirSync(app); g(app, "init", "-q"); writeFileSync(join(app, "a.txt"), "a\n"); g(app, "add", "a.txt"); g(app, "-c", "user.name=Pat", "-c", "user.email=pat@example.com", "commit", "-qm", "a");
  const oldCopy = join(home, ".labs", "work", "superpower-1"), newCopy = join(home, ".superpower", "work", "superpower-1");
  g(app, "worktree", "add", "-q", "-b", "superpower/superpower-1", oldCopy);
  mkdirSync(join(home, ".labs", "secrets"), { recursive: true, mode: 0o700 });
  writeFileSync(join(home, ".labs", "secrets", "front-secret"), "pretend\n", { mode: 0o600 });
  mkdirSync(join(home, ".labs", "data", "notours"), { recursive: true });
  writeFileSync(join(home, ".labs", "data", "notours", "keep.txt"), "not Superpower's\n");

  // ── to 0.2.0, as CHANGES.md says: check out the release, then update ──
  g(copy, "checkout", "-q", "v0.2.0");

  // ── a data step failing after the move: every item is moved back, the settings are as they were ──
  const oldBoard = boardFolder, oldBefore = hashes(oldBoard), settings11 = readFileSync(file, "utf8");
  writeFileSync(join(oldBoard, "tasks", "9.json"), "{ broken");
  const failed1 = run(["bin/superpower", "update", "--to", "0.2.0", "--no-start"]);
  rmSync(join(oldBoard, "tasks", "9.json"), { force: true });
  same("update: a step failing after the data moved puts every item back in an older data folder, the settings as they were", [failed1.status, /Not updated: .*data steps failed/.test(failed1.stdout), JSON.stringify(hashes(oldBoard)) === JSON.stringify(oldBefore), existsSync(join(home, ".superpower", "data", "board")), existsSync(oldCopy), existsSync(newCopy), readFileSync(file, "utf8") === settings11], [1, true, true, false, true, false, true]);

  const refused = await boardAt(["superpower", boardFolder, sock]);
  same("update: 0.2.0's board will not open step 11's folder, and names the update", [refused.ready, /not started: .*shape 1; this release reads shape 2\. Run superpower update/.test(refused.said())], [false, true]);
  const u1 = run(["bin/superpower", "update", "--to", "0.2.0", "--no-start"]);
  /** Superpower's data moved to ~/.superpower: the board, its secret, the work copy (still a working git copy) */
  boardFolder = join(home, ".superpower", "data", "board"); sock = join(home, ".superpower", "data", "board.sock");
  same("update: Superpower's own data moves from ~/.superpower-old to ~/.superpower, and only its own", [existsSync(boardFolder), existsSync(oldBoard), existsSync(join(home, ".superpower", "secrets", "front-secret")), existsSync(join(home, ".labs", "data", "notours", "keep.txt"))], [true, false, true, true]);
  same("update: a task's work copy moves with git, still linked to its project's repository", [existsSync(oldCopy), g(newCopy, "rev-parse", "--abbrev-ref", "HEAD"), g(app, "worktree", "list", "--porcelain").includes(`worktree ${newCopy}`)], [false, "superpower/superpower-1", true]);
  const t1 = JSON.parse(readFileSync(join(boardFolder, "tasks", `${one}.json`), "utf8"));
  same("update: the data is brought up to date: shape 2, both tasks kept, the run given its own use", [u1.status, /Updated: release 0\.2\.0, its data brought up to date\.[\s\S]*board shape 2/.test(u1.stdout), shapeNow(), readdirSync(join(boardFolder, "tasks")).length, t1.runs[0].tokens, t1.runs[0].usd], [0, true, 2, 2, 1200, 0.5]);
  const moved = { ...inst, version: 2, paths: { ...inst.paths, work: join(home, ".superpower", "work"), data: join(home, ".superpower", "data"), secrets: join(home, ".superpower", "secrets") }, front: { ...inst.front, secretFile: join(home, ".superpower", "secrets", "front-secret") } };
  same("update: the settings are kept as they were, but for where the data now lives", JSON.parse(readFileSync(file, "utf8")), moved);
  const again = run(["bin/superpower", "update", "--to", "0.2.0", "--no-start"]);
  same("update: run again with nothing to do, it changes nothing", [again.status, /Up to date: release 0\.2\.0/.test(again.stdout)], [0, true]);

  // ── the health summary on the updated copy ──
  const down = run(["bin/superpower", "status"]);
  same("status: with Superpower stopped it says the task list does not answer", [down.status, /Superpower 0\.2\.0: the task list does not answer/.test(down.stdout)], [0, true]);
  const b2 = await boardAt(["superpower", boardFolder, sock]);
  const st = run(["bin/superpower", "status"]);
  same("status: it reads the board: agents idle, nothing late or waiting, this week's run and its cost, the subscription's share unknown", [b2.ready, ...[/Agents busy: 0 of \d+ \(all idle\)/, /Past their due time: 0/, /Waiting for you: 0/, /Last failure: none/, /This week: 1 run, 1K tokens, \$0\.50/, /weekly share: unknown/].map((r) => r.test(st.stdout))], [true, true, true, true, true, true, true]);
  const call2 = (m: string, p: Record<string, unknown>) => lineSocket(sock, { name: "board", timeoutMs: 5_000, retryMs: 0 }).call(m, p) as Promise<{ n?: number }>;
  await call2("task.eta", { id: 2, eta: Date.now() - 3_600_000, by: "worker-1" });
  await call2("task.ask", { id: 2, agent: "worker-1", to: "user", about: "the shoes page", known: "two layouts drawn", question: "Which layout?", options: ["Grid", "List"], default: "Grid" });
  const n2 = (await call2("task.run.start", { id: one, agent: "worker-1" })).n!;
  await call2("task.run.end", { id: one, n: n2, exit: "failed", tokens: 300, usd: 0.1, note: "the cart check timed out" });
  const st2 = run(["bin/superpower", "status"]);
  same("status: a task past its due time, a question for the owner, the last failure with its words, and the week's two runs", [/Past their due time: 1\.\n\s*- #2 Shop: new shoes page \(due /.test(st2.stdout), /Waiting for you: 1\.\n\s*- #2 asks you: Which layout\?/.test(st2.stdout), /Last failure: #1 Shop: faster cart, .*: the cart check timed out\./.test(st2.stdout), /This week: 2 runs, 2K tokens, \$0\.60/.test(st2.stdout)], [true, true, true, true]);
  const busy = run(["bin/superpower", "update", "--to", "0.3.0", "--no-start"]);
  same("update: it refuses while Superpower runs, and changes nothing", [busy.status, /Superpower is running/.test(busy.stdout), g(copy, "describe", "--tags")], [1, true, "v0.2.0"]);
  await stop(b2.child);
  writeFileSync(join(copy, "README.md"), "my own words\n");
  const edited = run(["bin/superpower", "update", "--to", "0.3.0", "--no-start"]);
  same("update: it refuses while the copy has edits of its own", [edited.status, /has edits of its own/.test(edited.stdout)], [1, true]);
  g(copy, "checkout", "-q", "--", "README.md");

  // ── to 0.3.0: new code, two new steps, and it starts ──
  const after02 = readFileSync(join(boardFolder, "tasks", `${one}.json`), "utf8");
  started = spawn(process.execPath, ["bin/superpower", "update", "--to", "0.3.0"], { cwd: copy, env, stdio: ["pipe", "pipe", "pipe"] });
  let said = "";
  started.stdout!.on("data", (c: Buffer) => { said += c.toString(); });
  started.stderr!.on("data", (c: Buffer) => { said += c.toString(); });
  for (let i = 0; i < 300 && !/Superpower is running|Not updated/.test(said); i++) await wait(100);
  const c = boardClient("superpower", lineSocket(sock, { name: "board", timeoutMs: 5_000, retryMs: 0 }));
  const live = await c.tasks().then((t) => t.length, () => -1);
  started.kill("SIGTERM");
  await new Promise<void>((r) => { if (started!.exitCode !== null) return r(); started!.on("exit", () => r()); });
  const s3 = JSON.parse(readFileSync(file, "utf8"));
  same("update: to 0.3.0 runs both new steps, keeps every task and every value, and starts the new release", [/Updated: 0\.2\.0 → 0\.3\.0/.test(said), /board shape 3/.test(said), /settings shape 3/.test(said), /Superpower is running/.test(said), live, g(copy, "describe", "--tags"), shapeNow(), s3.version, s3.updates?.take, { ...s3, version: 2, updates: undefined }], [true, true, true, true, 2, "v0.3.0", 3, 3, "releases", { ...moved, updates: undefined }]);
  /** the started release's workers may take the task and add a run of their own: the data from before is compared */
  const t3 = JSON.parse(readFileSync(join(boardFolder, "tasks", `${one}.json`), "utf8")), t2 = JSON.parse(after02);
  const before = (t: Record<string, unknown>) => ({ id: t.id, title: t.title, project: t.project, createdBy: t.createdBy, createdAt: t.createdAt, runs: (t.runs as unknown[]).slice(0, (t2.runs as unknown[]).length) });
  same("update: the steps kept the person's data and only added what the release needs", [t3.kept, before(t3)], [true, before(t2)]);

  // ── to 0.3.1: its bad step fails, and everything is put back ──
  const boardBefore = hashes(boardFolder), settingsBefore = readFileSync(file, "utf8");
  delete boardBefore["/writer.lock"];
  const bad = run(["bin/superpower", "update", "--no-start"]);
  const boardAfter = hashes(boardFolder);
  delete boardAfter["/writer.lock"];
  same("update: plain update picks the newest release, 0.3.1, and its bad step fails", [bad.status, /Not updated: 0\.3\.1's data steps failed: a data step failed: planted bad step/.test(bad.stdout)], [1, true]);
  same("update: everything is put back: the code at 0.3.0, the board's files and the settings exactly as before", [/Put back as it was: release 0\.3\.0/.test(bad.stdout), g(copy, "describe", "--tags"), JSON.stringify(boardAfter) === JSON.stringify(boardBefore), readFileSync(file, "utf8") === settingsBefore], [true, "v0.3.0", true, true]);
  const back = await boardAt(["superpower", boardFolder, sock]);
  same("update: after the put-back, the release opens its board with every task", [back.ready, await c.tasks().then((t) => t.length, () => -1)], [true, 2]);
  await stop(back.child);

  same("update: the vault and the project's folder were never touched", [JSON.stringify(hashes(vault)) === JSON.stringify(vaultBefore), JSON.stringify(hashes(shop)) === JSON.stringify(shopBefore), Object.keys(vaultBefore).length > 0], [true, true, true]);
} catch (e) {
  failed += 1;
  console.log(`FAIL  update: ${(e as Error).stack}`);
} finally {
  if (started && started.exitCode === null) started.kill("SIGKILL");
  rmSync(dir, { recursive: true, force: true });
}

console.log(failed ? `${failed} update check(s) failed` : "all update checks passed");
process.exit(failed ? 1 : 0);
