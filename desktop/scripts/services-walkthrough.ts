// Drives "Connected services" in the desktop app and takes a picture of each moment: the list (opened from
// the menu-bar menu), the paste-a-key box with a bad key and then a good one, GitHub's "gh is already signed in",
// disconnecting, and a press of "Connect <service>" on the team's card in chat opening the window at that service.
//
//   xvfb-run -a node scripts/services-walkthrough.ts --out <folder> [--app <built app>]
//   xvfb-run -a node scripts/services-walkthrough.ts --out <folder> --core real --services github,helius --keys <file>
//
// With the stand-in core it starts from a team that is already set up. With the real core (a fresh computer account,
// for the recorded run) it opens Connected services the way a press in chat does, then connects each named service
// with a refused key and then its real key, and disconnects each again. The real keys are read from --keys (NAME=value
// lines, a file only that account can read); they are typed into the box, never printed. A fresh data folder is used
// each time (inside --out). For a video, record the virtual screen around it (Playwright's own recording of an
// Electron window stops it reading the page): xvfb-run -n 99 -s "-screen 0 1280x800x24", with
// ffmpeg -f x11grab -video_size 1280x800 -i :99 running beside the script (proof/582/README.md).
import { _electron as electron, type Page } from "playwright-core";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const appDir = join(here, "..");
const arg = (name: string) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : undefined; };
const out = resolve(arg("--out") ?? "services-walkthrough-out");
const builtApp = arg("--app");
const core = arg("--core") ?? "fake";
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

rmSync(join(out, "data"), { recursive: true, force: true });
mkdirSync(join(out, "data"), { recursive: true });
const data = join(out, "data");
const state = join(data, "practice-onboarding.json");
if (core === "fake") {
  const chats = [["slack", "Slack"], ["discord", "Discord"], ["telegram", "Telegram"], ["whatsapp", "WhatsApp"], ["wechat", "WeChat"], ["app", "In this app"]]
    .map(([id, name]) => ({ id, name, state: id === "app" ? "connected" : id === "whatsapp" || id === "wechat" ? "soon" : "ready", ...(id === "app" ? { where: "this window" } : {}) }));
  writeFileSync(state, JSON.stringify({
    claude: { state: "connected", engine: "claude", name: "Pat", plan: "Claude Max" }, slack: { state: "skipped" }, github: { state: "signed-out" },
    project: { state: "set", folder: join(data, "shop"), oneLine: "Running shoes, sold online" }, team: { state: "running" }, problems: [], chats,
    defaults: { zoneWords: "Pacific time (PST)", dailySummary: "8 AM" },
  }));
}

const launched = await electron.launch({
  ...(builtApp ? { executablePath: builtApp, args: ["--no-sandbox"] } : { executablePath: join(appDir, "node_modules", ".bin", "electron"), args: ["--no-sandbox", join(appDir, "main.ts")] }),
  env: { ...(process.env as Record<string, string>), SUPERPOWER_CORE: core, SUPERPOWER_NO_BROWSER: "1", SUPERPOWER_APP_DATA: join(data, "app"), SUPERPOWER_TEST_HOOKS: "1", SUPERPOWER_FAKE_STATE: state, SUPERPOWER_FAKE_SPEED: "0.3", APPIMAGE_EXTRACT_AND_RUN: "1" },
  timeout: 60_000,
});
const page: Page = await launched.firstWindow();
await page.setViewportSize({ width: 1040, height: 716 });
page.on("pageerror", (e) => console.log(`window error: ${e.message}`));
let failed = 0;
const say = (s: string) => console.log(s);
const ok = (name: string, good: boolean, detail = "") => { if (!good) failed += 1; say(`${good ? "ok  " : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`); };
const shot = async (name: string) => { await pause(500); await page.screenshot({ path: join(out, `${name}.png`) }); say(`picture ${name}.png`); };
const text = (t: string) => page.getByText(t, { exact: false }).first();
const tray = () => launched.evaluate(() => (globalThis as unknown as { superpowerTray?: { labels: string[] } }).superpowerTray?.labels ?? []);
const press = (label: string) => launched.evaluate((_e, l) => (globalThis as unknown as { superpowerTray: { press: (x: string) => void } }).superpowerTray.press(l), label);

