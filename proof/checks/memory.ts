#!/usr/bin/env node
/**
 * ═══ MEMORY AND PROOF, THROUGH THE BACK AS IT RUNS ═══
 *
 * The back (bin/back.ts) from an install written here: a throwaway second brain (a git folder of notes), a project
 * whose setup asks for planted faults and pictures, two workers, and a stand-in for Claude Code that writes down the
 * brief it was handed and answers by the task's title. It proves:
 *   - a run is handed the vault notes that match its ask, only from the folders the install names;
 *   - a report without its notes used, or a done report without the proof the project asks for, is refused;
 *   - reading never changes the vault; a research task's note is written only by its step, once the work is accepted;
 *   - the owner sending work back is recorded as a lesson against its area.
 * proof may not import memory/, workers/ or board/: everything goes through the programs and core's client.
 * proof/guards/faults.mjs plants the mistakes this must catch ("memory: …").
 *
 *   node proof/checks/memory.ts
 */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boardClient, type WireTask } from "../../core/index.ts";
import { lineSocket, SocketError } from "../../common/socket.ts";

let failed = 0;
function same(name: string, got: unknown, want: unknown): void {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed += 1;
  console.log(ok ? `ok    ${name}` : `FAIL  ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const codeOf = async (p: Promise<unknown>) => { try { await p; return "allowed"; } catch (e) { return e instanceof SocketError ? e.code : String(e); } };

const dir = mkdtempSync(join(tmpdir(), "superpower-memory-"));
const vault = join(dir, "vault"), briefs = join(dir, "briefs");
mkdirSync(briefs);
const git = (...args: string[]) => execFileSync("git", ["-C", vault, ...args], { encoding: "utf8" });

// ── a throwaway second brain ──
const note = (path: string, text: string) => { mkdirSync(join(vault, path, ".."), { recursive: true }); writeFileSync(join(vault, path), text); };
note("topics/shoe-page.md", "---\ntitle: \"Shoe page speed\"\n---\n# Shoe page speed\nBig images make the shoe page slow to load.\n");
note("topics/cats.md", "# Cats\nNothing about the shop here.\n");
note("private/shoe-images-log.md", "# Shoe images log\nShoe images load slowly; a private note, outside the folders searched.\n");
execFileSync("git", ["init", "-q", vault]);
git("config", "user.name", "stand-in");
git("config", "user.email", "stand-in@localhost");
git("add", "-A");
git("commit", "-q", "-m", "the vault");

// ── the stand-in engine ──
const standIn = join(dir, "stand-in-claude.mjs");
writeFileSync(standIn, `
import { writeFileSync } from "node:fs";
const args = process.argv.slice(2), prompt = args[args.indexOf("-p") + 1] ?? "";
// start checks the sign-in first: the stand-in is signed in, as Claude Code's own status says it
if (args[0] === "auth" && args[1] === "status") { process.stdout.write(JSON.stringify({ loggedIn: true, subscriptionType: "max" })); process.exit(0); }
const title = (prompt.match(/^Task \\S+: (.*)$/m) ?? [])[1] ?? "";
writeFileSync(${JSON.stringify(briefs)} + "/" + title.replace(/\\W+/g, "-") + ".txt", prompt);
const used = [...prompt.matchAll(/^- (\\S+\\.md):/gm)].map((m) => m[1]);
const proof = { checks: [{ command: "npm run check", passed: 9, failed: 0 }], faults: [{ name: "slow image", caught: true }], pictures: ["after.png"] };
const report = title.includes("forget the notes") ? { kind: "done", changed: "smaller images", verified: "page timing", left: "nothing", receipt: proof }
  : { kind: "done", changed: "smaller images", verified: "page timing", left: "nothing", notesUsed: used, receipt: proof };
process.stdout.write(JSON.stringify({ type: "assistant", session_id: "s", message: { content: [{ type: "text", text: "OUTCOME " + JSON.stringify(report) }] } }) + "\\n");
process.stdout.write(JSON.stringify({ type: "result", session_id: "s", result: "", total_cost_usd: 0.1, usage: {} }) + "\\n");
`);

// ── the install ──
const file = join(dir, "install.json"), sock = join(dir, "b.sock");
mkdirSync(join(dir, "projects", "shop"), { recursive: true });
writeFileSync(file, JSON.stringify({
  version: 2, owner: "pat", people: { pat: { name: "Pat", level: "owner", ids: {} } }, github: { owner: "acme" },
  paths: { projects: join(dir, "projects"), work: join(dir, "work"), data: join(dir, "data"), secrets: dir },
  projects: { shop: { name: "Shop", goal: "Sell more shoes", manager: "lead", board: "superpower", proof: { faults: true, pictures: true }, folders: { code: join(dir, "projects", "shop") }, places: [{ front: "terminal", channel: "terminal" }] } },
  front: { secretFile: join(dir, "secret"), slackKeysFile: join(dir, "slack.env") },
  accounts: [{ name: "stand-in", engine: "claude-code", home: join(dir, "claude"), command: [process.execPath, standIn] }],
  caps: { agentsAtOnce: 2 },
  board: { name: "superpower", folder: join(dir, "board"), socket: sock },
  workers: { quietMinutes: 0.05, runHours: 0.01, restartsOnHang: 0 },
  memory: { vault, notesPerBrief: 3 },
}));

const back: { child: ChildProcess; said: string; ready: boolean } = await new Promise((resolve) => {
  const child = spawn(process.execPath, [new URL("../../bin/back.ts", import.meta.url).pathname], { env: { ...process.env, SUPERPOWER_INSTALL: file }, stdio: ["ignore", "pipe", "pipe"] });
  const out = { child, said: "", ready: false };
  const hear = (c: Buffer) => { out.said += c.toString(); if (/back ready/.test(out.said)) { out.ready = true; resolve(out); } };
  child.stdout!.on("data", hear);
  child.stderr!.on("data", hear);
  child.on("exit", () => resolve(out));
});
if (!back.ready) { console.log(`FAIL  memory: the back did not start: ${back.said}`); rmSync(dir, { recursive: true, force: true }); process.exit(1); }
const wire = lineSocket(sock, { name: "board", timeoutMs: 5000, retryMs: 60_000 });
const c = boardClient("superpower", wire);
const call = (m: string, p: Record<string, unknown>) => wire.call(m, p);
const create = async (title: string, more: Record<string, unknown> = {}) => ((await call("task.create", { title, project: "shop", by: "manager", ...more })) as { id: number }).id;
async function until(id: number, ok: (t: WireTask) => boolean, ms = 8000): Promise<WireTask> {
  const end = Date.now() + ms;
  for (;;) { const t = await c.task(id); if (ok(t) || Date.now() > end) return t; await wait(100); }
}
const PROOF = { checks: [{ command: "npm run check", passed: 4, failed: 0 }], faults: [{ name: "x", caught: true }], pictures: ["a.png"] };

try {
  same("memory: the back reads the second brain as it is (no remote to bring it up to date from)", /memory: your second brain at \S+ is ready, kept in git on this machine only/.test(back.said), true);

  // ── the notes that match the ask, in the brief, and listed back ──
  const a = await create("Shop: make the shoe page images load faster", { area: "images" });
  const ta = await until(a, (t) => t.status === "review");
  const brief = (() => { try { return readFileSync(join(briefs, "Shop-make-the-shoe-page-images-load-faster.txt"), "utf8"); } catch { return ""; } })();
  same("memory: a run is handed the vault notes that match its ask", brief.includes("- topics/shoe-page.md: Shoe page speed"), true);
  same("memory: only from the folders the install names, and not the ones that do not match", [brief.includes("cats.md"), brief.includes("private/")], [false, false]);
  same("memory: the report lists the notes used, and keeps its proof", [ta.status, ta.report?.notesUsed, ta.report?.receipt?.pictures], ["review", ["topics/shoe-page.md"], ["after.png"]]);

  // ── refused without them ──
  const f = await create("Shop: forget the notes");
  const tf = await until(f, (t) => t.report !== undefined);
  same("memory: a report without the notes it used is refused, and handed back as not finished", [tf.status, tf.report?.status, /vault notes/.test(tf.report?.left ?? "")], ["open", "failed", true]);
  const m = await create("Shop: by hand");
  await call("task.claim", { id: m, worker: "tester", ms: 600_000 });
  const report = (more: Record<string, unknown>) => codeOf(call("task.report", { id: m, agent: "tester", changed: "a", verified: "b", left: "c", notesUsed: [], ...more }));
  same("memory: a done report with no proof is refused", await report({}), "needs_proof");
  same("memory: where the project asks for planted faults, a done report without them is refused", await report({ receipt: { checks: PROOF.checks, faults: [] } }), "needs_proof");
  same("memory: where it asks for pictures, a done report without them is refused", await report({ receipt: { checks: PROOF.checks, faults: PROOF.faults } }), "needs_proof");
  same("memory: with everything the project asks for, it goes to review", [await report({ receipt: PROOF }), (await c.task(m)).status], ["allowed", "review"]);

  const rt = await create("Shop: daily update", { routine: "shop/daily update" });
  await call("task.claim", { id: rt, worker: "tester", ms: 600_000 });
  same("memory: a routine's post (no code changed) is not asked for planted faults or pictures, only passing checks", [
    await codeOf(call("task.report", { id: rt, agent: "tester", changed: "the post", verified: "read the log", left: "none", notesUsed: [], receipt: { checks: [{ command: "git log", passed: 1, failed: 1 }], faults: [] } })),
    await codeOf(call("task.report", { id: rt, agent: "tester", changed: "the post", verified: "read the log", left: "none", notesUsed: [], receipt: { checks: [{ command: "git log", passed: 1, failed: 0 }], faults: [] } })),
  ], ["needs_proof", "allowed"]);
  /** a research task (it changes no code) is not asked for planted faults or pictures either */
  const rs = await create("Shop: look over the checkout", { research: true });
  await call("task.claim", { id: rs, worker: "tester", ms: 600_000 });
  same("memory: a research task (no code changed) is not asked for planted faults or pictures, only passing checks",
    await codeOf(call("task.report", { id: rs, agent: "tester", changed: "five fixes listed", verified: "read the code", left: "none", notesUsed: [], receipt: { checks: [{ command: "read the code", passed: 1, failed: 0 }], faults: [] } })), "allowed");

  // ── the vault: never written by reading; the research note only by its step ──
  same("memory: reading the vault for runs changed nothing in it", git("status", "--porcelain").trim(), "");
  const r = await create("Shop: research shoe images", { research: true });
  const tr = await until(r, (t) => t.status === "review");
  await wait(500);
  const research = () => (existsSync(join(vault, "research")) ? readdirSync(join(vault, "research")) : []);
  same("memory: while the research waits for review, no note is written", [tr.status, research()], ["review", []]);
  await c.approve(r, "owner");
  const saved = await until(r, (t) => t.notes.some((n) => /Saved to the second brain/.test(n.text)));
  const name = research()[0] ?? "";
  const text = name ? readFileSync(join(vault, "research", name), "utf8") : "";
  same("memory: once accepted, its report becomes one note in research/, with the notes it built on", [research().length, /research-shoe-images\.md$/.test(name), /## Vault notes used\n\n- \[\[shoe-page\]\] \(topics\/shoe-page\.md\)/.test(text)], [1, true, true]);
  same("memory: the note is committed in the vault, and the task says where it went", [/Research note for #\d+/.test(git("log", "-1", "--format=%s")), git("status", "--porcelain").trim(), saved.notes.some((n) => n.text.includes(`research/${name}`))], [true, "", true]);

  // ── lessons ──
  await c.reject(a, "owner", "the hero image got blurry");
  await c.reject(m, "manager", "tidy the words");
  const lessons = await c.lessons();
  same("memory: the owner sending work back is a lesson against its area, with their words", lessons.map((l) => [l.task, l.area, l.feedback]), [[a, "images", "the hero image got blurry"]]);
  same("memory: lessons are read by area", [(await c.lessons("images")).length, (await c.lessons("shop")).length], [1, 0]);

  // ── what a start says of a second brain not kept in git: that it is fine, and how to keep a history ──
  const plain = join(dir, "plain-vault");
  mkdirSync(plain);
  const vaultCode = new URL("../../memory/index.ts", import.meta.url).pathname;
  const said = execFileSync(process.execPath, ["--input-type=module", "-e", `import { openVault } from ${JSON.stringify(vaultCode)}; console.log(openVault(${JSON.stringify(plain)}, []).refresh());`], { encoding: "utf8" }).trim();
  same("memory: a second brain outside git is ready, said to be fine, with how to keep a history", [/is ready; it is not kept in git, which is fine/.test(said), said.includes(`git -C ${plain} init`), /not a git folder/.test(said)], [true, true, false]);
} finally {
  await new Promise<void>((resolve) => { if (back.child.exitCode !== null) return resolve(); back.child.on("exit", () => resolve()); back.child.kill("SIGTERM"); });
  rmSync(dir, { recursive: true, force: true });
}

console.log(failed ? `${failed} memory check(s) failed` : "all memory checks passed");
process.exit(failed ? 1 : 0);
