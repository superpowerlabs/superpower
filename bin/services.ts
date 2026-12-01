// The one home of testing an outside service's keys: `superpower connect` tests a key with these before it is
// kept, and `superpower doctor` tests what was kept with the same ones. Every answer is read for what it says, never
// shown whole; nothing here prints anything.
//
//   - a sign-in (Claude Code, Codex): the engine's own status command (workers SIGN_IN);
//   - Slack: the bot key with auth.test and its permissions (fronts SLACK_NEEDS), the app key by opening the live
//     connection (nothing is connected);
//   - a key: the one read-only call its file describes (config/services/<name>.json).
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { writeTextSafe } from "../common/files.ts";
import { countedFetch } from "../common/counted.ts";
import { keysIn, slackKeyKind, withKeys, withoutKeys } from "../common/secrets.ts";
import { apiOf, keysFileFor, type Service } from "../config/index.ts";
import type { Account, Install } from "../core/index.ts";
import { slackCall, SLACK_NEEDS } from "../fronts/index.ts";
import { ENGINES, SIGN_IN } from "../workers/index.ts";

/** What a test found: right or not, in a line, and the one fix. */
export interface Found { ok: boolean; said: string; fix?: string; /** when the key ends, where the provider says */ ends?: number }

/** Runs a program and gives back what it printed and how it ended; a missing program ends as "missing". */
export function run(command: string, args: string[], env: Record<string, string>, ms = 20_000): Promise<{ printed: string; code: number | "missing" }> {
  return new Promise((resolve) => {
    let printed = "";
    const child = spawn(command, args, { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    const timer = setTimeout(() => child.kill("SIGKILL"), ms);
    child.stdout.on("data", (c: Buffer) => { printed += c.toString(); });
    child.stderr.on("data", (c: Buffer) => { printed += c.toString(); });
    child.on("error", () => { clearTimeout(timer); resolve({ printed, code: "missing" }); });
    child.on("close", (code) => { clearTimeout(timer); resolve({ printed, code: code ?? 1 }); });
  });
}

// ── a sign-in ──

/** Whether the account's engine is installed and signed in, and how to sign in when it is not. */
export async function signInFound(account: Account): Promise<Found & { missing?: boolean; who?: string; plan?: string; endsAt?: number; login?: { command: string; args: string[]; env: Record<string, string> } }> {
  const check = SIGN_IN[account.engine];
  if (!ENGINES[account.engine] || !check) return { ok: false, said: `the engine "${account.engine}" is not one Superpower runs yet`, fix: `run superpower init --replace and pick one of ${Object.keys(ENGINES).join(", ")}` };
  const command = account.command ?? [check.program];
  const program = command[0]!;
  const env = check.env(account.home);
  const r = await run(program, [...command.slice(1), ...check.args], env);
  if (r.code === "missing") return { ok: false, missing: true, said: `${account.engine}: the program "${program}" is not installed (or not on the path)`, fix: check.install };
  const got = check.read(r.printed, r.code);
  return got.signedIn
    ? { ok: true, ...(got.who ? { who: got.who } : {}), ...(got.plan ? { plan: got.plan } : {}), ...(got.endsAt ? { endsAt: got.endsAt } : {}), said: `${account.engine} is signed in${got.plan ? ` (plan: ${got.plan})` : ""}, settings folder ${account.home}` }
    : { ok: false, said: `${account.engine} is not signed in on the settings folder ${account.home}`, fix: `superpower connect ${account.engine}: it runs the sign-in for you. By hand: ${check.signIn(account.home, program)}`, login: { command: program, args: [...command.slice(1), ...check.login], env } };
}

// ── Slack ──

/** Slack's refusals in plain words. */
const BOT_REFUSED: Record<string, string> = {
  invalid_auth: "the bot key is not one Slack knows",
  not_authed: "the bot key is empty",
  token_revoked: "the bot key was taken back (the app was removed or reinstalled)",
  account_inactive: "the bot key belongs to an app that was removed",
};
const MANIFEST = "slack-app-manifest.yaml";

/** The bot key: Slack takes it, and it carries every permission the front uses. `where` names where it is kept. */
export async function slackBotFound(api: string, key: string, where: string): Promise<Found & { bot?: string }> {
  const reinstall = `in your app's page on api.slack.com, open OAuth & Permissions, press Reinstall to Workspace, copy the new Bot User OAuth Token into ${where} as SLACK_BOT_TOKEN`;
  const kind = slackKeyKind(key);
  if (kind !== "bot") return { ok: false, said: `SLACK_BOT_TOKEN is not the bot's key${kind === "person" ? " (it is a person's key)" : kind === "app" ? " (it is the app key)" : ""}`, fix: `copy the Bot User OAuth Token from OAuth & Permissions into ${where} as SLACK_BOT_TOKEN` };
  const { answer, scopes } = await slackCall(api, key, "auth.test").catch((e: Error) => ({ answer: { ok: false, error: `could not reach Slack: ${e.message}` } as Record<string, any>, scopes: null }));
  if (!answer.ok) {
    const why = String(answer.error ?? "refused");
    return { ok: false, said: `Slack refused the bot key (${BOT_REFUSED[why] ?? why})`, fix: why.startsWith("could not reach") ? "check this machine reaches slack.com (or the install's front.slackApi)" : reinstall };
  }
  const missing = scopes === null ? [] : SLACK_NEEDS.botScopes.filter((s) => !scopes.includes(s));
  if (missing.length) return { ok: false, said: `the bot is missing ${missing.length === 1 ? "a permission" : `${missing.length} permissions`} the team needs: ${missing.join(", ")}`, fix: `in your app's page, open OAuth & Permissions, add ${missing.join(", ")} under Bot Token Scopes (or create the app again from ${MANIFEST}); then ${reinstall.replace(/^in your app's page on api\.slack\.com, open OAuth & Permissions, /, "")}` };
  return { ok: true, bot: String(answer.user ?? ""), said: `Slack takes the bot key, for the bot "${String(answer.user ?? "")}" in the workspace "${String(answer.team ?? "")}"${scopes === null ? " (Slack did not list its permissions)" : ", with every permission the team needs"}` };
}

/** The app key: Slack opens the live connection with it (nothing is connected here). */
export async function slackAppFound(api: string, key: string, where: string): Promise<Found> {
  const fix = `in your app's page, open Basic Information, App-Level Tokens, generate one with the connections:write permission, and put it in ${where} as SLACK_APP_TOKEN; Socket Mode must be on (Settings, Socket Mode)`;
  if (slackKeyKind(key) !== "app") return { ok: false, said: "SLACK_APP_TOKEN is not an app key (an App-Level Token)", fix };
  const { answer } = await slackCall(api, key, "apps.connections.open").catch((e: Error) => ({ answer: { ok: false, error: `could not reach Slack: ${e.message}` } as Record<string, any> }));
  return answer.ok ? { ok: true, said: "Slack takes the app key and Socket Mode is on: the team can hear messages and button presses" } : { ok: false, said: `Slack refused the app key (${String(answer.error ?? "refused")})`, fix };
}

// ── a key ──

export const fieldOf = (j: unknown, path: string): unknown => path.split(".").reduce<any>((v, k) => (v && typeof v === "object" ? v[k] : undefined), j);

/** One key tested with the call its service file describes. Only the answer's status and the named fields are read. */
export async function keyFound(s: Service, key: string, env: NodeJS.ProcessEnv = process.env): Promise<Found> {
  const t = s.test;
  if (!t) return { ok: true, said: `${s.title}: kept (this service has no check)` };
  const remake = `make a new one at ${s.page} (tick: ${s.tick}), then: superpower connect ${s.name}`;
  const url = t.url.replace("{api}", apiOf(s, env)).replace("{key}", encodeURIComponent(key));
  let res: Response;
  try {
    res = await countedFetch(s.name, url, {
      method: t.method,
      headers: { "user-agent": "superpower-connect", accept: "application/json", ...(t.auth === "none" ? {} : { authorization: `Bearer ${key}` }), ...(t.body !== undefined ? { "content-type": "application/json" } : {}) },
      ...(t.body !== undefined ? { body: JSON.stringify(t.body) } : {}),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (e) {
    return { ok: false, said: `${s.title} could not be reached (${(e as Error).name === "TimeoutError" ? "no answer in 15 s" : "no connection"})`, fix: `check this machine reaches ${new URL(url).host}, then: superpower connect ${s.name}` };
  }
  const answer = await res.json().catch(() => null);
  if (res.status === 401 || res.status === 403) return { ok: false, said: `${s.title} refused the key (status ${res.status}): it is wrong, expired or taken back`, fix: remake };
  if (!res.ok) return { ok: false, said: `${s.title} answered status ${res.status}`, fix: `try again later; if it stays, ${remake}` };
  if (t.ok && fieldOf(answer, t.ok.field) !== t.ok.is) return { ok: false, said: `${s.title} did not accept the key (${t.ok.field} is ${JSON.stringify(fieldOf(answer, t.ok.field)) ?? "missing"}, not ${JSON.stringify(t.ok.is)})`, fix: remake };
  if (t.scopes) {
    const given = res.headers.get(t.scopes.header);
    const have = given === null ? null : given.split(",").map((x) => x.trim()).filter(Boolean);
    const missing = have === null ? [] : t.scopes.need.filter((n) => !have.includes(n));
    if (missing.length) return { ok: false, said: `the key works but is missing ${missing.length === 1 ? "a permission" : "permissions"} the team needs: ${missing.join(", ")}`, fix: remake };
  }
  const who = t.say ? fieldOf(answer, t.say) : undefined;
  const ends = t.endsHeader ? Date.parse(res.headers.get(t.endsHeader) ?? "") : NaN;
  return { ok: true, ...(Number.isFinite(ends) ? { ends } : {}), said: `${s.title} takes the key${typeof who === "string" || typeof who === "number" ? ` (${String(who)})` : ""}` };
}

// ── what is kept, tested ──

/** The values kept in a keys file, or {} when there is none. */
export const keptIn = (file: string): Record<string, string> => (existsSync(file) ? keysIn(readFileSync(file, "utf8")) : {});

/** A service's state from what is kept: connected, missing (nothing kept), or broken (kept, and the test says why). */
export async function serviceFound(s: Service, inst: Install | null): Promise<Found & { state: "connected" | "missing" | "broken" }> {
  if (s.kind === "sign-in") {
    const account = inst?.accounts.find((a) => a.engine === s.engine) ?? (inst ? null : { name: s.name, engine: s.engine!, home: "" });
    if (!account) return { state: "missing", ok: false, said: `the install has no ${s.title} account`, fix: "run superpower init --replace and pick it" };
    if (!account.home) return { state: "missing", ok: false, said: "there is no install yet, so no settings folder to look in", fix: "run superpower init first" };
    const f = await signInFound(account);
    return { ...f, state: f.ok ? "connected" : "missing" };
  }
  const file = keysFileFor(s, inst);
  const kept = keptIn(file);
  const have = s.keys.filter((k) => kept[k.name]);
  if (!have.length) return { state: "missing", ok: false, said: `nothing kept for it in ${file}`, fix: `superpower connect ${s.name}` };
  if (have.length < s.keys.length) return { state: "broken", ok: false, said: `${s.keys.filter((k) => !kept[k.name]).map((k) => k.name).join(", ")} is not kept in ${file}`, fix: `superpower connect ${s.name}` };
  if (s.kind === "slack") {
    const api = inst?.front.slackApi ?? "https://slack.com/api/";
    const bot = await slackBotFound(api, kept.SLACK_BOT_TOKEN!, file);
    if (!bot.ok) return { ...bot, state: "broken" };
    const app = await slackAppFound(api, kept.SLACK_APP_TOKEN!, file);
    return app.ok ? { ...bot, state: "connected" } : { ...app, state: "broken" };
  }
  const f = await keyFound(s, kept[s.keys[0]!.name]!);
  return { ...f, state: f.ok ? "connected" : "broken" };
}

// ── test, then keep; and take out ──

/** Slack's two keys tested together: the bot key, then the app key. */
export async function slackFound(values: Record<string, string>, inst: Install | null, file: string): Promise<Found> {
  const api = inst?.front.slackApi ?? "https://slack.com/api/";
  const bot = await slackBotFound(api, values.SLACK_BOT_TOKEN ?? "", file);
  if (!bot.ok) return bot;
  const app = await slackAppFound(api, values.SLACK_APP_TOKEN ?? "", file);
  return app.ok ? { ok: true, said: `${bot.said}; ${app.said}` } : app;
}

/**
 * The one way a key is kept, for `superpower connect` and the app's "Connected services" alike: every key the service
 * needs is given, the service's own test takes it, and only then is it written into the one keys file (whole, readable
 * by its owner only). A key whose test fails is never kept.
 */
export async function testAndKeep(s: Service, values: Record<string, string>, inst: Install | null): Promise<Found & { file: string; replaced: boolean; kept: boolean }> {
  const file = keysFileFor(s, inst);
  const missing = s.keys.filter((k) => !values[k.name]?.trim());
  if (s.kind === "sign-in") return { ok: false, said: `${s.title} connects with its own sign-in, not a key`, file, replaced: false, kept: false };
  if (missing.length) return { ok: false, said: `nothing kept: no ${missing.map((k) => k.name).join(" or ")} was given`, file, replaced: false, kept: false };
  const clean = Object.fromEntries(s.keys.map((k) => [k.name, values[k.name]!.trim()]));
  const found: Found = s.kind === "slack" ? await slackFound(clean, inst, file) : await keyFound(s, clean[s.keys[0]!.name]!);
  if (!found.ok) return { ...found, said: `not kept: ${found.said}`, file, replaced: false, kept: false };
  return { ...found, file, replaced: keepKeys(file, clean), kept: true };
}

/** Tested keys kept in the one keys file, written whole and readable by its owner only; true when one was there
 *  before. Used by testAndKeep and by onboarding (Slack's keys handed over by the relay, GitHub's from its sign-in). */
export function keepKeys(file: string, values: Record<string, string>): boolean {
  const before = existsSync(file) ? readFileSync(file, "utf8") : "";
  const replaced = Object.keys(values).some((k) => keptIn(file)[k]);
  writeTextSafe(file, withKeys(before, values));
  return replaced;
}

/** A service's keys taken out of the keys file, and nothing else in it touched. Says what it took out. */
export function takeOut(s: Service, inst: Install | null): { file: string; names: string[] } {
  const file = keysFileFor(s, inst);
  const kept = keptIn(file);
  const names = s.keys.map((k) => k.name).filter((n) => kept[n] !== undefined);
  if (names.length) writeTextSafe(file, withoutKeys(readFileSync(file, "utf8"), names));
  return { file, names };
}
