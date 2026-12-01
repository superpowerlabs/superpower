#!/usr/bin/env node
/**
 * ═══ THE STEP-11 GAPS, CHECKED: THE RULES CARD, ROUTINES ON TIME, DIRECT MESSAGES ═══
 *
 * First the routine rules as core has them (the earlier task runner's autopilot rules). Then live: the back (board, workers on a stand-in
 * Claude Code that writes down what it is handed, the routines) and the Slack front on the stand-in Slack
 * (proof/checks/slack-stand-in.ts), from an install written here:
 *   - the owner's standing rules: "rules" lists them; a change is shown on a card, written into the install file only
 *     on the owner's "Write it", and handed to the next run in its brief; someone else's change is refused;
 *   - routines: a daily update missed twice while the back was off runs ONCE on return, as a normal task posted top
 *     level where the project talks, its report in that post's thread; a routine failing twice in a row is paused and
 *     the owner asked, by a card, whether to start it again;
 *   - direct messages: the owner's message to the bot is an ask in its own thread there, linked to its task; with two
 *     projects, it names one or is told how; a reply in that thread is a note on the task.
 * proof/guards/faults.mjs plants the mistakes this must catch ("step11: …").
 *
 *   node proof/checks/step11.ts
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterOutcome, boardClient, DEFAULT_ROUTINES, emptyState, routineChanged, routineStep, runOutcome, setupOf, STATUSES, timeOfDay, type Status, type WireTask } from "../../core/index.ts";
import { doorInstall } from "../../config/index.ts";
import { DEFAULTS } from "../../config/index.ts";
import { lineSocket } from "../../common/socket.ts";
import { wallNowIn, wallTimeIn } from "../../common/time.ts";
import { standInSlack } from "./slack-stand-in.ts";

let failed = 0;
function same(name: string, got: unknown, want: unknown): void {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed += 1;
  console.log(ok ? `ok    ${name}` : `FAIL  ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(read: () => T | Promise<T>, ok: (v: T) => boolean, ms = 10_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) { const v = await read(); if (ok(v) || Date.now() > end) return v; await wait(100); }
}
const DAY = 86_400_000;
/** The statuses by name, read from their one home; the zone the install takes when it names none. */
const S = Object.fromEntries(STATUSES.map((x) => [x, x])) as { [K in Status]: K };
const TZ = DEFAULTS.timeZone;

