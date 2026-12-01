// Auto-update, wired up but off. Updates need a signed app (Apple's $99 a year program on the Mac), and we
// have no signing yet. To turn it on: sign the builds, set UPDATES_ON to true, and publish the builds and their
// latest*.yml files to the address under "publish" in package.json.
import { app } from "electron";

export const UPDATES_ON = false;

export async function wireUpdates(log: (line: string) => void): Promise<void> {
  if (!UPDATES_ON || !app.isPackaged) { log("updates: off until the app is signed"); return; }
  const { autoUpdater } = (await import("electron-updater")).default;
  autoUpdater.logger = { info: log, warn: log, error: log, debug: () => {} } as never;
  autoUpdater.checkForUpdatesAndNotify().catch((e: unknown) => log(`updates: ${e}`));
  setInterval(() => { autoUpdater.checkForUpdatesAndNotify().catch((e: unknown) => log(`updates: ${e}`)); }, 6 * 3_600_000);
}
