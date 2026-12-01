// The only door between Superpower's window and the rest of the app (main.ts). The window gets these few calls and
// nothing else: no Node, no files. Kept as plain CommonJS because Electron loads sandboxed preloads that way.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("superpower", {
  platform: process.platform,
  /** A call to the onboarding core (core/contracts/onboarding.ts); rejects with the core's own words on failure. */
  call: (name, args) => ipcRenderer.invoke("core:call", name, args ?? {}),
  /** Every status the core sends by itself. */
  onStatus: (fn) => ipcRenderer.on("core:status", (_e, status) => fn(status)),
  /** Every new line of the team's conversation in this window. */
  onChat: (fn) => ipcRenderer.on("core:chat", (_e, entry) => fn(entry)),
  /** The main side asks the window to show a screen (the tray's Open). */
  onShow: (fn) => ipcRenderer.on("app:show", (_e, screen) => fn(screen)),
  open: (url) => ipcRenderer.invoke("app:open", url),
  pickFolder: () => ipcRenderer.invoke("app:pick-folder"),
  /** A link drawn as a code to scan with the phone (a picture). */
  qr: (text) => ipcRenderer.invoke("app:qr", text),
  setupDone: () => ipcRenderer.invoke("app:setup-done"),
  info: () => ipcRenderer.invoke("app:info"),
  /** Set-up couldn't start (the real core is missing or keeps stopping): the reason and the log's place. */
  onFailed: (fn) => ipcRenderer.on("core:failed", (_e, f) => fn(f)),
  showLog: () => ipcRenderer.invoke("app:show-log"),
  copyLog: () => ipcRenderer.invoke("app:copy-log"),
  retry: () => ipcRenderer.invoke("app:retry"),
  quit: () => ipcRenderer.invoke("app:quit"),
});
