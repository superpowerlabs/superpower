// "Connected services" for the desktop app: every outside service Superpower can use (config/services/,
// SERVICES.md), each connected, reconnected or disconnected with no terminal. One of everything: the tests are the
// ones `superpower connect` and `superpower doctor` make (bin/services.ts), a key is kept the one way connect keeps it
// (testAndKeep), and a sign-in is the engine's own (the onboarding core's connectClaude).
//
//   services()                     each service, tested now (kept for 60 s, so opening the screen twice costs nothing)
//   connectService({ id })         a sign-in: its own sign-in page opens; a key: where it is made, and the box's steps;
//                                  Slack: it is added under "Where to talk"
//   keepServiceKey({ id, values }) the pasted key tested with one read-only call, kept only when it works
//   disconnectService({ id })      a key taken out of the keys file; a sign-in signed out with the engine's own command
//
// No key is ever given back to the window, and nothing here prints a key.
import { changeOnboarding, engineHomeOf, install, installFile, neededServices, readOnboarding, resetInstall, services as serviceFiles, type Service } from "../config/index.ts";
import type { Account, Install, ServiceRow } from "../core/index.ts";
import { SIGN_IN } from "../workers/index.ts";
import { existsSync } from "node:fs";
import { connectClaude } from "./onboard.ts";
import { run, serviceFound, takeOut, testAndKeep } from "./services.ts";

const CACHE_MS = 60_000;
const cache = new Map<string, { at: number; row: ServiceRow }>();
const forget = (id?: string) => { if (id) cache.delete(id); else cache.clear(); };

const installNow = (): Install | null => { if (!existsSync(installFile())) return null; try { resetInstall(); return install(); } catch { return null; } };
const ENGINE_OF: Record<string, "claude" | "codex"> = { "claude-code": "claude", codex: "codex" };

/** The engine the team runs on: the install's, else the one onboarding is setting up. */
function engineInUse(inst: Install | null): string {
  return inst?.accounts[0]?.engine ?? (readOnboarding().engine === "codex" ? "codex" : "claude-code");
}

/** The account a sign-in runs as: the install's, else the settings folder onboarding sets up. */
function accountFor(engine: string, inst: Install | null): Account {
  return inst?.accounts.find((a) => a.engine === engine) ?? { name: engine, engine, home: engineHomeOf(engine) };
}

/** A key a program on this computer already holds (GitHub's `gh auth token`), or "". Never sent to the window. */
async function offered(s: Service): Promise<string> {
  if (!s.fromProgram || s.keys.length !== 1) return "";
  const r = await run(s.fromProgram[0]!, s.fromProgram.slice(1), {}, 10_000);
  return r.code === 0 ? r.printed.trim().split("\n").at(-1)?.trim() ?? "" : "";
}

/** Which services are listed: every key service and Slack, and only the sign-in the team runs on. */
function listed(inst: Install | null): Service[] {
  const engine = engineInUse(inst);
  return Object.values(serviceFiles()).filter((s) => s.kind !== "sign-in" || s.engine === engine);
}

async function rowOf(s: Service, inst: Install | null): Promise<ServiceRow> {
  const hit = cache.get(s.name);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.row;
  const needed = s.kind === "sign-in" || (inst ? neededServices(inst, serviceFiles()).includes(s.name) : false);
  const found = await serviceFound(s, inst).catch(() => null);
  const state = found?.state ?? "missing";
  const offer = state === "connected" ? undefined : (await offered(s)) ? s.fromProgram![0] : undefined;
  const row: ServiceRow = {
    id: s.name, title: s.title, for: s.for,
    kind: s.kind === "sign-in" ? "sign-in" : s.kind === "slack" ? "chat" : "key",
    state, said: found ? found.said : "it could not be checked just now", needed,
    page: s.page, tick: s.tick, keys: s.keys.map((k) => ({ name: k.name, ask: k.ask })),
    ...(offer ? { offer } : {}),
  };
  cache.set(s.name, { at: Date.now(), row });
  return row;
}

