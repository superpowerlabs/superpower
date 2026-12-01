// Drives the desktop app from launch to "Your team is ready", taking a picture of every screen and (with --video)
// recording the whole run. Then it closes the window and checks Superpower keeps running from the menu bar, and
// presses "Pause the team" there.
//
//   xvfb-run -a node scripts/walkthrough.ts --out <folder> [--app <built app>] [--video] [--problem <card id>] [--in-app]
//
// --in-app: "I don't use Slack", so the team talks in this window: its first message, an ask typed, the team's
// answer, the window closed while a Go card comes in (a notification and the menu-bar count), then Go pressed.
//
// Without --app it runs this folder with Electron. The core is whichever core-link.ts picks (SUPERPOWER_CORE).
// A fresh, throwaway data folder is used each time (inside --out), so every run starts from nothing.
import { _electron as electron, type Page } from "playwright-core";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const appDir = join(here, "..");
const arg = (name: string) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : undefined; };
const out = resolve(arg("--out") ?? "walkthrough-out");
const builtApp = arg("--app");
const problem = arg("--problem");
const video = process.argv.includes("--video");
const inApp = process.argv.includes("--in-app");
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

rmSync(join(out, "data"), { recursive: true, force: true });
mkdirSync(join(out, "data"), { recursive: true });
const data = join(out, "data");

const env: Record<string, string> = {
  ...(process.env as Record<string, string>),
  SUPERPOWER_NO_BROWSER: "1",
  SUPERPOWER_APP_DATA: join(data, "app"),
  SUPERPOWER_TEST_HOOKS: "1",
  SUPERPOWER_FAKE_STATE: join(data, "practice-onboarding.json"),
  SUPERPOWER_FAKE_SPEED: process.env.SUPERPOWER_FAKE_SPEED ?? "0.5",
  ...(problem ? { SUPERPOWER_FAKE_PROBLEM: problem } : {}),
  APPIMAGE_EXTRACT_AND_RUN: "1",
};
const launched = await electron.launch({
  ...(builtApp ? { executablePath: builtApp, args: ["--no-sandbox"] } : { executablePath: createRequire(import.meta.url)("electron") as unknown as string, args: ["--no-sandbox", join(appDir, "main.ts")] }),
  env,
  ...(video ? { recordVideo: { dir: join(out, "video"), size: { width: 1040, height: 716 } } } : {}),
  timeout: 60_000,
});

/** kept now: once closing has begun, playwright no longer gives it */
const appProcess = launched.process();
const steps: string[] = [];
const say = (s: string) => { steps.push(s); console.log(s); };
const page: Page = await launched.firstWindow();
await page.setViewportSize({ width: 1040, height: 716 });
const shot = async (name: string) => { await pause(400); await page.screenshot({ path: join(out, `${name}.png`) }); say(`picture ${name}.png`); };
const text = (t: string) => page.getByText(t, { exact: false }).first();
/** The end: the page closed first, which finishes the video file; then the app, given 15 s (with the real core the
 *  team it started keeps running in the background, and a slow quit must neither leave the video unfinished nor hang the run). */
const finish = async () => {
  await page.close().catch(() => {});
  await Promise.race([launched.close(), pause(15_000).then(() => { say("note: the app took over 15 s to quit; stopped"); appProcess.kill("SIGKILL"); })]);
  if (video) say(`video in ${join(out, "video")}`);
};

await text("Welcome to Superpower").waitFor();
await shot("02-first-launch");
await page.getByRole("button", { name: "Get started" }).click();

await text("Connect your Claude").waitFor();
await text("Getting Claude Code ready").waitFor({ timeout: 5_000 }).catch(() => say("note: Claude Code was already ready"));
await shot("03-connect-claude");
await page.getByRole("button", { name: "Connect Claude" }).click();
await text("Finish signing in").waitFor({ timeout: 10_000 }).catch(() => {});
await shot("04-claude-waiting");
await text("Claude is connected").waitFor({ timeout: 60_000 });
await shot("05-claude-connected");
await page.getByRole("button", { name: "Continue" }).click();

