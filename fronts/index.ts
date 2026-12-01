// fronts: where people reach the team (README.md). The shared part (front.ts) and one adapter per chat app;
// they reach the back only through the board's client.
export const part = "fronts";

export { startFront, threadOf, type Front, type FrontInstall } from "./front.ts";
export { terminalFront, TERMINAL_CHANNEL } from "./terminal.ts";
export { slackFront, socketLink, slackCall, SLACK_NEEDS, readSlackKeys, slackKeysProblem, toSlack, fromSlack, type SlackLink } from "./slack.ts";
export { pairDevice, readDevice, relayLink, waitForSlack, makeTeamChannel, relayChat, addLink, chatAddLink, waitForChat, makeDiscordChannel, type RelayDevice, type RelayLink, type RelayWorkspace, type RelayChat, type RelayChatLink } from "./slack-relay.ts";
export { discordFront, toDiscord, discordWords } from "./discord.ts";
export { telegramFront, escHtml, telegramWords } from "./telegram.ts";
export { choiceKey, readChoice, cardWords, boldRuns, replyThreads, type ReplyThreads } from "./chat-words.ts";
export { appFront, appChatFiles, readAppChat, APP_CHANNEL } from "./app.ts";
export { startPage, pageOf } from "./page.ts";
export { servicesFront, servicesCard, SERVICE_WORDS, alertText } from "./services.ts";