/** Every outside service, the ones the team needs first, each tested now (or in the last minute). */
export async function services(): Promise<ServiceRow[]> {
  const inst = installNow();
  const rows = await Promise.all(listed(inst).map((s) => rowOf(s, inst)));
  return rows.sort((a, b) => Number(b.needed) - Number(a.needed) || a.title.localeCompare(b.title));
}

function serviceOf(id: string): Service {
  const s = serviceFiles()[String(id)];
  if (!s) throw new Error(`there is no service "${id}"; there are ${Object.keys(serviceFiles()).join(", ")}`);
  return s;
}

export async function connectService(a: { id: string }): Promise<{ openUrl?: string; row: ServiceRow; chat?: "slack" }> {
  const s = serviceOf(a.id);
  const inst = installNow();
  forget(s.name);
  if (s.kind === "slack") return { chat: "slack", row: await rowOf(s, inst) };
  if (s.kind === "sign-in") {
    const r = await connectClaude({ engine: ENGINE_OF[s.engine ?? "claude-code"] ?? "claude" });
    return { ...("signInUrl" in r ? { openUrl: r.signInUrl } : {}), row: await rowOf(s, inst) };
  }
  return { openUrl: s.page, row: await rowOf(s, inst) };
}

export async function keepServiceKey(a: { id: string; values?: Record<string, string>; useOffer?: boolean }): Promise<{ ok: boolean; said: string; fix?: string; row: ServiceRow }> {
  const s = serviceOf(a.id);
  const inst = installNow();
  const values: Record<string, string> = {};
  for (const k of s.keys) { const v = a.values?.[k.name]; if (typeof v === "string") values[k.name] = v; }
  if (a.useOffer) { const v = await offered(s); if (v) values[s.keys[0]!.name] = v; }
  const r = await testAndKeep(s, values, inst);
  forget(s.name);
  /** GitHub connected by key: the project screen can list its repos now, as after GitHub's own sign-in */
  if (r.kept && s.name === "github") {
    const login = /\(([^)]+)\)\s*$/.exec(r.said)?.[1];
    changeOnboarding((x) => { x.github = { ...(login ? { login } : {}) }; });
  }
  const row = await rowOf(s, inst);
  return { ok: r.kept, said: r.kept ? `${r.said}. ${r.replaced ? "Replaced" : "Kept"} on this computer, readable by you only` : r.said, ...(r.fix ? { fix: r.fix } : {}), row };
}

export async function disconnectService(a: { id: string }): Promise<{ said: string; row: ServiceRow }> {
  const s = serviceOf(a.id);
  const inst = installNow();
  forget(s.name);
  if (s.kind === "slack") return { said: "Slack is where your team talks to you: change it under Where to talk", row: await rowOf(s, inst) };
  if (s.kind === "sign-in") {
    const check = SIGN_IN[s.engine ?? ""];
    if (!check) throw new Error(`${s.title} has no sign-out here`);
    const account = accountFor(s.engine!, inst);
    const command = account.command ?? [check.program];
    const r = await run(command[0]!, [...command.slice(1), ...check.logout], check.env(account.home), 30_000);
    if (r.code === "missing") throw new Error(`${s.title} isn't installed, so it is already signed out`);
    forget(s.name);
    // signed out: the yes to using that account goes too; connecting again asks again
    if (readOnboarding().claudeOk) changeOnboarding((x) => { delete x.claudeOk; delete x.signedInAs; });
    return { said: `Signed out of ${s.title}. Your team can't work until you sign in again`, row: await rowOf(s, inst) };
  }
  const gone = takeOut(s, inst);
  if (s.name === "github" && readOnboarding().github) changeOnboarding((x) => { delete x.github; });
  forget(s.name);
  return { said: gone.names.length ? `${s.title} disconnected: its key was taken out of ${gone.file}. Make a new key any time to connect it again` : `${s.title} wasn't connected`, row: await rowOf(s, inst) };
}