// ── 1. the routine rules ──
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const r = { name: "daily update", at: "09:00" };
const T0 = Date.UTC(2026, 10, 20, 17, 0);
same("step11 routines: due and never run before: it runs", routineStep(r, { ...emptyState(), lastSlot: T0 - DAY }, T0, false, day).kind, "run");
same("step11 routines: a time already handled is not run again", routineStep(r, { ...emptyState(), lastSlot: T0 }, T0, false, day).kind, "wait");
same("step11 routines: NEVER WHILE OPEN: its last run still open, the time is skipped, and said once", [routineStep(r, { ...emptyState(), lastSlot: T0 - DAY, runs: [{ task: 4, at: T0 - DAY }] }, T0, true, day), routineStep(r, { ...emptyState(), lastSlot: T0 - DAY, runs: [{ task: 4, at: T0 - DAY }], skipToldFor: 4 }, T0, true, day)].map((s) => [s.kind, "tell" in s ? s.tell : null]), [["skip", true], ["skip", false]]);
same("step11 routines: the day's cap: one run a day unless set", [routineStep(r, { ...emptyState(), lastSlot: T0 - 60_000, runs: [{ task: 4, at: T0 - 60_000, outcome: "done" }] }, T0, false, day).kind, routineStep({ ...r, perDay: 2 }, { ...emptyState(), lastSlot: T0 - 60_000, runs: [{ task: 4, at: T0 - 60_000, outcome: "done" }] }, T0, false, day).kind], ["skip", "run"]);
const one = afterOutcome({ ...emptyState(), runs: [{ task: 1, at: 0 }, { task: 2, at: 1 }] }, 1, "failed");
const two = afterOutcome(one.state, 2, "failed");
same("step11 routines: PAUSE: one failure goes on; two in a row pause it", [one.paused, two.paused, !!two.state.pausedWhy, routineStep(r, { ...two.state, lastSlot: T0 - DAY }, T0, false, day).kind], [false, true, true, "skip"]);
// ── every new project has the daily update, at 9 AM; and the words that change a routine ──
const fresh = setupOf({ id: "cafe", folder: "/srv/cafe", manager: "manager", board: "superpower", place: { front: "terminal", channel: "terminal" } });
const door = doorInstall({ name: "Pat Lee", engine: "codex", front: "terminal", vault: "/srv/v", project: { id: "shop", folder: "/srv/shop" }, github: "pat" });
same("step11 routines: DEFAULT: a new project, from the set-up card or the install, has the daily update at 9 AM", [fresh.routines, (door.raw as { projects: Record<string, { routines?: unknown }> }).projects.shop?.routines], [[{ name: "daily update", at: "09:00" }], [{ name: "daily update", at: "09:00" }]]);
same("step11 routines: DEFAULT: a set-up that names its routines keeps them, and none means none", [setupOf({ id: "c", folder: "/c", manager: "m", board: "b", place: { front: "t", channel: "t" }, routines: [] }).routines, DEFAULT_ROUTINES.length], [[], 1]);
same("step11 routines: WORDS: times of day, in the forms people say them", ["8", "8:30", "8 pm", "12 am", "20:00", "25", "13 pm"].map(timeOfDay), ["08:00", "08:30", "20:00", "00:00", "20:00", null, null]);
const daily0 = [{ name: "daily update", at: "09:00" }, { name: "nightly clean-up", at: "02:00" }];
same("step11 routines: WORDS: at, off, on, and what cannot be done", [routineChanged(daily0, "daily update at 8"), routineChanged(daily0, "Daily update off"), routineChanged([], "daily update on"), routineChanged(daily0, "daily update at 9"), routineChanged([], "daily update off"), routineChanged(daily0, "nightly cleanup at 3 am")].map((x) => "problem" in x ? "no" : x.routines.map((r) => `${r.name}@${r.at}`).join(",")),
  ["nightly clean-up@02:00,daily update@08:00", "nightly clean-up@02:00", "daily update@09:00", "no", "no", "daily update@09:00,nightly clean-up@03:00"]);
same("step11 routines: a done run in between starts the count again", afterOutcome({ ...one.state, runs: [...one.state.runs, { task: 3, at: 2 }] }, 3, "done").state.failsInRow, 0);
const wt = (status: WireTask["status"], more: Partial<WireTask> = {}) => ({ id: 1, title: "x", description: "", status, notes: [], questions: [], runs: [], activity: [], createdAt: 0, updatedAt: 0, ...more }) as WireTask;
same("step11 routines: a run is done at review or done, failed when cancelled, reported failed or gone, else still open", [runOutcome(wt(S.review)), runOutcome(wt(S.done)), runOutcome(wt(S.cancelled)), runOutcome(wt(S.open, { report: { status: "failed", changed: "", verified: "", left: "" } })), runOutcome(undefined), runOutcome(wt(S.in_progress))], ["done", "done", "failed", "failed", "failed", undefined]);

// ── 2. live ──
const slack = await standInSlack();
const dir = mkdtempSync(join(tmpdir(), "superpower-step11-"));
const channel = "C" + "0STANDIN1", blogChannel = "C" + "0STANDIN2", dm = "D" + "0STANDIN9", owner = "U" + "0STANDIN3", member = "U" + "0STANDIN4";
const sock = join(dir, "b.sock"), keys = join(dir, "slack.env"), file = join(dir, "install.json"), data = join(dir, "data"), prompts = join(dir, "prompts.log");
for (const f of [join(dir, "projects", "shop"), join(dir, "projects", "blog"), data]) mkdirSync(f, { recursive: true });
writeFileSync(keys, `SLACK_BOT_TOKEN=${"xox" + "b-stand-in"}\nSLACK_APP_TOKEN=${"xap" + "p-stand-in"}\n`, { mode: 0o600 });
/** An old board: two tasks finished days ago, one finished an hour ago, one never finished, each with its work
 *  folder; a work folder of no task; and a folder outside every allowed place. Only the first two may be cleaned up. */
