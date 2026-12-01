/**
 * ═══ WHAT THE DESKTOP APP AND THE ONBOARDING CORE AGREE ON ( the core the app) ═══
 *
 * The desktop app starts Superpower as a child process (`superpower onboard --serve`) and talks to it in JSON, one
 * message per line, over its standard input and output, so no port is opened. A request is { id, call, args }; the
 * reply is { id, ok: true, result } or { id, ok: false, error }. The core also sends { event: "status", status }
 * whenever something changes, so the app never has to ask twice.
 *
 * The shape is the one proposed (30 Nov 2026), taken as-is so there is one copy.
 */

export type ClaudeState = "missing" | "installing" | "signed-out" | "signing-in" | "connected";
export type SlackState = "not-connected" | "waiting" | "connected" | "skipped";
export type GithubState = "signed-out" | "waiting" | "signed-in";
export type TeamState = "stopped" | "running" | "paused";

/** One problem: a card with one fix button, the same in the app and in Slack. */
export interface ProblemCard {
  /** Steady for one kind of problem on one thing ("claude-signed-out", "folder-moved:shop"), so it is shown once. */
  id: string;
  title: string;
  body: string;
  fixLabel: string;
}

/** The chat apps the team can talk to the person in, in this order, and "app": the desktop app's own window. */
export const CHAT_PLATFORMS = ["slack", "discord", "telegram", "whatsapp", "wechat", "app"] as const;
export type ChatPlatform = (typeof CHAT_PLATFORMS)[number];
/** ready: can be added now; soon: shown, not wired yet (WhatsApp, WeChat); waiting: its own add page is open, waiting for
 *  Allow, Authorize or Start; connected: the team talks there. More than one may be connected. */
export type ChatState = "ready" | "soon" | "waiting" | "connected";
export interface ChatApp {
  id: ChatPlatform;
  name: string;
  state: ChatState;
  /** Where it talks once connected, in words: "#team-superpower in Pat's Shop", "your chat with Superpower". */
  where?: string;
  /** Channels the person could pick instead. */
  channels?: string[];
}

/** One outside service on the app's "Connected services" screen (config/services/, SERVICES.md). */
export interface ServiceRow {
  id: string;
  title: string;
  /** What the team uses it for, in words. */
  for: string;
  /** sign-in: the engine's own sign-in page (Claude Code, Codex); key: a key made on the service's page and pasted in;
   *  chat: connected under "Where to talk" (Slack). */
  kind: "sign-in" | "key" | "chat";
  /** connected; missing: nothing kept; broken: kept, and its test says why it no longer works. */
  state: "connected" | "missing" | "broken";
  /** What its test found, in a line. */
  said: string;
  /** A project needs it (it lists it, or it is the engine the team runs on). */
  needed: boolean;
  /** Where its key is made, what to tick, and what to paste: for the paste-a-key box. */
  page: string;
  tick: string;
  keys: { name: string; ask: string }[];
  /** A program on this computer already holds a key for it (GitHub's gh): the box offers to use that one. */
  offer?: string;
}

/** One line of the conversation in the app's own window ("In this app"), as the team's app front keeps it.
 *  `place` is the front's place (core/contracts/front.ts): channel "app", and the thread of the ask it belongs to. */
export type AppChatEntry =
  | { kind: "team"; id: string; at: number; thread?: string; text: string; card?: { id: string; choices: string[] }; layout?: { parts: string[]; foot: string } }
  | { kind: "person"; id: string; at: number; thread?: string; text: string }
  /** a card answered: its words replaced and its buttons gone */
  | { kind: "closed"; id: string; at: number; card: string; text: string }
  /** a line only the person sees (a refusal) */
  | { kind: "note"; id: string; at: number; thread?: string; text: string };
/** The same line as the window gets it: its time already in words, in the install's time zone ("8:03 AM"). */
export type AppChatLine = AppChatEntry & { when?: string };
/** What the team's app front answers on its socket file (one JSON line each way, common/socket.ts). */
export const APP_CHAT = { history: "history", send: "send", press: "press", follow: "follow", pushed: "chat" } as const;

