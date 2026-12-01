#!/usr/bin/env node
/**
 * ═══ CHECKS: ONE SLACK APP, EVERY AGENT SPEAKS AS ITSELF (#600) ═══
 *
 * The owner, 30 Nov about 1:55 PM PST: adding an agent should not mean another Slack app. One Superpower app; the
 * manager (Max) and each worker (Ada, Ben, …) post under their own name and picture.
 *
 * First core's rules (core/contracts/team.ts): who speaks for a task, which worker a name is, a message addressed to
 * one agent, and a task asked of one worker kept for it. Then live: the board and the Slack front on the stand-in
 * Slack (proof/checks/slack-stand-in.ts), from an install written here:
 *   - the front's own lines are Max's; a task's lines are its worker's; every post carries a name and a picture;
 *   - "@Superpower Ben, …" becomes a task asked of Ben's worker: another worker may not take it, Ben's may;
 *   - "team add Zoe" adds an agent the owner can address at once.
 * The posts are kept in a file for the thread's picture (proof/checks/agent-names-picture.ts).
 * proof/guards/faults.mjs plants the mistakes this must catch ("agent-names: …").
 *
 *   node proof/checks/agent-names.ts [<file to keep the posts in>]
 */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addressedTo, boardClient, mayClaim, speakerOf, workerClient, workerOfName, type WireTask } from "../../core/index.ts";
import { lineSocket } from "../../common/socket.ts";
import { standInSlack } from "./slack-stand-in.ts";

