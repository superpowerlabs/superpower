// A stand-in for the onboarding core, speaking exactly its interface (core/contracts/onboarding.ts): JSON, one
// message per line, on standard input and output. It installs nothing and signs in to nothing; each step simply
// finishes a few seconds after it starts, so the desktop app can be built and recorded  lands.
// core-link.ts runs it only while the real core is missing, or with SUPERPOWER_CORE=fake; the window then says
// "Practice run". Settings: SUPERPOWER_FAKE_SPEED (1 = the real pace, 0.2 = five times faster),
// SUPERPOWER_FAKE_PROBLEM (a problem card id to show once set-up is done), SUPERPOWER_FAKE_STATE (its saved file).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import type { AppChatEntry, ChatApp, ChatPlatform, OnboardingCall, OnboardingCalls, OnboardingRequest, OnboardingStatus, ProblemCard, ServiceRow } from "../core/contracts/onboarding.ts";

type Repo = ReturnType<OnboardingCalls["githubRepos"]>[number];

const speed = Number(process.env.SUPERPOWER_FAKE_SPEED ?? "1") || 1;
const stateFile = process.env.SUPERPOWER_FAKE_STATE ?? join(homedir(), ".superpower", "practice-onboarding.json");
const later = (ms: number, fn: () => void) => setTimeout(fn, ms * speed);
// Superpower's own time helper, from the bundled Superpower (the core runs with it as its working folder).
const time = (await import(pathToFileURL(join(process.cwd(), "common", "time.ts")).href)) as typeof import("../common/time.ts");

const CARDS: Record<string, ProblemCard & { openUrl?: string }> = {
  "claude-signed-out": { id: "claude-signed-out", title: "Claude isn't signed in", body: "Your team paused because your Claude sign-in ended. Nothing was lost; it picks up where it stopped.", fixLabel: "Sign in again", openUrl: "https://claude.ai/login" },
  "slack-removed": { id: "slack-removed", title: "Superpower was removed from Slack", body: "Your team can't post in Slack until it's added back. It keeps working and saves its messages.", fixLabel: "Add to Slack again", openUrl: "https://slack.com/oauth/v2/authorize" },
  "folder-moved": { id: "folder-moved", title: "Your project folder moved", body: "Your team can't find the project's folder where it was. Show it where it is now.", fixLabel: "Find it" },
  "weekly-limit": { id: "weekly-limit", title: "Your weekly Claude limit is used up", body: "Your team waits until your Claude plan resets, then carries on by itself.", fixLabel: "See when it resets", openUrl: "https://claude.ai/settings/usage" },
};

function fresh(): OnboardingStatus {
  return {
    claude: { state: "missing", engine: "claude" },
    slack: { state: "not-connected" },
    github: { state: "signed-out" },
    project: { state: "none" },
    team: { state: "stopped" },
    problems: [],
    chats: freshChats(),
  };
}

/** The six places the team can talk, as a new install has them. WhatsApp and WeChat aren't wired yet. */
function freshChats(): ChatApp[] {
  const names: [ChatPlatform, string][] = [["slack", "Slack"], ["discord", "Discord"], ["telegram", "Telegram"], ["whatsapp", "WhatsApp"], ["wechat", "WeChat"], ["app", "In this app"]];
  return names.map(([id, name]) => ({ id, name, state: id === "whatsapp" || id === "wechat" ? "soon" : "ready" }));
}

/** What each chat app looks like once its add page is done, and that page's address. */
const ADDED: Partial<Record<ChatPlatform, { url: string; done: Partial<ChatApp> }>> = {
  slack: { url: "https://slack.com/oauth/v2/authorize", done: { where: "#team-superpower in Pat's Shop", channels: ["#team-superpower", "#shop-dev", "#general"] } },
  discord: { url: "https://discord.com/oauth2/authorize", done: { where: "#team-superpower in Pat's Shop", channels: ["#team-superpower", "#general"] } },
  telegram: { url: "https://t.me/SuperpowerTeamBot?start=pair-7f3k9q", done: { where: "your chat with Superpower" } },
};

/** The stand-in's outside services: the real list's titles and pages, each state kept here only. A key starting
 *  "bad" is refused, any other kept. */
