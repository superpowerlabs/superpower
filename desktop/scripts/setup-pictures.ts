// The 2-step set-up on the BUILT app with the REAL onboarding core, as a brand-new person meets it, one picture
// per screen. What needs another company is stood in, the same way proof/checks/onboard.ts does it, so nothing live is
// touched: Claude Code is a stand-in installed by a stand-in installer (its sign-in takes a pasted code), and Slack's
// Allow is a stand-in Slack behind the real relay program running on this machine.
//
//   xvfb-run -a node scripts/setup-pictures.ts --app dist/linux-unpacked/superpower --out <folder> --folder <project folder>
//
// Screens: welcome · Connect your AI · approving on Anthropic's page · connected (real account, Disconnect) · a sign-in
// found but not yet approved ("Use this account?") · Ready to start (defaults) · + Slack waiting · Slack added (its real
// workspace name) · Ready with names and a folder changed · Max's first message. Back is pressed once on each step.
import { _electron as electron, type Page } from "playwright-core";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { listChannels, standInSlack } from "../../proof/checks/slack-stand-in.ts";
import { countedFetch } from "../../common/counted.ts";

const web = (url: string, init?: RequestInit) => countedFetch("setup-pictures", url, init);

const arg = (n: string) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : undefined; };
const app = resolve(arg("--app") ?? "dist/linux-unpacked/superpower");
const out = resolve(arg("--out") ?? "setup-pictures-out");
const folder = resolve(arg("--folder") ?? join(out, "shoe-shop"));
mkdirSync(out, { recursive: true });
mkdirSync(folder, { recursive: true });
writeFileSync(join(folder, "index.html"), "<h1>Running shoes</h1>\n");
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (name: string, ok: boolean, said = "") => { console.log(`${ok ? "ok  " : "FAIL"}  ${name}${ok || !said ? "" : `: ${said}`}`); if (!ok) failed += 1; };

// ── a brand-new person's home, and the stand-ins ──
const dir = mkdtempSync(join(tmpdir(), "superpower-setup-pictures-"));
const home = join(dir, "home");
mkdirSync(home, { recursive: true });
const slack = await standInSlack();
const relayDir = join(dir, "relay");
mkdirSync(relayDir);
const relayKeys = join(relayDir, "relay.env");
writeFileSync(relayKeys, `SLACK_CLIENT_ID=1234.5678\nSLACK_CLIENT_SECRET=${randomBytes(16).toString("hex")}\nSLACK_SIGNING_SECRET=${randomBytes(16).toString("hex")}\nRELAY_KEY=${randomBytes(32).toString("base64")}\n`, { mode: 0o600 });
const relayPort = await new Promise<number>((r) => { const x = createNetServer(); x.listen(0, "127.0.0.1", () => { const q = (x.address() as { port: number }).port; x.close(() => r(q)); }); });
const relayBase = `http://127.0.0.1:${relayPort}`;
const root = join(import.meta.dirname, "..", "..");
const relay = spawn(process.execPath, [join(root, "bin", "relay.ts")], { env: { ...process.env, RELAY_PUBLIC_URL: relayBase, RELAY_PORT: String(relayPort), RELAY_DATA: join(relayDir, "relay.db"), RELAY_KEYS: relayKeys, RELAY_SLACK_API: slack.api, RELAY_SLACK_AUTHORIZE: `http://127.0.0.1:${slack.port}/oauth/v2/authorize` }, stdio: ["ignore", "pipe", "pipe"] });
await new Promise<void>((r) => { let said = ""; const hear = (c: Buffer) => { said += c.toString(); if (/relay ready on/.test(said)) r(); }; relay.stdout!.on("data", hear); relay.stderr!.on("data", hear); relay.on("exit", () => r()); });
listChannels([{ id: "C" + "0STANDTEAM", name: "team-superpower" }, { id: "C" + "0STANDGEN", name: "general" }]);
const installer = join(dir, "stand-in-install.sh");
const claudeBody = `#!${process.execPath}
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
const a = process.argv.slice(2);
const home = process.env.CLAUDE_CONFIG_DIR ?? "";
if (a[0] === "auth" && a[1] === "status") { process.stdout.write(JSON.stringify(existsSync(home + "/.stand-in-signed") ? { loggedIn: true, email: "alex.rivera@example.com", subscriptionType: "max" } : { loggedIn: false })); process.exit(0); }
if (a[0] === "auth" && a[1] === "logout") { try { (await import("node:fs")).rmSync(home + "/.stand-in-signed"); } catch {} process.exit(0); }
if (a[0] === "auth" && a[1] === "login") {
  mkdirSync(home, { recursive: true });
  process.stdout.write("Opening browser to sign in…\\nIf the browser didn't open, visit:\\nhttps://claude.ai/oauth/authorize?stand-in-link\\nPaste code here if prompted > ");
  process.stdin.on("data", () => { writeFileSync(home + "/.stand-in-signed", "yes"); });
  setInterval(() => {}, 1000);
} else {
  const say = (m) => process.stdout.write(JSON.stringify({ session_id: "s1", ...m }) + "\\n");
  say({ type: "system", subtype: "init" });
  say({ type: "result", is_error: false, result: "ok" });
}
`;
writeFileSync(installer, `#!/bin/bash\nset -e\nmkdir -p "$HOME/.local/bin"\ncat > "$HOME/.local/bin/claude" <<'STANDIN'\n${claudeBody}STANDIN\nchmod +x "$HOME/.local/bin/claude"\necho "Installation complete"\n`);
chmodSync(installer, 0o755);

