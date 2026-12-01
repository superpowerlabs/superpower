/**
 * ═══ TODAY'S TASK RUNNER AND CHAT FRONT SETTINGS, READ INTO ONE INSTALL (slice 4) ═══
 *
 * Reads the settings files the earlier task runner and the earlier chat front use today and puts their values into the install file's shape (core's
 * `Install`). It only reads: those files stay where they are and keep working. It is used two ways:
 *   - as the fallback while no install file is written (config/install.ts), so the earlier task runner and the earlier chat front keep starting;
 *   - by `superpower config import --write`, which writes the install file once (readable by its owner only).
 *
 * What comes from where:
 *   the earlier task runner (its folder: AGENT_MANAGER_HOME, else .agent-manager in the home folder)
 *     swarms.json        the projects folder (the team's folder), the front's port and secret file
 *     profiles.json      the tool subscriptions
 *     swarm-config.json  agents at once, the memory lines, when to switch subscriptions
 *   the earlier chat front (its settings: PORTAL_SETTINGS, else the chat front's folder under the secrets folder)
 *     people             the owner and members, with their chat ids
 *     projects           each project's manager, board, channels and alerts channel
 *     caps, timeZone     deliveries per day, and the zone if it names one
 *     repoOwner          the GitHub account; when it is not set, the account the project folders' clones point at
 * A value neither has is left out, and config/install.ts fills in the default or reports it missing.
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { oldDefaults } from "./datahome.ts";
import { DEFAULTS } from "./defaults.ts";
import { configShape } from "./migrate.ts";

export interface TodayFiles {
  env: NodeJS.ProcessEnv;
  /** the earlier task runner's folder. */
  amHome: string;
  /** the earlier chat front's settings file. */
  portalSettings: string;
}

type Raw = Record<string, any>;
const readJson = (file: string): Raw | null => {
  if (!existsSync(file)) return null;
  try { return JSON.parse(readFileSync(file, "utf8")) as Raw; } catch { return null; }
};

/** Where today's files are, from the same settings the earlier task runner and the earlier chat front read them by. */
/** The folders the earlier task runner's second-brain-first rule searches in the vault it reads. */
const AM_VAULT_SEARCH = ["00-persona", "04-topics", "06-theses", "03-sources", "10-social-intel", "08-conversations", "research"] as const;

export function todayFiles(env: NodeJS.ProcessEnv = process.env): TodayFiles {
  const secrets = oldDefaults().secrets; // the older data folders: the earlier task runner and the earlier chat front keep their files in an older data folder
  return {
    env,
    amHome: env.AGENT_MANAGER_HOME || join(homedir(), ".agent-manager"),
    portalSettings: env.PORTAL_SETTINGS || join(secrets, "portal", "portal.json"),
  };
}

/** "shop" → "another product"; short names ("am") stay as they are, as their task titles write them. */
const nameOf = (id: string): string => (id.length <= 2 ? id : id[0]!.toUpperCase() + id.slice(1));
const slug = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "person";

/** The GitHub account a clone's address points at ("git@github-x:acct/repo.git", "https://github.com/acct/repo"). */
function githubAccountOf(folder: string): string | null {
  const cfg = join(folder, ".git", "config");
  if (!existsSync(cfg)) return null;
  const m = /url\s*=\s*(?:git@github[^:]*:|https:\/\/github\.com\/)([^/\s]+)\//.exec(readFileSync(cfg, "utf8"));
  return m?.[1] ?? null;
}