/** Titles, pages, what to tick and what to paste come from the real service files (config/services/), never copied. */
const serviceFile = (id: string) => JSON.parse(readFileSync(join(process.cwd(), "config", "services", `${id}.json`), "utf8")) as { title: string; for: string; page: string; tick: string; keys?: { name: string; ask: string }[] };
const standIn = (id: string, kind: ServiceRow["kind"], state: ServiceRow["state"], said: string, needed: boolean, more: Partial<ServiceRow> = {}): ServiceRow => {
  const f = serviceFile(id);
  return { id, title: f.title, for: f.for, kind, state, said, needed, page: f.page, tick: f.tick, keys: kind === "key" ? f.keys ?? [] : [], ...more };
};
const SERVICES: ServiceRow[] = [
  standIn("claude-code", "sign-in", "connected", "claude-code is signed in (plan: max)", true),
  standIn("github", "key", "missing", "nothing kept for it", true, { offer: "gh" }),
  standIn("cloudflare", "key", "broken", "Cloudflare refused the key (status 401): it is wrong, expired or taken back", true),
  standIn("slack", "chat", "missing", "nothing kept for it", false),
  standIn("digitalocean", "key", "missing", "nothing kept for it", false),
  standIn("helius", "key", "missing", "nothing kept for it", false),
];
const serviceRow = (id: string) => { const r = SERVICES.find((x) => x.id === id); if (!r) throw new Error(`there is no service "${id}"`); return r; };

let status: OnboardingStatus;
try { status = JSON.parse(readFileSync(stateFile, "utf8")) as OnboardingStatus; } catch { status = fresh(); }
status.chats ??= freshChats();
const chat = (id: ChatPlatform) => status.chats.find((c) => c.id === id)!;
/** The old Slack field follows the Slack tile,  removes it. */
function slackFollows() {
  const c = chat("slack");
  status.slack = c.state === "connected" ? { state: "connected", team: "Pat's Shop", channel: c.where?.split(" in ")[0], ...(c.channels ? { channels: c.channels } : {}) } : { state: c.state === "waiting" ? "waiting" : "not-connected" };
}

function save() {
  mkdirSync(dirname(stateFile), { recursive: true });
  writeFileSync(stateFile, JSON.stringify(status, null, 2));
}
function send(m: unknown) { process.stdout.write(JSON.stringify(m) + "\n"); }
function changed() { save(); send({ event: "status", status }); }

// Claude Code is fetched in the background as soon as the app starts, as the design says.
if (status.claude.state === "missing") {
  status.claude.state = "installing";
  later(2_500, () => { if (status.claude.state === "installing") { status.claude.state = "signed-out"; changed(); } });
}

const REPOS: Repo[] = [
  { fullName: "pat-lee/shoe-shop", private: true, updatedAt: Date.now() - 2 * 3_600_000 },
  { fullName: "pat-lee/landing-page", private: false, updatedAt: Date.now() - 8 * 86_400_000 },
  { fullName: "pat-lee/notes", private: true, updatedAt: Date.now() - 250 * 86_400_000 },
];

/** A stand-in team for "In this app": it says hello, answers an ask, and offers a Go card. */
const convo: AppChatEntry[] = [];
let chatN = 0;
const appPicked = () => chat("app").state === "connected";
const say = (e: AppChatEntry) => { const line = { ...e, when: time.clockTime(e.at, time.machineTimeZone("UTC")) }; convo.push(line); send({ event: "chat", entry: line }); };
const team = (text: string, thread?: string, card?: { id: string; choices: string[] }) => say({ kind: "team", id: card?.id ?? `m${++chatN}`, at: Date.now(), ...(thread ? { thread } : {}), text, ...(card ? { card } : {}) });