let failed = 0;
function same(name: string, got: unknown, want: unknown): void {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed += 1;
  console.log(ok ? `ok    ${name}` : `FAIL  ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(read: () => T | Promise<T>, ok: (v: T) => boolean, ms = 6000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) { const v = await read(); if (ok(v) || Date.now() > end) return v; await wait(40); }
}

// ── core's rules ──
const team = { manager: "Max", names: ["Ada", "Ben", "Cleo"] };
same("team: a task's worker speaks for it, by its name", [speakerOf({ agent: "worker-2" }, team), speakerOf({ agent: "worker-1" }, team)], ["Ben", "Ada"]);
same("team: a task with no worker, or a worker past the names, is the manager's", [speakerOf({}, team), speakerOf({ agent: "worker-9" }, team), speakerOf({ agent: "lead" }, team)], ["Max", "Max", "Max"]);
same("team: a name is a worker (any case); the manager and strangers are not", [workerOfName("ben", team), workerOfName("Cleo", team), workerOfName("Max", team), workerOfName("Zed", team)], ["worker-2", "worker-3", null, null]);
same("team: \"@Superpower Ben, …\", \"Ben: …\" and \"ben …\" are addressed to Ben, with the rest as the ask",
  [addressedTo("<@U0BOT> Ben, write a size guide", team), addressedTo("Ben: fix the cart", team), addressedTo("ben make it faster", team)],
  [{ name: "Ben", worker: "worker-2", rest: "write a size guide" }, { name: "Ben", worker: "worker-2", rest: "fix the cart" }, { name: "Ben", worker: "worker-2", rest: "make it faster" }]);
same("team: a message not starting with a team name is no one's in particular (Max's)", [addressedTo("Benchmarks are slow", team), addressedTo("Make the shoe page faster", team), addressedTo("Max, how is it going", team)], [null, null, null]);
const asked = { id: 1, status: "open", runs: [], agent: "worker-2" } as unknown as WireTask;
same("team: a new task asked of Ben's worker is kept for it: another worker may not take it, Ben's may", [mayClaim(asked, "worker-1", Date.now()) !== null, mayClaim(asked, "worker-2", Date.now())], [true, null]);
same("team: once it has run, the usual rules apply again (another worker may take it up)", mayClaim({ ...asked, runs: [{ n: 1, agent: "worker-2", startedAt: 1, endedAt: 2 }] } as unknown as WireTask, "worker-1", Date.now()), null);

// ── live: the board and the Slack front on the stand-in Slack ──
const slack = await standInSlack();
const { calls } = slack;
const dir = mkdtempSync(join(tmpdir(), "superpower-names-"));
const channel = "C" + "0STANDIN1", owner = "U" + "0STANDIN3", bot = "U" + "0STANDBOT";
const sock = join(dir, "b.sock"), keys = join(dir, "slack.env"), file = join(dir, "install.json");
mkdirSync(join(dir, "projects", "shop"), { recursive: true });
writeFileSync(keys, `SLACK_BOT_TOKEN=${"xox" + "b-stand-in"}\nSLACK_APP_TOKEN=${"xap" + "p-stand-in"}\n`, { mode: 0o600 });
writeFileSync(file, JSON.stringify({
  version: 2, owner: "pat", github: { owner: "acme" },
  people: { pat: { name: "Pat", level: "owner", ids: { slack: owner } } },
  paths: { projects: join(dir, "projects"), work: join(dir, "work"), data: join(dir, "data"), secrets: dir },
  projects: { shop: { name: "Shop", goal: "Sell more shoes", reviewBy: "owner", manager: "lead", board: "superpower", folders: { code: join(dir, "projects", "shop") }, places: [{ front: "slack", channel }] } },
  front: { secretFile: join(dir, "secret"), slackKeysFile: keys, slackApi: slack.api },
  board: { name: "superpower", folder: join(dir, "board"), socket: sock },
  caps: { agentsAtOnce: 3 },
}));
function start(args: string[], ready: RegExp): Promise<{ child: ChildProcess; said: () => string; ready: boolean }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { env: { ...process.env, SUPERPOWER_INSTALL: file }, stdio: ["pipe", "pipe", "pipe"] });
    let said = "";
    const hear = (c: Buffer) => { said += c.toString(); if (ready.test(said)) resolve({ child, said: () => said, ready: true }); };
    child.stdout!.on("data", hear);
    child.stderr!.on("data", hear);
    child.on("exit", () => resolve({ child, said: () => said, ready: false }));
  });
}
const stop = (c: ChildProcess) => new Promise<void>((r) => { if (c.exitCode !== null) return r(); c.on("exit", () => r()); c.kill("SIGTERM"); });
const bin = (f: string) => new URL(`../../bin/${f}`, import.meta.url).pathname;
const posts = () => calls.filter((x) => x.method === "chat.postMessage" || x.method === "chat.postEphemeral");
const who = (c: { params: Record<string, any> }) => String(c.params.username ?? "");

const procs: ChildProcess[] = [];
try {
  const board = await start([bin("board.ts"), "superpower", join(dir, "board"), sock], /ready on/);
  procs.push(board.child);
  const fronts = await start([bin("fronts.ts"), "slack"], /front slack ready/);
  procs.push(fronts.child);
  await until(() => slack.connected(), (s) => s);
  const wire = lineSocket(sock, { name: "board", timeoutMs: 5000, retryMs: 60_000 });
  const c = boardClient("superpower", wire), w = workerClient("superpower", wire);

  // Max takes the ask; Ada (worker-1) starts it and speaks in its thread as herself.
  slack.message({ user: owner, text: "Make the shoe page load faster", ts: "500.1", channel });
  const t1 = (await until(() => c.tasks(), (l) => l.length > 0))[0]!;
  const ack = await until(() => posts().filter((p) => p.params.thread_ts === "500.1"), (l) => l.length > 0);
  same("live: the team takes the owner's ask as Max (Superpower)", who(ack[0]!), "Max (Superpower)");
  await w.claim(t1.id, "worker-1", "check", 60_000);
  const started = await until(() => posts().filter((p) => p.params.thread_ts === "500.1"), (l) => l.length > 1);
  same("live: when Ada's worker starts it, the line in its thread is Ada's", who(started.at(-1)!), "Ada (Superpower)");

  // "@Superpower Ben, …": a task asked of Ben's worker, kept for it.
  slack.message({ user: owner, text: `<@${bot}> Ben, write a size guide`, ts: "600.1", channel });
  const t2 = await until(async () => (await c.tasks()).find((t) => t.id !== t1.id), (t) => !!t);
  const full2 = t2 ? await c.task(t2.id) : ({} as WireTask);
  same("live: \"@Superpower Ben, …\" becomes a task asked of Ben's worker, titled from the rest", [full2.agent, full2.title?.includes("write a size guide"), full2.ask?.words], ["worker-2", true, `<@${bot}> Ben, write a size guide`]);
  const ack2 = await until(() => posts().filter((p) => p.params.thread_ts === "600.1"), (l) => l.length > 0);
  same("live: Ben answers it himself", who(ack2[0]!), "Ben (Superpower)");
  const refused = await w.claim(full2.id, "worker-1", "check", 60_000).then(() => "taken", (e: Error) => e.message);
  same("live: Ada's worker may not take Ben's task", /asked of worker-2/.test(String(refused)), true);
  await w.claim(full2.id, "worker-2", "check", 60_000);
  const benStarted = await until(() => posts().filter((p) => p.params.thread_ts === "600.1"), (l) => l.length > 1);
  same("live: Ben's worker takes it, and its start is Ben's", who(benStarted.at(-1)!), "Ben (Superpower)");

  // The front's own lines (the rules, someone else's refused step) are Max's.
  const beforeRules = posts().length;
  slack.message({ user: owner, text: "rules", ts: "700.1", channel });
  const rules = await until(() => posts().slice(beforeRules), (l) => l.length > 0);
  same("live: the front's own lines (the rules, said in the channel) are Max's", rules[0] ? who(rules[0]) : "nothing posted", "Max (Superpower)");

  // An agent added to the team can be addressed at once.
  slack.message({ user: owner, text: "team add Zoe", ts: "800.1", channel });
  const added = await until(() => posts().filter((p) => p.params.thread_ts === "800.1"), (l) => l.length > 0);
  same("live: \"team add Zoe\" adds her, and she says hello herself", [who(added[0]!), /Zoe/.test(String(added[0]?.params.text ?? ""))], ["Zoe (Superpower)", true]);
  same("live: the install keeps her name", (JSON.parse(readFileSync(file, "utf8")).team?.names ?? []).includes("Zoe"), true);
  slack.message({ user: owner, text: "Zoe, tidy the product photos", ts: "900.1", channel });
  const t4 = await until(async () => (await c.tasks()).find((t) => t.title.includes("tidy the product photos")), (t) => !!t);
  same("live: a message to Zoe straight away is a task asked of her worker", t4 ? (await c.task(t4.id)).agent : null, "worker-4");

  // Every post: a name and a picture.
  const all = posts();
  same("live: every post carries a name ending \"(Superpower)\" and a picture", all.filter((p) => !/\(Superpower\)$/.test(who(p)) || !/\/avatar\/[A-Za-z]+\.png$/.test(String(p.params.icon_url ?? ""))).length, 0);
  if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify(all.map((p) => ({ thread: p.params.thread_ts ?? null, who: who(p), icon: p.params.icon_url, text: p.params.text })), null, 2));
} finally {
  for (const p of procs) await stop(p);
  await slack.close();
  rmSync(dir, { recursive: true, force: true });
}
console.log(failed ? `${failed} agent-names check(s) failed` : "all agent-names checks passed");
process.exit(failed ? 1 : 0);
