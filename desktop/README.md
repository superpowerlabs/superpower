# desktop

**Its job.** Superpower's desktop app: one window with the set-up screens  (Welcome; Connect your Claude; Where should your team talk to you?; Your first project; Your team is ready), problem cards with one fix button, and a menu-bar icon (a tray icon on Linux) with Open, where the team talks, "Add another chat app…", Pause the team and Quit.

**Where to talk.** Screen 2 is a picker of six tiles: Slack, Discord, Telegram, WhatsApp, WeChat and "In this app", each with its platform's own logo (ui/logos/, from the public-domain logo sets gilbarbara/logos and simple-icons, unchanged). Picking one shows its one-tap add under the grid. Slack and Discord open their own approve page. Telegram shows a code to scan with the phone, or "Open Telegram", then Start. "In this app" needs nothing. WhatsApp and WeChat are marked Soon: the person leaves an email ("We'll set it up with you") and the team talks in the window meanwhile. More can be added later from the menu. The calls are connectChat, chatLater and pickChannel, and the list is status.chats (core/contracts/onboarding.ts). The design is research/superpower/onboarding-v2/chat-picker-571. Once set-up is done the window can close and Superpower keeps running from the menu bar.

**It is not one of the ten parts.** It is the shell around them, built with Electron. It never imports Superpower's code: it starts the bundled Superpower as a child process and talks to its onboarding core in JSON lines over the child's standard input and output. The calls and their shapes are in `core/contracts/onboarding.ts`; it imports only types from there, because once packaged Superpower sits in the app's resources folder, not beside this one.

**What is here.**
- `main.ts`: the window, the menu-bar icon, links opened in the person's own browser, the folder picker, and the bundled runtime: Electron's own Node runs Superpower's TypeScript, and two small commands, `node` and `superpower`, are written into the app's data folder and put first on the core's PATH. Nothing else is installed.
- `core-link.ts`: starts the core and passes calls and status messages. The downloaded app always runs the real core; the stand-in `fake-core.ts` is not shipped and runs only from this folder with `SUPERPOWER_CORE=fake` (tests). When the real core is missing or stops three times in a minute, the window shows "Superpower couldn't start its setup" with the reason and the log's place.
- `only-copy.ts`: one copy at a time, the newest wins: a newer copy opened while an older one runs takes over and says so in the window's corner; a copy from before 0.1.3 can't be stopped, so the new one says which is running and how to quit it.
- `scripts/check.ts`: the checks for the above with plain Node (`npm run check` runs it; planted faults `node proof/guards/faults.mjs --only desktop`). `scripts/trust-proof.ts`: the same on a built app, under `xvfb-run`.
- `ui/`: the window itself (plain HTML, CSS and JavaScript; the look is the mockup). `preload.cjs` is its only door to the rest.
- `updates.ts`: auto-update, wired up and off (`UPDATES_ON = false`) until the app is signed.
- `scripts/walkthrough.ts`: drives the app from launch to "Your team is ready", takes a picture of every screen, optionally records a video, then closes the window and checks the menu-bar menu and "Pause the team".
- `scripts/build-mac.sh`: the Mac app from Linux, as zips, with an ad-hoc signature (Apple-silicon Macs refuse a broken one). `scripts/make-icons.ts` drew `assets/`.

**Commands** (in this folder; `npm install` at the repo's root installs this folder's packages too, as an npm workspace):
- Run it: `npm start` (on a test machine: `xvfb-run -a npx electron --no-sandbox .`).
- Click through: `xvfb-run -a node scripts/walkthrough.ts --out <folder> [--app <built app>] [--video] [--problem claude-signed-out]`.
- Linux build: `npx electron-builder --linux AppImage -c.directories.output=<folder>`.
- Windows build: `npx electron-builder --win zip --x64 -c.directories.output=<folder>` gives `Superpower-<version>-win.zip` (unzip, run `Superpower.exe`). It builds on Linux with no extra tools, but it has never been run on Windows. It is unsigned, so Windows warns on first open, and it carries Electron's own icon. The one-click installer (`--win nsis`) and our icon on the `.exe` both need wine on the build machine, or a Windows machine; the test machine has neither yet.
- Mac build: `sh scripts/build-mac.sh <folder> [<rcodesign>]`. A .dmg needs a Mac's own tools; on a Mac, `electron-builder --mac dmg`.

**Settings it reads.** `SUPERPOWER_CORE`, `SUPERPOWER_APP_DATA` (its data folder, for test runs), `SUPERPOWER_NO_BROWSER=1` (log links instead of opening them), `SUPERPOWER_HIDDEN=1` or `--hidden` (start with only the menu-bar icon), `SUPERPOWER_TEST_HOOKS=1` (lets a test press the menu-bar menu). The stand-in core reads `SUPERPOWER_FAKE_SPEED`, `SUPERPOWER_FAKE_PROBLEM` and `SUPERPOWER_FAKE_STATE`.

**In this app.** When the person picks "In this app" (or "I don't use Slack"), the team talks in this window: a conversation view after set-up ("Your team"), with its cards' buttons (Go, Yes, the three suggested asks, problem cards), each ask's thread under it, and a box to write an ask or a reply. Lines come from the core as { event: "chat" }; the window calls chatHistory, chatSend and chatPress. With the window hidden, a line that needs the person (a card) shows a system notification and counts on the menu-bar icon; either opens the conversation. `scripts/walkthrough.ts --in-app` drives it.

**Not yet.** Signing and notarizing (Apple's $99 a year program), then auto-update on; Windows; starting at login; Discord and Telegram themselves; WhatsApp and WeChat.
