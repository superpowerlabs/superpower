// One Superpower at a time, and the newest wins. The owner downloaded a new build while an old practice build
// was still running, and opening the new one only brought the old window forward, so he tested the old one.
//
// Each copy holds the app's one-copy lock and writes its version to running.json in the data folder. A second copy
// that can't get the lock reads that file:
//   - the running one is the same version or newer: it shows its own window; this one quits;
//   - the running one is older and knows this rule (0.1.3 on): it quits when it hears of a newer copy, so this one
//     waits for the lock and takes over ("replaced");
//   - the running one is older and doesn't know the rule (0.1.2 and before write no file): this one can't stop it, so
//     it says plainly which one is running and how to quit it, then quits.
import type { App } from "electron";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** True when version a is older than version b ("0.1.2" < "0.1.3"). */
export function olderThan(a: string, b: string): boolean {
  const pa = a.split(/[.-]/).map((x) => Number.parseInt(x, 10) || 0), pb = b.split(/[.-]/).map((x) => Number.parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const d = (pa[i] ?? 0) - (pb[i] ?? 0); if (d) return d < 0; }
  return false;
}

export type OnlyCopy = { kind: "mine" } | { kind: "replaced"; older: string } | { kind: "quit" };

export async function takeOnlyCopy(app: App, log: (line: string) => void, pause: (ms: number) => Promise<unknown>): Promise<OnlyCopy> {
  const mine = app.getVersion();
  const file = join(app.getPath("userData"), "running.json");
  const mark = () => { try { writeFileSync(file, JSON.stringify({ version: mine, pid: process.pid })); } catch { /* only a help */ } };
  if (app.requestSingleInstanceLock({ version: mine })) { mark(); return { kind: "mine" }; }
  let running: { version?: string } = {};
  try { running = JSON.parse(readFileSync(file, "utf8")) as { version?: string }; } catch { /* an old copy writes no file */ }
  if (running.version && !olderThan(running.version, mine)) { log(`Superpower ${running.version} is already running: showing its window`); return { kind: "quit" }; }
  if (running.version) {
    // It heard of this newer copy (second-instance) and is quitting: wait for the lock, up to 15 seconds.
    for (let i = 0; i < 50; i++) {
      await pause(300);
      if (app.requestSingleInstanceLock({ version: mine })) { mark(); log(`took over from Superpower ${running.version}`); return { kind: "replaced", older: running.version }; }
    }
  }
  const which = running.version ? `Superpower ${running.version}` : "An older Superpower";
  log(`${which} is still running and didn't quit: telling the person`);
  await app.whenReady();
  // loaded here, so the checks can read olderThan with plain Node (no Electron)
  const { dialog } = await import("electron");
  await dialog.showMessageBox({
    type: "info", buttons: ["OK"], title: "Superpower",
    message: `${which} is still running`,
    detail: `This is Superpower ${mine}. To use it, quit the older one first: click Superpower's icon in the ${process.platform === "darwin" ? "menu bar" : "system tray"} and choose "Quit Superpower", then open this one again.`,
  });
  return { kind: "quit" };
}
