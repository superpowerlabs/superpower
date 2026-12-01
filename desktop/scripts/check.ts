// The desktop app people download never runs the stand-in set-up (desktop/fake-core.ts), and says so plainly
// when the real one can't start. The owner's Mac showed "Pat's Claude Max plan … Connected" from a practice build:
// stand-in names and a "Connected" nobody approved. This checks, with plain Node (no Electron, no window):
//   CHOICE   which core runs: a downloaded app runs the real one or says it can't start; never the stand-in
//   SHIPPED  the stand-in is not in the files the app is built from
//   FAILED   a core that keeps stopping makes the window say "couldn't start", with the reason
//   VERSION  a newer copy is told apart from an older one (the newest copy takes over)
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { coreChoice, startCore } from "../core-link.ts";
import { olderThan } from "../only-copy.ts";

const root = process.env.SUPERPOWER_ROOT ?? join(import.meta.dirname, "..", "..");
let failed = 0;
const check = (name: string, ok: boolean, said = "") => { console.log(`${ok ? "ok  " : "FAIL"}  desktop ${name}${ok || !said ? "" : `: ${said}`}`); if (!ok) failed += 1; };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// CHOICE
const missing = { failed: "Superpower's setup files are missing from this copy of the app" };
check("CHOICE: a downloaded app runs the real core", coreChoice({ packaged: true, realReady: true }) === "real");
check("CHOICE: a downloaded app ignores SUPERPOWER_CORE=fake", coreChoice({ packaged: true, choice: "fake", realReady: true }) === "real", String(JSON.stringify(coreChoice({ packaged: true, choice: "fake", realReady: true }))));
check("CHOICE: a downloaded app without the real core says it can't start (never the stand-in)", same(coreChoice({ packaged: true, realReady: false }), missing), JSON.stringify(coreChoice({ packaged: true, realReady: false })));
check("CHOICE: a downloaded app told fake, without the real core, still says it can't start", same(coreChoice({ packaged: true, choice: "fake", realReady: false }), missing), JSON.stringify(coreChoice({ packaged: true, choice: "fake", realReady: false })));
check("CHOICE: from this folder, SUPERPOWER_CORE=fake runs the stand-in (tests)", coreChoice({ packaged: false, choice: "fake", realReady: true }) === "fake");
check("CHOICE: from this folder, the real core runs when it is there", coreChoice({ packaged: false, realReady: true }) === "real");

// SHIPPED
const pkg = JSON.parse(readFileSync(join(root, "desktop", "package.json"), "utf8")) as { build: { files: string[] } };
const shipped = pkg.build.files.filter((f) => /fake|stand-?in|practice/i.test(f));
check("SHIPPED: the stand-in is not in the app's files", shipped.length === 0, `listed: ${shipped.join(", ")}`);
check("SHIPPED: the files are listed one by one (no wildcard that would take the stand-in in)", !pkg.build.files.some((f) => /^\*|^\.\/?\*|^\*\*\/\*\.ts$/.test(f)), pkg.build.files.join(", "));

// FAILED: a core that stops at once, as a downloaded app would run it
const said: string[] = [];
const fails: string[] = [];
const link = startCore({
  root: join(root, "proof", "checks"), appDir: join(root, "desktop"), runtime: process.execPath, packaged: true,
  env: { ...process.env, SUPERPOWER_CORE: "fake" },
  onStatus: () => {}, log: (l) => said.push(l), onFailed: (r) => fails.push(r),
});
check("FAILED: a downloaded app with no real core does not start the stand-in", !link.practice && !said.some((l) => l.includes("stand-in")), said.join(" | "));
check("FAILED: and the window is told why", fails.length === 1 && fails[0]!.includes("missing"), JSON.stringify(fails));
link.stop();

// FAILED: a real core that stops right after starting, every time: after its restarts the window is told why
const broken = mkdtempSync(join(tmpdir(), "superpower-desktop-check-"));
mkdirSync(join(broken, "bin"));
writeFileSync(join(broken, "bin", "superpower.ts"), `// "onboard"\nconsole.error("Cannot find module ./onboard.ts");\nprocess.exit(1);\n`);
const crashes: string[] = [];
const said2: string[] = [];
const link2 = startCore({ root: broken, appDir: join(root, "desktop"), runtime: process.execPath, packaged: true, env: process.env, onStatus: () => {}, log: (l) => said2.push(l), onFailed: (r) => crashes.push(r) });
for (let i = 0; i < 100 && !crashes.length; i++) await new Promise((r) => setTimeout(r, 100));
check("FAILED: a core that keeps stopping is reported once, with what it said", crashes.length === 1 && crashes[0]!.includes("Cannot find module") && crashes[0]!.includes("4 times"), JSON.stringify(crashes));
check("FAILED: it never falls back to the stand-in", !said2.some((l) => l.includes("stand-in")), said2.filter((l) => l.includes("stand-in")).join(" | "));
link2.stop();
rmSync(broken, { recursive: true, force: true });

// BACK: every set-up screen has Back, and Ready to start is reached only through step 1
const ui = readFileSync(join(root, "desktop", "ui", "app.js"), "utf8");
const body = (fn: string) => { const i = ui.indexOf(`function ${fn}() {`); return i < 0 ? "" : ui.slice(i, ui.indexOf("\n}\n", i)); };
check("BACK: Connect your AI has Back on every state (connect, use this account, waiting, connected)", (body("claude").match(/<button class="back" data-go="welcome">/g) ?? []).length === 4, String((body("claude").match(/<button class="back"/g) ?? []).length));
check("BACK: Ready to start has Back", body("ready").includes('<button class="back" data-go="claude">'));
check("BACK: a done step in the side list can be changed (until the team has started)", ui.includes('<span class="chg">Change</span>'));

// VERSION
check("VERSION: 0.1.2 is older than 0.1.3", olderThan("0.1.2", "0.1.3"));
check("VERSION: 0.1.10 is newer than 0.1.9", olderThan("0.1.9", "0.1.10") && !olderThan("0.1.10", "0.1.9"));
check("VERSION: the same version is not older", !olderThan("0.1.3", "0.1.3"));

console.log(failed ? `${failed} desktop check(s) failed` : "all desktop checks passed");
process.exit(failed ? 1 : 0);
