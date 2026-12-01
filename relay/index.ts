// relay: the one published Superpower Slack app's small web service (README.md), and  the one
// Discord bot's and the one Telegram bot's. It may use only common/, and
// nothing imports it but its start file (bin/relay.ts).
export const part = "relay";

export { startRelay, relaySeams, type Relay, type RelaySettings } from "./server.ts";
export { openStore, storeSeams, type RelayStore, type Workspace } from "./store.ts";
export { DISCORD_INTENTS, DISCORD_PERMISSIONS, DISCORD_SCOPES, discordSeams, type DiscordApp } from "./discord.ts";
export { TELEGRAM_UPDATES, telegramSeams, updateSecret, type TelegramBot } from "./telegram.ts";
export { ALLOWED_CALLS, RELAY_EVENTS, RELAY_SCOPES, allowPage, fromSlack, signFor, slackSeams, type SlackApp } from "./slack.ts";