export interface OnboardingStatus {
  claude: { state: ClaudeState; engine: "claude" | "codex"; name?: string; /** The plan, in words, once known ("Claude Max"). */ plan?: string;
    /** The account the maker's own app reports (an email), and whether the person said to use it. */ who?: string; approved?: boolean };
  /** Replaced by `chats`; kept until the core fills `chats`, then removed. */
  slack: { state: SlackState; team?: string; channel?: string; /** Channels the person could pick instead. */ channels?: string[] };
  github: { state: GithubState; login?: string };
  project: { state: "none" | "set"; repo?: string; folder?: string; oneLine?: string };
  team: { state: TeamState };
  problems: ProblemCard[];
  /** Every chat app, always all six, in CHAT_PLATFORMS order. */
  chats: ChatApp[];
  /** A press of "Connect <service>" on the team's card in chat: the app opens "Connected services" at that
   *  service. `at` tells one press from the next, so a press opens the window once. */
  openService?: { id: string; at: number };
  /** What was set without asking, in words for "Your team is ready" ("Pacific time (PST)", "8 AM"). */
  defaults?: { zoneWords: string; dailySummary: string };
}

/** Every call the app may make, with what it gives and what it gets back. */
export interface OnboardingCalls {
  status(): OnboardingStatus;
  connectClaude(args: { engine?: "claude" | "codex" }): { signInUrl: string } | { already: true };
  /** The code the maker's sign-in page shows when it cannot hand the sign-in back to this computer by itself. */
  claudeSignInCode(args: { code: string }): { ok: true };
  /** Adds a chat app. Slack and Discord: the relay's add link. Telegram: the t.me link carrying this computer's
   *  pairing code (the app also shows it as a code to scan). "app": no link, connected at once. */
  connectChat(args: { platform: ChatPlatform }): { url?: string };
  /** WhatsApp and WeChat, not wired yet: remember the wish (and an email, if given); the team asks again when ready. */
  chatLater(args: { platform: ChatPlatform; email?: string }): { ok: true };
  /** Replaced by connectChat; kept until the core has it, then removed. */
  slackInstallLink(): { url: string };
  /** Replaced by connectChat({ platform: "app" }); kept until the core has it, then removed. */
  skipSlack(): { ok: true };
  /** The person picked another channel; without a platform it means Slack. */
  pickChannel(args: { platform?: ChatPlatform; channel: string }): ChatApp;
  /** Slack's keys and place handed over once Slack's install is done: by the relay, or by a developer with
   *  their own Slack app. The keys are tested as `superpower connect slack` tests them, then kept in the one keys file. */
  setSlack(args: { botToken: string; appToken: string; channel: string; member: string; team?: string; teamId?: string }): OnboardingStatus["slack"];
  githubSignIn(): { userCode: string; verificationUrl: string };
  githubRepos(): { fullName: string; private: boolean; /** Last change, ms since 1970. */ updatedAt?: number }[];
  /** none: no project yet; a fresh empty folder is made, and the manager's first message asks what to build. */
  setProject(args: { repo?: string; folder?: string; none?: boolean; oneLine: string }): OnboardingStatus["project"];
  /** The person's name and their manager's, from "Ready to start". */
  setNames(args: { you?: string; manager?: string }): { you: string; manager: string };
  finish(): { slackUrl?: string };
  pause(): { ok: true };
  resume(): { ok: true };
  fix(args: { cardId: string }): { openUrl?: string; said: string };
  /** Every outside service Superpower can use, each tested now (a key's one read-only call, a sign-in's status). */
  services(): ServiceRow[];
  /** Starts connecting one: a sign-in opens its own sign-in page (openUrl); a key gives back where it is made
   *  (openUrl) and the box's steps; a chat app is added under "Where to talk" (chat). */
  connectService(args: { id: string }): { openUrl?: string; row: ServiceRow; chat?: ChatPlatform };
  /** The pasted key (or, with useOffer, the one a program on this computer holds) tested with one read-only
   *  call, and kept only when it works, exactly as `superpower connect` keeps it. */
  keepServiceKey(args: { id: string; values?: Record<string, string>; useOffer?: boolean }): { ok: boolean; said: string; fix?: string; row: ServiceRow };
  /** Disconnects one: a key is taken out of the keys file; a sign-in is signed out with the engine's own command. */
  disconnectService(args: { id: string }): { said: string; row: ServiceRow };
  /** The conversation so far in the app's window, oldest first (empty until the team runs with the app front). */
  chatHistory(): AppChatLine[];
  /** The person wrote in the window: a new ask, or (with `thread`) a reply in that ask's thread. */
  chatSend(args: { text: string; thread?: string }): { ok: true };
  /** The person pressed choice `choice` (from 0) of card `card` in the window. */
  chatPress(args: { card: string; choice: number }): { ok: true };
}
export type OnboardingCall = keyof OnboardingCalls;
export const ONBOARDING_CALLS: readonly OnboardingCall[] = ["status", "connectClaude", "claudeSignInCode", "connectChat", "chatLater", "slackInstallLink", "skipSlack", "pickChannel", "setSlack", "githubSignIn", "githubRepos", "setProject", "setNames", "finish", "pause", "resume", "fix", "services", "connectService", "keepServiceKey", "disconnectService", "chatHistory", "chatSend", "chatPress"];

