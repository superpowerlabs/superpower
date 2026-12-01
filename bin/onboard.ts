// The onboarding core: everything the desktop app needs to set Superpower up with no terminal and no
// questions. The calls and their shapes are core/contracts/onboarding.ts; `superpower onboard --serve` carries them
// (bin/onboard-serve.ts). `superpower init` stays as it was for developers; both write the install the same way
// (bin/install.ts writeAnswers).
//
//   status()          what is done and what is missing, and any problem cards (bin/problems.ts)
//   connectClaude()   the engine's own program installed from its maker's own installer, unchanged, into Superpower's
//                     folder when the computer has none; then its own sign-in started, and the link it prints handed back
//                     for the app to open. Success is seen by the engine's own status command, as doctor sees it.
//   setProject()      a folder, or a repository cloned into Superpower's folder, and one line about it
//   finish()          the install written with the defaults of the onboarding design (name from the sign-in, the
//                     computer's time zone, the daily summary at 8 AM, a second brain made in Superpower's folder, no
//                     outside services), the team started, and its first message left for the front to post
//
// Nothing here ever reads, keeps or passes on the engine's sign-in: the person signs in on its maker's own page, in the
// maker's own program.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { countedFetch } from "../common/counted.ts";
import { lineSocket } from "../common/socket.ts";
import { clockTime, machineTimeZone, zoneWords } from "../common/time.ts";
import { changeOnboarding, DEFAULTS, engineHomeOf, enginesFolder, githubClientId, install, installFile, movedProjects, onboardingFile, readOnboarding, relayAddress, resetInstall, safetyPlaces, secretsFile, superpowerFolder, writeProject, type DoorAnswers, type OnboardingState } from "../config/index.ts";
import { APP_CHAT, boardClient, type Account, type AppChatEntry, type AppChatLine, type BoardClient, type ChatApp, type ChatPlatform, CHAT_PLATFORMS, type Install, type OnboardingStatus } from "../core/index.ts";
import { appChatFiles, readAppChat } from "../fronts/index.ts";
import { resumeAll, stopAll, stopMarkOf } from "../fronts/stop.ts";
import { SIGN_IN } from "../workers/index.ts";
import { keepKeys } from "./connect.ts";
import { writeAnswers } from "./install.ts";
import { problemsHere, problemsNow } from "./problems.ts";
import { holdWhileSignedOut } from "./signed-out-hold.ts";
import { slackCall } from "../fronts/index.ts";
import { relayAdd, relayInstall } from "./onboard-chats.ts";
import { readRunning, startBackground } from "./running.ts";
import { keptIn, run, signInFound, slackAppFound, slackBotFound } from "./services.ts";

const ENGINE = { claude: "claude-code", codex: "codex" } as const;
type Engine = keyof typeof ENGINE;

/** What lives only while this process runs: an install or a sign-in going on, GitHub's device sign-in waiting. */
const live: { installing: boolean; signIn: ChildProcess | null; signInUrl?: string; github: boolean; changed: () => void } = { installing: false, signIn: null, github: false, changed: () => {} };
/** When the app goes away: a sign-in still waiting is stopped, so nothing is left running. */
export function closeLive(): void { if (live.signIn && live.signIn.exitCode === null) live.signIn.kill("SIGTERM"); live.signIn = null; }
/** The app hears every change (bin/onboard-serve.ts sets this). */
export function onChange(f: () => void): void {
  live.changed = f;
  /** Onboarding's saved state changed by someone else (Slack's install handed over by the relay, or another
   *  `superpower onboard`): the app is told too. Only the file is read, every 2 s. */
  let seen = existsSync(onboardingFile()) ? readFileSync(onboardingFile(), "utf8") : "";
  setInterval(() => { const now = existsSync(onboardingFile()) ? readFileSync(onboardingFile(), "utf8") : ""; if (now !== seen) { seen = now; live.changed(); } }, 2_000).unref();
}

const installNow = (): Install | null => { if (!existsSync(installFile())) return null; try { resetInstall(); return install(); } catch { return null; } };

/** The account the engine runs as: the install's, else the one onboarding is setting up. */
function accountOf(s: OnboardingState, inst: Install | null): Account {
  if (inst?.accounts[0]) return inst.accounts[0];
  const engine = ENGINE[s.engine ?? "claude"];
  return { name: engine, engine, home: engineHomeOf(engine), ...(s.program ? { command: [s.program] } : {}) };
}

/** Whether a program is on the PATH (or, given as a path, there). */
function found(program: string): boolean {
  if (program.includes("/")) return existsSync(program);
  return (process.env.PATH ?? "").split(":").some((d) => d && existsSync(join(d, program)));
}