if (core === "real") await real();

await text("Your team").waitFor({ timeout: 60_000 });
for (let i = 0; i < 40 && !(await tray()).includes("Connected services…"); i++) await pause(250);
const labels = await tray();
ok("the menu-bar menu has \"Connected services…\"", labels.includes("Connected services…"), labels.join(" | "));
await press("Connected services…");
await text("What your team can use").waitFor({ timeout: 30_000 });
await page.locator(".svc").first().waitFor({ timeout: 60_000 });
await shot("01-connected-services");

// a service with no sign-in page: the paste-a-key box
const first = core === "fake" ? "DigitalOcean" : arg("--key-service") ?? "DigitalOcean";
await page.locator(".svc", { hasText: first }).getByRole("button", { name: /Connect|Fix|Reconnect/ }).click();
await text(`Make a key on ${first}'s page`).waitFor();
await shot("02-paste-a-key");
const box = page.locator("input[data-key]").first();
await box.fill(process.env.SERVICES_BAD_KEY ?? "bad-key-made-up");
await page.getByRole("button", { name: "Test and keep" }).click();
await page.locator(".note b").filter({ hasText: /not kept/i }).first().waitFor({ timeout: 30_000 });
const html = await page.content();
ok("a bad key is not kept, and the window says why", /not kept/i.test(html));
ok("the typed key never comes back in the window's text", !(await page.locator("body").innerText()).includes(process.env.SERVICES_BAD_KEY ?? "bad-key-made-up"));
await shot("03-bad-key-refused");
if (core === "fake" || process.env.SERVICES_GOOD_KEY) {
  await box.fill(process.env.SERVICES_GOOD_KEY ?? "dop_v1_made_up_good_key");
  await page.getByRole("button", { name: "Test and keep" }).click();
  await text("Your team can use").waitFor({ timeout: 30_000 });
  await shot("04-good-key-kept");
  await page.getByRole("button", { name: "Done" }).click();
}

// GitHub: a key gh already holds
const gh = page.locator(".svc", { hasText: "GitHub" });
if (await gh.getByRole("button", { name: /Connect|Fix/ }).count()) {
  await gh.getByRole("button", { name: /Connect|Fix/ }).click();
  await text("Make a key on GitHub's page").waitFor();
  await shot("05-github-offer");
  if (await page.getByRole("button", { name: "Use it" }).count()) {
    await page.getByRole("button", { name: "Use it" }).click();
    await text("Your team can use GitHub now").waitFor({ timeout: 30_000 });
    await shot("06-github-kept");
    await page.getByRole("button", { name: "Done" }).click();
  } else await page.getByRole("button", { name: "Cancel" }).click();
}
await text("What your team can use").waitFor();
await shot("07-list-after-connect");

// disconnect
const target = page.locator(".svc", { hasText: core === "fake" ? "DigitalOcean" : first });
if (await target.getByRole("button", { name: "Disconnect" }).count()) {
  await target.getByRole("button", { name: "Disconnect" }).click();
  await target.scrollIntoViewIfNeeded();
  await shot("08-disconnect-asks");
  await target.getByRole("button", { name: "Disconnect" }).click();
  await text("disconnected").waitFor({ timeout: 30_000 });
  await shot("09-disconnected");
}

// a press of "Connect Cloudflare" on the team's card in chat: the window opens at Cloudflare
if (core === "fake") {
  await launched.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]?.hide(); });
  await launched.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w?.webContents.send("app:show", "services:cloudflare"); w?.show(); });
  await text("Make a key on Cloudflare's page").waitFor({ timeout: 30_000 });
  await shot("10-opened-from-chat");
}

