/**
 * ═══ THE OUTSIDE SERVICES, ONE FILE EACH ═══
 *
 * Every outside service the team can be connected to is one small file in config/services/ (adding one is adding a
 * file): what it is for, the page where its key is made and what to tick there, the names its keys are kept under, and
 * one cheap read-only test. Three kinds:
 *   - "sign-in": an engine's own sign-in (Claude Code, Codex); the program signs in and says whether it is
 *     (workers SIGN_IN is the one home of how);
 *   - "slack": the two Slack keys, tested as `superpower doctor` tests them (bin/services.ts);
 *   - "key": one or more keys, tested with the one call the file describes ({api} and {key} filled in).
 * `superpower connect` (bin/connect.ts) walks them; SERVICES.md is written from them (servicesTable) and a check fails
 * when the two differ. Which ones an install needs: its engine's sign-in, Slack when it talks there, and every service
 * a project lists in its `services`.
 *
 * The keys are kept in ONE file, secrets.env next to the install file, readable by its owner only (config/install.ts
 * secretsFile). Slack's
 * two keys go where the Slack front reads them (front.slackKeysFile, which a new install points at that same file).
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Install } from "../core/index.ts";

export interface ServiceKey { name: string; ask: string }
export interface ServiceTest {
  method: "GET" | "POST";
  /** The address, with {api} (the file's api, or SUPERPOWER_API_<NAME> for a stand-in) and {key} filled in. */
  url: string;
  /** How the key is sent: "bearer" (the default) in the authorization header, or "none" (it is in the address). */
  auth?: "bearer" | "none";
  body?: unknown;
  /** A field of the answer that must have this value (an answer with status 200 to 299 is needed either way). */
  ok?: { field: string; is: unknown };
  /** A field of the answer to show when it works (who the key belongs to). */
  say?: string;
  /** The header listing the key's permissions, and the ones the team needs. */
  scopes?: { header: string; need: string[] };
  /** The header saying when the key ends (a date), where the provider gives one. */
  endsHeader?: string;
}
/** Where a service's use is read from: the provider's own usage answer, or our own counted calls. */
export interface ServiceStatsSpec {
  read?: { url: string; used: string; limit?: string; per: "hour" | "day" | "week" | "month"; unit: string; isCost?: boolean };
  counted?: { unit: string };
}
export interface Service {
  name: string; title: string; for: string;
  kind: "sign-in" | "slack" | "key";
  engine?: string;
  page: string; tick: string;
  keys: ServiceKey[];
  /** A program already signed in that can hand the key over (`gh auth token`). */
  fromProgram?: string[];
  api?: string;
  test?: ServiceTest;
  /** What the test proves, in words, for SERVICES.md. */
  check?: string;
  /** Where its use is read from (counted by us when not said). */
  stats?: ServiceStatsSpec;
}