const tile = (name: string) => page.locator(".tile", { hasText: name });
const addable = async (name: string, ready: () => Promise<unknown>) => Promise.race([ready().then(() => true), text(`${name} is coming soon`).waitFor().then(() => false)]);
if (inApp) {
  // "In this app": the team talks in this window
  await text("Where should your team talk to you?").waitFor();
  await shot("06-where-to-talk");
  await tile("In this app").click();
  await text("Your team talks to you right here").waitFor();
  await shot("07-in-this-app");
  await page.locator("button[data-chat-add=app]").click();
} else {
// Screen 2: the chat-app picker. Every tile is opened once; Telegram and Slack are added.
await text("Where should your team talk to you?").waitFor();
await shot("06-where-to-talk");
/** The real core wires only Slack and this window today; Discord and Telegram show as coming soon there. */
await tile("Discord").click();
const discordReady = await addable("Discord", () => page.getByRole("button", { name: "Add to Discord" }).waitFor());
await shot("06b-discord");
if (!discordReady) say("Discord: coming soon on this core");
await tile("WhatsApp").click();
await text("WhatsApp is coming soon").waitFor();
await page.locator("#email").click();
await page.keyboard.type("pat@shoeshop.com", { delay: 15 });
await shot("06d-whatsapp");
await page.getByRole("button", { name: "Set it up with me" }).click();
await text("We'll set WhatsApp up with you").waitFor();
await shot("06d2-whatsapp-saved");
await tile("WeChat").click();
await text("WeChat is coming soon").waitFor();
await shot("06e-wechat");
await tile("In this app").click();
await text("Your team talks to you right here").waitFor();
await shot("06f-in-this-app");
await tile("Telegram").click();
if (await addable("Telegram", () => page.locator("img.qr").waitFor())) {
  await shot("06c-telegram");
  await text("your chat with Superpower").waitFor({ timeout: 60_000 });
  await shot("08b-connected-telegram");
} else { await shot("06c-telegram"); say("Telegram: coming soon on this core"); }
await tile("Slack").click();
await page.getByRole("button", { name: "Add to Slack" }).click();
await text("Waiting for Slack").waitFor();
await shot("07-slack-waiting");
// the chosen app's "✓ Connected" card; the channel choice under it shows only when the core can list channels
await page.locator(".card.ok").first().waitFor({ timeout: 60_000 });
await shot("08-connected");
await page.getByRole("button", { name: "Continue" }).click();
}

await text("Your first project").nth(0).waitFor();
await page.locator("h1", { hasText: "Your first project" }).waitFor();
if (process.env.SUPERPOWER_TEST_FOLDER) {
  // a folder on this computer instead of GitHub (the picker answers with SUPERPOWER_TEST_FOLDER)
  await page.locator("button[data-call=folder]").click();
  await pause(500);
} else {
  await page.getByRole("button", { name: /Sign in to GitHub/ }).click();
  await text("Type this code").waitFor();
  await shot("09a-github-code");
  await text("Signed in on GitHub's own page").waitFor({ timeout: 60_000 });
}
await page.locator("#oneLine").click();
await page.keyboard.type("Running shoes, sold online. Next up: faster checkout", { delay: 25 });
await shot("09-first-project");
await page.getByRole("button", { name: "Start my team" }).click();

if (inApp) {
  // the team in this window
  const tray = () => launched.evaluate(() => (globalThis as unknown as { superpowerTray?: { labels: string[] } }).superpowerTray?.labels ?? []);
  const ms = Number(process.env.SUPERPOWER_CHAT_WAIT_MS ?? 60_000);
  await text("I'm your team").waitFor({ timeout: ms });
  await shot("10-first-message");
  say("reached: the team's first message in this window");
  const ask = process.env.SUPERPOWER_ASK ?? "Add a gift-card option to the checkout";
  await page.locator("#draft").click();
  await page.keyboard.type(ask, { delay: 20 });
  await shot("11-ask-typed");
  await page.keyboard.press("Enter");
  await page.locator(".msg.me", { hasText: ask }).waitFor({ timeout: 10_000 });
  await page.locator(".thread .msg").first().waitFor({ timeout: ms });
  await shot("12-team-answers");
  say("reached: the team answered in the ask's thread");
  // the window hides; the Go card arrives while it is hidden: a notification, and the menu-bar count
  await launched.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]?.close(); });
  const until = Date.now() + ms;
  let notice: unknown = null;
  while (Date.now() < until && !notice) { await pause(500); notice = await launched.evaluate(() => (globalThis as unknown as { superpowerLastNotice?: unknown }).superpowerLastNotice ?? null); }
  say(`while hidden: notification ${JSON.stringify(notice)}; menu-bar menu: ${(await tray()).join(" | ")}`);
  if (!notice) throw new Error("no notification came while the window was hidden");
  await launched.evaluate(() => { const t = (globalThis as unknown as { superpowerTray: { labels: string[]; press: (l: string) => void } }).superpowerTray; t.press(t.labels[0]!); });
  await pause(800);
  const go = page.locator("button[data-press]", { hasText: /^Go$/ }).first();
  await go.waitFor({ timeout: ms });
  await shot("13-go-card");
  await go.click();
  await page.locator(".cardx.closed").first().waitFor({ timeout: 10_000 });
  await pause(Number(process.env.SUPERPOWER_AFTER_GO_MS ?? 2_500));
  await shot("14-go-pressed");
  say("reached: Go pressed; the card closed with the answer");
} else {
await text("Your team is ready").waitFor({ timeout: 60_000 });
await shot("10-team-ready");
say("reached: Your team is ready");
}

