// Superpower's desktop app: one window with the 3 set-up screens, a menu-bar icon (a tray icon on Linux),
// and Superpower itself bundled inside. The window talks only to the onboarding core (core-link.ts); this file opens
// windows, links and folder pickers for it, and keeps Superpower running from the menu bar once set-up is done.
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, Notification, shell, Tray } from "electron";
import QRCode from "qrcode";
import { appendFileSync, chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
// Only types from Superpower's core: once packaged, Superpower sits in the app's resources, not beside this folder.
import type { AppChatLine, OnboardingCall, OnboardingStatus } from "../core/contracts/onboarding.ts";
import { startCore, type CoreLink } from "./core-link.ts";
import { wireUpdates } from "./updates.ts";
import { olderThan, takeOnlyCopy } from "./only-copy.ts";

const here = dirname(fileURLToPath(import.meta.url));
// A separate data folder for test runs, so each starts from nothing.
if (process.env.SUPERPOWER_APP_DATA) app.setPath("userData", process.env.SUPERPOWER_APP_DATA);
/** Superpower's own code: beside this folder while developing, in the app's resources once packaged. */
const root = app.isPackaged ? join(process.resourcesPath, "superpower") : join(here, "..");
const logFile = join(app.getPath("userData"), "superpower-app.log");
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = (line: string) => { try { appendFileSync(logFile, `${new Date().toISOString()} ${line}\n`); } catch { /* the log is a help, never a reason to stop */ } };

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let core: CoreLink | null = null;
let status: OnboardingStatus | null = null;
let quitting = false;
let setupDone = false;
/** The last "Connect <service>" press from chat this app opened, so one press opens the window once. */
let openedService = 0;
/** The team's lines that need the person (a card to press) while the window was hidden: the menu-bar count. */
let waiting = 0;

/** Why set-up can't start (the real core is missing or keeps stopping): the window shows it, with the log. */
let coreFailed = "";
/** One copy runs at a time. A newer copy opened while an older one runs takes over (the older one quits and
 *  the window says so); the same or an older copy just brings this one's window forward. */
const only = await takeOnlyCopy(app, log, pause);
if (only.kind === "quit") { app.quit(); process.exit(0); }
app.on("second-instance", (_e, _argv, _cwd, data) => {
  const theirs = (data as { version?: string } | undefined)?.version;
  if (theirs && olderThan(app.getVersion(), theirs)) {
    log(`a newer Superpower (${theirs}) was opened: this ${app.getVersion()} quits for it`);
    quitting = true; core?.stop(); app.quit();
    return;
  }
  openWindow();
});

/**
 * The bundled runtime. Electron's own Node runs Superpower's TypeScript, so nothing else is installed. Two tiny
 * commands, `node` and `superpower`, are written into the app's data folder and put first on the core's PATH, so the
 * team and anything it starts find them as if they were installed.
 */
function runtimeEnv(): NodeJS.ProcessEnv {
  const binDir = join(app.getPath("userData"), "runtime", "bin");
  mkdirSync(binDir, { recursive: true });
  if (process.platform !== "win32") {
    const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
    const shim = (name: string, body: string) => { const f = join(binDir, name); writeFileSync(f, `#!/bin/sh\n${body}\n`); chmodSync(f, 0o755); };
    shim("node", `ELECTRON_RUN_AS_NODE=1 exec ${q(process.execPath)} "$@"`);
    shim("superpower", `ELECTRON_RUN_AS_NODE=1 exec ${q(process.execPath)} ${q(join(root, "bin", "superpower.ts"))} "$@"`);
  }
  return { ...process.env, PATH: [binDir, process.env.PATH ?? ""].join(delimiter), SUPERPOWER_APP: "1" };
}

function icon(name: string) { return nativeImage.createFromPath(join(here, "assets", name)); }

function openWindow(screen?: string) {
  if (waiting) { waiting = 0; refreshTray(); }
  if (win) { if (screen) win.webContents.send("app:show", screen); win.show(); win.focus(); return; }
  win = new BrowserWindow({
    width: 1040, height: 716, minWidth: 900, minHeight: 640, title: "Superpower", show: false,
    backgroundColor: "#ffffff", icon: icon("icon.png"), autoHideMenuBar: true,
    webPreferences: { preload: join(here, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  if (process.platform === "darwin") app.dock?.show();
  win.loadFile(join(here, "ui", "index.html"));
  // a screen asked for while the window was closed is shown once the window has loaded
  if (screen) win.webContents.once("did-finish-load", () => win?.webContents.send("app:show", screen));
  win.once("ready-to-show", () => win?.show());
  // Links never open inside the app; they go to the person's own browser.
  win.webContents.setWindowOpenHandler(({ url }) => { openLink(url); return { action: "deny" }; });
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.on("close", (e) => {
    // Once set-up is done, closing the window leaves Superpower running from the menu bar.
    if (quitting || !setupDone) return;
    e.preventDefault();
    win?.hide();
    if (process.platform === "darwin") app.dock?.hide();
  });
  win.on("closed", () => { win = null; });
}

function openLink(url: string) {
  if (!/^https:\/\//.test(url)) { log(`refused to open ${url}`); return; }
  log(`open ${url}`);
  if (process.env.SUPERPOWER_NO_BROWSER === "1") return; // test runs: no browser on the test machine
  shell.openExternal(url).catch((e) => log(`could not open ${url}: ${e}`));
}

/** The menu-bar (tray) icon: Open, Pause the team (or start it again), Quit. */
function refreshTray() {
  if (!tray) return;
  const team = status?.team.state ?? "stopped";
  const problems = (status?.problems.length ?? 0) + waiting;
  if (process.platform === "darwin") tray.setTitle(waiting ? String(waiting) : "");
  app.setBadgeCount(waiting);
  tray.setToolTip(problems ? `Superpower: ${problems === 1 ? "something needs you" : `${problems} things need you`}` : team === "paused" ? "Superpower: paused" : "Superpower: your team is working");
  const menu = Menu.buildFromTemplate([
    { label: problems ? "Open (something needs you)" : "Open Superpower", click: () => openWindow(setupDone ? "done" : undefined) },
    { type: "separator" },
    // Where the team talks, and adding another chat app: the picker opens in the window.
    ...(setupDone ? [
      { label: "Your team talks to you in", enabled: false },
      ...(status?.chats ?? []).filter((c) => c.state === "connected").map((c) => ({ label: `✓ ${c.id === "app" ? "This app" : c.where ? `${c.name} · ${c.where}` : c.name}`, enabled: false })),
      { label: "Add another chat app…", click: () => openWindow("add-chat") },
      // every outside service: connect, reconnect, disconnect
      { label: "Connected services…", click: () => openWindow("services") },
      { type: "separator" as const },
    ] : []),
    team === "paused"
      ? { label: "Start the team again", click: () => { core?.call("resume", undefined).catch((e) => log(`resume: ${e}`)); } }
      : { label: "Pause the team", enabled: team === "running", click: () => { core?.call("pause", undefined).catch((e) => log(`pause: ${e}`)); } },
    { type: "separator" },
    { label: "Quit Superpower", click: () => { quitting = true; app.quit(); } },
  ]);
  tray.setContextMenu(menu);
  const labels = menu.items.filter((i) => i.type !== "separator").map((i) => i.label);
  log(`tray: ${labels.join(" | ")}`);
  // Test runs drive the menu-bar menu from outside (a virtual screen has no menu bar to click).
  if (process.env.SUPERPOWER_TEST_HOOKS === "1") {
    (globalThis as Record<string, unknown>).superpowerTray = { labels, press: (label: string) => menu.items.find((i) => i.label === label)?.click() };
  }
}

/**
 * (, owner 30 Nov: "before logged out you can give a notif, and give an interface for user to login again") A new
 * sign-in card ("ends soon", or "isn't signed in") also shows as the computer's own notification, once, even with the
 * window closed. Clicking it opens the window at the card and its "Sign in again" button.
 */
const told = new Set<string>();
function tellNewSignInCards(s: OnboardingStatus) {
  const now = new Set(s.problems.filter((p) => p.id.startsWith("claude-sign")).map((p) => p.id));
  for (const id of [...told]) if (!now.has(id)) told.delete(id);
  for (const p of s.problems) {
    if (!now.has(p.id) || told.has(p.id)) continue;
    told.add(p.id);
    log(`notify: ${p.title}`);
    if (!Notification.isSupported()) continue;
    const n = new Notification({ title: p.title, body: `${p.body} Click to ${p.fixLabel.toLowerCase()}.`, icon: icon("icon.png") });
    n.on("click", () => openWindow(setupDone ? "done" : undefined));
    n.show();
  }
}

function makeTray() {
  if (tray) return;
  const img = process.platform === "darwin" ? icon("trayTemplate.png") : icon("tray.png");
  if (process.platform === "darwin") img.setTemplateImage(true);
  tray = new Tray(img);
  tray.on("click", () => openWindow(setupDone ? "done" : undefined));
  refreshTray();
}

function wireWindowCalls() {
  ipcMain.handle("core:call", (_e, name: string, args: unknown) => {
    if (!core) throw new Error("Superpower's helper isn't running");
    if (!/^[a-zA-Z]{2,40}$/.test(name)) throw new Error(`no call named ${name}`);
    return core.call(name as OnboardingCall, args as never);
  });
  ipcMain.handle("app:open", (_e, url: string) => openLink(String(url)));
  ipcMain.handle("app:pick-folder", async () => {
    // Test runs: a virtual screen has no folder picker to click; the folder is named instead.
    if (process.env.SUPERPOWER_TEST_HOOKS === "1" && process.env.SUPERPOWER_TEST_FOLDER) return process.env.SUPERPOWER_TEST_FOLDER;
    const r = await dialog.showOpenDialog(win ?? undefined as never, { title: "Choose your project's folder", properties: ["openDirectory", "createDirectory"] });
    return r.canceled ? null : r.filePaths[0] ?? null;
  });
  ipcMain.handle("app:setup-done", () => { setupDone = true; makeTray(); });
  // Telegram's link as a code to scan with the phone, drawn here (the window has no Node).
  ipcMain.handle("app:qr", (_e, text: string) => QRCode.toDataURL(String(text), { margin: 1, width: 208, color: { dark: "#16131f", light: "#ffffff" } }));
  ipcMain.handle("app:info", () => ({ practice: core?.practice ?? false, version: app.getVersion(), failed: coreFailed, logFile, replaced: only.kind === "replaced" ? only.older : "" }));
  // "Superpower couldn't start its setup": the log, shown in its folder or copied; try again; quit.
  ipcMain.handle("app:show-log", () => { shell.showItemInFolder(logFile); });
  ipcMain.handle("app:copy-log", () => { try { clipboard.writeText(readFileSync(logFile, "utf8").split("\n").slice(-400).join("\n")); return true; } catch { return false; } });
  ipcMain.handle("app:retry", () => { coreFailed = ""; core?.retry(); });
  ipcMain.handle("app:quit", () => { quitting = true; app.quit(); });
}

app.whenReady().then(() => {
  log(`start ${app.getVersion()} (${process.platform}), Superpower at ${root}`);
  Menu.setApplicationMenu(process.platform === "darwin" ? Menu.buildFromTemplate([{ role: "appMenu" }, { role: "editMenu" }, { role: "windowMenu" }]) : null);
  wireWindowCalls();
  core = startCore({
    root, appDir: here, runtime: process.execPath, env: runtimeEnv(), log, packaged: app.isPackaged,
    onFailed: (reason) => { coreFailed = reason; win?.webContents.send("core:failed", { reason, logFile }); },
    onChat: (e) => onChat(e),
    onStatus: (s) => {
      status = s;
      // Set up on an earlier run: the menu-bar icon is there from the start.
      if (s.team.state !== "stopped" && s.project.state === "set" && !setupDone) { setupDone = true; makeTray(); }
      refreshTray();
      win?.webContents.send("core:status", s);
      tellNewSignInCards(s);
      // "Connect <service>" pressed on the team's card in chat: open Connected services at it. A press from
      // before this app started (over 5 minutes ago) is not opened again.
      const o = s.openService;
      if (o && o.at > openedService) {
        const first = openedService === 0;
        openedService = o.at;
        if (!(first && Date.now() - o.at > 5 * 60_000)) openWindow(`services:${o.id}`);
      }
    },
  });
  wireUpdates(log);
  // Started at login after set-up (SUPERPOWER_HIDDEN=1 or --hidden): only the menu-bar icon, no window.
  if (!(process.argv.includes("--hidden") || process.env.SUPERPOWER_HIDDEN === "1")) openWindow();
});

/**
 * A line of the team's conversation in this window ("In this app"). It goes to the window; and when the window
 * is hidden or not in front and the line needs the person (a card to press: a question, a Go, a problem), a system
 * notification says so and the menu-bar icon counts it. Clicking either opens the conversation.
 */
function onChat(e: AppChatLine) {
  win?.webContents.send("core:chat", e);
  const needs = e.kind === "team" && !!e.card;
  const seen = !!win && win.isVisible() && win.isFocused();
  if (!needs || seen) return;
  waiting++;
  refreshTray();
  log(`chat: a card needs the person (${waiting} waiting)`);
  const notice = { title: "Your team needs you", body: e.text.split("\n")[0]!.slice(0, 140) };
  const shown = Notification.isSupported();
  if (process.env.SUPERPOWER_TEST_HOOKS === "1") (globalThis as Record<string, unknown>).superpowerLastNotice = { ...notice, waiting, shown };
  if (!shown) { log("chat: this desktop shows no notifications; the menu-bar icon says it instead"); return; }
  const n = new Notification({ ...notice, silent: false });
  n.on("click", () => openWindow("chat"));
  n.show();
}

app.on("window-all-closed", () => { if (!setupDone) { quitting = true; app.quit(); } });
app.on("activate", () => openWindow());
app.on("before-quit", () => { quitting = true; core?.stop(); });
