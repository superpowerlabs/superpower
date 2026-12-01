// The new person's whole path with the REAL onboarding core, as a stranger meets it: launch, Connect Claude (a
// real Claude Code install and Anthropic's own sign-in), where to talk, a project folder, "Your team is ready". Every
// screen is pictured and the run is recorded. Steps that need a person in a browser (Anthropic's sign-in, Slack's Allow)
// write their link to <out>/waiting-for.txt and wait for it to be done.
//
//   xvfb-run -a node scripts/rehearse.ts --app <built app> --out <folder> --folder <project folder> [--chat slack|app]
//     [--line "what you're building"] [--wait-min 30]
import { _electron as electron, type Page } from "playwright-core";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const arg = (n: string, d?: string) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : d; };
const app = arg("--app")!;
const out = resolve(arg("--out", "rehearsal-out")!);
const folder = resolve(arg("--folder")!);
const chat = arg("--chat", "app")!;
const line = arg("--line", "A small online shop for running shoes. Next up: a faster checkout")!;
const waitMs = Number(arg("--wait-min", "30")) * 60_000;
/** --paste-code: type this code in the app's paste box instead of waiting for a browser (a stand-in sign-in takes any code).
 *  --claude-home: the engine's settings folder, for the sign-out and "ends soon" steps (they need the stand-in Claude Code). */
const pasteCode = arg("--paste-code");
const claudeHome = arg("--claude-home");
mkdirSync(join(out, "data"), { recursive: true });
const logFile = join(out, "data", "superpower-app.log");
const steps = join(out, "steps.txt");
/** Universal time: this runs outside the repo, where the install's time zone is not read. */
const pst = () => new Date().toISOString();
const say = (s: string) => { const l = `${pst()}  ${s}`; console.log(l); appendFileSync(steps, l + "\n"); };
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

const launched = await electron.launch({
  executablePath: app, args: ["--no-sandbox"], timeout: 120_000,
  env: { ...(process.env as Record<string, string>), SUPERPOWER_NO_BROWSER: "1", SUPERPOWER_TEST_HOOKS: "1", SUPERPOWER_TEST_FOLDER: folder,
    SUPERPOWER_APP_DATA: join(out, "data"), APPIMAGE_EXTRACT_AND_RUN: "1",
    ...(process.env.SUPERPOWER_APP_RECHECK_MS ? {} : { SUPERPOWER_APP_RECHECK_MS: "5000" }) },
  recordVideo: { dir: join(out, "video"), size: { width: 1040, height: 716 } },
});
const page: Page = await launched.firstWindow();
await page.setViewportSize({ width: 1040, height: 716 });
page.on("pageerror", (e) => say(`window error: ${e.message}`));
let n = 0;
const shot = async (name: string) => { await pause(500); const f = `${String(++n).padStart(2, "0")}-${name}.png`; await page.screenshot({ path: join(out, f) }); say(`picture ${f}`); };
const text = (t: string | RegExp) => page.getByText(t).first();
/** The newest link the app was asked to open (it logs them instead of opening a browser here). */
const lastLink = (): string | null => { if (!existsSync(logFile)) return null; const m = [...readFileSync(logFile, "utf8").matchAll(/ open (https:\/\/\S+)/g)]; return m.at(-1)?.[1] ?? null; };
const waitFor = async (what: string, link: string | null, done: () => Promise<boolean>) => {
  if (link) { writeFileSync(join(out, "waiting-for.txt"), `${what}\n${link}\n`); say(`WAITING for a person: ${what}: ${link}`); }
  const end = Date.now() + waitMs;
  while (Date.now() < end) { if (await done()) { say(`done: ${what}`); return; } await pause(2_000); }
  throw new Error(`gave up waiting ${waitMs / 60_000} min for: ${what}`);
};
const visible = (t: string | RegExp) => text(t).isVisible().catch(() => false);

