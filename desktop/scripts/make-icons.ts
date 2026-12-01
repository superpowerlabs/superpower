// Draws the app and tray icons from the brand's "S" (the mockup's logo) into assets/. Run once, results are kept:
//   xvfb-run -a npx electron --no-sandbox scripts/make-icons.ts
import { app, BrowserWindow } from "electron";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const out = join(dirname(fileURLToPath(import.meta.url)), "..", "assets");
// Drawn at 512 and shrunk, so small icons stay sharp. The Mac menu-bar one is black on clear (a "template" image).
const BIG = 512;
const logo = (mono: boolean) => mono
  ? `<html><body style="margin:0;background:transparent"><div style="width:${BIG}px;height:${BIG}px;box-sizing:border-box;border:44px solid #000;border-radius:140px;display:flex;align-items:center;justify-content:center;font:900 330px Helvetica,Arial,sans-serif;color:#000">S</div></body></html>`
  : `<html><body style="margin:0;background:transparent"><div style="width:${BIG}px;height:${BIG}px;border-radius:143px;background:linear-gradient(135deg,#6d4aff,#b04aff);display:flex;align-items:center;justify-content:center;font:800 287px -apple-system,Helvetica,Arial,sans-serif;color:#fff">S</div></body></html>`;

let w: BrowserWindow;
async function shot(px: number, mono: boolean, file: string) {
  await w.loadURL(`data:text/html,${encodeURIComponent(logo(mono))}`);
  await new Promise((r) => setTimeout(r, 300));
  const img = await w.webContents.capturePage({ x: 0, y: 0, width: BIG, height: BIG });
  writeFileSync(join(out, file), img.resize({ width: px, height: px, quality: "best" }).toPNG());
}

app.whenReady().then(async () => {
  w = new BrowserWindow({ width: BIG, height: BIG, show: false, transparent: true, frame: false, webPreferences: { offscreen: true } });
  await shot(512, false, "icon.png");
  await shot(32, false, "tray.png");
  await shot(16, true, "trayTemplate.png");
  await shot(32, true, "trayTemplate@2x.png");
  app.quit();
});