const launched = await electron.launch({
  executablePath: app, args: ["--no-sandbox"], timeout: 120_000,
  env: {
    HOME: home, PATH: "/usr/bin:/bin", DISPLAY: process.env.DISPLAY ?? "", XAUTHORITY: process.env.XAUTHORITY ?? "",
    SUPERPOWER_NO_BROWSER: "1", SUPERPOWER_TEST_HOOKS: "1", SUPERPOWER_TEST_FOLDER: folder, SUPERPOWER_APP_DATA: join(dir, "app"),
    SUPERPOWER_CLAUDE_INSTALLER: installer, SUPERPOWER_RELAY: relayBase, SUPERPOWER_API_SLACK: slack.api, SUPERPOWER_SIGNIN_POLL_MS: "300",
  },
});
const page: Page = await launched.firstWindow();
await page.setViewportSize({ width: 1040, height: 716 });
const text = async () => (await page.evaluate("document.body.innerText")) as string;
const shot = async (name: string) => { await pause(400); await page.screenshot({ path: join(out, `${name}.png`) }); console.log(`picture ${name}.png`); };
const press = async (label: string) => { await page.getByRole("button", { name: label, exact: false }).first().click(); await pause(300); };
const until = async (what: string, ms = 60_000) => { const end = Date.now() + ms; while (Date.now() < end) { if ((await text()).includes(what)) return true; await pause(300); } return false; };
const obFile = join(home, ".superpower", "onboarding.json");