/** Today's settings as an install (not yet checked), and the files they came from. */
export function importToday(given: Partial<TodayFiles> = {}): { install: Raw; from: string[] } {
  const f = { ...todayFiles(given.env), ...given };
  const from: string[] = [];
  const take = (file: string): Raw | null => { const j = readJson(file); if (j) from.push(file); return j; };
  const swarms = take(join(f.amHome, "swarms.json"));
  const profiles = take(join(f.amHome, "profiles.json"));
  const amConfig = take(join(f.amHome, "swarm-config.json"));
  const portal = take(f.portalSettings);

  const out: Raw = { version: configShape() };
  const team = (swarms?.swarms ?? [])[0] as Raw | undefined;
  const projectsDir: string | undefined = team?.dir;

  // people and the owner (the earlier chat front's people are keyed by their chat id)
  if (portal?.people) {
    const front = typeof portal.front === "string" ? portal.front : "slack";
    const people: Raw = {};
    for (const [chatId, p] of Object.entries(portal.people as Raw)) {
      let key = slug(String(p.name ?? chatId));
      for (let n = 2; people[key]; n++) key = `${slug(String(p.name ?? chatId))}-${n}`;
      const ids: Raw = { [front]: chatId };
      for (const other of ["telegram", "feishu"]) if (p[other] !== undefined) ids[other] = String(p[other]);
      people[key] = { name: p.name, level: p.level, ids };
      if (p.level === "owner") out.owner = key;
    }
    out.people = people;
  }
  if (typeof portal?.timeZone === "string") out.timeZone = portal.timeZone;

  // projects
  if (portal?.projects) {
    const front = typeof portal.front === "string" ? portal.front : "slack";
    const projects: Raw = {};
    for (const [id, p] of Object.entries(portal.projects as Raw)) {
      const folders: Raw = {};
      if (projectsDir && existsSync(join(projectsDir, id))) folders.code = join(projectsDir, id);
      projects[id] = {
        name: nameOf(id), manager: p.manager, board: p.board, folders,
        places: (p.channels ?? []).map((channel: string) => ({ front, channel })),
        ...(p.alertsChannel ? { alerts: { front, channel: p.alertsChannel } } : {}),
      };
    }
    out.projects = projects;
  }

  // the GitHub account: the earlier chat front's setting, else the account most project clones point at
  let account: string | undefined = portal?.repoOwner;
  if (!account && out.projects) {
    const seen = Object.values(out.projects as Raw).map((p: Raw) => (p.folders.code ? githubAccountOf(p.folders.code) : null)).filter((a): a is string => Boolean(a));
    account = seen.sort((a, b) => seen.filter((x) => x === b).length - seen.filter((x) => x === a).length)[0];
  }
  if (account) out.github = { owner: account };

  // folders, the front, subscriptions and caps
  const d = oldDefaults(); // the test machine keeps its data where the earlier task runner and the earlier chat front have it; a new person's is ~/.superpower
  out.paths = { ...(projectsDir ? { projects: projectsDir } : {}), work: d.work, data: d.data, secrets: d.secrets };
  const front: Raw = {};
  const url: string | undefined = team?.portal?.url;
  const port = url ? Number(new URL(url).port) : NaN;
  if (Number.isInteger(port) && port > 0) front.port = port;
  if (team?.portal?.secretFile) front.secretFile = team.portal.secretFile;
  front.slackKeysFile = f.env.PORTAL_SLACK_KEYS || join(d.secrets, "portal", "slack.env");
  out.front = front;
  if (profiles?.profiles) {
    out.accounts = (profiles.profiles as Raw[]).map((p) => ({ name: p.name, engine: p.provider, home: p.home, ...(p.plan ? { plan: p.plan } : {}), ...(p.label ? { label: p.label } : {}) }));
  }
  if (typeof amConfig?.autoSwitchAt === "number") out.switchAtPercent = amConfig.autoSwitchAt;
  const caps: Raw = {};
  if (typeof amConfig?.agents === "number") caps.agentsAtOnce = amConfig.agents;
  if (typeof amConfig?.memHoldGb === "number") caps.memoryHoldGb = amConfig.memHoldGb;
  if (typeof amConfig?.memStopGb === "number") caps.memoryStopGb = amConfig.memStopGb;
  if (typeof portal?.caps?.deliveriesPerDay === "number") caps.deliveriesPerDay = portal.caps.deliveriesPerDay;
  out.caps = caps;
  /** The vault the earlier task runner reads keeps its own layout: the folders its second-brain-first rule names, not the folders a
   *  new person's vault is made with (DEFAULTS.vaultFolders). */
  out.memory = { search: [...AM_VAULT_SEARCH] };
  return { install: out, from };
}