try {
  say(`launched ${app}`);
  await text("Welcome to Superpower").waitFor({ timeout: 60_000 });
  await shot("welcome");
  await page.getByRole("button", { name: "Get started" }).click();
  await text("Connect your Claude").waitFor();
  await shot("connect-claude");
  await page.getByRole("button", { name: "Connect Claude" }).click();
  say("pressed Connect Claude: Claude Code installs, then Anthropic's sign-in starts");
  const t0 = Date.now();
  await waitFor("the sign-in link", null, async () => lastLink() !== null || await visible("Claude is connected") || await visible(/didn't work/));
  if (await visible(/didn't work/)) { await shot("claude-error"); throw new Error(`Connect Claude failed: ${await text(/didn't work/).textContent()}`); }
  say(`sign-in link after ${Math.round((Date.now() - t0) / 1000)} s`);
  await shot("claude-waiting");
  if (pasteCode) {
    await page.locator("#signcode").waitFor({ timeout: 60_000 });
    await page.locator("#signcode").fill(pasteCode);
    await shot("claude-paste-code");
    await page.getByRole("button", { name: "Use this code" }).click();
    say("pasted the sign-in code in the app's paste box");
  }
  await waitFor("sign in to Claude in a browser", pasteCode ? null : lastLink(), async () => visible("Claude is connected"));
  await shot("claude-connected");
  await page.getByRole("button", { name: "Continue" }).click();

  await text("Where should your team talk to you?").waitFor();
  await shot("where-to-talk");
  const tile = (name: string) => page.locator(".tile", { hasText: name });
  if (chat === "slack") {
    await tile("Slack").click();
    await page.getByRole("button", { name: "Add to Slack" }).click();
    await text("Waiting for Slack").waitFor({ timeout: 30_000 });
    await shot("slack-waiting");
    await waitFor("press Allow on Slack's page", lastLink(), async () => visible("Rather use a channel you already have?") || visible(/#team-superpower|Connected/));
    await shot("slack-connected");
    await page.getByRole("button", { name: "Continue" }).click();
  } else {
    await tile("In this app").click();
    await shot("in-this-app");
    await page.locator(".panel").getByRole("button", { name: "Continue" }).click();
  }

  await page.locator("h1", { hasText: "Your first project" }).waitFor();
  await page.getByRole("button", { name: /choose a folder/i }).click();
  await page.locator("#oneLine").click();
  await page.keyboard.type(line, { delay: 20 });
  await shot("first-project");
  await page.getByRole("button", { name: "Start my team" }).click();
  if (chat === "slack") {
    await page.locator("h1", { hasText: /Your team is ready|Something needs you/ }).waitFor({ timeout: 5 * 60_000 });
    await shot("team-ready");
    say(`reached: ${await page.locator("h1").first().textContent()}`);
  } else {
    /** In this app: the window opens on the conversation, the team's welcome with three ask buttons */
    await text(/I.m your team/).waitFor({ timeout: 5 * 60_000 });
    const asks = page.locator("button[data-press]");
    await asks.first().waitFor({ timeout: 60_000 });
    say(`reached the conversation: the welcome with ${await asks.count()} ask buttons: ${(await asks.allTextContents()).join(" | ")}`);
    await shot("team-says-hi");
    const first = (await asks.first().textContent())?.trim() ?? "";
    await asks.first().click();
    say(`pressed the first ask: ${first}`);
    await waitFor("the team's answer to the first ask", null, async () => visible(/Looked at|report was refused|Try again/i));
    await pause(1_500);
    await shot("first-ask-answered");
    if (await visible(/report was refused/i)) throw new Error("the team's report on the first ask was refused (see the picture)");
  }
  if (claudeHome) {
    /** the warning before the sign-in ends */
    writeFileSync(join(claudeHome, ".ends"), new Date(Date.now() + 86_400_000).toISOString());
    await waitFor("the card: the sign-in ends soon", null, async () => page.locator(".card.warn", { hasText: /sign-in ends/ }).first().isVisible().catch(() => false));
    await shot("warning-sign-in-ends");
    writeFileSync(join(claudeHome, ".ends"), new Date(Date.now() + 25 * 86_400_000).toISOString());
    await waitFor("the warning card going once the sign-in is far off", null, async () => !(await page.locator(".card.warn", { hasText: /sign-in ends/ }).first().isVisible().catch(() => false)));
    /** signed out mid-use: the card, the team held, "Sign in again" and the paste box, then the team runs again */
    rmSync(join(claudeHome, ".signed"), { force: true });
    say("signed Claude out (as when Anthropic ends the sign-in)");
    await waitFor("the card: Claude isn't signed in", null, async () => page.locator(".card.warn", { hasText: /isn't signed in/ }).first().isVisible().catch(() => false));
    await shot("signed-out-card");
    await page.getByRole("button", { name: "Sign in again" }).first().click();
    await page.locator("#signcode").waitFor({ timeout: 30_000 });
    await page.locator("#signcode").fill(pasteCode ?? "rehearsal-code");
    await shot("sign-in-again-paste");
    await page.getByRole("button", { name: "Use this code" }).click();
    await waitFor("the card going once signed in again", null, async () => !(await page.locator(".card.warn", { hasText: /isn't signed in/ }).first().isVisible().catch(() => false)));
    await shot("signed-in-again");
    const log = existsSync(logFile) ? readFileSync(logFile, "utf8") : "";
    say(`the computer's notifications: ${[...log.matchAll(/notify: (.*)/g)].map((m) => m[1]).join(" | ") || "none"}`);
  }
  say("PASSED: the whole path");
} catch (e) {
  say(`STOPPED: ${(e as Error).message.split("\n")[0]}`);
  await shot("stopped").catch(() => {});
  process.exitCode = 1;
} finally {
  if (existsSync(logFile)) say(`app log:\n${readFileSync(logFile, "utf8").trim()}`);
  await launched.close().catch(() => {});
}
