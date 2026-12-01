/**
 * ═══ THE RELAY'S ONE DATABASE FILE ═══
 *
 * Three tables, in Node's own built-in database (one file, no outside package):
 *   - devices: each person's desktop app, by a random id, with only a one-way hash of its secret kept;
 *   - installs: an "Add to Slack" started by a device and not finished yet (15 minutes, then forgotten);
 *   - workspaces: a Slack workspace that installed the app, the device its messages go to, and its bot key,
 *     encrypted (AES-256-GCM) with the relay's own key file. The key never sits in the database in plain.
 * One workspace goes to one device, and a device has at most one workspace. (#601) A workspace may wait with no device
 *   (added from the website first); who may tie it to a computer is the relay's rule (relay/server.ts linkRule).
 *   - kept (#601): messages sent before a computer was linked, encrypted like the key, handed over when one links.
 *   - link_asks (#601): someone other than the adder asked for their computer; the adder's button decides.
 *   - chats: a Discord server or a Telegram chat linked to a device. The one Discord bot's and the one Telegram
 *     bot's keys are the relay's own (its secrets file), so nothing secret is kept per chat. One per device per app.
 * An install's state says which app it is for, so an "Add to Slack" link can never finish a Telegram pairing.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
// Node's built-in database is marked experimental in Node 22 and says so once on start; it is stable enough for one
// small file, and keeps Superpower free of outside packages.
import { DatabaseSync } from "node:sqlite";

export interface Workspace {
  team: string;
  teamName: string;
  botUser: string;
  /** the Slack person who installed it (the channel made later invites them) */
  installer: string;
  /** (#601) the computer its messages go to; null while it waits for one (added from the website first) */
  device: string | null;
  installedAt: number;
  /** (#601) #team-superpower, where Max speaks for the relay (null until known) */
  channel?: string | null;
  /** the bot key, decrypted (only in memory, never stored this way) */
  token: string;
}

/** The chat apps besides Slack, each with one bot shared by every customer. */
export type ChatApp = "discord" | "telegram";
/** A Discord server or Telegram chat linked to a device: `id` is the server's or the chat's own id. */
export interface Chat { app: ChatApp; id: string; name: string; device: string; installer: string; installedAt: number }

/** Breaks the checks plant (proof/checks/relay.ts). Never set in the service. */
export const storeSeams = { breakFor: "" as "" | "plain_token" };

const INSTALL_TTL_MS = 15 * 60_000;
/** (#601) Messages sent before a computer is linked: kept up to this many per workspace, for this long. */
export const KEPT_MAX = 100, KEPT_MS = 7 * 24 * 3_600_000;
/** (#601) How long the adder's "Link this computer?" button stays good. */
const ASK_MS = 24 * 3_600_000;
/** (#601) The install state of an "Add to Slack" started on the website, with no computer yet. */
export const FROM_WEBSITE = "website";
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const sameHash = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export interface RelayStore {
  /** A new device: its id and its secret (the secret is shown once; only its hash is kept). */
  newDevice(now?: number): { device: string; secret: string };
  /** True when the device exists. */
  hasDevice(device: string): boolean;
  /** True when `secret` is this device's. */
  deviceOk(device: string, secret: string): boolean;
  /** Starts an install for a device in `app` (Slack when not given); the words to send as the install's state. */
  startInstall(device: string, now?: number, app?: "slack" | ChatApp): string;
  /** The device an install's state belongs to (once: the state is then forgotten), or null when unknown, too old, or
   *  started for another app. */
  finishInstall(state: string, now?: number, app?: "slack" | ChatApp): string | null;
  /** Links a Discord server or Telegram chat to its device (replacing that device's old one in that app, and
   *  that chat's old device). */
  saveChat(c: Chat): void;
  chat(app: ChatApp, id: string): Chat | null;
  chatOfDevice(app: ChatApp, device: string): Chat | null;
  dropChat(app: ChatApp, id: string): boolean;
  saveWorkspace(w: Workspace): void;
  /** (#601) Ties a workspace to a computer (that computer's old workspace, if any, waits again); false when unknown. */
  linkDevice(team: string, device: string): boolean;
  /** (#601) Remembers a workspace's #team-superpower. */
  setChannel(team: string, channel: string): void;
  /** (#601) Keeps a message sent before a computer was linked (encrypted); false when no more are kept. */
  keep(team: string, envelope: string, now?: number): boolean;
  /** (#601) The messages kept for a workspace, oldest first, and forgets them. */
  takeKept(team: string, now?: number): string[];
  /** (#601) Someone other than the adder wants their computer linked: the ask's id. */
  askLink(team: string, device: string, asker: string, now?: number): string;
  /** (#601) An ask by its id (once: forgotten), or null when unknown or older than a day. */
  takeAsk(id: string, now?: number): { team: string; device: string; asker: string } | null;
  workspace(team: string): Workspace | null;
  workspaceOfDevice(device: string): Workspace | null;
  dropWorkspace(team: string): boolean;
  /** What is stored for a workspace, as stored (the checks read it to prove the key is not there in plain). */
  rawWorkspace(team: string): Record<string, unknown> | null;
  close(): void;
}

