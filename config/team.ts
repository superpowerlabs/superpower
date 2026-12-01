/**
 * (#600) The team's names as one install has them: the manager's and one per worker (core/contracts/team.ts says what
 * they are for). Names the install does not give come from DEFAULTS.team, skipping any it already uses, so there is
 * always a name for every worker. Read fresh each time (teamNow), so a name added counts at once.
 */
import { existsSync, readFileSync } from "node:fs";
import type { Install, Team } from "../core/index.ts";
import { writeJsonSafe } from "../common/files.ts";
import { DEFAULTS } from "./defaults.ts";
import { checkInstall, installFile, readInstall, resetInstall } from "./install.ts";

/** The team of `inst`: as many worker names as workers (caps.agentsAtOnce), and every name the install gives. */
export function teamOf(inst: Pick<Install, "team" | "caps">): Team {
  const given = inst.team?.names ?? [];
  const taken = new Set(given.map((n) => n.toLowerCase()));
  const spare = DEFAULTS.team.names.filter((n) => !taken.has(n.toLowerCase()));
  const names = [...given];
  while (names.length < inst.caps.agentsAtOnce && spare.length) names.push(spare.shift()!);
  return { manager: inst.team?.manager ?? DEFAULTS.team.manager, names };
}

/** The team as the install file has it now (read fresh); the defaults when it cannot be read. */
export function teamNow(env: NodeJS.ProcessEnv = process.env): Team {
  try { return teamOf(readInstall({ env }).install); } catch { return { manager: DEFAULTS.team.manager, names: DEFAULTS.team.names.slice(0, DEFAULTS.caps.agentsAtOnce) }; }
}

/**
 * Adds `name` to the team: written after the names in use now, with room made for one more worker (caps.agentsAtOnce
 * at least as many as the names), checked as the install would be read, then written whole.
 */
export function addTeamName(name: string, env: NodeJS.ProcessEnv = process.env): { file: string; team: Team; worker: string } {
  const file = installFile(env);
  if (!existsSync(file)) throw new Error(`there is no install file at ${file} yet`);
  const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, any>;
  const now = teamNow(env);
  if ([now.manager, ...now.names].some((n) => n.toLowerCase() === name.toLowerCase())) throw new Error(`${name} is already on the team`);
  const names = [...now.names, name];
  const caps = { ...DEFAULTS.caps, ...(raw.caps ?? {}) };
  const next = { ...raw, team: { ...(raw.team ?? {}), names }, caps: { ...(raw.caps ?? {}), agentsAtOnce: Math.max(caps.agentsAtOnce, names.length) } };
  const r = checkInstall(next);
  if (!r.install) throw new Error(`${name} was not added; the install would have these problems: ${r.problems.join("; ")}`);
  writeJsonSafe(file, next);
  resetInstall();
  return { file, team: teamOf(r.install), worker: `worker-${names.length}` };
}
