#!/usr/bin/env node
/**
 * ═══ WHAT EACH COMMON HELPER DOES ═══
 *
 * One behaviour check per helper in common/: Pacific time (labels, formats, reading back, summer-time changes, the
 * reset time), secret hiding, safe writes, retry, logging, money and wording. Each line prints "ok" or "FAIL" with
 * what came out and what should have. proof/guards/faults.mjs plants each old wrong copy's behaviour back into a copy
 * of common/ ("behaviour: …") and proves this file fails.
 *
 * The machine's own clock is set to UTC here, so a helper that reads the machine's clock instead of the install's zone
 * gets a wrong answer on every machine, not only on those set to another zone. Key-shaped values are put together from
 * pieces, so this file does not hold a key's shape itself (proof/guards/one-home.mjs).
 *
 *   node proof/checks/common.ts
 */
process.env.TZ = "UTC";
process.umask(0o022); // the usual default, so a file written readable by anyone shows as that

import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { timeZone as z } from "../../config/index.ts";
import * as t from "../../common/time.ts";
import { hasKey, hideSecrets, slackKeyKind } from "../../common/secrets.ts";
import { readJsonOr, writeJsonSafe, writeTextSafe } from "../../common/files.ts";
import { httpSlowDown, waitSeconds, withRetry } from "../../common/retry.ts";
import { makeLog } from "../../common/log.ts";
import { cutWords, listPhrase, plural, tokens, usd } from "../../common/words.ts";
import { createServer, request } from "node:http";
import { acceptUpgrade, MAX_MESSAGE, type LiveConnection } from "../../common/websocket.ts";
import { colourOf, letterPicture } from "../../common/letter-picture.ts";