/** "pat.lee@example.com" → "Pat"; a name stays a name. */
export function nameFrom(who: string | undefined): string | undefined {
  if (!who?.trim()) return undefined;
  const w = who.includes("@") ? who.split("@")[0]!.split(/[._+-]/)[0]! : who.trim().split(/\s+/)[0]!;
  return w ? w.charAt(0).toUpperCase() + w.slice(1) : undefined;
}

// ── status ──

async function boardOf(inst: Install): Promise<BoardClient | null> {
  const wire = lineSocket(inst.board.socket, { name: `board ${inst.board.name}`, timeoutMs: 3_000, retryMs: 0 });
  return (await wire.call("ping").then(() => true, () => false)) ? boardClient(inst.board.name, wire) : null;
}

export async function status(): Promise<OnboardingStatus> {
  const s = readOnboarding();
  const inst = installNow();
  const account = accountOf(s, inst);
  const engine: Engine = account.engine === "codex" ? "codex" : "claude";
  const check = SIGN_IN[account.engine]!;
  let claude: OnboardingStatus["claude"]["state"];
  let plan: string | undefined;
  if (live.installing) claude = "installing";
  else if (!found(account.command?.[0] ?? check.program)) claude = "missing";
  else {
    const f = await signInFound(account);
    if (f.ok && f.who && f.who !== s.signedInAs) { changeOnboarding((x) => { x.signedInAs = f.who; }); s.signedInAs = f.who; }
    if (f.ok && f.plan) plan = `${engine === "codex" ? "ChatGPT" : "Claude"} ${f.plan.charAt(0).toUpperCase()}${f.plan.slice(1)}`;
    claude = f.ok ? "connected" : live.signIn && live.signIn.exitCode === null ? "signing-in" : "signed-out";
  }
  const name = s.slack?.name ?? nameFrom(s.signedInAs);
  const github = live.github ? { state: "waiting" as const } : s.github?.login ? { state: "signed-in" as const, login: s.github.login } : { state: "signed-out" as const };
  const board = inst ? await boardOf(inst) : null;
  const problems = await problemsHere(board);
  /** the app sees it first: Claude signed out holds the team, signed in again lifts that hold */
  if (inst && readRunning(inst)) await holdWhileSignedOut(inst, board, problems).catch(() => null);
  const team: OnboardingStatus["team"]["state"] = !inst ? "stopped" : stopMarkOf(safetyPlaces(inst)) ? "paused" : board || readRunning(inst) ? "running" : "stopped";
  return {
    // a sign-in found on this computer is shown and offered, never taken: approved only once the person pressed
    claude: { state: claude, engine, ...(name ? { name } : {}), ...(plan ? { plan } : {}), ...(s.signedInAs ? { who: s.signedInAs } : {}), approved: !!s.claudeOk || !!inst },
    slack: { state: s.slack?.state === "waiting" ? "waiting" : s.slack?.state ?? "not-connected", ...(s.slack?.team ? { team: s.slack.team } : {}), ...(s.slack?.channel ? { channel: shownChannel(s) } : {}), ...(channelsOf(s).length > 1 ? { channels: channelsOf(s) } : {}) },
    github,
    project: s.project ? { state: "set", ...(s.project.repo ? { repo: s.project.repo } : {}), folder: s.project.folder, oneLine: s.project.oneLine } : { state: "none" },
    team: { state: team },
    problems,
    chats: chatsOf(s),
    ...(s.openService ? { openService: s.openService } : {}),
    defaults: { zoneWords: zoneWords(inst?.timeZone ?? machineTimeZone(DEFAULTS.timeZone)), dailySummary: hourWords(DEFAULTS.onboarding.dailySummaryAt) },
  };
}

// ── the conversation in the app's own window ("In this app") ──

/** Where the team keeps the window's conversation: the install's data folder, else the one finish will write. */
const appChatHere = () => appChatFiles(installNow()?.paths.data ?? DEFAULTS.paths().data);
const appSocket = () => lineSocket(appChatHere().socket, { name: "your team", timeoutMs: 10_000 });
/** Turns "unreachable" into words for the window. */
async function toTeam(method: string, params: Record<string, unknown>): Promise<{ ok: true }> {
  try { await appSocket().call(method, params); return { ok: true }; } catch (e) {
    const m = (e as Error).message;
    if (/unreachable/.test(m)) throw new Error(installNow() ? "your team isn't running right now; start it again from the menu-bar icon" : "your team isn't set up yet");
    throw new Error(m.replace(/^your team: /, ""));
  }
}
/** A line with its time in words, in the install's time zone (common/time.ts, the one time helper). */
const lineOf = (e: AppChatEntry): AppChatLine => ({ ...e, when: clockTime(e.at, installNow()?.timeZone ?? machineTimeZone(DEFAULTS.timeZone)) });
export function chatHistory(): AppChatLine[] { return readAppChat(appChatHere().log).map(lineOf); }
export function chatSend(a: { text: string; thread?: string }): Promise<{ ok: true }> {
  return toTeam(APP_CHAT.send, { text: String(a?.text ?? ""), ...(a?.thread ? { thread: String(a.thread) } : {}) });
}
export function chatPress(a: { card: string; choice: number }): Promise<{ ok: true }> {
  return toTeam(APP_CHAT.press, { card: String(a?.card ?? ""), choice: Number(a?.choice) });
}
/** Every new line of the window's conversation, as the team posts it; follows the team across restarts. */
export function followAppChat(on: (e: AppChatLine) => void): () => void {
  return lineSocket(appChatHere().socket, { name: "your team", retryMs: 2_000 }).follow(APP_CHAT.follow, (m) => { if (m.event === APP_CHAT.pushed && m.data) on(lineOf(m.data as AppChatEntry)); });
}

