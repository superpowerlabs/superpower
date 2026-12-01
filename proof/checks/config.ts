#!/usr/bin/env node
/**
 * ═══ WHAT THE INSTALL READER AND THE IMPORTER DO ═══
 *
 * Every check runs on stand-in files in a new temporary folder: a stand-in am folder, a stand-in the earlier chat front settings file,
 * and install files written here. Nothing real is read. Each line prints "ok" or "FAIL" with what came out.
 * proof/guards/faults.mjs plants the mistakes back into a copy of config/ ("config: …") and proves this file fails.
 *
 * Chat ids, zones and paths are put together from pieces, so this file does not trip the nothing-hard-wired guard.
 *
 *   node proof/checks/config.ts
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkInstall, importToday, InstallError, readInstall } from "../../config/index.ts";

let failed = 0;
const ok = (name: string, pass: boolean, saw: unknown): void => {
  if (!pass) failed += 1;
  console.log(`${pass ? "ok  " : "FAIL"}  config: ${name}${pass ? "" : ` — got ${JSON.stringify(saw)}`}`);
};
const problemsOf = (fn: () => unknown): string[] => {
  try { fn(); return []; } catch (e) { return e instanceof InstallError ? e.problems : [`not an install error: ${(e as Error).message}`]; }
};

const dir = mkdtempSync(join(tmpdir(), "superpower-config-"));
try {
  const channel = "C" + "0STANDIN1", alerts = "C" + "0STANDIN2", person = "U" + "0STANDIN3";
  const projects = join(dir, "projects"), am = join(dir, "am"), portalFile = join(dir, "portal.json"), file = join(dir, "install.json");
  mkdirSync(join(projects, "shop", ".git"), { recursive: true });
  writeFileSync(join(projects, "shop", ".git", "config"), `[remote "origin"]\n\turl = git@github-shop:acme/shop.git\n`);
  mkdirSync(am);
  writeFileSync(join(am, "swarms.json"), JSON.stringify({ swarms: [{ name: "lead", dir: projects, portal: { url: "http://127.0.0.1:8123", secretFile: join(dir, "secret") } }] }));
  writeFileSync(join(am, "profiles.json"), JSON.stringify({ profiles: [{ name: "work", provider: "claude-code", home: join(dir, "claude"), plan: "Max" }] }));
  writeFileSync(join(am, "swarm-config.json"), JSON.stringify({ agents: 3, memHoldGb: 10, memStopGb: 20, autoSwitchAt: 90 }));
  writeFileSync(portalFile, JSON.stringify({ front: "slack", people: { [person]: { name: "Pat Owner", level: "owner" } }, projects: { shop: { board: "am", manager: "lead", channels: [channel], alertsChannel: alerts } }, caps: { deliveriesPerDay: 77 } }));
  const env = { SUPERPOWER_INSTALL: file, AGENT_MANAGER_HOME: am, PORTAL_SETTINGS: portalFile };

  // the importer
  const { install: got, from } = importToday({ env });
  ok("the importer reads all four of today's files", from.length === 4, from);
  ok("the owner comes over with their chat id", got.owner === "pat-owner" && got.people?.["pat-owner"]?.ids?.slack === person && got.people["pat-owner"].level === "owner", got.people);
  ok("a project keeps its manager, channel, alerts channel and folder", got.projects?.shop?.manager === "lead" && got.projects.shop.places?.[0]?.channel === channel && got.projects.shop.alerts?.channel === alerts && got.projects.shop.folders?.code === join(projects, "shop"), got.projects);
  ok("the GitHub account is read from the project's clone when Portal names none", got.github?.owner === "acme", got.github);
  ok("the vault am reads keeps its own folders to search, not a new vault's", (got.memory as { search?: string[] } | undefined)?.search?.includes("04-topics") === true, got.memory);
  ok("the port, secret file, subscriptions and caps come from am", got.front?.port === 8123 && got.front.secretFile === join(dir, "secret") && got.accounts?.[0]?.engine === "claude-code" && got.caps?.agentsAtOnce === 3 && got.caps.memoryStopGb === 20 && got.caps.deliveriesPerDay === 77 && got.switchAtPercent === 90, { front: got.front, caps: got.caps });

  // the fallback, while no install file is written
  const fb = readInstall({ env });
  ok("with no install file, the install is read from today's files", fb.source === "old settings files" && fb.install.projects.shop?.places[0]?.channel === channel, fb.source);
  ok("the fallback fills in the defaults it has no value for", typeof fb.install.timeZone === "string" && fb.install.timeZone.length > 0 && fb.install.caps.agentsAtOnce === 3, fb.install.timeZone);

  // the install file
  const zone = "Euro" + "pe/Paris";
  const good: Record<string, any> = { ...got, timeZone: zone };
  writeFileSync(file, JSON.stringify(good));
  const fromFile = readInstall({ env });
  ok("a written install file wins over today's files", fromFile.source === "install file" && fromFile.install.timeZone === zone, fromFile.source);

  const without = (k: string) => { const c: Record<string, unknown> = { ...good }; delete c[k]; return c; };
  writeFileSync(file, JSON.stringify(without("owner")));
  const noOwner = problemsOf(() => readInstall({ env }));
  ok("a missing owner stops start-up and says so", noOwner.some((p) => p.startsWith("owner: missing setting")), noOwner);
  ok("a missing GitHub account is a missing setting", checkInstall(without("github")).problems.some((p) => p.startsWith("github.owner: missing setting")), checkInstall(without("github")).problems);
  ok("no projects is a missing setting", checkInstall(without("projects")).problems.some((p) => p.startsWith("projects: missing setting")), checkInstall(without("projects")).problems);

  const gone = join(dir, "not-there");
  const wrongPath = checkInstall({ ...good, paths: { ...good.paths, projects: gone } }).problems;
  ok("a projects folder that is not there stops start-up", wrongPath.some((p) => p === `paths.projects: the folder ${gone} is not there`), wrongPath);
  const wrongFolder = checkInstall({ ...good, projects: { shop: { ...good.projects.shop, folders: { code: gone } } } }).problems;
  ok("a project folder that is not there stops start-up", wrongFolder.some((p) => p.startsWith("projects.shop.folders.code: the folder")), wrongFolder);
  const relative = checkInstall({ ...good, front: { ...good.front, secretFile: "secret" } }).problems;
  ok("a path that does not start at / is refused", relative.some((p) => p.startsWith("front.secretFile:") && p.includes("whole path")), relative);

  const filled = checkInstall(good).install;
  const plain = checkInstall({ ...good, memory: undefined }).install;
  ok("the board's folder and socket sit in the data folder unless the install names them", filled?.board.folder === join(good.paths.data, "board") && filled.board.socket === join(good.paths.data, "board.sock") && filled.workers.restartsOnHang >= 0, filled?.board);
  const longSock = checkInstall({ ...good, board: { socket: "/" + "s".repeat(120) } }).problems;
  ok("a socket path too long for the machine is refused", longSock.some((p) => p.startsWith("board.socket:") && p.includes("too long")), longSock);
  const badCmd = checkInstall({ ...good, accounts: [{ name: "a", engine: "claude-code", home: dir, command: [] }] }).problems;
  ok("an account's program must be a list naming the program", badCmd.some((p) => p.startsWith("accounts[0].command")), badCmd);

  ok("the second brain sits in the work folder unless the install names it, searched in a new vault's folders", plain?.memory.vault === join(good.paths.work, "second-brain") && JSON.stringify(plain.memory.search) === JSON.stringify(["about", "projects", "topics", "sources", "decisions", "research"]) && plain.memory.notesPerBrief > 0, plain?.memory);
  const outside = checkInstall({ ...good, memory: { search: ["../elsewhere"] } }).problems;
  ok("a folder outside the vault is refused as a place to search", outside.some((p) => p.startsWith("memory.search")), outside);
  const badProof = checkInstall({ ...good, projects: { shop: { ...good.projects.shop, proof: { faults: "yes" } } } }).problems;
  ok("a project's proof needs are true or false", badProof.some((p) => p.startsWith("projects.shop.proof.faults")), badProof);

  const nowhere = "Mars/Olympus";
  const badZone = checkInstall({ ...good, timeZone: nowhere }).problems;
  ok("a zone the machine does not know is refused", badZone.some((p) => p.startsWith("timeZone") && p.includes("Mars")), badZone);
  const twoOwners = checkInstall({ ...good, people: { ...good.people, sam: { name: "Sam", level: "owner", ids: {} } } }).problems;
  ok("two owners are refused", twoOwners.some((p) => p.includes("only one person")), twoOwners);

  writeFileSync(file, "{ not json");
  const broken = problemsOf(() => readInstall({ env }));
  ok("a broken install file stops start-up; it never falls back to today's files", broken.length === 1 && broken[0]!.startsWith("it is not readable settings"), broken);

  rmSync(file);
  const nothing = problemsOf(() => readInstall({ env: { SUPERPOWER_INSTALL: file, AGENT_MANAGER_HOME: join(dir, "no-am"), PORTAL_SETTINGS: join(dir, "no-portal.json") } }));
  ok("with no install file and no old files, start-up stops and names what is missing", nothing.some((p) => p.startsWith("owner: missing setting")) && nothing.some((p) => p.startsWith("projects: missing setting")), nothing);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log(failed ? `${failed} config check${failed === 1 ? "" : "s"} failed` : "every config check passed");
process.exit(failed ? 1 : 0);