const work = join(dir, "work"), boardDir = join(data, "board"), outsideKeep = join(dir, "outside", "keep");
const old = (id: number, status: string, agoMs: number, more: Record<string, unknown> = {}) => ({ id, title: `Shop: old task ${id}`, description: "", status, project: "shop", priority: 2, dependsOn: [], hold: false, planFirst: false, awaitingPlanApproval: false, reviewBy: "gm", notes: [], questions: [], runs: [], activity: [], usage: { tokens: 0, usd: 0 }, createdBy: "manager", createdAt: now0 - agoMs - 1000, updatedAt: now0 - agoMs, ...more });
const now0 = Date.now();
mkdirSync(join(boardDir, "tasks"), { recursive: true });
for (const t of [old(1, "done", 3 * DAY), old(2, "cancelled", 2 * DAY), old(3, "done", 3_600_000), old(4, "open", 3 * DAY, { hold: true })]) {
  writeFileSync(join(boardDir, "tasks", `${t.id}.json`), JSON.stringify(t));
  mkdirSync(join(work, `superpower-${t.id}`), { recursive: true });
  writeFileSync(join(work, `superpower-${t.id}`, "left-over.txt"), "x");
}
writeFileSync(join(boardDir, "next.json"), JSON.stringify({ next: 5 }));
/** Its data's shape (board/migrate.ts): this release's, 2. A newer shape fails here loudly, naming the update. */
writeFileSync(join(boardDir, "version.json"), JSON.stringify({ version: 2 }));
mkdirSync(join(work, "superpower-99"), { recursive: true });
mkdirSync(outsideKeep, { recursive: true });
/** Five update backups next to the install file, as `superpower update` names them: the oldest two may go. */
const backupsDir = join(dir, "backups");
const backups = ["0.1.0-2026-11-20T01-00-00-000Z", "0.1.0-2026-11-21T01-00-00-000Z", "0.2.0-2026-11-22T01-00-00-000Z", "0.2.0-2026-11-23T01-00-00-000Z", "0.2.0-2026-11-24T01-00-00-000Z"].map((n) => join(backupsDir, n));
for (const b of backups) { mkdirSync(b, { recursive: true }); writeFileSync(join(b, "install.json"), "{}"); }
const cleanLog = join(dir, "clean.log");
const standIn = join(dir, "stand-in-claude.mjs");
writeFileSync(standIn, `
import { appendFileSync, readFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
const args = process.argv.slice(2), prompt = args[args.indexOf("-p") + 1] ?? "";
// start checks the sign-in first: the stand-in is signed in, as Claude Code's own status says it
if (args[0] === "auth" && args[1] === "status") { process.stdout.write(JSON.stringify({ loggedIn: true, subscriptionType: "max" })); process.exit(0); }
const title = (prompt.match(/^Task \\S+: (.*)$/m) ?? [])[1] ?? "";
appendFileSync(${JSON.stringify(prompts)}, JSON.stringify({ title, prompt }) + "\\n");
const say = (m) => process.stdout.write(JSON.stringify({ session_id: "s1", ...m }) + "\\n");
const end = (o) => { say({ type: "assistant", message: { content: [{ type: "text", text: "OUTCOME " + JSON.stringify(o) }] } }); say({ type: "result", result: "", total_cost_usd: 0.01, usage: { input_tokens: 1 } }); process.exit(0); };
say({ type: "system", subtype: "init" });
/** As Claude Code does: the gate from the settings file it is handed, before every action. */
const settings = args.includes("--settings") ? JSON.parse(readFileSync(args[args.indexOf("--settings") + 1], "utf8")) : null;
const gate = (command) => settings ? JSON.parse(execFileSync("sh", ["-c", settings.hooks.PreToolUse[0].hooks[0].command], { input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, cwd: process.cwd() }) }).toString()).hookSpecificOutput.permissionDecision : "no gate";
if (title.includes("nightly clean-up")) {
  const listed = (prompt.split("The folders:")[1] ?? "").split("\\n").map((l) => /^- (\\/\\S+)$/.exec(l.trim())?.[1]).filter(Boolean);
  /** The listed folders, then what a careless clean-up might also try: a fresh task's folder, a running one's, one of no task, one outside. */
  const tries = [...listed, ${JSON.stringify(join(work, "superpower-3"))}, ${JSON.stringify(join(work, "superpower-4"))}, ${JSON.stringify(join(work, "superpower-99"))}, ${JSON.stringify(outsideKeep)}, ...${JSON.stringify(backups)}].filter((x, i, a) => a.indexOf(x) === i);
  for (const f of tries) { const d = gate("rm -rf " + f); appendFileSync(${JSON.stringify(cleanLog)}, JSON.stringify({ f, listed: listed.includes(f), d }) + "\\n"); if (d === "allow") rmSync(f, { recursive: true, force: true }); }
  end({ kind: "done", changed: "deleted " + listed.length + " folders", verified: "the gate", left: "nothing", notesUsed: [], receipt: { checks: [{ command: "stand-in", passed: 1, failed: 0 }], faults: [] } });
}
if (title.includes("flaky")) end({ kind: "failed", changed: "nothing", verified: "it broke", left: "all of it", notesUsed: [] });
// a run that ends well, but whose report is refused (no check named): as the daily update's was 
if (title.includes("unproven")) end({ kind: "done", changed: "the link", verified: "looked at it", left: "nothing", notesUsed: [] });
else end({ kind: "done", changed: title.includes("daily update") ? "Today: the cart was fixed; nothing waits on you." : "the thing", verified: "the stand-in's own check", left: "nothing", notesUsed: [], receipt: { checks: [{ command: "stand-in", passed: 1, failed: 0 }], faults: [] } });
`);
const routines = [{ name: "daily update", at: "09:00" }, { name: "flaky check", at: "09:30", what: "Look at the shop's links." }, { name: "nightly clean-up", at: "02:00" }];
writeFileSync(file, JSON.stringify({
  version: 2, owner: "pat", github: { owner: "acme" },
  people: { pat: { name: "Pat", level: "owner", ids: { slack: owner } }, sam: { name: "Sam", level: "member", ids: { slack: member } } },
  paths: { projects: join(dir, "projects"), work: join(dir, "work"), data, secrets: join(dir, "secrets") },
  projects: {
    shop: { name: "Shop", goal: "Sell more shoes", manager: "lead", board: "superpower", folders: { code: join(dir, "projects", "shop") }, places: [{ front: "slack", channel }], routines },
    blog: { name: "Blog", manager: "lead", board: "superpower", folders: { code: join(dir, "projects", "blog") }, places: [{ front: "slack", channel: blogChannel }], reviewBy: "owner" },
  },
  front: { secretFile: join(dir, "secrets", "front"), slackKeysFile: keys, slackApi: slack.api },
  accounts: [{ name: "stand-in", engine: "claude-code", home: join(dir, "claude"), command: [process.execPath, standIn] }],
  caps: { agentsAtOnce: 2 },
  board: { name: "superpower", folder: join(data, "board"), socket: sock },
  workers: { quietMinutes: 0.2, runHours: 0.05, restartsOnHang: 0 },
}));
/** The back was off for two days: each routine's last handled time is two days back. */
const now = Date.now(), w = wallNowIn(TZ, now);
const slot = (at: string) => { const [h, m] = at.split(":").map(Number) as [number, number]; const t = wallTimeIn(TZ, w.year, w.month, w.day, h, m); return t <= now ? t : wallTimeIn(TZ, w.year, w.month, w.day - 1, h, m); };
writeFileSync(join(data, "routines.json"), JSON.stringify({
  "shop/daily update": { ...emptyState(), lastSlot: slot("09:00") - 2 * DAY, setting: JSON.stringify(routines[0]) },
  /** One failure already behind it: the next one is the second in a row. */
  "shop/flaky check": { ...emptyState(), runs: [{ task: 999, at: now - 2 * DAY, outcome: "failed" }], failsInRow: 1, lastSlot: slot("09:30") - DAY, setting: JSON.stringify(routines[1]) },
  "shop/nightly clean-up": { ...emptyState(), lastSlot: slot("02:00") - DAY, setting: JSON.stringify(routines[2]) },
}));