try {
  // welcome
  check("welcome: says nothing connects until you press", await until("Nothing connects until you press"));
  check("welcome: the version is in the corner", (await text()).includes("Superpower 0.1.3"));
  await shot("01-welcome");
  await press("Get started");

  // step 1: connect, with Back
  check("step 1: Connect your AI, NEEDED, says what will happen", await until("When you press Connect Claude") && (await text()).includes("NEEDED"));
  await shot("02-connect-your-ai");
  await press("Back");
  check("step 1: Back goes to the welcome", await until("Get started", 5_000));
  await press("Get started");
  await until("Connect Claude");
  check("step 1: nothing is connected before the press", !(await text()).includes("is connected"));
  await press("Connect Claude");
  check("step 1: waiting on Anthropic's page, with the paste box", await until("Approve it on Anthropic's page", 120_000) && await until("show a code instead", 60_000));
  await shot("03-approve-on-anthropics-page");
  await page.locator("#signcode").fill("stand-in-code");
  await press("Use this code");
  check("step 1: connected shows the REAL account the sign-in reported, with Disconnect", await until("alex.rivera@example.com", 60_000) && (await text()).includes("Disconnect") && (await text()).includes("Claude Max"));
  await shot("04-claude-connected");

  // a sign-in found on the computer but never approved: offered, not taken
  const ob = JSON.parse(readFileSync(obFile, "utf8"));
  delete ob.claudeOk;
  writeFileSync(obFile, JSON.stringify(ob));
  await press("Back"); await press("Get started");
  check("step 1: a sign-in found without the person's yes is OFFERED: \"Use this Claude account?\"", await until("Use this Claude account?", 30_000));
  await shot("05-use-this-account");
  await press("Use this account");
  check("step 1: \"Use this account\" approves it", await until("Claude is connected", 30_000));
  await press("Continue");

  // step 2: ready, all optional
  check("step 2: Ready to start, ALL OPTIONAL, filled in: name from the account, manager Max, this app, no project yet", await until("Ready to start") && (await text()).includes("ALL OPTIONAL") && (await page.locator("#you").inputValue()) === "Alex" && (await page.locator("#manager").inputValue()) === "Max" && (await text()).includes("None yet"));
  await shot("06-ready-defaults");
  await press("Back");
  check("step 2: Back goes to step 1", await until("Claude is connected", 5_000));
  await press("Continue");
  await until("Ready to start");

  // + Slack: Slack's own Allow page, then the workspace's real name
  await press("+ Slack");
  check("step 2: + Slack waits for Allow on Slack's own page", await until("Waiting for Slack", 30_000) && (await text()).includes("Allow on Slack's own page"));
  await shot("07-slack-waiting-for-allow");
  const log = readFileSync(join(dir, "app", "superpower-app.log"), "utf8");
  const url = [...log.matchAll(/open (http\S+)/g)].map((m) => m[1]).filter((u) => u!.startsWith(relayBase)).at(-1) ?? "";
  check("step 2: the link opened is the relay's, which sends the person to Slack's own Allow page", url.startsWith(`${relayBase}/`), log.split("\n").slice(-5).join(" | "));
  const go = await web(url, { redirect: "manual" });
  const state = new URL(go.headers.get("location") || "http://x/").searchParams.get("state") ?? "";
  check("step 2: the relay sends the person on to Slack's authorize page", /\/oauth\/v2\/authorize/.test(go.headers.get("location") ?? ""), go.headers.get("location") ?? "");
  const team = "T" + "0ACMESTUDIO";
  await web(`${relayBase}/slack/install?code=code-${team}&state=${encodeURIComponent(state)}`);
  check("step 2: after Allow, Slack shows with the workspace's real name", await until(`Workspace ${team}`, 30_000));

  // the names and a folder changed in place
  await page.locator("#you").fill("Alex R");
  await page.locator("#manager").fill("Robin");
  await press("+ Pick a folder");
  await page.locator("#oneLine").fill("Running shoes, sold online");
  await shot("08-ready-changed");
  await press("Start my team");
  check("start: the team starts and Robin (the manager's name) says hello in Slack", await until("Your team is ready", 120_000) || await until("your manager", 5_000));
  await pause(5_000);
  const posts = slack.calls.filter((c) => c.method === "chat.postMessage").map((c) => String(c.params.text ?? ""));
  check("start: the first message is from the manager, by the names given", posts.some((t) => t.startsWith("Hi Alex R, I'm Robin, your manager")), posts.slice(-2).join(" | "));
  await shot("09-team-ready");
} finally {
  // the team this run started is shut down, then the app: nothing is left running
  const bundled = join(app, "..", "resources", "superpower", "bin", "superpower.ts");
  spawnSync(app, [bundled, "shutdown"], { env: { HOME: home, PATH: "/usr/bin:/bin", ELECTRON_RUN_AS_NODE: "1" }, stdio: "ignore", timeout: 60_000 });
  const proc = launched.process();
  await Promise.race([launched.close().catch(() => {}), pause(10_000)]);
  try { proc.kill("SIGKILL"); } catch { /* gone */ }
  relay.kill("SIGTERM");
  await slack.close();
  rmSync(dir, { recursive: true, force: true });
}
console.log(failed ? `${failed} line(s) failed` : "all lines passed");
process.exit(failed ? 1 : 0);