await finish();

async function finish(): Promise<never> {
  await launched.close();
  say(failed ? `${failed} failed` : "all passed");
  process.exit(failed ? 1 : 0);
}

/** The real core in a fresh account: connect and disconnect each named service with its real key. */
async function real(): Promise<never> {
  const ids = (arg("--services") ?? "github").split(",");
  const keys = Object.fromEntries(readFileSync(arg("--keys") ?? "", "utf8").split("\n").map((l) => /^([A-Z_]+)=(.*)$/.exec(l.trim())).filter((m): m is RegExpExecArray => !!m).map((m) => [m[1]!, m[2]!]));
  try { await text("Welcome to Superpower").waitFor({ timeout: 60_000 }); }
  catch (e) { await shot("stuck"); say(`stuck on: ${(await page.locator("body").innerText().catch(() => "")).slice(0, 300)}`); throw e; }
  await shot("r00-fresh-start");
  await launched.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]?.webContents.send("app:show", "services"); });
  await text("What your team can use").waitFor({ timeout: 30_000 });
  await page.locator(".svc").first().waitFor({ timeout: 90_000 });
  await shot("r01-connected-services");
  let n = 2;
  for (const id of ids) {
    const row = page.locator(`.svc[data-row="${id}"]`);
    const title = (await row.locator(".t").first().innerText()).trim();
    ok(`${title}: not connected in a fresh account`, /Not connected/.test(await row.innerText()));
    await row.getByRole("button", { name: /Connect|Fix/ }).click();
    await text(`Make a key on ${title}'s page`).waitFor();
    const boxes = page.locator("input[data-key]");
    const names = await boxes.evaluateAll((els) => els.map((e) => (e as unknown as { dataset: { key: string } }).dataset.key));
    for (let i = 0; i < names.length; i++) await boxes.nth(i).fill("refused-on-purpose-0000");
    await page.getByRole("button", { name: "Test and keep" }).click();
    await page.locator(".note b").filter({ hasText: /not kept/i }).first().waitFor({ timeout: 60_000 });
    ok(`${title}: a made-up key is refused by ${title} itself and not kept`, true);
    await shot(`r${String(n++).padStart(2, "0")}-${id}-refused`);
    for (let i = 0; i < names.length; i++) await boxes.nth(i).fill(keys[names[i]!] ?? "");
    await page.getByRole("button", { name: "Test and keep" }).click();
    await text(`Your team can use ${title} now`).waitFor({ timeout: 60_000 });
    ok(`${title}: the real key is tested by ${title} and kept`, true);
    ok(`${title}: the key is never shown back in the window`, !(await Promise.all(Object.values(keys).map(async (v) => (await page.locator("body").innerText()).includes(v)))).some(Boolean));
    await shot(`r${String(n++).padStart(2, "0")}-${id}-kept`);
    await page.getByRole("button", { name: "Done" }).click();
    await text("What your team can use").waitFor();
  }
  await page.locator(".svc").first().waitFor();
  await shot(`r${String(n++).padStart(2, "0")}-all-connected`);
  for (const id of ids) {
    const row = page.locator(`.svc[data-row="${id}"]`);
    const title = (await row.locator(".t").first().innerText()).trim();
    await row.getByRole("button", { name: "Disconnect" }).click();
    await row.scrollIntoViewIfNeeded();
    await shot(`r${String(n++).padStart(2, "0")}-${id}-disconnect-asks`);
    await row.getByRole("button", { name: "Disconnect" }).click();
    await text(`${title} disconnected`).waitFor({ timeout: 30_000 });
    ok(`${title}: disconnected, and the row says so`, /Not connected/.test(await page.locator(`.svc[data-row="${id}"]`).innerText()));
    await shot(`r${String(n++).padStart(2, "0")}-${id}-disconnected`);
  }
  return finish();
}