/** "08:00" → "8 AM", "13:30" → "1:30 PM". */
export const hourWords = (hm: string): string => { const [h = 0, m = 0] = hm.split(":").map(Number); return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "AM" : "PM"}`; };

// ── Connect Claude (or Codex) ──

/** The engine's own installer, run as published, into Superpower's folder. Gives back the program's path. */
async function installEngine(engine: Engine): Promise<string> {
  const folder = join(enginesFolder(), ENGINE[engine]);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  if (engine === "claude") {
    // Anthropic's installer puts everything under $HOME; with $HOME set to Superpower's folder the program lands at
    // <folder>/.local/bin/claude and nothing else on the computer changes. The script is fetched and run unchanged.
    const from = process.env.SUPERPOWER_CLAUDE_INSTALLER ?? DEFAULTS.onboarding.claudeInstaller;
    const script = join(folder, "install.sh");
    const got = from.startsWith("/") ? { code: 0 as const, printed: "" } : await run("curl", ["-fsSL", "-o", script, from], {}, 60_000);
    if (got.code !== 0) throw new Error(`Claude Code's installer could not be fetched from ${from} (${got.code === "missing" ? "curl is not on this computer" : got.printed.trim().slice(0, 200)})`);
    const r = await run("bash", [from.startsWith("/") ? from : script], { HOME: folder }, 10 * 60_000);
    const program = join(folder, ".local", "bin", "claude");
    if (r.code !== 0 || !existsSync(program)) throw new Error(`Claude Code's installer did not finish: ${r.printed.trim().split("\n").slice(-3).join(" ").slice(0, 300)}`);
    return program;
  }
  const r = await run("npm", ["install", "--prefix", folder, "--no-fund", "--no-audit", process.env.SUPERPOWER_CODEX_PACKAGE ?? DEFAULTS.onboarding.codexPackage], {}, 10 * 60_000);
  const program = join(folder, "node_modules", ".bin", "codex");
  if (r.code !== 0 || !existsSync(program)) throw new Error(`Codex did not install: ${r.code === "missing" ? "npm is not on this computer" : r.printed.trim().split("\n").slice(-3).join(" ").slice(0, 300)}`);
  return program;
}

/** Starts the engine's own sign-in and gives back the link it prints; it keeps waiting for the browser after that. */
function startSignIn(account: Account): Promise<string> {
  const check = SIGN_IN[account.engine]!;
  const command = account.command ?? [check.program];
  if (live.signIn && live.signIn.exitCode === null) live.signIn.kill("SIGTERM");
  // BROWSER: the app opens the link itself, so the engine does not open a second tab where it reads that setting
  const child = spawn(command[0]!, [...command.slice(1), ...check.login], { env: { ...process.env, ...check.env(account.home), BROWSER: "true" }, stdio: ["pipe", "pipe", "pipe"] });
  live.signIn = child;
  const watch = setInterval(() => {
    void signInFound(account).then((f) => {
      if (!f.ok) return;
      clearInterval(watch);
      if (f.who) changeOnboarding((x) => { x.signedInAs = f.who; });
      if (child.exitCode === null) child.kill("SIGTERM");
      live.changed();
    });
  }, Number(process.env.SUPERPOWER_SIGNIN_POLL_MS) || 2_000);
  const stopWatch = setTimeout(() => { clearInterval(watch); if (child.exitCode === null) child.kill("SIGTERM"); }, 15 * 60_000);
  stopWatch.unref();
  child.on("exit", () => { clearTimeout(stopWatch); setTimeout(() => clearInterval(watch), 5_000).unref(); if (live.signIn === child) live.signIn = null; live.changed(); });
  return new Promise((resolve, reject) => {
    let said = "";
    const hear = (c: Buffer) => {
      said += c.toString();
      const url = /https:\/\/\S+/.exec(said)?.[0];
      if (url) { clearTimeout(late); live.signInUrl = url; live.changed(); resolve(url); }
    };
    const late = setTimeout(() => reject(new Error(`the sign-in gave no link within 30 s: ${said.trim().slice(0, 200)}`)), 30_000);
    child.stdout!.on("data", hear);
    child.stderr!.on("data", hear);
    child.on("error", (e) => { clearTimeout(late); reject(new Error(`the sign-in could not start: ${e.message}`)); });
    child.on("exit", (code) => { clearTimeout(late); reject(new Error(`the sign-in ended (${code}) before giving a link: ${said.trim().slice(0, 200)}`)); });
  });
}