export interface OnboardingRequest { id: number | string; call: OnboardingCall; args?: Record<string, unknown> }
export type OnboardingReply = { id: number | string; ok: true; result: unknown } | { id: number | string; ok: false; error: string };
/** and { event: "chat", entry }: a new line of the window's conversation ("In this app"). */
export type OnboardingEvent = { event: "status"; status: OnboardingStatus } | { event: "chat"; entry: AppChatLine };

/** The team's first message: the three suggested asks made from the project's one line (each a button, at most 40
 *  characters, CHOICES.labelMax) and the whole ask a press starts. Pure, so the app can show the same three. */
export function firstAsks(oneLine: string): { label: string; ask: string }[] {
  const line = oneLine.replace(/\s+/g, " ").trim().replace(/[.!]+$/, "");
  // no project yet: asks about what to start, not about code that isn't there
  if (!line) return [
    { label: "Plan what to build first", ask: "I have no project yet. Ask me a few short questions about what I want to make, then plan the first small version in steps I can say yes to." },
    { label: "Make a simple website", ask: "Make a simple one-page website in this project folder for what I do, and tell me how to look at it." },
    { label: "I'll describe an idea", ask: "I'll describe an idea next. Read it, ask what you need, then plan it in small steps." },
  ];
  const about = ` (${line.charAt(0).toLowerCase()}${line.slice(1)})`;
  return [
    { label: "Look over the code, list 5 fixes", ask: `Look over the project's code${about} and list the five fixes that matter most, each with why. Change nothing yet.` },
    { label: "Add tests for the main parts", ask: `Add tests for the main parts of the project${about}, and fix anything they show is broken.` },
    { label: "Plan the next week of work", ask: `Plan the next week of work on the project${about}: what to build first and why, in small steps I can say yes to.` },
  ];
}

/** The welcome, as the team says it in Slack (and the app may show). With a manager's name, the manager says it. */
export const welcomeText = (name: string, oneLine: string, manager?: string): string =>
  `Hi ${name}, I'm ${manager ? `${manager}, your manager` : "your team"} 👋\n${oneLine.trim() ? `I've read the project (${oneLine.trim()}) and I'm ready.` : "Your team is ready."} I'll post a short summary every morning at 8, and I'll ask before anything goes live or costs money.\nWhat should we work on first? Press one of these, or just write what you want.`;
