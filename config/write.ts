/**
 * Writing one project's setup into the install file: the "set up project" card's last step. config is the one
 * part that touches settings, so fronts write through here. The whole file is checked as it would be read
 * (checkInstall) before anything is written, and written whole (common/files.ts). There must be an install file:
 * while the install is still read from today's settings files, nothing is written.
 */
import { existsSync, readFileSync } from "node:fs";
import type { InstallProject } from "../core/index.ts";
import { writeJsonSafe } from "../common/files.ts";
import { checkInstall, installFile, readInstall, resetInstall } from "./install.ts";

export function writeProject(id: string, project: Partial<InstallProject>, env: NodeJS.ProcessEnv = process.env): { file: string } {
  const file = installFile(env);
  if (!existsSync(file)) throw new Error(`there is no install file at ${file} yet; write it first (superpower config import --write)`);
  const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, any>;
  const next = { ...raw, projects: { ...(raw.projects ?? {}), [id]: { ...(raw.projects?.[id] ?? {}), ...project } } };
  const r = checkInstall(next);
  if (!r.install) throw new Error(`the setup was not written; the install would have these problems: ${r.problems.join("; ")}`);
  writeJsonSafe(file, next);
  resetInstall();
  return { file };
}

/** Slack reached through the published app's relay: the install's front points at this computer's device file. */
export function writeSlackRelay(deviceFile: string, env: NodeJS.ProcessEnv = process.env): { file: string } {
  const file = installFile(env);
  if (!existsSync(file)) throw new Error(`there is no install file at ${file} yet; write it first (superpower init)`);
  const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, any>;
  const next = { ...raw, front: { ...(raw.front ?? {}), slackRelayDevice: deviceFile } };
  const r = checkInstall(next);
  if (!r.install) throw new Error(`Slack was not switched to the relay; the install would have these problems: ${r.problems.join("; ")}`);
  writeJsonSafe(file, next);
  resetInstall();
  return { file };
}

/** Discord and Telegram reach this computer through the relay: the install's front points at its device file. */
export function writeRelayDevice(deviceFile: string, env: NodeJS.ProcessEnv = process.env): { file: string } {
  const file = installFile(env);
  if (!existsSync(file)) throw new Error(`there is no install file at ${file} yet; write it first (superpower init)`);
  const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, any>;
  const next = { ...raw, front: { ...(raw.front ?? {}), relayDevice: deviceFile } };
  const r = checkInstall(next);
  if (!r.install) throw new Error(`the install was not pointed at the relay; it would have these problems: ${r.problems.join("; ")}`);
  writeJsonSafe(file, next);
  resetInstall();
  return { file };
}

/** The owner's standing rules, written whole into the install file (the rules card's last step), checked first. */
export function writeStandingRules(rules: string[], env: NodeJS.ProcessEnv = process.env): { file: string } {
  const file = installFile(env);
  if (!existsSync(file)) throw new Error(`there is no install file at ${file} yet; write it first (superpower config import --write)`);
  const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, any>;
  const next = { ...raw, standingRules: rules };
  const r = checkInstall(next);
  if (!r.install) throw new Error(`the rules were not written; the install would have these problems: ${r.problems.join("; ")}`);
  writeJsonSafe(file, next);
  resetInstall();
  return { file };
}

/** The standing rules as the install file has them now (read fresh, so a change counts from the next run). */
export function standingRulesNow(env: NodeJS.ProcessEnv = process.env): string[] {
  try { return readInstall({ env }).install.standingRules ?? []; } catch { return []; }
}

/** The install's time zone, written once the owner confirms or changes it in chat (the "ask later" card). */
export function writeTimeZone(zone: string, env: NodeJS.ProcessEnv = process.env): { file: string } {
  const file = installFile(env);
  if (!existsSync(file)) throw new Error(`there is no install file at ${file} yet`);
  const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, any>;
  const next = { ...raw, timeZone: zone };
  const r = checkInstall(next);
  if (!r.install) throw new Error(`the time zone was not written; the install would have these problems: ${r.problems.join("; ")}`);
  writeJsonSafe(file, next);
  resetInstall();
  return { file };
}

/** The owner's own id in a chat app (their Slack, Discord or Telegram user), so the team knows their messages. */
export function writeOwnerIds(ids: Record<string, string>, env: NodeJS.ProcessEnv = process.env): { file: string } {
  const file = installFile(env);
  if (!existsSync(file)) throw new Error(`there is no install file at ${file} yet`);
  const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, any>;
  const owner = raw.owner as string;
  const me = raw.people?.[owner] ?? {};
  const next = { ...raw, people: { ...raw.people, [owner]: { ...me, ids: { ...(me.ids ?? {}), ...ids } } } };
  const r = checkInstall(next);
  if (!r.install) throw new Error(`the ids were not written; the install would have these problems: ${r.problems.join("; ")}`);
  writeJsonSafe(file, next);
  resetInstall();
  return { file };
}