/** When the browser cannot hand the sign-in back to this computer, the maker's page shows a code to paste: it
 *  goes to the sign-in that is waiting (Claude Code asks "Paste code here if prompted"). */
export async function claudeSignInCode(args: { code: string }): Promise<{ ok: true }> {
  const code = String(args?.code ?? "").trim();
  if (!code) throw new Error("there was no code to use");
  if (code.length > 2_000 || /[\r\n]/.test(code)) throw new Error("that doesn't look like the sign-in code: paste only the code the page shows");
  const child = live.signIn;
  if (!child || child.exitCode !== null || !child.stdin?.writable) throw new Error("no sign-in is waiting: press Connect Claude again first");
  child.stdin.write(`${code}\n`);
  return { ok: true };
}

export async function connectClaude(args: { engine?: Engine } = {}): Promise<{ signInUrl: string } | { already: true }> {
  const engine: Engine = args.engine === "codex" ? "codex" : "claude";
  // the person pressed Connect (or "Use this account"): that press is the yes to using it
  let s = changeOnboarding((x) => { if (x.engine !== engine) { x.engine = engine; delete x.program; } x.claudeOk = true; });
  const inst = installNow();
  let account = inst?.accounts[0]?.engine === ENGINE[engine] ? inst.accounts[0] : accountOf(s, null);
  const check = SIGN_IN[account.engine]!;
  if (!found(account.command?.[0] ?? check.program)) {
    live.installing = true; live.changed();
    try {
      const program = await installEngine(engine);
      s = changeOnboarding((x) => { x.program = program; });
      account = { ...account, command: [program] };
    } finally { live.installing = false; live.changed(); }
  }
  const now = await signInFound(account);
  if (now.ok) { if (now.who) changeOnboarding((x) => { x.signedInAs = now.who; }); live.changed(); return { already: true }; }
  return { signInUrl: await startSignIn(account) };
}

// ── Slack ──

/** Slack's own Allow page for Superpower's one Slack app (through the relay); done by itself once pressed. */
export async function slackInstallLink(): Promise<{ url: string }> {
  const r = await relayAdd("slack", () => live.changed());
  live.changed();
  return r;
}

export function skipSlack(): { ok: true } {
  changeOnboarding((x) => { x.app = true; if (x.slack?.state !== "connected") x.slack = { state: "skipped" }; });
  live.changed();
  return { ok: true };
}

// ── the chat apps ──

const CHAT_NAMES: Record<ChatPlatform, string> = { slack: "Slack", discord: "Discord", telegram: "Telegram", whatsapp: "WhatsApp", wechat: "WeChat", app: "In this app" };
/** Wired in this core today: Slack (through the relay) and the app's own window. The others show as coming. */
const WIRED: readonly ChatPlatform[] = ["slack", "discord", "telegram", "app"];

/** Every chat app, all six in their order, as onboarding's saved state has them. */
export function chatsOf(s: OnboardingState): ChatApp[] {
  return CHAT_PLATFORMS.map((id): ChatApp => {
    const name = CHAT_NAMES[id];
    if (id === "slack") {
      const st = s.slack?.state;
      if (st === "connected") return { id, name, state: "connected", where: `${shownChannel(s)}${s.slack?.team ? ` in ${s.slack.team}` : ""}`, ...(channelsOf(s).length > 1 ? { channels: channelsOf(s) } : {}) };
      return { id, name, state: st === "waiting" ? "waiting" : "ready" };
    }
    if (id === "app") return { id, name, state: s.app ? "connected" : "ready", ...(s.app ? { where: "this window" } : {}) };
    const c = s.chats?.[id];
    if (c?.state === "connected") return { id, name, state: "connected", where: id === "telegram" ? "your chat with Superpower" : `#${c.channelName ?? "team-superpower"} in ${c.name ?? name}` };
    if (c?.state === "waiting") return { id, name, state: "waiting" };
    return { id, name, state: WIRED.includes(id) ? "ready" : "soon" };
  });
}