let failed = 0;
function same(name: string, got: unknown, want: unknown): void {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed += 1;
  console.log(ok ? `ok    ${name}` : `FAIL  ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
}
const at = (iso: string) => Date.parse(iso);
const H = 3_600_000;

// ── time ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const winter = at("2026-11-25T21:30:00Z"); // Wed 25 Nov, 1:30 PM PST
const summer = at("2027-07-01T19:00:00Z"); // Thu 1 Jul, 12:00 PM PDT
same("time: the winter label is PST", t.zoneLabel(winter, z), "PST");
same("time: the summer label is PDT, worked out, not written", t.zoneLabel(summer, z), "PDT");
same("time: a clock time with its label", t.clockTime(winter, z), "1:30 PM PST");
same("time: a summer clock time", t.clockTime(summer, z), "12:00 PM PDT");
same("time: a record's stamp", t.stampZ(winter, z), "25 Nov 13:30 PST");
same("time: an ETA", t.etaText(winter, z), "Wed 25 Nov, 1:30 PM");
same("time: no ETA is empty", t.etaText(Number.NaN, z), "");
same("time: 9 PM Pacific is still that day, not the next (UTC's)", t.dayOf(at("2026-11-26T05:00:00Z"), z), "2026-11-25");
same("time: quiet-hours hour and minute", t.localHM(winter, z), { h: 13, m: 30 });
same("time: today's time alone", t.whenText(winter, z, winter + H), "1:30 PM PST");
same("time: another day's time with its day", t.whenText(winter, z, winter + 24 * H), "Wed 25 Nov, 1:30 PM PST");
same("time: always with the day", t.longText(winter, z), "Wed 25 Nov 1:30 PM PST");
same("time: tomorrow, for a cell", t.whenShort(winter + 24 * H, z, winter), "tomorrow 1:30 PM");
same("time: yesterday, for a cell", t.whenShort(winter - 24 * H, z, winter), "yesterday 1:30 PM");
same("time: later this week, for a cell", t.whenShort(winter + 3 * 24 * H, z, winter), "Sat 1:30 PM");
same("time: further off, the date", t.whenShort(winter + 10 * 24 * H, z, winter), "5 Dec");
same("time: a typed time with no zone is the install's", t.readTime("2026-11-25 13:30", z), winter);
same("time: a typed time with an offset is as written", t.readTime("2026-11-25T13:30:00Z", z), at("2026-11-25T13:30:00Z"));
same("time: just after the spring change, 3:30 AM is PDT", t.wallTimeIn(z, 2027, 3, 14, 3, 30), at("2027-03-14T10:30:00Z"));
same("time: a day past the month's end rolls over", t.wallTimeIn(z, 2026, 11, 31, 9), at("2026-12-01T17:00:00Z"));
same("time: the wall clock in the zone", t.wallNowIn(z, winter), { year: 2026, month: 11, day: 25, hour: 13, minute: 30 });
same("time: a limit that resets 4pm in a named zone", t.resetFrom(`You've hit your limit · resets 4pm (${z})`, z, winter), at("2026-11-26T00:00:00Z"));
same("time: a reset hour already past is tomorrow's", t.resetFrom("resets 9am", z, winter), at("2026-11-26T17:00:00Z"));
same("time: a reset minutes ago is this window's: wait 2 min", t.resetFrom("resets 1:15pm", z, winter), winter + 2 * 60_000);
same("time: a zone this machine does not know falls back to the install's", t.resetFrom("resets 4:15pm (Nowhere/Atlantis)", z, winter), at("2026-11-26T00:15:00Z"));
same("time: no time named: 15 min", t.resetFrom("usage limit reached", z, winter), winter + 15 * 60_000);
same("time: durations", [t.span(45 * 60_000), t.span(2 * H), t.span(3 * H + 10 * 60_000), t.span(73 * H)], ["45 min", "2 h", "3 h 10 min", "3 days"]);
same("time: against now", [t.ago(winter - 5 * 60_000, winter), t.ago(winter + 2 * H, winter), t.ago(winter - 10_000, winter)], ["5 min ago", "in 2 h", "just now"]);

// ── secrets ──────────────────────────────────────────────────────────────────────────────────────────────────────
const slackBot = ["xo", "xb-1234567890-abcdefghij"].join("");
const slackApp = ["xa", "pp-1-A0B1C2D3E4-5566778899-ffee"].join("");
const github = ["gh", "p_", "a1B2".repeat(8)].join("");
const said = `posted with ${slackBot}, app ${slackApp}, pushed with ${github}`;
const hidden = hideSecrets(said);
same("secrets: a Slack bot key is hidden", hidden.includes(slackBot), false);
same("secrets: a Slack app key is hidden", hidden.includes(slackApp), false);
same("secrets: a GitHub key is hidden", hidden.includes(github), false);
same("secrets: which kind of Slack key each one is", [slackKeyKind(slackBot), slackKeyKind(slackApp), slackKeyKind(["xo", "xp-1234567890-abcd"].join("")), slackKeyKind("hello")], ["bot", "app", "person", "other"]);
same("secrets: the words around them stay", hidden, "posted with •••, app •••, pushed with •••");
same("secrets: a NAME=value setting", hideSecrets("SLACK_BOT_TOKEN=abc123def"), "SLACK_BOT_TOKEN=•••");
// the Discord bot's key, and the Telegram bot's key inside a web address (made up, written in pieces)
same("secrets: a Discord bot key", hideSecrets("key " + "MTA5" + "x".repeat(20) + ".Gabcde." + "y".repeat(30) + " end"), "key ••• end");
same("secrets: a Telegram bot key inside a web address", hideSecrets("https://api.telegram.org/bot" + "123456789:" + "z".repeat(35) + "/sendMessage"), "https://api.telegram.org/•••/sendMessage");
same("secrets: an authorization header", hideSecrets("Authorization: abcdefghijklmnop"), "Authorization: •••");
same("secrets: a setting's exact value", hideSecrets("the pass is hunter2hunter2", { env: { DB_PASSWORD: "hunter2hunter2" }, mark: "[key]" }), "the pass is [key]");
same("secrets: an app key is a key", hasKey(`x ${slackApp}`), true);
const modelKey = ["s", "k-", "q9W8e7R6t5Y4u3I2o1P0"].join("");
same("secrets: asked again, still a key (no shared position)", [hasKey(modelKey), hasKey(modelKey), hasKey(modelKey)], [true, true, true]);
same("secrets: plain words are not", hasKey("deploy the shop at 4 PM"), false);

// ── safe writes ──────────────────────────────────────────────────────────────────────────────────────────────────
const dir = mkdtempSync(join(tmpdir(), "superpower-common-check-"));
try {
  const file = join(dir, "state", "passes.json");
  writeJsonSafe(file, { a: 1 });
  same("files: written and read back", readJsonOr(file, { a: 0, b: 2 }), { a: 1, b: 2 });
  same("files: only its owner reads it", statSync(file).mode & 0o777, 0o600);
  same("files: a new folder only its owner opens", statSync(join(dir, "state")).mode & 0o777, 0o700);
  const before = statSync(file).ino;
  writeTextSafe(file, "{\"a\":3}\n");
  same("files: a new file renamed into place, never the old one written over", statSync(file).ino !== before, true);
  same("files: the new contents", readFileSync(file, "utf8"), "{\"a\":3}\n");
  same("files: no temporary file left behind", readdirSync(join(dir, "state")), ["passes.json"]);
  same("files: a missing file reads as the empty one", readJsonOr(join(dir, "none.json"), { seen: [] as string[] }), { seen: [] });

  // ── log ────────────────────────────────────────────────────────────────────────────────────────────────────────
  const logFile = join(dir, "portal.log");
  makeLog(logFile, { now: () => winter })(`slack call failed with ${slackBot}`);
  same("log: one line with its moment, the key hidden", readFileSync(logFile, "utf8"), "2026-11-25T21:30:00.000Z slack call failed with •••\n");
  same("log: only its owner reads it", statSync(logFile).mode & 0o777, 0o600);
  makeLog(null, { quiet: true })("nothing to see");
} finally {
  rmSync(dir, { recursive: true, force: true });
}

// ── retry ────────────────────────────────────────────────────────────────────────────────────────────────────────
type Res = { status: number; headers: { get(name: string): string | null } };
const res = (status: number, wait?: string): Res => ({ status, headers: { get: (n) => (n.toLowerCase() === ["retry", "after"].join("-") ? wait ?? null : null) } });
async function run(answers: Res[]): Promise<{ waits: number[]; status: number | string }> {
  const waits: number[] = [];
  let i = 0;
  try {
    const r = await withRetry(async () => answers[i++]!, httpSlowDown, { sleep: async (ms) => { waits.push(ms); } });
    return { waits, status: r.status };
  } catch (e) { return { waits, status: (e as Error).message }; }
}
same("retry: waits as long as the service says", await run([res(429, "5"), res(200)]), { waits: [5000], status: 200 });
same("retry: at most 30 s, however long it asks", await run([res(429, "600"), res(200)]), { waits: [30000], status: 200 });
same("retry: 1 s when it says nothing", await run([res(429), res(200)]), { waits: [1000], status: 200 });
same("retry: gives up after 3 tries", await run([res(429, "1"), res(429, "1"), res(429, "1"), res(200)]), { waits: [1000, 1000], status: "still slowed down after 3 tries" });
same("retry: a good answer is not retried", await run([res(200)]), { waits: [], status: 200 });
same("retry: an unreadable wait is 1 s", waitSeconds("soon"), 1);

// ── money and wording ────────────────────────────────────────────────────────────────────────────────────────────
same("words: dollars", [usd(0), usd(0.004), usd(4.267), usd(312.4)], ["$0", "<$0.01", "$4.27", "$312"]);
same("words: large counts", [tokens(950), tokens(12_400), tokens(3_400_000), tokens(1_200_000_000)], ["950", "12K", "3.4M", "1.2B"]);
same("words: plurals", [plural(1, "note"), plural(3, "note"), plural(2, "person", "people")], ["1 note", "3 notes", "2 people"]);
same("words: lists", [listPhrase(["a"]), listPhrase(["a", "b"]), listPhrase(["a", "b", "c"])], ["a", "a and b", "a, b, and c"]);
same("words: cut at a word", cutWords("the quick brown fox jumps", 14), "the quick…");
same("words: short text stays whole, on one line", cutWords("two\n  lines", 20), "two lines");

// ── the receiving side of a live connection ──────────────────────────────────────────────────────────────────
{
  const got: string[] = [];
  let server: LiveConnection | null = null;
  const http = createServer((_q, r) => { r.statusCode = 404; r.end(); });
  http.on("upgrade", (req, sock) => { server = acceptUpgrade(req, sock); server?.onMessage((m) => { got.push(m); server!.send(`echo ${m.length}`); }); });
  await new Promise<void>((r) => http.listen(0, "127.0.0.1", () => r()));
  const port = (http.address() as { port: number }).port;
  const ws = new WebSocket(`ws://127.0.0.1:${port}/`);
  const heard: string[] = [];
  let closed = 0;
  ws.onmessage = (m) => { heard.push(String(m.data)); };
  ws.onclose = (e) => { closed = e.code; };
  await new Promise<void>((r) => { ws.onopen = () => r(); });
  const mid = "m".repeat(300), big = "b".repeat(70_000);
  ws.send("hi"); ws.send(mid); ws.send(big); ws.send("é✓");
  const until = async (ok: () => boolean) => { for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setTimeout(r, 20)); };
  await until(() => heard.length >= 4);
  same("websocket: short, 300-byte, 70 KB and non-English messages arrive whole and in order", got.map((m) => m.length), [2, 300, 70_000, 2]);
  same("websocket: the receiving side's answers reach the dialler", heard, ["echo 2", "echo 300", "echo 70000", "echo 2"]);
  ws.send("x".repeat(MAX_MESSAGE + 10));
  await until(() => closed !== 0);
  same("websocket: a message over the limit closes the connection (1009)", [closed, server!.open], [1009, false]);
  const refused = await new Promise((r) => {
    const q = request({ host: "127.0.0.1", port, path: "/", headers: { upgrade: "websocket", connection: "Upgrade" } });
    q.on("response", (res) => r(res.statusCode)); q.on("upgrade", () => r("upgraded")); q.on("error", () => r("no answer")); q.end();
  });
  same("websocket: a request with no handshake key is refused, not upgraded", refused, 400);
  http.closeAllConnections(); http.close();
}

// ── (#600) a letter picture for a name ──────────────────────────────────────────────────────────────────────────────
{
  const p = letterPicture("Ada", 64);
  same("picture: a PNG file of the size asked for", [p.subarray(0, 8).toString("hex"), p.readUInt32BE(16), p.readUInt32BE(20)], ["89504e470d0a1a0a", 64, 64]);
  same("picture: the same name always gets the same colour, in any case", [colourOf("Ada").join(), colourOf("ada").join()], [colourOf("ADA").join(), colourOf("Ada").join()]);
  same("picture: a name with no letter shape (é, 中) is still a picture", [letterPicture("Élodie").subarray(1, 4).toString(), letterPicture("中文").subarray(1, 4).toString()], ["PNG", "PNG"]);
}

console.log(failed ? `${failed} common check(s) failed` : "all common checks passed");
process.exit(failed ? 1 : 0);
