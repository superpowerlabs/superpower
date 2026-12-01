/**
 * What onboarding remembers between the app's calls, before and after the install file is written: the engine
 * picked and where its program is, Slack's place once the relay hands it over, the project picked, whether the
 * team's first message is posted, which "ask later" questions were asked and answered, and which problem cards are up.
 *
 * It lives next to the install file (onboarding.json), readable by its owner only, written whole (common/files.ts).
 * No key is ever kept here: Slack's and GitHub's keys go in the one secrets file (secretsFile), as connect keeps them.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { readJsonOr, writeJsonSafe } from "../common/files.ts";
import { installFile } from "./install.ts";
import { DEFAULTS } from "./defaults.ts";

/** One "ask later" question: where its card is, and the answer once given. */
export interface Asked { at: number; channel?: string; card?: string; answer?: string; answeredAt?: number }

export interface OnboardingState {
  engine?: "claude" | "codex";
  /** Where the engine's program is when Superpower installed it (its own folder); none when it was already on the PATH. */
  program?: string;
  /** The name the sign-in gave, for the welcome. */
  signedInAs?: string;
  /** The person pressed Connect (or "Use this account") in setup: only then is the account theirs to use.
   *  A sign-in found on the computer is never taken without it. Cleared when they disconnect. */
  claudeOk?: boolean;
  /** The names asked on "Ready to start": theirs (from the account unless changed) and their manager's. */
  names?: { you?: string; manager?: string };
  slack?: { state: "waiting" | "connected" | "skipped"; /** through the one Superpower Slack app's relay */ relay?: boolean; error?: string; team?: string; teamId?: string; channel?: string; /** its name in Slack, shown instead of the id */ channelName?: string; /** the workspace's public channels, "#name" → id, to pick from */ channelIds?: Record<string, string>; member?: string; name?: string };
  github?: { login?: string };
  /** "Connect <service>" pressed on the team's card in chat: the app opens Connected services at it. */
  openService?: { id: string; at: number };
  /** The team talks in the desktop app's own window too. */
  app?: boolean;
  /** Chat apps not wired yet that the person asked for, with an email to tell them on. */
  chatsLater?: Record<string, { at: number; email?: string }>;
  /** Discord and Telegram added through the relay: waiting for the person, then where the team talks there. */
  chats?: Record<string, { state: "waiting" | "connected"; name?: string; channel?: string; channelName?: string; user?: string; error?: string }>;
  project?: { repo?: string; folder: string; oneLine: string; id: string };
  /** The team's first message: who to greet and about what; `posted` once it is out (its message id). */
  welcome?: { name: string; oneLine: string; project: string; /** the manager's name, who says it */ manager?: string; posted?: string };
  /** Each "ask later" question by its key, asked once. */
  asked?: Record<string, Asked>;
  /** Problem cards posted in chat, by the problem's id: where, so the card closes when the problem is gone. */
  problems?: Record<string, { channel: string; card: string; at: number }>;
}

/** Superpower's own folder: where the install file is (~/.superpower unless SUPERPOWER_INSTALL names another). */
export const superpowerFolder = (env: NodeJS.ProcessEnv = process.env): string => dirname(installFile(env));
export const onboardingFile = (env: NodeJS.ProcessEnv = process.env): string => join(superpowerFolder(env), "onboarding.json");
/** Where Superpower installs an engine's program when the computer has none (the engine's own installer, unchanged). */
export const enginesFolder = (env: NodeJS.ProcessEnv = process.env): string => join(superpowerFolder(env), "engines");

export const readOnboarding = (env: NodeJS.ProcessEnv = process.env): OnboardingState => readJsonOr<OnboardingState>(onboardingFile(env), {});

/** Changes the state with `f` and writes it whole; gives back the new state. */
export function changeOnboarding(f: (s: OnboardingState) => void, env: NodeJS.ProcessEnv = process.env): OnboardingState {
  const s = readOnboarding(env);
  f(s);
  writeJsonSafe(onboardingFile(env), s);
  return s;
}

/** The relay's address, once it runs: Slack's install page for Superpower's one Slack app is there. */
export const relayAddress = (env: NodeJS.ProcessEnv = process.env): string => (env.SUPERPOWER_RELAY || DEFAULTS.slackRelay).replace(/\/+$/, "");
/** Superpower's GitHub app id, for GitHub's device sign-in (none until the app is made). */
export const githubClientId = (env: NodeJS.ProcessEnv = process.env): string | null => env.SUPERPOWER_GITHUB_CLIENT_ID || null;

/** The projects whose code folder is not where the install file says, read from the file as it is: a moved
 *  folder makes the whole install refuse to read, and this is what still says which project and where it was. */
export function movedProjects(env: NodeJS.ProcessEnv = process.env): { id: string; name: string; folder: string; folders: Record<string, string> }[] {
  let raw: { projects?: Record<string, { name?: string; folders?: Record<string, string> }> };
  try { raw = JSON.parse(readFileSync(installFile(env), "utf8")); } catch { return []; }
  return Object.entries(raw.projects ?? {}).map(([id, p]) => ({ id, name: p.name ?? id, folder: p.folders?.code ?? "", folders: p.folders ?? {} }))
    .filter((p) => !p.folder || !existsSync(p.folder) || !statSync(p.folder).isDirectory());
}
