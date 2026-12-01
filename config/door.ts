/**
 * The door: a new person's few answers made into a whole install. config is the one part that names an
 * install's values, so the door's questions (bin/install.ts) end here. The first project is built by the same set-up
 * the "set up project" card uses (core setupOf), so it carries every engineering rule; the whole install is then
 * checked as it would be read (checkInstall) and nothing is written while anything is wrong.
 */
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { machineTimeZone } from "../common/time.ts";
import { setupOf, type Install } from "../core/index.ts";
import { DEFAULTS } from "./defaults.ts";
import { configShape } from "./migrate.ts";
import { checkInstall, secretsFile } from "./install.ts";

/** What the door asks. */
export interface DoorAnswers {
  /** The owner's name, and the short key they go by on the terminal (from the name unless given). */
  name: string; key?: string;
  /** Which engine their subscription runs, and its settings folder (the engine's own unless given). */
  engine: string; engineHome?: string;
  /** The program and its first arguments, when it is not the engine's usual one (a check's stand-in). */
  engineCommand?: string[];
  /** Where they talk to the team. For Slack: the keys file, the project's channel, and their member id there. */
  front: "slack" | "terminal" | "app"; slack?: { keysFile?: string; channel: string; member: string };
  /** Their second brain. A new one is made there (memory/fresh.ts) from `about`, kept in git when `vaultGit`,
   *  linked to `vaultRemote` when given; a folder that already holds notes keeps its layout, searched in `vaultSearch`. */
  vault: string;
  about?: { building?: string; matters?: string; goals?: string };
  vaultGit?: boolean; vaultRemote?: string; vaultSearch?: string[];
  /** Their first project: its key, the folder its code is in, and why it exists. */
  project: { id: string; name?: string; goal?: string; folder: string; repo?: string; routines?: { name: string; at: string }[] };
  /** The GitHub account new repositories go under. */
  github: string;
  /** Their time zone; this machine's unless given (before, every new person got Pacific time). */
  timeZone?: string;
}

/** Each engine's own settings folder under the home folder, where the person's subscription is signed in. Which
 *  engines there are is the workers' list (workers ENGINES); the door asks it, not this. */
const ENGINE_HOMES: Record<string, string> = { "claude-code": ".claude", codex: ".codex" };

/** An engine's own settings folder, where the person's subscription is signed in. */
export const engineHomeOf = (engine: string): string => join(homedir(), ENGINE_HOMES[engine] ?? `.${engine}`);

/** The install the answers make, before it is checked. */
export function installFromAnswers(a: DoorAnswers): Record<string, unknown> {
  const key = (a.key ?? a.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "owner";
  const paths = DEFAULTS.paths();
  /** "app": the team talks in the desktop app's own window, in one channel named "app". */
  const place = a.front === "slack" ? { front: "slack", channel: a.slack?.channel ?? "" } : a.front === "app" ? { front: "app", channel: "app" } : { front: "terminal", channel: "terminal" };
  return {
    version: configShape(), owner: key, timeZone: a.timeZone ?? machineTimeZone(DEFAULTS.timeZone),
    people: { [key]: { name: a.name, level: "owner", ids: a.front === "slack" && a.slack ? { slack: a.slack.member } : a.front === "app" ? { app: key } : {} } },
    github: { owner: a.github },
    paths: { projects: dirname(a.project.folder), ...paths },
    projects: {
      [a.project.id]: { ...setupOf({
        id: a.project.id, ...(a.project.name ? { name: a.project.name } : {}), ...(a.project.goal ? { goal: a.project.goal } : {}),
        folder: a.project.folder, ...(a.project.repo ? { repo: a.project.repo } : {}), ...(a.project.routines ? { routines: a.project.routines } : {}), manager: "manager", board: DEFAULTS.boardName, place,
      }),
        // a new person has no manager program: they review the team's work and answer its questions, by button
        reviewBy: "owner" },
    },
    // SUPERPOWER_API_SLACK points a new install at a stand-in Slack, as SUPERPOWER_API_<NAME> does for every other
    // service (config/services.ts apiOf); the checks set it, nobody else does
    front: { secretFile: join(paths.secrets, "front-secret"), slackKeysFile: a.slack?.keysFile ?? secretsFile(), ...(process.env.SUPERPOWER_API_SLACK ? { slackApi: process.env.SUPERPOWER_API_SLACK } : {}) },
    accounts: [{ name: a.engine, engine: a.engine, home: a.engineHome ?? engineHomeOf(a.engine), ...(a.engineCommand ? { command: a.engineCommand } : {}) }],
    memory: { vault: a.vault, ...(a.vaultSearch?.length ? { search: a.vaultSearch } : {}) },
  };
}

/** The answers checked: the install to write, or what is wrong (the answers' own gaps first). */
export function doorInstall(a: DoorAnswers): { install: Install; raw: Record<string, unknown>; problems: [] } | { install: null; raw: Record<string, unknown>; problems: string[] } {
  const own: string[] = [];
  if (a.front === "slack" && (!a.slack?.channel || !a.slack.member)) own.push("slack: the project's channel and your member id there are both needed");
  if (!a.vault?.startsWith("/")) own.push(`second brain: "${a.vault ?? ""}" must be a whole path, starting at /`);
  const raw = installFromAnswers(a);
  const r = checkInstall(raw);
  const problems = [...own, ...r.problems];
  return problems.length || !r.install ? { install: null, raw, problems } : { install: r.install, raw, problems: [] };
}