export async function connectChat(a: { platform: ChatPlatform }): Promise<{ url?: string }> {
  const p = a.platform;
  if (!CHAT_PLATFORMS.includes(p)) throw new Error(`there is no chat app "${String(p)}"; there are ${CHAT_PLATFORMS.join(", ")}`);
  if (p === "slack") return slackInstallLink();
  if (p === "app") { skipSlack(); return {}; }
  if (p === "discord" || p === "telegram") { const r = await relayAdd(p, () => live.changed()); live.changed(); return r; }
  throw new Error(`${CHAT_NAMES[p]} isn't ready yet. Press "Tell me when it's ready", or pick Slack or this app for now`);
}

export function chatLater(a: { platform: ChatPlatform; email?: string }): { ok: true } {
  const p = a.platform;
  if (!CHAT_PLATFORMS.includes(p) || WIRED.includes(p)) throw new Error(`${CHAT_NAMES[p] ?? p} can be added now`);
  const email = a.email?.trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("that email doesn't look right");
  changeOnboarding((x) => { x.chatsLater = { ...x.chatsLater, [p]: { at: Date.now(), ...(email ? { email } : {}) } }; });
  return { ok: true };
}

/** Another channel for the team to talk in: before finishing, the one finish uses; after, the project's place. */
export async function pickChannel(a: { platform?: ChatPlatform; channel: string }): Promise<ChatApp> {
  if (a.platform && a.platform !== "slack") throw new Error(`${CHAT_NAMES[a.platform] ?? a.platform} has no channels to pick here yet`);
  const channel = String(a.channel ?? "").trim();
  const s = readOnboarding();
  if (s.slack?.state !== "connected") throw new Error("add Superpower to Slack first");
  if (!channel) throw new Error("name the channel");
  if (channel === shownChannel(s)) return chatsOf(s)[0]!;
  const known = s.slack.channelIds?.[channel];
  if (channel.startsWith("#") && !known) throw new Error(`pick ${channel} from Slack's list of channels`);
  const channelName = known ? channel.slice(1) : await channelNameOf(channel);
  changeOnboarding((x) => { x.slack = { ...x.slack!, channel: known ?? channel, ...(channelName ? { channelName } : {}) }; if (!channelName) delete x.slack.channelName; });
  const inst = installNow();
  const id = s.welcome?.project ?? s.project?.id;
  if (inst && id && inst.projects[id]) writeProject(id, { places: [{ front: "slack", channel: known ?? channel }, ...inst.projects[id]!.places.filter((p) => p.front !== "slack")] });
  live.changed();
  return chatsOf(readOnboarding())[0]!;
}

/** The channels to pick from: the team's own first, then the workspace's other public ones. */
const channelsOf = (s: OnboardingState): string[] => [shownChannel(s), ...Object.keys(s.slack?.channelIds ?? {}).filter((n) => n !== shownChannel(s))].filter(Boolean);

/** The workspace's public channels, "#name" → id (the bot may read them: channels:read). */
async function channelList(api: string, key: string): Promise<Record<string, string>> {
  const r = await slackCall(api, key, "conversations.list", { types: "public_channel", exclude_archived: true, limit: 200 }).catch(() => null);
  const list = r?.answer?.ok && Array.isArray(r.answer.channels) ? r.answer.channels as { id?: string; name?: string }[] : [];
  return Object.fromEntries(list.filter((c) => c.id && c.name).slice(0, 50).map((c) => [`#${c.name}`, c.id!]));
}

/** The channel as a person reads it: its name when Slack gave one, else its id. */
const shownChannel = (s: OnboardingState): string => (s.slack?.channelName ? `#${s.slack.channelName}` : s.slack?.channel ?? "");

/** A channel's name, asked of Slack with the kept bot key; none when Slack does not say. */
async function channelNameOf(channel: string): Promise<string | undefined> {
  const file = installNow()?.front.slackKeysFile ?? secretsFile();
  const api = installNow()?.front.slackApi ?? process.env.SUPERPOWER_API_SLACK ?? DEFAULTS.slackApi;
  const key = keptIn(file).SLACK_BOT_TOKEN;
  if (!key) return undefined;
  const r = await slackCall(api, key, "conversations.info", { channel }).catch(() => null);
  const name = r?.answer?.ok ? r.answer.channel?.name : undefined;
  return typeof name === "string" && name ? name : undefined;
}

