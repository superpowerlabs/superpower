// Proof on the BUILT app (what people download), not this folder:
//   A. the real set-up files removed: the window says "Superpower couldn't start its setup", never the practice run
//   B. an older copy (0.1.2 with the one-copy rule) running, then this one opened: the older one quits, this one
//      opens and says it replaced it
//   C. this one running, then the older one opened: the older one quits by itself, this one stays
//
//   xvfb-run -a node scripts/trust-proof.ts --app dist/linux-unpacked --out <folder>
import { _electron as electron } from "playwright-core";
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const arg = (n: string) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : undefined; };
const app = resolve(arg("--app") ?? "dist/linux-unpacked");
const out = resolve(arg("--out") ?? "trust-proof-out");
const work = join(out, "work");
rmSync(work, { recursive: true, force: true });
mkdirSync(work, { recursive: true });
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (name: string, ok: boolean, said = "") => { console.log(`${ok ? "ok  " : "FAIL"}  ${name}${ok || !said ? "" : `: ${said}`}`); if (!ok) failed += 1; };
const env = (data: string) => ({ ...(process.env as Record<string, string>), SUPERPOWER_APP_DATA: data, SUPERPOWER_NO_BROWSER: "1", SUPERPOWER_CORE: "fake" });
const copyAs = (name: string, version?: string) => {
  const to = join(work, name);
  cpSync(app, to, { recursive: true, verbatimSymlinks: true });
  if (version) { const f = join(to, "resources", "app", "package.json"); const p = JSON.parse(readFileSync(f, "utf8")); p.version = version; writeFileSync(f, JSON.stringify(p, null, 2)); }
  return join(to, "superpower");
};
const version = JSON.parse(readFileSync(join(app, "resources", "app", "package.json"), "utf8")).version as string;

// A. set-up files missing (and told to use the stand-in): the error card
{
  const exe = copyAs("broken");
  rmSync(join(work, "broken", "resources", "superpower", "bin", "superpower.ts"));
  check("A: the built app carries no stand-in file", !existsSync(join(work, "broken", "resources", "app", "fake-core.ts")));
  const a = await electron.launch({ executablePath: exe, args: ["--no-sandbox"], env: env(join(work, "data-a")), timeout: 60_000 });
  const w = await a.firstWindow();
  await w.waitForSelector(".errcard", { timeout: 30_000 }).catch(() => null);
  await pause(500);
  const text = (await w.evaluate("document.body.innerText")) as string;
  await w.screenshot({ path: join(out, "A-setup-could-not-start.png") });
  check("A: the window says Superpower couldn't start its setup", text.includes("Superpower couldn't start its setup"), text.slice(0, 200));
  check("A: it says why and where the log is", text.includes("missing") && text.includes("superpower-app.log"), text.slice(0, 300));
  check("A: no practice run, no stand-in names, nothing Connected", !/Practice run|Pat's|Connected/.test(text), text.slice(0, 300));
  check("A: the version is in the corner", text.includes(`Superpower ${version}`));
  await a.close();
}

// B. an older copy running, then this one: the older one quits, this one says it replaced it
{
  const data = join(work, "data-b");
  const oldExe = copyAs("old", "0.1.2"), newExe = copyAs("new");
  const old = await electron.launch({ executablePath: oldExe, args: ["--no-sandbox"], env: env(data), timeout: 60_000 });
  await old.firstWindow();
  await pause(1500);
  const oldProc = old.process();
  let oldGone = false;
  oldProc.on("exit", () => { oldGone = true; });
  const fresh = await electron.launch({ executablePath: newExe, args: ["--no-sandbox"], env: env(data), timeout: 60_000 });
  const w = await fresh.firstWindow();
  await w.waitForSelector(".ver", { timeout: 30_000 }).catch(() => null);
  for (let i = 0; i < 30 && !oldGone; i++) await pause(200);
  await pause(800);
  const corner = (await w.evaluate("document.querySelector('.ver')?.textContent ?? ''")) as string;
  await w.screenshot({ path: join(out, "B-newer-copy-took-over.png") });
  check("B: the older copy quit when the newer one opened", oldGone);
  check("B: the newer copy says it replaced the older one", corner.includes(`Superpower ${version}`) && corner.includes("replaced the older 0.1.2"), corner);

  // C. this one running, then the older one opened: the older one quits by itself, this one stays
  const t0 = Date.now();
  const again = spawn(oldExe, ["--no-sandbox"], { env: env(data), stdio: "ignore" });
  const code = await new Promise<number | null>((r) => again.on("exit", (c) => r(c)));
  const stillHere = !fresh.process().killed && fresh.process().exitCode === null;
  check(`C: an older copy opened later quits by itself (in ${((Date.now() - t0) / 1000).toFixed(1)} s)`, code === 0 && Date.now() - t0 < 15_000, `exit ${code}`);
  check("C: and the newer copy keeps running", stillHere);
  const log = readFileSync(join(data, "superpower-app.log"), "utf8");
  check("C: the log says why", log.includes("is already running: showing its window") || log.includes("took over"), log.split("\n").slice(-6).join(" | "));
  await fresh.close();
  await old.close().catch(() => {});
}

rmSync(work, { recursive: true, force: true });
console.log(failed ? `${failed} proof line(s) failed` : "all proof lines passed");
process.exit(failed ? 1 : 0);