const calls: { [C in OnboardingCall]: (args: never) => ReturnType<OnboardingCalls[C]> } = {
  chatHistory: () => convo,
  chatSend: ({ text, thread }: { text: string; thread?: string }) => {
    const id = `a${++chatN}`;
    say({ kind: "person", id, at: Date.now(), ...(thread ? { thread } : {}), text });
    const t = thread ?? id;
    later(1_200, () => team(`On it: ${text.replace(/\s+/g, " ").trim().slice(0, 80)}. I'll show you before anything goes live.`, t));
    later(4_000, () => team("It's done and checked. Ready to put it live?", t, { id: `go${++chatN}`, choices: ["Go", "Not yet"] }));
    return { ok: true };
  },
  chatPress: ({ card, choice }: { card: string; choice: number }) => {
    const c = convo.find((e) => e.kind === "team" && e.card?.id === card);
    if (!c || c.kind !== "team" || !c.card) throw new Error(`there is no card "${card}"`);
    const label = c.card.choices[choice] ?? "";
    say({ kind: "closed", id: `c${++chatN}`, at: Date.now(), card, text: `${c.text}\nYou pressed ${label}.` });
    if (card === "w1") return calls.chatSend({ text: label } as never);
    if (label === "Go") later(1_000, () => team("Live. 🎉 Anything else?", c.thread));
    else later(800, () => team("OK, it waits. Tell me when.", c.thread));
    return { ok: true };
  },
  status: () => status,
  connectClaude: ({ engine }: { engine: "claude" | "codex" }) => {
    if (status.claude.state === "connected" && status.claude.engine === engine) return { already: true };
    status.claude.engine = engine;
    const finishSignIn = () => {
      status.claude.state = "signing-in"; changed();
      later(4_000, () => { status.claude = { state: "connected", engine, plan: engine === "codex" ? "ChatGPT Plus" : "Claude Max", name: "Pat", who: "pat@example.com", approved: true }; changed(); });
    };
    if (status.claude.state === "installing") later(2_500, finishSignIn); else finishSignIn();
    return { signInUrl: engine === "codex" ? "https://chatgpt.com/auth/login" : "https://claude.ai/login" };
  },
  /** a pasted sign-in code finishes the sign-in at once */
  claudeSignInCode: ({ code }: { code: string }) => {
    if (!String(code ?? "").trim()) throw new Error("there was no code to use");
    if (status.claude.state !== "signing-in") throw new Error("no sign-in is waiting: press Connect Claude again first");
    status.claude = { state: "connected", engine: status.claude.engine, plan: "Claude Max", name: "Pat", who: "pat@example.com", approved: true }; changed();
    return { ok: true };
  },
  connectChat: ({ platform }: { platform: ChatPlatform }) => {
    const c = chat(platform);
    if (!c) throw new Error(`no chat app called ${platform}`);
    if (c.state === "soon") throw new Error(`${c.name} isn't ready yet`);
    if (platform === "app") { c.state = "connected"; changed(); return {}; }
    const add = ADDED[platform]!;
    if (c.state !== "connected") {
      c.state = "waiting"; slackFollows(); changed();
      // The person presses Allow, Authorize or Start on the platform's own page a few seconds later.
      later(platform === "telegram" ? 6_000 : 4_000, () => { Object.assign(c, { state: "connected" }, add.done); slackFollows(); changed(); });
    }
    return { url: add.url };
  },
  chatLater: ({ platform, email }: { platform: ChatPlatform; email?: string }) => {
    if (chat(platform)?.state !== "soon") throw new Error(`${platform} can be added now`);
    if (email !== undefined && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) throw new Error("that email doesn't look right");
    process.stderr.write(`would remember: set up ${platform} with ${email ?? "(no email)"}\n`);
    return { ok: true };
  },
  slackInstallLink: () => ({ url: calls.connectChat({ platform: "slack" } as never).url! }),
  pickChannel: ({ platform, channel }: { platform?: ChatPlatform; channel: string }) => {
    const c = chat(platform ?? "slack");
    if (c.state !== "connected" || !c.channels?.includes(channel)) throw new Error(`can't use ${channel} there`);
    const team = c.where?.includes(" in ") ? c.where.slice(c.where.indexOf(" in ")) : "";
    c.where = `${channel}${team}`; slackFollows(); changed();
    return c;
  },
  setSlack: ({ channel }: { channel: string }) => { Object.assign(chat("slack"), { state: "connected", where: `${channel} in Pat's Shop` }); slackFollows(); changed(); return status.slack; },
  skipSlack: () => { calls.connectChat({ platform: "app" } as never); return { ok: true }; },
  githubSignIn: () => {
    status.github = { state: "waiting" }; changed();
    later(4_000, () => { status.github = { state: "signed-in", login: "pat-lee" }; changed(); });
    return { userCode: "WDJB-MJHT", verificationUrl: "https://github.com/login/device" };
  },
  githubRepos: () => (status.github.state === "signed-in" ? REPOS : []),
  setNames: ({ you, manager }: { you?: string; manager?: string }) => ({ you: you || "Pat", manager: manager || "Max" }),
  setProject: ({ repo, folder, none, oneLine }: { repo?: string; folder?: string; none?: boolean; oneLine: string }) => {
    if (none) folder = "/tmp/first-project";
    if (!repo && !folder) throw new Error("pick a repo or a folder first");
    status.project = { state: "set", ...(repo ? { repo } : { folder }), oneLine: oneLine.trim() };
    changed();
    return status.project;
  },
  finish: () => {
    if (status.claude.state !== "connected") throw new Error("connect Claude first");
    if (status.project.state !== "set") throw new Error("pick your first project first");
    if (!status.chats.some((c) => c.state === "connected")) throw new Error("pick where your team talks to you first");
    status.team = { state: "running" };
    const zone = time.machineTimeZone("UTC");
    const city = zone.split("/").pop()!.replace(/_/g, " ");
    status.defaults = { zoneWords: zone === "UTC" ? "UTC" : `${city} time (${time.zoneLabel(Date.now(), zone)})`, dailySummary: "8 AM" };
    const p = process.env.SUPERPOWER_FAKE_PROBLEM;
    if (p && CARDS[p]) later(3_000, () => { const { openUrl: _u, ...card } = CARDS[p]!; status.problems = [card]; changed(); });
    changed();
    if (appPicked() && !convo.length) later(1_500, () => team("Hi Pat, I'm your team 👋\nI've read the project and I'm ready. I'll post a short summary every morning at 8, and I'll ask before anything goes live or costs money.\nWhat should we work on first? Press one of these, or just write what you want.", undefined, { id: "w1", choices: ["Look over the code, list 5 fixes", "Add tests for the main parts", "Plan the next week of work"] }));
    return chat("slack").state === "connected" ? { slackUrl: "https://slack.com/app" } : {};
  },
  pause: () => { status.team.state = "paused"; changed(); return { ok: true }; },
  resume: () => { status.team.state = "running"; changed(); return { ok: true }; },
  services: () => SERVICES,
  connectService: ({ id }: { id: string }) => {
    const row = serviceRow(id);
    return row.kind === "chat" ? { chat: "slack" as const, row } : row.kind === "sign-in" ? { openUrl: "https://claude.ai/oauth/authorize", row } : { openUrl: row.page, row };
  },
  keepServiceKey: ({ id, values, useOffer }: { id: string; values?: Record<string, string>; useOffer?: boolean }) => {
    const row = serviceRow(id);
    const key = useOffer ? "gho_from_gh" : String(Object.values(values ?? {})[0] ?? "").trim();
    if (!key) return { ok: false, said: `nothing kept: no ${row.keys[0]?.name ?? "key"} was given`, row };
    if (key.startsWith("bad")) return { ok: false, said: `not kept: ${row.title} refused the key (status 401): it is wrong, expired or taken back`, fix: `make a new one at ${row.page}`, row };
    const was = row.state === "connected";
    Object.assign(row, { state: "connected", said: `${row.title} takes the key${id === "github" ? " (pat-lee)" : id === "digitalocean" ? " (pat@shop.com)" : ""}` });
    delete row.offer;
    if (id === "github") { status.github = { state: "signed-in", login: "pat-lee" }; changed(); }
    return { ok: true, said: `${row.said}. ${was ? "Replaced" : "Kept"} on this computer, readable by you only`, row };
  },
  disconnectService: ({ id }: { id: string }) => {
    const row = serviceRow(id);
    if (row.kind === "chat") return { said: "Slack is where your team talks to you: change it under Where to talk", row };
    if (row.kind === "sign-in") { Object.assign(row, { state: "missing", said: "claude-code is not signed in" }); return { said: "Signed out of Claude Code. Your team can't work until you sign in again", row }; }
    Object.assign(row, { state: "missing", said: "nothing kept for it" });
    if (id === "github") { status.github = { state: "signed-out" }; changed(); }
    return { said: `${row.title} disconnected: its key was taken out of your keys file. Make a new key any time to connect it again`, row };
  },
  fix: ({ cardId }: { cardId: string }) => {
    const card = CARDS[cardId];
    if (!card) throw new Error(`no problem called ${cardId}`);
    status.problems = status.problems.filter((c) => c.id !== cardId);
    changed();
    return card.openUrl ? { openUrl: card.openUrl, said: "Opened the fix in your browser." } : { said: "Fixed." };
  },
};

createInterface({ input: process.stdin }).on("line", (line) => {
  let req: OnboardingRequest;
  try { req = JSON.parse(line) as OnboardingRequest; } catch { return; }
  const fn = calls[req.call] as ((a: unknown) => unknown) | undefined;
  if (!fn) { send({ id: req.id, ok: false, error: `no call named ${req.call}` }); return; }
  try { send({ id: req.id, ok: true, result: fn(req.args ?? {}) }); }
  catch (e) { send({ id: req.id, ok: false, error: (e as Error).message }); }
});
process.stdin.on("end", () => process.exit(0));
send({ event: "status", status });