export async function setSlack(a: { botToken: string; appToken: string; channel: string; member: string; team?: string; teamId?: string }): Promise<OnboardingStatus["slack"]> {
  if (!a.channel || !a.member) throw new Error("Slack's channel and the person's member id are both needed");
  const file = installNow()?.front.slackKeysFile ?? secretsFile();
  const api = installNow()?.front.slackApi ?? process.env.SUPERPOWER_API_SLACK ?? DEFAULTS.slackApi;
  const bot = await slackBotFound(api, a.botToken, file);
  if (!bot.ok) throw new Error(`Slack's keys were not kept: ${bot.said}`);
  const app = await slackAppFound(api, a.appToken, file);
  if (!app.ok) throw new Error(`Slack's keys were not kept: ${app.said}`);
  keepKeys(file, { SLACK_BOT_TOKEN: a.botToken, SLACK_APP_TOKEN: a.appToken });
  const name = await slackName(api, a.botToken, a.member);
  const channelName = await channelNameOf(a.channel);
  const channelIds = await channelList(api, a.botToken);
  const s = changeOnboarding((x) => { x.slack = { state: "connected", channel: a.channel, ...(channelName ? { channelName } : {}), ...(Object.keys(channelIds).length ? { channelIds } : {}), member: a.member, ...(a.team ? { team: a.team } : {}), ...(a.teamId ? { teamId: a.teamId } : {}), ...(name ? { name } : {}) }; });
  live.changed();
  return { state: "connected", channel: shownChannel(s), ...(s.slack?.team ? { team: s.slack.team } : {}) };
}

/** The person's first name as Slack has it, for the welcome. */
async function slackName(api: string, key: string, member: string): Promise<string | undefined> {
  try {
    const res = await countedFetch("slack", `${api.replace(/\/?$/, "/")}users.info`, { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ user: member }), signal: AbortSignal.timeout(10_000) });
    const j = await res.json() as { ok?: boolean; user?: { real_name?: string; profile?: { first_name?: string; real_name?: string } } };
    return j.ok ? nameFrom(j.user?.profile?.first_name || j.user?.profile?.real_name || j.user?.real_name) : undefined;
  } catch { return undefined; }
}

// ── GitHub (device sign-in: the person types a short code on GitHub's own page) ──

export async function githubSignIn(): Promise<{ userCode: string; verificationUrl: string }> {
  const id = githubClientId();
  if (!id) throw new Error("GitHub sign-in is not set up yet (Superpower's GitHub app comes later). Pick a folder instead.");
  const login = process.env.SUPERPOWER_GITHUB_LOGIN ?? DEFAULTS.onboarding.githubLogin;
  const res = await countedFetch("github", `${login}device/code`, { method: "POST", headers: { accept: "application/json", "content-type": "application/json" }, body: JSON.stringify({ client_id: id, scope: "repo" }), signal: AbortSignal.timeout(15_000) });
  const d = await res.json() as { device_code?: string; user_code?: string; verification_uri?: string; interval?: number; expires_in?: number };
  if (!d.device_code || !d.user_code || !d.verification_uri) throw new Error(`GitHub did not start the sign-in (status ${res.status})`);
  live.github = true; live.changed();
  void (async () => {
    const end = Date.now() + (d.expires_in ?? 900) * 1000;
    let wait = (d.interval ?? 5) * 1000;
    while (Date.now() < end) {
      await new Promise((r) => setTimeout(r, Number(process.env.SUPERPOWER_GITHUB_POLL_MS) || wait));
      const t = await countedFetch("github", `${login}oauth/access_token`, { method: "POST", headers: { accept: "application/json", "content-type": "application/json" }, body: JSON.stringify({ client_id: id, device_code: d.device_code, grant_type: "urn:ietf:params:oauth:grant-type:device_code" }) }).then((r) => r.json() as Promise<{ access_token?: string; error?: string }>).catch((): { access_token?: string; error?: string } => ({ error: "unreachable" }));
      if (t.error === "slow_down") wait += 5_000;
      if (t.access_token) {
        keepKeys(secretsFile(), { GITHUB_TOKEN: t.access_token });
        const who = await githubCall<{ login?: string }>("user").catch(() => ({ login: undefined }));
        changeOnboarding((x) => { x.github = { ...(who.login ? { login: who.login } : {}) }; });
        break;
      }
      if (t.error && !["authorization_pending", "slow_down", "unreachable"].includes(t.error)) break;
    }
    live.github = false; live.changed();
  })();
  return { userCode: d.user_code, verificationUrl: d.verification_uri };
}

async function githubCall<T>(path: string): Promise<T> {
  const token = keptIn(secretsFile()).GITHUB_TOKEN;
  if (!token) throw new Error("GitHub is not signed in");
  const api = process.env.SUPERPOWER_API_GITHUB ?? DEFAULTS.onboarding.githubApi;
  const res = await countedFetch("github", `${api.replace(/\/?$/, "/")}${path}`, { headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "superpower-onboard" }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`GitHub answered status ${res.status}`);
  return res.json() as Promise<T>;
}

export async function githubRepos(): Promise<{ fullName: string; private: boolean }[]> {
  const list = await githubCall<{ full_name: string; private: boolean; pushed_at?: string }[]>("user/repos?per_page=100&sort=pushed");
  return list.map((r) => { const at = Date.parse(r.pushed_at ?? ""); return { fullName: r.full_name, private: r.private, ...(Number.isFinite(at) ? { updatedAt: at } : {}) }; });
}

