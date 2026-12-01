/**
 * ═══ THE ONE INSTALL FILE AND ITS READER (architecture §4, slice 4) ═══
 *
 * Everything about one install comes from here: the owner and people, folders, projects and their chat places, the
 * GitHub account, the time zone, the front's port and secret files, subscriptions and caps. The shape is core's
 * `Install` (core/contracts/install.ts).
 *
 *   The file      ~/.superpower/superpower.json, or the file SUPERPOWER_INSTALL names. Only its owner can read it.
 *   Checked       at start-up. A broken file stops start-up with a plain list of what is wrong (fail closed):
 *                 a missing setting, a setting of the wrong kind, a relative path, or a folder that is not there.
 *   Fallback      until the file is written (`superpower config import --write`), the install is read from today's
 *                 the earlier task runner and the earlier chat front settings files (config/import.ts), so the earlier task runner and the earlier chat front keep starting as they are.
 *
 * This part is the only place that may name an install's values (proof/guards/hard-wired.mjs). The defaults below
 * are the values every new install starts with; the install file overrides each.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { ACTIONS, isAction, LEVELS, RULE_SETTINGS, STANDING_RULES, type Install } from "../core/index.ts";
import { knownZone } from "../common/time.ts";
import { DEFAULTS } from "./defaults.ts";
import { configShape } from "./migrate.ts";
import { services, type Service } from "./services.ts";
import { importToday, type TodayFiles } from "./import.ts";

export { DEFAULTS };

/** Where the install file is. */
export function installFile(env: NodeJS.ProcessEnv = process.env): string {
  return env.SUPERPOWER_INSTALL || join(homedir(), ".superpower", "superpower.json");
}

/** Where `superpower update` copies the settings and board aside before each update (bin/update.ts), next to the
 *  install file; the nightly clean-up keeps the newest few. */
export function backupsFolder(env: NodeJS.ProcessEnv = process.env): string { return join(dirname(installFile(env)), "backups"); }

/** The ONE secrets file `superpower connect` keeps keys in: next to the install file, readable by its owner only. */
export function secretsFile(env: NodeJS.ProcessEnv = process.env): string { return join(dirname(installFile(env)), "secrets.env"); }

/** Where a service's keys are kept: Slack's where the Slack front reads them, every other one in the secrets file. */
export function keysFileFor(service: Pick<Service, "kind">, inst: Pick<Install, "front"> | null): string {
  return service.kind === "slack" && inst?.front.slackKeysFile ? inst.front.slackKeysFile : secretsFile();
}

