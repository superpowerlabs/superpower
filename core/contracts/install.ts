/**
 * ═══ ONE INSTALL (architecture §4) ═══
 *
 * The shape of the one install file (config reads it; no other part reads settings). Everything that belongs to one
 * install and not to the code lives here: the owner and people, folders, projects and where they talk, the GitHub
 * account, the time zone, the front's port and secret files, subscriptions, and caps. Secrets themselves are never in
 * it: it names the files that hold them.
 */
import type { ProjectSetup } from "./project.ts";
import type { ServiceLimit } from "./service-stats.ts";
import type { PersonId, ProjectId } from "./task.ts";

/** What a person may do: the owner gives orders and taps the floors; a member gets answers and status. */
export const LEVELS = ["owner", "member"] as const;
export type Level = (typeof LEVELS)[number];

export interface Person {
  name: string;
  level: Level;
  /** Their ids on each front, by front name ("slack", "telegram", "feishu"). */
  ids: Record<string, string>;
}

/** A project as the install file holds it: the setup fields that belong to one install. The rest have defaults. */
export type InstallProject = Pick<ProjectSetup, "name" | "manager" | "board" | "folders" | "places"> &
  Partial<Pick<ProjectSetup, "goal" | "people" | "proof" | "reviewBy" | "budgetUsd" | "rules" | "repo" | "branch" | "devSite" | "areas" | "routines" | "services" | "priority" | "share">> & {
    /** Where alerts for this project go, if not its first place. */
    alerts?: { front: string; channel: string };
  };

/** One subscription of one tool ("claude-code", "codex"), as the earlier task runner's profiles list them. */
export interface Account {
  name: string;
  engine: string;
  /** The tool's own settings folder for this account. */
  home: string;
  plan?: string;
  label?: string;
  /** The program that runs the tool and its first arguments, when it is not the tool's usual name on the path. */
  command?: string[];
}

export interface Install {
  /** The file's own version; a newer one is refused by an older reader. */
  version: 1;
  /** The person who owns the install: a key of `people`. */
  owner: PersonId;
  people: Record<PersonId, Person>;
  /** Every time a person reads is in this zone (common/time.ts takes it as a parameter). */
  timeZone: string;
  /** The GitHub account new project repositories go under. */
  github: { owner: string };
  /** Folders: where projects live, where work copies and temp files go, Superpower's own data, and the secrets folder. */
  paths: { projects: string; work: string; data: string; secrets: string };
  projects: Record<ProjectId, InstallProject>;
  /** The web front: its port on this machine, and the files holding its secret and its Slack keys; the address
   *  of Slack's web calls (a check points it at a stand-in Slack). */
  front: { port: number; secretFile: string; slackKeysFile: string; slackApi: string; /** set: Slack is reached through the one published app's relay, with this computer's device file (fronts/slack-relay.ts), not the developer's own keys */ slackRelayDevice?: string; /** this computer's device file at the relay, for Discord and Telegram (they go only through the relay); Slack's when not set */ relayDevice?: string };
  /** The tool subscriptions, in the order they are used, and when to switch to the next (percent of the limit). */
  accounts: Account[];
  switchAtPercent: number;
  /** Limits: agents working at once, messages handed to managers per day, and the memory use (gigabytes) at which
   *  new agents are held and running ones stopped. */
  caps: { agentsAtOnce: number; deliveriesPerDay: number; memoryHoldGb: number; memoryStopGb: number };
  /** The second brain: its folder (a git folder of Markdown notes), the folders inside it searched for the
   *  notes that match an ask, and how many go into a run's brief. Read only; the note step is the one writer. */
  memory: { vault: string; search: string[]; notesPerBrief: number };
  /** The learning loop: the time of day (install's zone) the root cause of the day's lessons runs. */
  learn: { rootCauseAt: string };
  /** The back's board: its name, the folder it keeps its tasks in, and the socket file it answers on. */
  board: { name: string; folder: string; socket: string };
  /** The standing workers (as many as caps.agentsAtOnce): a run silent this many minutes, or running longer
   *  than this many hours, counts as hung; it is stopped and started again this many times before the task waits. */
  workers: { quietMinutes: number; runHours: number; restartsOnHang: number };
  /** Where agents may work besides their task's folder and its project's folders, and more secret places no run
   *  may read or write (the usual ones, core/contracts/safety.ts secretPlacesUnder, always apply). */
  safety?: { folders?: string[]; secret?: string[] };
  /** The owner's standing rules, in their own words (approvals, times, tone, what agents must never do). Shown
   *  on the rules card, changed from it, and handed to every run. */
  standingRules?: string[];
  /** (#600) The team's names in Slack: the manager's, and each worker's in order (names[0] is worker-1). Missing ones
   *  come from config's defaults; "team add <name>" adds one. */
  team?: { manager?: string; names?: string[] };
  /** Each service's plan, by its name in config/services/: the limit per period in the plan's unit, what one call
   *  uses of it, and the price (providers do not hand these over). Shown on the services' cards and alerted near. */
  serviceLimits?: Record<string, ServiceLimit>;
}

/** How long one standing rule may be, and how many there may be. */
export const STANDING_RULES = { max: 40, wordsMax: 400 } as const;