// ── the project ──

const idOf = (folder: string) => basename(folder).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "project";

export async function setProject(a: { repo?: string; folder?: string; none?: boolean; oneLine: string }): Promise<OnboardingStatus["project"]> {
  const oneLine = String(a.oneLine ?? "").replace(/\s+/g, " ").trim();
  let folder: string;
  let repo: string | undefined;
  // "None yet": a fresh empty folder for the team to start in; the manager asks what to build
  if (a.none && !a.folder && !a.repo) {
    folder = join(superpowerFolder(), "projects", "first-project");
    mkdirSync(folder, { recursive: true });
    a = { ...a, folder };
  }
  if (a.folder) {
    folder = resolve(a.folder);
    if (!existsSync(folder) || !statSync(folder).isDirectory()) throw new Error(`there is no folder at ${folder}`);
    const g = await run("git", ["-C", folder, "rev-parse", "--is-inside-work-tree"], {});
    if (g.code === "missing") throw new Error("git is not on this computer; the team needs it to keep its changes apart");
    if (g.code !== 0) { const i = await run("git", ["init", "-q", folder], {}); if (i.code !== 0) throw new Error(`${folder} is not a git folder and could not be made one`); }
  } else if (a.repo) {
    repo = /^[\w.-]+\/[\w.-]+$/.test(a.repo) ? `${process.env.SUPERPOWER_GITHUB_GIT ?? DEFAULTS.onboarding.githubGit}${a.repo}.git` : a.repo;
    folder = join(superpowerFolder(), "projects", idOf(repo.replace(/\.git$/, "")));
    if (!existsSync(folder)) {
      const token = keptIn(secretsFile()).GITHUB_TOKEN;
      const from = token && repo.startsWith("https://github.com/") ? repo.replace("https://", `https://x-access-token:${token}@`) : repo;
      const c = await run("git", ["clone", "-q", from, folder], { GIT_TERMINAL_PROMPT: "0" }, 10 * 60_000);
      if (c.code !== 0) throw new Error(`the repository could not be copied (${c.printed.replaceAll(token ?? "\u0000", "…").trim().slice(0, 200)})`);
      if (token) await run("git", ["-C", folder, "remote", "set-url", "origin", repo], {});
    }
  } else throw new Error("pick a repository or a folder");
  const id = idOf(folder);
  changeOnboarding((x) => { x.project = { id, folder, oneLine, ...(repo ? { repo } : {}) }; });
  // after setting up, this is the "Find it" fix: the project's folder written where it is now
  const moved = existsSync(installFile()) ? movedProjects()[0] : undefined;
  if (moved) {
    writeProject(moved.id, { folders: { ...moved.folders, code: folder } });
    changeOnboarding((x) => { x.project = { ...x.project!, id: moved.id }; });
  }
  live.changed();
  return { state: "set", ...(repo ? { repo } : {}), folder, oneLine };
}

// ── names ──

/** The person's name (from their account unless they changed it) and their manager's (Max unless they changed it). */
export function setNames(a: { you?: string; manager?: string }): { you: string; manager: string } {
  const clean = (v: unknown, what: string) => { const t = String(v ?? "").replace(/\s+/g, " ").trim(); if (t.length > 40) throw new Error(`${what} is too long: 40 letters at most`); return t; };
  const you = clean(a.you, "your name"), manager = clean(a.manager, "the manager's name");
  const s = changeOnboarding((x) => { x.names = { ...(you ? { you } : {}), ...(manager ? { manager } : {}) }; });
  live.changed();
  return { you: s.names?.you ?? nameFrom(s.signedInAs) ?? "there", manager: s.names?.manager ?? DEFAULT_MANAGER };
}
export const DEFAULT_MANAGER = "Max";

// ── finish ──

/** The answers the onboarding design's defaults make (README "Defaults"); nothing is asked. */
export function defaultAnswers(s: OnboardingState): DoorAnswers {
  if (!s.project) throw new Error("pick the first project first");
  const engine = ENGINE[s.engine ?? "claude"];
  const name = s.names?.you ?? s.slack?.name ?? nameFrom(s.signedInAs) ?? "there";
  const slack = s.slack?.state === "connected" && s.slack.channel && s.slack.member ? { channel: s.slack.channel, member: s.slack.member } : null;
  const github = s.github?.login ?? /github\.com[/:]([\w.-]+)\//.exec(s.project.repo ?? "")?.[1] ?? (name.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "owner");
  return {
    name, engine, engineHome: engineHomeOf(engine), ...(s.program ? { engineCommand: [s.program] } : {}),
    front: slack ? "slack" : appPicked(s) ? "app" : "terminal", ...(slack ? { slack } : {}),
    vault: join(DEFAULTS.paths().work, DEFAULTS.vaultName), about: { building: s.project.oneLine }, vaultGit: false,
    project: { id: s.project.id, folder: s.project.folder, ...(s.project.oneLine ? { goal: s.project.oneLine } : {}), ...(s.project.repo ? { repo: s.project.repo } : {}), routines: [{ name: "daily update", at: DEFAULTS.onboarding.dailySummaryAt }] },
    github, timeZone: machineTimeZone(DEFAULTS.timeZone),
  };
}