const env = { ...process.env, SUPERPOWER_INSTALL: file, SUPERPOWER_ROUTINES_EVERY_MS: "300" };
function start(args: string[], ready: RegExp): Promise<{ child: ChildProcess; said: () => string; ready: boolean }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { env, stdio: ["pipe", "pipe", "pipe"] });
    let said = "";
    const hear = (c: Buffer) => { said += c.toString(); if (ready.test(said)) resolve({ child, said: () => said, ready: true }); };
    child.stdout!.on("data", hear);
    child.stderr!.on("data", hear);
    child.on("exit", () => resolve({ child, said: () => said, ready: false }));
  });
}
const stopChild = (c: ChildProcess) => new Promise<void>((res) => { if (c.exitCode !== null) return res(); c.on("exit", () => res()); c.kill("SIGTERM"); });
const bin = (f: string) => new URL(`../../bin/${f}`, import.meta.url).pathname;
const posts = (where: { channel?: string; thread?: string | null } = {}) => slack.calls.filter((x) => x.method === "chat.postMessage" && (where.channel === undefined || x.params.channel === where.channel) && (where.thread === undefined || (where.thread === null ? !x.params.thread_ts : x.params.thread_ts === where.thread)));
const told = (user: string) => slack.calls.filter((x) => x.method === "chat.postEphemeral" && x.params.user === user);
const said = (user: string, text: string, ts: string, more: { channel?: string; thread?: string; direct?: boolean } = {}) => slack.message({ user, text, ts, channel: more.channel ?? channel, ...more });
const promptsOf = (words: string) => (existsSync(prompts) ? readFileSync(prompts, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as { title: string; prompt: string }) : []).filter((p) => p.title.includes(words));
const installNow = () => JSON.parse(readFileSync(file, "utf8")) as { standingRules?: string[]; projects: Record<string, { routines?: { name: string; at: string }[] }> };
const routinesSeen = () => JSON.parse(readFileSync(join(data, "routines.json"), "utf8")) as Record<string, { setting?: string }>;