if (problem) {
  await text("Something needs you").waitFor({ timeout: 30_000 });
  await shot("11-problem-card");
}

// The window closes; Superpower keeps running from the menu bar.
await launched.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]?.close(); });
await pause(1_000);
const after = await launched.evaluate(({ BrowserWindow }) => ({
  windows: BrowserWindow.getAllWindows().length,
  visible: BrowserWindow.getAllWindows().filter((w) => w.isVisible()).length,
  tray: (globalThis as unknown as { superpowerTray?: { labels: string[] } }).superpowerTray?.labels ?? null,
}));
say(`after closing the window: still running, ${after.visible} window(s) showing; menu-bar menu: ${after.tray?.join(" | ") ?? "MISSING"}`);
if (after.visible !== 0 || !after.tray) throw new Error("Superpower should keep running from the menu bar with its window hidden");
await launched.evaluate(() => { (globalThis as unknown as { superpowerTray: { press: (l: string) => void } }).superpowerTray.press("Pause the team"); });
await pause(1_500);
const paused = await launched.evaluate(() => (globalThis as unknown as { superpowerTray: { labels: string[] } }).superpowerTray.labels);
say(`after "Pause the team": menu-bar menu: ${paused.join(" | ")}`);
if (!paused.includes("Start the team again")) throw new Error("Pause the team did not pause it");
await launched.evaluate(() => { const t = (globalThis as unknown as { superpowerTray: { labels: string[]; press: (l: string) => void } }).superpowerTray; t.press(t.labels[0]!); });
await pause(800);
await shot("12-reopened-paused");

// Adding another chat app later, from the menu-bar menu.
const pressTray = (label: string) => launched.evaluate((_electron, l) => { (globalThis as unknown as { superpowerTray: { press: (x: string) => void } }).superpowerTray.press(l); }, label);
const trayNow = () => launched.evaluate(() => (globalThis as unknown as { superpowerTray: { labels: string[] } }).superpowerTray.labels);
say(`menu-bar menu now: ${(await trayNow()).join(" | ")}`);
await pressTray("Add another chat app…");
await page.locator(".kicker", { hasText: /add a chat app/i }).waitFor();
if (inApp) {
  // the menu reopens the picker; adding Discord itself is the full path's (a real core needs the relay for it)
  await shot("09-add-from-menu");
  say("the menu-bar menu reopened the chat-app picker");
  await finish();
  process.exit(0);
}
await tile("Discord").click();
if (await addable("Discord", () => page.getByRole("button", { name: "Add to Discord" }).waitFor())) {
  await page.getByRole("button", { name: "Add to Discord" }).click();
  // the chosen app's "✓ Connected" card; the channel choice under it shows only when the core can list channels
await page.locator(".card.ok").first().waitFor({ timeout: 60_000 });
  await shot("09-added-from-menu");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.locator("h1", { hasText: /Your team is|Something needs you/ }).waitFor();
  const finalMenu = await trayNow();
  say(`after adding Discord from the menu: ${finalMenu.join(" | ")}`);
  if (!finalMenu.some((l) => l.startsWith("✓ Discord"))) throw new Error("Discord should be listed in the menu-bar menu once added");
} else {
  await shot("09-added-from-menu");
  say(`the chat-app picker reopened from the menu; Discord is coming soon on this core. Menu: ${(await trayNow()).join(" | ")}`);
}

const logFile = join(data, "app", "superpower-app.log");
if (existsSync(logFile)) say(`app log:\n${readFileSync(logFile, "utf8").trim()}`);
// The team keeps running after the app quits, and on Linux it inherits the app's open debugging port, so
// Playwright's link to it never closes: finish() closes the page first (the video is whole), then waits at most 15 s.
await finish();
process.exit(0);