/** The team talks in the desktop app's window: "In this app" was picked, or Slack was skipped inside the app. */
const appPicked = (s: OnboardingState): boolean => !!s.app || (s.slack?.state === "skipped" && process.env.SUPERPOWER_APP === "1");

const superpower = () => new URL("./superpower", import.meta.url).pathname;

export async function finish(): Promise<{ slackUrl?: string }> {
  const s = readOnboarding();
  const st = await status();
  if (st.claude.state !== "connected" || !st.claude.approved) throw new Error(`${st.claude.engine === "codex" ? "ChatGPT" : "Claude"} is not connected yet: connect it first`);
  if (!s.project) throw new Error("pick the first project first");
  // nothing picked for where to talk: this app, the default on "Ready to start"
  if (s.slack?.state !== "connected" && !s.app && !Object.values(s.chats ?? {}).some((c) => c.state === "connected")) { skipSlack(); Object.assign(s, readOnboarding()); }
  let inst = installNow();
  if (!inst) {
    const answers = defaultAnswers(s);
    const w = writeAnswers(answers, false);
    if (!w.ok) throw new Error(`the install was not written: ${w.problems.join("; ")}`);
    inst = w.back.install;
    relayInstall(inst, answers.project.id);
    resetInstall();
    inst = install();
    changeOnboarding((x) => { x.welcome = { name: answers.name, oneLine: s.project!.oneLine, project: answers.project.id, manager: s.names?.manager ?? DEFAULT_MANAGER }; });
  }
  const said: string[] = [];
  const log = console.log;
  console.log = (...a: unknown[]) => { said.push(a.join(" ")); };
  try { if ((await startBackground(inst, superpower(), (ms) => clockTime(ms, inst!.timeZone))) !== 0) throw new Error(`the team did not start: ${said.join(" ").slice(-400)}`); } finally { console.log = log; }
  live.changed();
  const slack = s.slack?.state === "connected" && s.slack.channel ? (s.slack.teamId ? `https://app.slack.com/client/${s.slack.teamId}/${s.slack.channel}` : `slack://channel?id=${s.slack.channel}`) : undefined;
  return slack ? { slackUrl: slack } : {};
}

// ── pause, resume, fix ──

export async function pause(): Promise<{ ok: true }> {
  const inst = installNow();
  if (!inst) throw new Error("there is no team yet: finish setting up first");
  await stopAll(safetyPlaces(inst), await boardOf(inst), "paused from the Superpower app");
  live.changed();
  return { ok: true };
}

export async function resume(): Promise<{ ok: true }> {
  const inst = installNow();
  if (!inst) throw new Error("there is no team yet: finish setting up first");
  await resumeAll(safetyPlaces(inst), await boardOf(inst));
  live.changed();
  return { ok: true };
}

/** One problem card's fix button. */
export async function fix(a: { cardId: string }): Promise<{ openUrl?: string; said: string }> {
  const id = String(a.cardId ?? "");
  const inst = installNow();
  /** the sign-in ends soon: a fresh one now, on the maker's own page, while the old one still works */
  if (id === "claude-signin-ending") {
    if (!inst?.accounts[0]) throw new Error("there is no subscription to sign in again");
    return { openUrl: await startSignIn(inst.accounts[0]), said: "Sign in again on the page that opens; the team keeps working meanwhile." };
  }
  if (id === "claude-signed-out") {
    const r = await connectClaude({ engine: inst?.accounts[0]?.engine === "codex" ? "codex" : "claude" });
    return "already" in r ? { said: "Already signed in again." } : { openUrl: r.signInUrl, said: "Sign in on the page that opens; the team carries on by itself once you have." };
  }
  if (id === "slack-removed") return { openUrl: (await slackInstallLink()).url, said: "Add Superpower to Slack again on the page that opens." };
  if (id.startsWith("folder-moved:")) return { said: "Pick the project's folder where it is now (setProject with the folder)." };
  if (id === "weekly-limit") {
    const p = inst ? (await problemsNow(inst, await boardOf(inst))).find((x) => x.id === id) : undefined;
    return { said: p ? p.body : "The limit is not used up any more." };
  }
  throw new Error(`there is no problem card "${id}"`);
}