const HERE = new URL("./services/", import.meta.url).pathname;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** One service file read and checked; what is wrong with it otherwise. */
export function serviceOf(name: string, raw: unknown): Service | string {
  if (!isObj(raw)) return `${name}: not an object`;
  const r = raw as Record<string, any>;
  const kind = r.kind;
  if (!["sign-in", "slack", "key"].includes(kind)) return `${name}: kind must be sign-in, slack or key`;
  for (const k of ["title", "for", "page", "tick"]) if (typeof r[k] !== "string" || !r[k]) return `${name}: ${k} is missing`;
  if (!/^https?:\/\//.test(r.page)) return `${name}: page must be a web address`;
  const keys = (r.keys ?? []) as unknown[];
  if (!Array.isArray(keys) || !keys.every((k) => isObj(k) && typeof k.name === "string" && /^[A-Z][A-Z0-9_]*$/.test(k.name) && typeof k.ask === "string")) return `${name}: each key needs a NAME_IN_CAPITALS and what to ask`;
  if (kind === "sign-in" && typeof r.engine !== "string") return `${name}: a sign-in names its engine`;
  if (kind !== "sign-in" && !keys.length) return `${name}: it keeps no key`;
  if (r.stats !== undefined) {
    const st = r.stats;
    if (!isObj(st) || (st.read === undefined && st.counted === undefined)) return `${name}: stats needs read or counted`;
    if (st.read !== undefined && !(isObj(st.read) && typeof st.read.url === "string" && typeof st.read.used === "string" && ["hour", "day", "week", "month"].includes(st.read.per as string) && typeof st.read.unit === "string")) return `${name}: stats.read needs url, used, per (hour, day, week or month) and unit`;
    if (st.counted !== undefined && !(isObj(st.counted) && typeof st.counted.unit === "string")) return `${name}: stats.counted needs its unit`;
  }
  if (kind === "key") {
    const t = r.test;
    if (!isObj(t) || !["GET", "POST"].includes(t.method as string) || typeof t.url !== "string") return `${name}: a key service needs a test with a method and an address`;
    if (String(t.url).includes("{api}") && typeof r.api !== "string") return `${name}: its test uses {api} but it names no api`;
  }
  return { name, title: r.title, for: r.for, kind, ...(r.engine ? { engine: r.engine } : {}), page: r.page, tick: r.tick, keys: keys as ServiceKey[],
    ...(Array.isArray(r.fromProgram) ? { fromProgram: r.fromProgram } : {}), ...(r.api ? { api: r.api } : {}), ...(r.test ? { test: r.test } : {}), ...(r.check ? { check: r.check } : {}), ...(r.stats ? { stats: r.stats } : {}) };
}

/** Every service, by name, from its folder; a broken file stops here with its name. */
export function services(folder = HERE): Record<string, Service> {
  const out: Record<string, Service> = {};
  for (const f of readdirSync(folder).filter((n) => n.endsWith(".json")).sort()) {
    const name = f.replace(/\.json$/, "");
    const s = serviceOf(name, JSON.parse(readFileSync(join(folder, f), "utf8")));
    if (typeof s === "string") throw new Error(`config/services/${f}: ${s}`);
    out[name] = s;
  }
  return out;
}

/** The services this install needs, in the order connect walks them: the engine's sign-in, Slack, then the projects'. */
export function neededServices(inst: Pick<Install, "accounts" | "projects">, all = services()): string[] {
  const engines = inst.accounts.map((a) => Object.values(all).find((s) => s.kind === "sign-in" && s.engine === a.engine)?.name).filter((x): x is string => !!x);
  const slack = Object.values(inst.projects).some((p) => [...p.places, ...(p.alerts ? [p.alerts] : [])].some((pl) => pl.front === "slack")) ? ["slack"] : [];
  const own = Object.values(inst.projects).flatMap((p) => p.services ?? []);
  return [...new Set([...engines, ...slack, ...own])];
}

/** The address a service's test calls: its own, or a stand-in's when SUPERPOWER_API_<NAME> is set (the checks). */
export function apiOf(service: Service, env: NodeJS.ProcessEnv = process.env): string {
  return env[`SUPERPOWER_API_${service.name.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`] || service.api || "";
}

/** The folder of the services' counted calls and their one stats store, in the install's data folder. */
export const statsFolder = (paths: Pick<Install["paths"], "data">): string => join(paths.data, "services");
export const statsFile = (paths: Pick<Install["paths"], "data">): string => join(statsFolder(paths), "stats.json");

/** SERVICES.md: the one list to refer to, written from the service files. */
export function servicesTable(all = services()): string {
  const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");
  const rows = Object.values(all).map((s) => `| ${s.title} (\`${s.name}\`) | ${cell(s.for)} | ${s.page} | ${cell(s.tick)} | ${s.kind === "sign-in" ? "its own sign-in" : s.keys.map((k) => `\`${k.name}\``).join(", ")} | ${cell(s.check ?? (s.kind === "sign-in" ? "The program says it is signed in." : "Saved, not checked."))} |`);
  return [
    "# Outside services",
    "",
    "Every outside service the team can use, in one place. Connect each one with `bin/superpower connect <name>`: it says",
    "what the service is for, opens the page where the key is made, asks for the key without showing it, tests it with one",
    "read-only call, and only then keeps it. `bin/superpower connect` lists each one as connected, missing or broken;",
    "`bin/superpower doctor` checks the ones your install needs.",
    "",
    "Keys are kept in one file, `secrets.env` next to your install file (`~/.superpower/secrets.env`), readable by you",
    "only. No key is ever shown back. Running connect again replaces a key.",
    "",
    "Which ones you need: your engine's sign-in, Slack when you talk to the team there, and any a project lists in its",
    "`services` (for example `\"services\": [\"github\", \"helius\"]`).",
    "",
    "| Service | What it is for | Where the key is made | What to tick | Kept as | The check |",
    "|---|---|---|---|---|---|",
    ...rows,
    "",
    "To add one: a new file in `config/services/` (copy one of the `key` ones), then `node proof/checks/connect.ts --write`",
    "to write this list again. This file is written from those files; a check fails when they differ.",
    "",
  ].join("\n");
}