/** Opens (or makes) the database `file`, encrypting with the 32-byte `key`. */
export function openStore(file: string, key: Buffer): RelayStore {
  if (key.length !== 32) throw new Error("the relay's key must be 32 bytes (base64 in its key file)");
  if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS devices (id TEXT PRIMARY KEY, secret_hash TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS installs (state TEXT PRIMARY KEY, device TEXT NOT NULL, expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS chats (app TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, device TEXT NOT NULL,
      installer TEXT NOT NULL, installed_at INTEGER NOT NULL, PRIMARY KEY (app, id), UNIQUE (app, device));
    CREATE TABLE IF NOT EXISTS workspaces (team TEXT PRIMARY KEY, team_name TEXT NOT NULL, bot_user TEXT NOT NULL,
      installer TEXT NOT NULL, device TEXT UNIQUE, installed_at INTEGER NOT NULL, token TEXT NOT NULL, channel TEXT);
    CREATE TABLE IF NOT EXISTS kept (team TEXT NOT NULL, at INTEGER NOT NULL, envelope TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS link_asks (id TEXT PRIMARY KEY, team TEXT NOT NULL, device TEXT NOT NULL, asker TEXT NOT NULL, at INTEGER NOT NULL);
  `);
  /** (#601) a database from before: a workspace could not wait for a computer, and had no channel kept */
  const cols = db.prepare("PRAGMA table_info(workspaces)").all() as Array<{ name: string; notnull: number }>;
  if (cols.find((c) => c.name === "device")?.notnull || !cols.some((c) => c.name === "channel")) {
    db.exec(`BEGIN;
      CREATE TABLE workspaces_601 (team TEXT PRIMARY KEY, team_name TEXT NOT NULL, bot_user TEXT NOT NULL, installer TEXT NOT NULL,
        device TEXT UNIQUE, installed_at INTEGER NOT NULL, token TEXT NOT NULL, channel TEXT);
      INSERT INTO workspaces_601 (team, team_name, bot_user, installer, device, installed_at, token) SELECT team, team_name, bot_user, installer, device, installed_at, token FROM workspaces;
      DROP TABLE workspaces; ALTER TABLE workspaces_601 RENAME TO workspaces; COMMIT;`);
  }
  /** installs made before the app was kept are Slack's */
  if (!(db.prepare("PRAGMA table_info(installs)").all() as Array<{ name: string }>).some((c) => c.name === "app")) db.exec("ALTER TABLE installs ADD COLUMN app TEXT NOT NULL DEFAULT 'slack'");
  const chatRow = (r: Record<string, any> | undefined): Chat | null => r ? { app: r.app, id: r.id, name: r.name, device: r.device, installer: r.installer, installedAt: r.installed_at } : null;
  const seal = (text: string): string => {
    if (storeSeams.breakFor === "plain_token") return text;
    const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", key, iv);
    const body = Buffer.concat([c.update(text, "utf8"), c.final()]);
    return `v1:${Buffer.concat([iv, c.getAuthTag(), body]).toString("base64")}`;
  };
  const open = (sealed: string): string => {
    if (!sealed.startsWith("v1:")) return sealed;
    const raw = Buffer.from(sealed.slice(3), "base64");
    const d = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8");
  };
  const row = (r: Record<string, any> | undefined): Workspace | null => r ? {
    team: r.team, teamName: r.team_name, botUser: r.bot_user, installer: r.installer, device: r.device ?? null, installedAt: r.installed_at, token: open(r.token), channel: r.channel ?? null,
  } : null;
  return {
    newDevice(now = Date.now()) {
      const device = `d_${randomBytes(9).toString("base64url")}`, secret = randomBytes(32).toString("base64url");
      db.prepare("INSERT INTO devices (id, secret_hash, created_at) VALUES (?, ?, ?)").run(device, hash(secret), now);
      return { device, secret };
    },
    hasDevice: (device) => db.prepare("SELECT 1 FROM devices WHERE id = ?").get(device) !== undefined,
    deviceOk(device, secret) {
      const r = db.prepare("SELECT secret_hash FROM devices WHERE id = ?").get(device) as { secret_hash: string } | undefined;
      return !!r && sameHash(r.secret_hash, hash(secret));
    },
    startInstall(device, now = Date.now(), app = "slack") {
      db.prepare("DELETE FROM installs WHERE expires_at < ?").run(now);
      const state = randomBytes(18).toString("base64url");
      db.prepare("INSERT INTO installs (state, device, expires_at, app) VALUES (?, ?, ?, ?)").run(state, device, now + INSTALL_TTL_MS, app);
      return state;
    },
    finishInstall(state, now = Date.now(), app = "slack") {
      const r = db.prepare("SELECT device, expires_at, app FROM installs WHERE state = ?").get(state) as { device: string; expires_at: number; app: string } | undefined;
      db.prepare("DELETE FROM installs WHERE state = ?").run(state);
      return r && r.expires_at >= now && r.app === app ? r.device : null;
    },
    saveChat(c) {
      db.prepare("DELETE FROM chats WHERE app = ? AND (device = ? OR id = ?)").run(c.app, c.device, c.id);
      db.prepare("INSERT INTO chats (app, id, name, device, installer, installed_at) VALUES (?, ?, ?, ?, ?, ?)").run(c.app, c.id, c.name, c.device, c.installer, c.installedAt);
    },
    chat: (app, id) => chatRow(db.prepare("SELECT * FROM chats WHERE app = ? AND id = ?").get(app, id) as Record<string, any> | undefined),
    chatOfDevice: (app, device) => chatRow(db.prepare("SELECT * FROM chats WHERE app = ? AND device = ?").get(app, device) as Record<string, any> | undefined),
    dropChat: (app, id) => Number(db.prepare("DELETE FROM chats WHERE app = ? AND id = ?").run(app, id).changes) > 0,
    saveWorkspace(w) {
      if (w.device) db.prepare("UPDATE workspaces SET device = NULL WHERE device = ? AND team <> ?").run(w.device, w.team);
      db.prepare("DELETE FROM workspaces WHERE team = ?").run(w.team);
      db.prepare("INSERT INTO workspaces (team, team_name, bot_user, installer, device, installed_at, token, channel) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .run(w.team, w.teamName, w.botUser, w.installer, w.device, w.installedAt, seal(w.token), w.channel ?? null);
    },
    linkDevice(team, device) {
      db.prepare("UPDATE workspaces SET device = NULL WHERE device = ? AND team <> ?").run(device, team);
      return Number(db.prepare("UPDATE workspaces SET device = ? WHERE team = ?").run(device, team).changes) > 0;
    },
    setChannel: (team, channel) => { db.prepare("UPDATE workspaces SET channel = ? WHERE team = ?").run(channel, team); },
    keep(team, envelope, now = Date.now()) {
      db.prepare("DELETE FROM kept WHERE at < ?").run(now - KEPT_MS);
      const n = Number((db.prepare("SELECT COUNT(*) AS n FROM kept WHERE team = ?").get(team) as { n: number }).n);
      if (n >= KEPT_MAX) return false;
      db.prepare("INSERT INTO kept (team, at, envelope) VALUES (?, ?, ?)").run(team, now, seal(envelope));
      return true;
    },
    takeKept(team, now = Date.now()) {
      const rows = db.prepare("SELECT envelope FROM kept WHERE team = ? AND at >= ? ORDER BY rowid").all(team, now - KEPT_MS) as Array<{ envelope: string }>;
      db.prepare("DELETE FROM kept WHERE team = ?").run(team);
      return rows.map((r) => open(r.envelope));
    },
    askLink(team, device, asker, now = Date.now()) {
      const id = randomBytes(9).toString("base64url");
      db.prepare("INSERT INTO link_asks (id, team, device, asker, at) VALUES (?, ?, ?, ?, ?)").run(id, team, device, asker, now);
      return id;
    },
    takeAsk(id, now = Date.now()) {
      const r = db.prepare("SELECT team, device, asker, at FROM link_asks WHERE id = ?").get(id) as { team: string; device: string; asker: string; at: number } | undefined;
      db.prepare("DELETE FROM link_asks WHERE id = ? OR at < ?").run(id, now - ASK_MS);
      return r && r.at >= now - ASK_MS ? { team: r.team, device: r.device, asker: r.asker } : null;
    },
    workspace: (team) => row(db.prepare("SELECT * FROM workspaces WHERE team = ?").get(team) as Record<string, any> | undefined),
    workspaceOfDevice: (device) => row(db.prepare("SELECT * FROM workspaces WHERE device = ?").get(device) as Record<string, any> | undefined),
    dropWorkspace(team) {
      db.prepare("DELETE FROM kept WHERE team = ?").run(team);
      db.prepare("DELETE FROM link_asks WHERE team = ?").run(team);
      return Number(db.prepare("DELETE FROM workspaces WHERE team = ?").run(team).changes) > 0;
    },
    rawWorkspace: (team) => (db.prepare("SELECT * FROM workspaces WHERE team = ?").get(team) as Record<string, unknown> | undefined) ?? null,
    close: () => db.close(),
  };
}
