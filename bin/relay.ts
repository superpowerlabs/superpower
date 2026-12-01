// The Slack relay as its own program: the one published Superpower Slack app's install step, and Slack's
// events passed to each person's desktop over the connection the desktop opens (relay/server.ts). It runs apart from
// any install: it serves every customer, so it reads nothing of one install's settings.
//
//   RELAY_PUBLIC_URL=https://… RELAY_DATA=<database file> RELAY_KEYS=<secrets file> node bin/relay.ts
//
// RELAY_KEYS is a file only its owner can read (chmod 600) with four lines:
//   SLACK_CLIENT_ID=…  SLACK_CLIENT_SECRET=…  SLACK_SIGNING_SECRET=…   (the app's Basic Information page)
//   RELAY_KEY=…        32 random bytes in base64, which encrypt each workspace's key (`node bin/relay.ts --new-key`)
// and, once the owner has made them (docs/relay.md):
//   DISCORD_APPLICATION_ID=…  DISCORD_CLIENT_SECRET=…  DISCORD_BOT_TOKEN=…   (the Discord application's pages)
//   TELEGRAM_BOT_TOKEN=…  TELEGRAM_BOT_NAME=…                             (@BotFather's answer, the bot's username)
// Optional: RELAY_HOST (127.0.0.1), RELAY_PORT (4610), RELAY_SLACK_API and RELAY_SLACK_AUTHORIZE (a stand-in Slack's,
// in the checks), RELAY_DISCORD_API, RELAY_DISCORD_AUTHORIZE, RELAY_DISCORD_GATEWAY, RELAY_TELEGRAM_API and
// RELAY_TELEGRAM_LINKS (stand-ins', in the checks), RELAY_LOG (a log file). It says "relay ready on <host>:<port>" once it answers.
import { randomBytes } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { hideSecrets, keysIn } from "../common/secrets.ts";
import { makeLog } from "../common/log.ts";
import { DEFAULTS } from "../config/index.ts";
import { signedName } from "../core/index.ts";
import { discordSeams, relaySeams, startRelay, storeSeams, slackSeams, telegramSeams } from "../relay/index.ts";

if (process.argv[2] === "--new-key") { console.log(`RELAY_KEY=${randomBytes(32).toString("base64")}`); process.exit(0); }

const env = process.env;
const missing = ["RELAY_PUBLIC_URL", "RELAY_DATA", "RELAY_KEYS"].filter((k) => !env[k]);
if (missing.length) { console.log(`relay not started: set ${missing.join(", ")} (see the top of bin/relay.ts)`); process.exit(1); }
const keysFile = env.RELAY_KEYS!;
try {
  if (process.platform !== "win32" && (statSync(keysFile).mode & 0o077)) { console.log(`relay not started: ${keysFile} must be readable by its owner only (chmod 600)`); process.exit(1); }
} catch { console.log(`relay not started: the secrets file ${keysFile} does not exist yet`); process.exit(1); }
const keys = keysIn(readFileSync(keysFile, "utf8"));
if (!keys.RELAY_KEY) { console.log(`relay not started: ${keysFile} has no RELAY_KEY (make one: node bin/relay.ts --new-key)`); process.exit(1); }
/** Before the app exists its three Slack values are blank: the relay still answers Slack's address check (so the app
 *  can be made from its manifest), and refuses installs until they are filled in and it is started again. */
const noApp = ["SLACK_CLIENT_ID", "SLACK_CLIENT_SECRET", "SLACK_SIGNING_SECRET"].filter((k) => !keys[k]);
const key = Buffer.from(keys.RELAY_KEY!, "base64");

/** The checks plant one break at a time (proof/checks/relay.ts); never set in the service. */
const planted = env.RELAY_BREAK ?? "";
if (planted) {
  if (planted === "plain_token") storeSeams.breakFor = planted;
  else if (planted === "any_signature" || planted === "any_call") slackSeams.breakFor = planted;
  else if (planted === "any_device" || planted === "to_everyone") relaySeams.breakFor = planted;
  else if (planted === "any_server" || planted === "no_ack") discordSeams.breakFor = planted;
  else if (planted === "any_secret" || planted === "any_chat") telegramSeams.breakFor = planted;
}

const log = makeLog(env.RELAY_LOG ?? null);
const say = (line: string) => log(hideSecrets(line));
const relay = await startRelay({
  host: env.RELAY_HOST ?? "127.0.0.1",
  port: Number(env.RELAY_PORT ?? 4610),
  publicUrl: env.RELAY_PUBLIC_URL!.replace(/\/+$/, ""),
  dataFile: env.RELAY_DATA!,
  key,
  app: {
    clientId: keys.SLACK_CLIENT_ID ?? "",
    clientSecret: keys.SLACK_CLIENT_SECRET ?? "",
    signingSecret: keys.SLACK_SIGNING_SECRET ?? "",
    api: env.RELAY_SLACK_API ?? "https://slack.com/api/",
    authorize: env.RELAY_SLACK_AUTHORIZE ?? "https://slack.com/oauth/v2/authorize",
  },
  /** the one Discord bot and the one Telegram bot; blank until the owner makes them (adding is refused till then) */
  discord: {
    applicationId: keys.DISCORD_APPLICATION_ID ?? "",
    clientSecret: keys.DISCORD_CLIENT_SECRET ?? "",
    botToken: keys.DISCORD_BOT_TOKEN ?? "",
    api: env.RELAY_DISCORD_API ?? "https://discord.com/api/v10",
    authorize: env.RELAY_DISCORD_AUTHORIZE ?? "https://discord.com/oauth2/authorize",
  },
  telegram: {
    token: keys.TELEGRAM_BOT_TOKEN ?? "",
    name: keys.TELEGRAM_BOT_NAME ?? "",
    api: env.RELAY_TELEGRAM_API ?? "https://api.telegram.org",
    links: env.RELAY_TELEGRAM_LINKS ?? "https://t.me",
  },
  ...(env.RELAY_DISCORD_GATEWAY ? { discordGateway: env.RELAY_DISCORD_GATEWAY } : {}),
  log: say,
  /** (#601) the relay's own lines in Slack are the team's manager's (#600): the default name, as one install has it until it is renamed */
  speaker: { name: signedName(DEFAULTS.team.manager), icon: `${env.RELAY_PUBLIC_URL!.replace(/\/+$/, "")}/avatar/${encodeURIComponent(DEFAULTS.team.manager)}.png` },
  download: env.RELAY_DOWNLOAD ?? "https://superpower.io",
});
/** which of the other two bots are not made yet */
const noDiscord = ["DISCORD_APPLICATION_ID", "DISCORD_CLIENT_SECRET", "DISCORD_BOT_TOKEN"].filter((k) => !keys[k]);
const noTelegram = ["TELEGRAM_BOT_TOKEN", "TELEGRAM_BOT_NAME"].filter((k) => !keys[k]);
const waitingFor = [
  ...(noApp.length ? [`the Slack app: ${noApp.join(", ")}`] : []),
  ...(noDiscord.length ? [`the Discord bot: ${noDiscord.join(", ")}`] : []),
  ...(noTelegram.length ? [`the Telegram bot: ${noTelegram.join(", ")}`] : []),
];
say(`relay ready on ${env.RELAY_HOST ?? "127.0.0.1"}:${relay.port}${waitingFor.length ? ` (waiting for ${waitingFor.join("; ")} not in ${keysFile} yet, so adding those is refused)` : ""}`);
const stop = async () => { await relay.close(); process.exit(0); };
process.on("SIGTERM", () => void stop());
process.on("SIGINT", () => void stop());