export class InstallError extends Error {
  readonly file: string;
  readonly problems: string[];
  constructor(file: string, problems: string[]) {
    super(`The install file ${file} has ${problems.length} problem${problems.length === 1 ? "" : "s"}, so Superpower stops here:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    this.file = file;
    this.problems = problems;
  }
}

type Raw = Record<string, unknown>;
const isObj = (v: unknown): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);
const isFolder = (p: string): boolean => existsSync(p) && statSync(p).isDirectory();

/**
 * Checks a parsed install file and fills in the defaults. Answers the install, or the list of problems (never both).
 * `paths.projects` and every project folder must exist; the work, data and secrets folders may be made later.
 */
export function checkInstall(raw: unknown): { install: Install; problems: [] } | { install: null; problems: string[] } {
  const problems: string[] = [];
  const need = (where: string, ok: boolean, what: string): boolean => { if (!ok) problems.push(`${where}: ${what}`); return ok; };
  if (!isObj(raw)) return { install: null, problems: ["the file is not a settings object ({ … })"] };

  const shape = configShape();
  need("version", raw.version === shape, raw.version === undefined ? `missing setting (it must be ${shape})` : (raw.version as number) < shape ? `the file is shape ${String(raw.version)}; this release reads shape ${shape}: run superpower update to bring it up to date` : `this reader knows version ${shape}, the file says ${String(raw.version)}`);

  const people = isObj(raw.people) ? raw.people : {};
  if (need("people", isObj(raw.people) && Object.keys(people).length > 0, "missing setting (at least the owner)")) {
    for (const [id, p] of Object.entries(people)) {
      if (!need(`people.${id}`, isObj(p), "must be { name, level, ids }")) continue;
      const q = p as Raw;
      need(`people.${id}.name`, typeof q.name === "string" && q.name.trim() !== "", "missing setting");
      need(`people.${id}.level`, (LEVELS as readonly unknown[]).includes(q.level), `must be one of ${LEVELS.join(", ")}`);
      need(`people.${id}.ids`, q.ids === undefined || isObj(q.ids), "must be { front: id }");
    }
  }
  if (need("owner", typeof raw.owner === "string" && raw.owner !== "", "missing setting (the key of the owner in people)")) {
    const o = people[raw.owner as string];
    if (need("owner", isObj(o), `"${String(raw.owner)}" is not in people`)) need("owner", (o as Raw).level === "owner", `"${String(raw.owner)}" must have level "owner"`);
  }
  const owners = Object.entries(people).filter(([, p]) => isObj(p) && p.level === "owner");
  need("people", owners.length <= 1, `only one person may have level "owner" (found ${owners.length})`);

  const tz = raw.timeZone ?? DEFAULTS.timeZone;
  if (need("timeZone", typeof tz === "string", "must be a zone name")) {
    need("timeZone", knownZone(tz as string), `"${String(tz)}" is not a time zone this machine knows`);
  }

  const github = isObj(raw.github) ? raw.github : {};
  need("github.owner", typeof github.owner === "string" && github.owner !== "", "missing setting (the GitHub account new repositories go under)");

  const dp = DEFAULTS.paths();
  const paths = { ...dp, ...(isObj(raw.paths) ? raw.paths : {}) } as Raw;
  const path = (where: string, p: unknown, mustExist: boolean): void => {
    if (!need(where, typeof p === "string" && p !== "", "missing setting")) return;
    if (!need(where, isAbsolute(p as string), `"${String(p)}" must be a whole path, starting at /`)) return;
    if (mustExist) need(where, isFolder(p as string), `the folder ${String(p)} is not there`);
  };
  path("paths.projects", paths.projects, true);
  for (const k of ["work", "data", "secrets"]) path(`paths.${k}`, paths[k], false);

  const projects = isObj(raw.projects) ? raw.projects : {};
  if (need("projects", isObj(raw.projects) && Object.keys(projects).length > 0, "missing setting (at least one project)")) {
    for (const [id, p] of Object.entries(projects)) {
      const where = `projects.${id}`;
      need(where, /^[a-z0-9][a-z0-9-]*$/.test(id), "a project's key is lower-case letters, digits and dashes");
      if (!need(where, isObj(p), "must be { name, manager, board, folders, places }")) continue;
      const q = p as Raw;
      for (const k of ["name", "manager", "board"]) need(`${where}.${k}`, typeof q[k] === "string" && q[k] !== "", "missing setting");
      if (need(`${where}.folders`, isObj(q.folders), "missing setting ({ short name: folder })")) for (const [f, dir] of Object.entries(q.folders as Raw)) path(`${where}.folders.${f}`, dir, true);
      if (q.rules !== undefined && need(`${where}.rules`, isObj(q.rules), "must be { action: allowed | ask-first | off }")) for (const [k, v] of Object.entries(q.rules as Raw)) need(`${where}.rules.${k}`, isAction(k) && (RULE_SETTINGS as readonly unknown[]).includes(v), `must be an action (${ACTIONS.join(", ")}) set to ${RULE_SETTINGS.join(", ")}`);
      if (q.routines !== undefined) need(`${where}.routines`, Array.isArray(q.routines) && (q.routines as unknown[]).every((r) => isObj(r) && typeof r.name === "string" && r.name !== "" && typeof r.at === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(r.at)
        && (r.what === undefined || (typeof r.what === "string" && r.what.trim() !== "")) && (r.perDay === undefined || (Number.isInteger(r.perDay) && (r.perDay as number) >= 1 && (r.perDay as number) <= 24))), "must be a list of { name, at: \"09:00\", what?: \"what its task asks\", perDay?: 1 to 24 }");
      if (q.services !== undefined) { const known = Object.keys(services()); need(`${where}.services`, Array.isArray(q.services) && (q.services as unknown[]).every((s) => typeof s === "string" && known.includes(s)), `must be a list of services, from: ${known.join(", ")} (one file each in config/services/)`); }
      if (q.proof !== undefined && need(`${where}.proof`, isObj(q.proof), "must be { faults, pictures }")) for (const [k, v] of Object.entries(q.proof as Raw)) need(`${where}.proof.${k}`, (k === "faults" || k === "pictures") && typeof v === "boolean", "faults and pictures are true or false");
      if (need(`${where}.places`, Array.isArray(q.places) && q.places.length > 0, "missing setting (where the project talks: [{ front, channel }])")) {
        (q.places as unknown[]).forEach((pl, i) => need(`${where}.places[${i}]`, isObj(pl) && typeof pl.front === "string" && typeof pl.channel === "string" && pl.channel !== "", "must be { front, channel }"));
      }
    }
  }

  const front = { port: DEFAULTS.port, slackApi: DEFAULTS.slackApi, ...(isObj(raw.front) ? raw.front : {}) } as Raw;
  need("front.slackApi", typeof front.slackApi === "string" && /^https?:\/\/\S+\/$/.test(front.slackApi), "must be a web address ending in /");
  need("front.port", Number.isInteger(front.port) && (front.port as number) > 0 && (front.port as number) < 65536, "must be a port number");
  path("front.secretFile", front.secretFile, false);
  path("front.slackKeysFile", front.slackKeysFile, false);
  if (front.slackRelayDevice !== undefined) path("front.slackRelayDevice", front.slackRelayDevice, false);
  if (front.relayDevice !== undefined) path("front.relayDevice", front.relayDevice, false);

  const accounts = raw.accounts ?? [];
  if (need("accounts", Array.isArray(accounts), "must be a list")) {
    (accounts as unknown[]).forEach((a, i) => {
      if (!need(`accounts[${i}]`, isObj(a) && typeof a.name === "string" && typeof a.engine === "string", "must be { name, engine, home }")) return;
      path(`accounts[${i}].home`, (a as Raw).home, false);
      const cmd = (a as Raw).command;
      need(`accounts[${i}].command`, cmd === undefined || (Array.isArray(cmd) && cmd.length > 0 && cmd.every((c) => typeof c === "string" && c !== "")), "must be a list: the program, then its first arguments");
    });
  }
  const sw = raw.switchAtPercent ?? DEFAULTS.switchAtPercent;
  need("switchAtPercent", typeof sw === "number" && sw > 0 && sw <= 100, "must be a percent, 1 to 100");
  const caps = { ...DEFAULTS.caps, ...(isObj(raw.caps) ? raw.caps : {}) } as Raw;
  for (const [k, v] of Object.entries(caps)) need(`caps.${k}`, typeof v === "number" && v > 0, "must be a number above 0");

  const data = typeof paths.data === "string" ? paths.data : "";
  const board = { name: DEFAULTS.boardName, folder: join(data, "board"), socket: join(data, "board.sock"), ...(isObj(raw.board) ? raw.board : {}) } as Raw;
  need("board.name", typeof board.name === "string" && /^[a-z0-9][a-z0-9-]*$/.test(board.name), "a board's name is lower-case letters, digits and dashes");
  path("board.folder", board.folder, false);
  path("board.socket", board.socket, false);
  /** A socket file's whole path must fit the 107 characters Linux and macOS allow. */
  if (typeof board.socket === "string") need("board.socket", Buffer.byteLength(board.socket) <= 103, `"${board.socket}" is too long for a socket file (at most 103 characters)`);
  const work = typeof paths.work === "string" ? paths.work : "";
  const memory = { vault: join(work, DEFAULTS.vaultName), search: Object.keys(DEFAULTS.vaultFolders), notesPerBrief: DEFAULTS.notesPerBrief, ...(isObj(raw.memory) ? raw.memory : {}) } as Raw;
  path("memory.vault", memory.vault, false);
  need("memory.search", Array.isArray(memory.search) && memory.search.every((f) => typeof f === "string" && f !== "" && !isAbsolute(f) && !f.split("/").includes("..")), "must be a list of folders inside the vault");
  need("memory.notesPerBrief", Number.isInteger(memory.notesPerBrief) && (memory.notesPerBrief as number) >= 0, "must be a whole number, 0 or more");
  const learn = { rootCauseAt: DEFAULTS.rootCauseAt, ...(isObj(raw.learn) ? raw.learn : {}) } as Raw;
  need("learn.rootCauseAt", typeof learn.rootCauseAt === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(learn.rootCauseAt), "must be a time of day like 09:00");
  const workers = { ...DEFAULTS.workers, ...(isObj(raw.workers) ? raw.workers : {}) } as Raw;
  if (raw.safety !== undefined && need("safety", isObj(raw.safety), "must be { folders?: [paths], secret?: [paths] }")) for (const k of ["folders", "secret"] as const) { const v = (raw.safety as Raw)[k]; if (v !== undefined) need(`safety.${k}`, Array.isArray(v) && v.every((x) => typeof x === "string" && x.startsWith("/")), "must be a list of full paths"); }
  if (raw.serviceLimits !== undefined && need("serviceLimits", isObj(raw.serviceLimits), "must be { service: { limit, per, unit, perCall, planUsd, usdPerUnit } }")) {
    const known = Object.keys(services());
    const pos = (v: unknown) => v === undefined || (typeof v === "number" && Number.isFinite(v) && v >= 0);
    for (const [k, v] of Object.entries(raw.serviceLimits as Raw)) need(`serviceLimits.${k}`, known.includes(k) && isObj(v) && pos(v.limit) && pos(v.perCall) && pos(v.planUsd) && pos(v.usdPerUnit)
      && (v.per === undefined || ["hour", "day", "week", "month"].includes(v.per as string)) && (v.unit === undefined || typeof v.unit === "string") && (v.limit === undefined || v.per !== undefined),
      `must name a service (${known.join(", ")}) and give { limit, per: hour | day | week | month, unit?, perCall?, planUsd?, usdPerUnit? }, numbers 0 or more; a limit needs its per`);
  }
  if (raw.team !== undefined) {
    const tm = raw.team as Raw;
    const ok = (n: unknown) => typeof n === "string" && /^[\p{L}][\p{L}'-]{0,19}$/u.test(n);
    need("team", isObj(tm) && (tm.manager === undefined || ok(tm.manager)) && (tm.names === undefined || (Array.isArray(tm.names) && (tm.names as unknown[]).every(ok) && new Set((tm.names as string[]).map((n) => n.toLowerCase())).size === (tm.names as string[]).length)), "must be { manager, names }: each a name of letters (at most 20), no name twice");
  }
  if (raw.standingRules !== undefined) need("standingRules", Array.isArray(raw.standingRules) && raw.standingRules.length <= STANDING_RULES.max && (raw.standingRules as unknown[]).every((r) => typeof r === "string" && r.trim() !== "" && r.length <= STANDING_RULES.wordsMax), `must be a list of at most ${STANDING_RULES.max} rules, each in words (at most ${STANDING_RULES.wordsMax} letters)`);
  for (const [k, v] of Object.entries(workers)) need(`workers.${k}`, typeof v === "number" && v >= (k === "restartsOnHang" ? 0 : 0.01), k === "restartsOnHang" ? "must be a number, 0 or more" : "must be a number above 0");

  if (problems.length) return { install: null, problems };
  return {
    install: { ...(raw as unknown as Install), timeZone: tz as string, paths: paths as Install["paths"], front: front as Install["front"], accounts: accounts as Install["accounts"], switchAtPercent: sw as number, caps: caps as Install["caps"], board: board as Install["board"], workers: workers as Install["workers"], memory: memory as Install["memory"], learn: learn as Install["learn"] },
    problems: [],
  };
}

export interface Loaded {
  install: Install;
  /** Where it came from: the install file, or the earlier task runner's and chat front's settings (the fallback). */
  source: "install file" | "old settings files";
  file: string;
}

/**
 * Reads and checks the install. The install file when it is there (broken = InstallError, never a guess); else, the
 * fallback: the earlier task runner's and chat front's settings files, read by the importer and checked the same way.
 */
export function readInstall({ env = process.env, today }: { env?: NodeJS.ProcessEnv; today?: Partial<TodayFiles> } = {}): Loaded {
  const file = installFile(env);
  if (existsSync(file)) {
    let raw: unknown;
    try { raw = JSON.parse(readFileSync(file, "utf8")); } catch (e) { throw new InstallError(file, [`it is not readable settings: ${(e as Error).message}`]); }
    const r = checkInstall(raw);
    if (!r.install) throw new InstallError(file, r.problems);
    return { install: r.install, source: "install file", file };
  }
  const { install: raw, from } = importToday({ env, ...today });
  const r = checkInstall(raw);
  if (!r.install) throw new InstallError(`${file} (not written yet; read instead from ${from.join(" and ")})`, r.problems);
  return { install: r.install, source: "old settings files", file };
}

let cached: Loaded | null = null;
/** The install, read once per process. */
export function install(): Install {
  cached ??= readInstall();
  return cached.install;
}
/** Forgets the install read once, after config itself wrote the file. */
export function resetInstall(): void { cached = null; }
/** Where the install came from (for "superpower config check"). */
export function installSource(): Loaded {
  install();
  return cached as Loaded;
}

/**
 * One setting, read without stopping: the install's value, or `fallback` when no install can be read at all (no file
 * and no old settings files, as in a check's empty copy). Start-up still runs `install()`, which stops on a broken
 * file; this is for values a helper needs before start-up has run.
 */
export function settingOr<T>(pick: (i: Install) => T, fallback: T): T {
  try { return pick(install()); } catch { return fallback; }
}

/** (, moved here  so the door and `config check` share it) A summary of an install that names no ids, keys or accounts: counts, names of projects, the zone and port. */
export function summary(i: Record<string, any>): string {
  const projects = Object.entries(i.projects ?? {}).map(([id, p]: [string, any]) => `${id} (${(p.places ?? []).length} chat place${(p.places ?? []).length === 1 ? "" : "s"}${Object.keys(p.folders ?? {}).length ? ", its folder" : ""})`);
  return [
    `  people: ${Object.keys(i.people ?? {}).length} (owner set: ${i.owner ? "yes" : "no"})`,
    `  projects: ${projects.join(", ") || "none"}`,
    `  time zone: ${i.timeZone ?? "(default)"}; front port: ${i.front?.port ?? "(default)"}; GitHub account set: ${i.github?.owner ? "yes" : "no"}`,
    `  subscriptions: ${(i.accounts ?? []).length}; switch at ${i.switchAtPercent ?? "(default)"}%; caps: ${Object.entries(i.caps ?? {}).map(([k, v]) => `${k} ${v}`).join(", ") || "(defaults)"}`,
  ].join("\n");
}