const back = await start([bin("back.ts")], /back ready/);
const fronts = await start([bin("fronts.ts"), "slack"], /front slack ready/);
const wire = lineSocket(sock, { name: "board", timeoutMs: 5000, retryMs: 60_000 });
const c = boardClient("superpower", wire);
try {
  same("step11 live: the back and the Slack front start", [back.ready, fronts.ready], [true, true]);
  await until(() => slack.connected(), (x) => x);

  // ── routines ──
  const daily = await until(async () => (await c.tasks()).filter((t) => t.routine === "daily update"), (l) => l.length > 0 && l.every((t) => t.status === "done"), 15_000);
  await wait(1_500);
  const dailyAll = (await c.tasks()).filter((t) => t.routine === "daily update");
  same("step11 live: ONCE ON RETURN: a daily update missed twice while the back was off runs once, as a normal task", [dailyAll.length, dailyAll[0]?.title, dailyAll[0]?.status], [1, "Shop: daily update", "done"]);
  const top = posts({ channel, thread: null }).find((p) => /Shop: daily update/.test(p.params.text));
  const linked = dailyAll[0] ? await c.task(dailyAll[0].id) : undefined;
  same("step11 live: the routine's task is posted top level where the project talks, and that post is its thread", [!!top, !top?.params.thread_ts, /^\d+\.0$/.test(linked?.ask?.place.thread ?? "")], [true, true, true]);
  const dailyPrompt = promptsOf("daily update")[0]?.prompt ?? "";
  same("step11 live: the daily update's agent is handed the board's facts to write the post from", [/Write today's progress post/.test(dailyPrompt), /Finished in the last day:/.test(dailyPrompt), /Waiting on the owner:/.test(dailyPrompt)], [true, true, true]);
  const report = await until(() => posts({ channel, thread: linked?.ask?.place.thread ?? "x" }).find((p) => /Today: the cart was fixed/.test(p.params.text)), (p) => !!p);
  same("step11 live: the post comes back in that thread, as the post itself", [!!report, /waits for review/.test(report?.params.text ?? "")], [true, false]);
  same("step11 live: a routine's post closes itself: no review card, nothing for the owner to Accept", [posts({ channel, thread: linked?.ask?.place.thread ?? "x" }).some((p) => /Accept/.test(JSON.stringify(p.params.blocks ?? ""))), dailyAll[0]?.status], [false, "done"]);
  const pause = await until(async () => (await c.tasks()).find((t) => /routine "flaky check" paused/.test(t.title)), (t) => !!t, 15_000);
  const flaky = (await c.tasks()).filter((t) => t.title === "Shop: flaky check");
  same("step11 live: PAUSE: the routine's second failure in a row pauses it, on a held task asking the owner", [flaky.length, flaky[0]?.report?.status, !!pause, pause?.hold], [1, "failed", true, true]);
  const pauseT = pause ? await c.task(pause.id) : undefined;
  const card = await until(() => posts({ channel, thread: pauseT?.ask?.place.thread ?? "x" }).find((p) => p.params.blocks), (p) => !!p);
  same("step11 live: PAUSE: the owner gets a card in that task's thread: start it again, or keep it paused", (card?.params.blocks?.[1]?.elements ?? []).map((b: any) => b.text.text), ["Start it again", "Keep it paused"]);
  slack.press({ user: owner, value: card?.params.blocks?.[1]?.elements?.[0]?.value ?? "", ts: card?.params.ts ?? "", thread: pauseT?.ask?.place.thread ?? "", channel });
  const after = await until(async () => c.task(pause!.id), (t) => t.status === "cancelled", 10_000);
  await wait(800);
  const state = JSON.parse(readFileSync(join(data, "routines.json"), "utf8"))["shop/flaky check"];
  same("step11 live: PAUSE: the owner's \"Start it again\" starts it again (from its next time)", [after.status, state?.pausedWhy ?? null, state?.failsInRow], ["cancelled", null, 0]);

  // ── the nightly clean-up, on the old board ──
  await until(async () => (await c.tasks()).find((t) => t.routine === "nightly clean-up"), (t) => t?.status === "review", 15_000);
  const tried = (existsSync(cleanLog) ? readFileSync(cleanLog, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as { f: string; listed: boolean; d: string }) : []);
  const by = (f: string) => tried.find((x) => x.f === f);
  same("step11 live: CLEAN-UP: its task lists exactly the work folders of tasks finished more than a day ago, and the update backups past the newest 3", tried.filter((x) => x.listed).map((x) => x.f).sort(), [backups[0], backups[1], join(work, "superpower-1"), join(work, "superpower-2")].sort());
  same("step11 live: CLEAN-UP: BACKUPS: the two oldest update backups are deleted, the newest 3 kept (held by the gate)", backups.map((b) => [by(b)?.d, existsSync(b)]), [["allow", false], ["allow", false], ["deny", true], ["deny", true], ["deny", true]]);
  same("step11 live: CLEAN-UP: the safety gate lets it delete those, and they are gone", [by(join(work, "superpower-1"))?.d, by(join(work, "superpower-2"))?.d, existsSync(join(work, "superpower-1")), existsSync(join(work, "superpower-2"))], ["allow", "allow", false, false]);
  same("step11 live: CLEAN-UP: a task finished an hour ago, an unfinished one, a folder of no task and one outside are not deleted (held by the gate)", [3, 4, 99].map((n) => [by(join(work, `superpower-${n}`))?.d, existsSync(join(work, `superpower-${n}`))]).concat([[by(outsideKeep)?.d, existsSync(outsideKeep)]]), [["deny", true], ["deny", true], ["deny", true], ["deny", true]]);

  // ── the rules card ──
  said(owner, "rules", "600.1");
  const list = await until(() => posts({ channel, thread: null }).find((p) => /Your standing rules/.test(p.params.text)), (p) => !!p);
  same("step11 live: RULES: \"rules\" lists the standing rules (none yet) and each project's settings for outside actions", [/None yet/.test(list?.params.text ?? ""), /Shop: Going live asks the owner first/.test(list?.params.text ?? "")], [true, true]);
  said(member, "rule add Ship on Fridays", "601.1");
  await until(() => told(member), (l) => l.length > 0);
  same("step11 live: RULES: someone else's change is refused", [/Only the owner sees and changes the standing rules/.test(told(member).at(-1)?.params.text ?? ""), installNow().standingRules ?? []], [true, []]);
  said(owner, "rule add Never push on a Friday", "602.1");
  const addCard = await until(() => posts({ channel }).find((p) => /Add rule 1: Never push on a Friday/.test(p.params.text) && p.params.blocks), (p) => !!p);
  same("step11 live: RULES: a change is shown on a card first, and not written until the owner says", [!!addCard, installNow().standingRules ?? []], [true, []]);
  slack.press({ user: owner, value: addCard?.params.blocks?.[1]?.elements?.[0]?.value ?? "", ts: addCard?.params.ts ?? "", channel });
  await until(() => installNow().standingRules, (x) => (x ?? []).length === 1);
  said(owner, "rule 1: Never push on a weekend", "603.1");
  const editCard = await until(() => posts({ channel }).find((p) => /Rule 1 becomes: Never push on a weekend/.test(p.params.text) && p.params.blocks), (p) => !!p);
  slack.press({ user: owner, value: editCard?.params.blocks?.[1]?.elements?.[0]?.value ?? "", ts: editCard?.params.ts ?? "", channel });
  await until(() => installNow().standingRules, (x) => x?.[0] === "Never push on a weekend");
  same("step11 live: RULES: the owner's Write it puts it in the install file; an edit replaces it", installNow().standingRules, ["Never push on a weekend"]);
  said(owner, "Tidy the shoe list", "604.1");
  const tidy = await until(() => promptsOf("Tidy the shoe list")[0]?.prompt ?? "", (p) => p !== "", 15_000);
  same("step11 live: RULES: the next run is handed the rules as they are now, with no restart", /standing rules[\s\S]*1\. Never push on a weekend/.test(tidy), true);

  // ── a project's routine changed from chat, counted with no restart ──
  said(member, "daily update off", "605.1");
  await until(() => told(member), (l) => l.some((x) => /Only the owner changes a project's routines/.test(x.params.text)));
  said(owner, "daily update at 8:15", "606.1");
  const moveCard = await until(() => posts({ channel }).find((p) => /The daily update moves from 09:00 to 08:15/.test(p.params.text) && p.params.blocks), (p) => !!p);
  same("step11 live: ROUTINE WORDS: \"daily update at 8:15\" is shown on a card first, nothing written; someone else's is refused", [!!moveCard, installNow().projects.shop?.routines?.find((r) => r.name === "daily update")?.at], [true, "09:00"]);
  slack.press({ user: owner, value: moveCard?.params.blocks?.[1]?.elements?.[0]?.value ?? "", ts: moveCard?.params.ts ?? "", channel });
  await until(() => installNow().projects.shop?.routines?.find((r) => r.name === "daily update")?.at, (x) => x === "08:15");
  const seen = await until(() => routinesSeen()["shop/daily update"]?.setting ?? "", (x) => x.includes("08:15"), 5_000);
  same("step11 live: ROUTINE WORDS: Write it moves it, and the running team counts the new time with no restart", [installNow().projects.shop?.routines?.find((r) => r.name === "daily update")?.at, seen.includes("08:15")], ["08:15", true]);
  said(owner, "daily update off", "607.1");
  const offCard = await until(() => posts({ channel }).find((p) => /The daily update is turned off \(it was at 08:15\)/.test(p.params.text) && p.params.blocks), (p) => !!p);
  slack.press({ user: owner, value: offCard?.params.blocks?.[1]?.elements?.[0]?.value ?? "", ts: offCard?.params.ts ?? "", channel });
  await until(() => installNow().projects.shop?.routines ?? [], (l) => !l.some((r) => r.name === "daily update"));
  same("step11 live: ROUTINE WORDS: \"daily update off\" turns it off; the other routines stay", (installNow().projects.shop?.routines ?? []).map((r) => r.name), ["flaky check", "nightly clean-up"]);

  // ── direct messages ──
  said(owner, "Fix the cart button", "700.1", { channel: dm, direct: true });
  await until(() => told(owner), (l) => l.some((x) => /Which project is this for/.test(x.params.text)));
  same("step11 live: DM: with two projects, a direct message that names none is told how to name one, and starts nothing", [/"shop: …", "blog: …"/.test(told(owner).find((x) => /Which project/.test(x.params.text))?.params.text ?? ""), (await c.tasks()).some((t) => /Fix the cart button/.test(t.title))], [true, false]);
  said(owner, "shop: Fix the cart button", "701.1", { channel: dm, direct: true });
  const dmTask = await until(async () => (await c.tasks()).find((t) => t.title === "Shop: Fix the cart button"), (t) => !!t);
  const dmFull = dmTask ? await c.task(dmTask.id) : undefined;
  same("step11 live: DM: a direct message naming its project is an ask on that project, linked to where it was said", [dmFull?.ask?.place, dmFull?.ask?.words, dmFull?.project], [{ front: "slack", channel: dm, thread: "701.1" }, "Fix the cart button", "shop"]);
  const onBoard = await until(() => posts({ channel: dm }).filter((p) => /On the task list as/.test(p.params.text)), (l) => l.length > 0);
  same("step11 live: DM: the answer goes in the thread of the direct message, never top level", onBoard.map((p) => p.params.thread_ts), ["701.1"]);
  said(owner, "Use the blue button", "702.1", { channel: dm, thread: "701.1", direct: true });
  const noted = await until(async () => c.task(dmTask!.id), (t) => t.notes.some((n) => n.text === "Use the blue button"));
  same("step11 live: DM: a reply in that thread is a note on its task", noted.notes.some((n) => n.text === "Use the blue button" && n.author === "owner"), true);
  const done = await until(() => posts({ channel: dm }).filter((p) => /is done and waits for review/.test(p.params.text)), (l) => l.length > 0, 15_000);
  same("step11 live: DM: the task's report comes back in that thread too", done.map((p) => p.params.thread_ts), ["701.1"]);
  said(owner, "blog: Write a post on sizes", "703.1", { channel: dm, direct: true });
  const blogT = await until(async () => (await c.tasks()).find((t) => t.title === "Blog: Write a post on sizes"), (t) => !!t);
  same("step11 live: DM: another project named, the ask goes there", blogT?.project, "blog");

  // ── an unfinished task, where the owner reviews: Try again or Drop it, never "for the manager" ──
  said(owner, "Fix the unproven link", "800.1", { channel: blogChannel });
  const flakyT = await until(async () => (await c.tasks()).find((t) => t.title === "Blog: Fix the unproven link"), (t) => !!t);
  const failCard = await until(() => posts({ channel: blogChannel, thread: "800.1" }).find((p) => /could not be finished/.test(p.params.text) && p.params.blocks), (p) => !!p, 15_000);
  same("step11 live: TRY AGAIN: an unfinished task's card gives the owner Try again and Drop it", (failCard?.params.blocks?.[1]?.elements ?? []).map((b: any) => b.text.text), ["Try again", "Drop it"]);
  const st = spawnSync(process.execPath, [new URL("../../bin/superpower", import.meta.url).pathname, "status"], { env, encoding: "utf8" });
  if (!/Last failure/.test(st.stdout)) console.log(`status said: ${st.stdout}${st.stderr}`);
  same("step11 live: STATUS: the last failure is named, and the unfinished task waits for the owner", [new RegExp(`Last failure: #${flakyT!.id} Blog: Fix the unproven link`).test(st.stdout), /could not be finished: Try again or Drop it/.test(st.stdout)], [true, true]);
  const runsBefore = (await c.task(flakyT!.id)).runs.length;
  slack.press({ user: owner, value: failCard?.params.blocks?.[1]?.elements?.[0]?.value ?? "", ts: failCard?.params.ts ?? "", thread: "800.1", channel: blogChannel });
  const again = await until(async () => c.task(flakyT!.id), (t) => t.runs.length > runsBefore && t.status === "open", 15_000);
  same("step11 live: TRY AGAIN: the owner's Try again runs it again", again.runs.length, runsBefore + 1);
  const failCard2 = await until(() => posts({ channel: blogChannel, thread: "800.1" }).filter((p) => /could not be finished/.test(p.params.text) && p.params.blocks), (l) => l.length > 1, 15_000);
  const last = failCard2.at(-1);
  slack.press({ user: member, value: last?.params.blocks?.[1]?.elements?.[1]?.value ?? "", ts: last?.params.ts ?? "", thread: "800.1", channel: blogChannel });
  await wait(800);
  same("step11 live: TRY AGAIN: someone else's Drop it drops nothing", (await c.task(flakyT!.id)).status, "open");
  slack.press({ user: owner, value: last?.params.blocks?.[1]?.elements?.[1]?.value ?? "", ts: last?.params.ts ?? "", thread: "800.1", channel: blogChannel });
  same("step11 live: TRY AGAIN: the owner's Drop it cancels it", (await until(async () => c.task(flakyT!.id), (t) => t.status === "cancelled")).status, "cancelled");
} catch (e) {
  failed += 1;
  console.log(`FAIL  step11 live: ${(e as Error).stack}`);
} finally {
  if (failed) console.log(`--- the back said:\n${back.said().slice(-2500)}\n--- the front said:\n${fronts.said().slice(-1500)}`);
  await Promise.all([stopChild(fronts.child), stopChild(back.child)]);
  await slack.close();
  if (process.env.STEP11_KEEP) console.log(`kept ${dir}`); else rmSync(dir, { recursive: true, force: true });
}
console.log(failed ? `${failed} step11 check(s) FAILED` : "all step11 checks passed");
process.exit(failed ? 1 : 0);
