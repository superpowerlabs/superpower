# Superpower

**An AI team for one-person companies.** You talk to it in Slack, Discord, Telegram or its own window, as you would to a small team. It takes your asks, splits them into tasks, does the work in your project's code on your own computer, shows you proof, and waits for your OK before anything goes live, gets deleted or costs money. It also keeps a "second brain": a folder of your own notes that it reads before every job and adds its research to.

It runs on **your own Claude subscription** (or ChatGPT's Codex). Superpower itself is free and open source, and never resells model access.

## What it costs

| What | Cost |
| --- | --- |
| Superpower (this app) | Free, MIT licence |
| The AI that does the work | Your own Claude subscription (Claude Pro or Max), or ChatGPT with Codex. Superpower uses it the way Claude Code does on your machine; you pay Anthropic or OpenAI directly, as you do today |
| Slack, Discord or Telegram | Whatever plan you already have; the free plans work |

## Install in about 3 minutes (the desktop app)

1. **Download** the app for your computer from **https://superpower.io**:
   - Mac with Apple silicon (M1 and later) or Mac with Intel: a `.zip`. Unzip it and drag **Superpower** to Applications.
   - Linux: the `.AppImage`. Make it runnable (`chmod +x Superpower-*.AppImage`) and open it.
   - Windows: not yet.
2. **Open it.** The Mac app is not signed with Apple yet, so the first time, right-click (or Control-click) Superpower in Applications and choose **Open**, then **Open** again.
3. Follow its five screens:
   - **Welcome.**
   - **Connect your Claude:** it installs Claude Code if you don't have it and opens Claude's own sign-in page. Sign in with your Claude account. Your sign-in stays on your computer.
   - **Where should your team talk to you?** Pick Slack, Discord, Telegram or "In this app", and add it in one tap.
   - **Your first project:** pick the folder your project's code is in.
   - **Your team is ready:** the team says hi where you chose.

You can close the window afterwards. Superpower keeps running from the menu bar (on Linux, the tray), where you can open it again, pause the team or quit.

## Install from source (for developers)

You need **Node 22.18 or newer**, **git**, and one AI engine installed and signed in with your own subscription:

- Claude Code: `curl -fsSL https://claude.ai/install.sh | bash`, then open a new terminal (it installs into `~/.local/bin`; if `claude` is not found, run `export PATH="$HOME/.local/bin:$PATH"`), run `claude` once and sign in;
- or Codex: `npm install -g @openai/codex`, then `codex login`.

```sh
git clone https://github.com/superpowerlabs/superpower superpower && cd superpower
npm install
node bin/install.ts          # a few questions; Enter takes the answer shown in [brackets]
bin/superpower start         # the team starts; talk to it in this terminal
```

The install asks your name, your GitHub account name (where new repositories would go; nothing is created without your OK), which engine you use, where to talk (the terminal to start with; Slack is set up in [docs/setup.md](docs/setup.md)), your second-brain folder (an empty folder gets a fresh one), and your first project's folder (give its path, for example `~/code/shop`). It writes `~/.superpower/superpower.json`, readable only by you, then runs `bin/superpower doctor`. That checks every step and prints the one thing to do for anything wrong.

The team works in its own copy of your project (a git worktree on a branch named `superpower/...`), never in your own checkout. Its task list, work copies and secrets live in `~/.superpower/`.

### Talking to the team in the terminal

```text
Add a LICENSE file to the project      a new ask: it becomes task #1 and an agent takes it
t1: use the MIT licence                 a note on task 1, or the answer to its open question
press r.1 1                             accept finished work (2 sends it back)
daily update at 8                       move the project's daily update to 8 AM
```

Questions and finished work come as cards with buttons. In the terminal you press them with `press <card> <choice>`. Ctrl-C stops the team.

### Everyday commands

```sh
bin/superpower start --background   # keep running with no terminal open
bin/superpower status               # is it running, what is the team doing, what waits for you
bin/superpower doctor               # check every step of the set-up
bin/superpower connect              # outside services (GitHub, Cloudflare, ...): what is connected, missing or broken
bin/superpower stop                 # emergency stop: every agent halts within seconds (resume lets them go)
bin/superpower shutdown             # stop the background run
bin/superpower update               # a newer release; your settings and tasks are kept
```

[SERVICES.md](SERVICES.md) lists every outside service Superpower can use and what each needs.

### Running the desktop app from source

```sh
npm start --workspace desktop
```

On Ubuntu 24.04 and other systems that limit sandboxes, Electron stops with "The SUID sandbox helper binary was found, but is not configured correctly". Either run `sudo chown root node_modules/electron/dist/chrome-sandbox && sudo chmod 4755 node_modules/electron/dist/chrome-sandbox` once, or start it with `node_modules/.bin/electron --no-sandbox desktop` (for development only). The downloaded app does not need this.

### Running the tests

```sh
npm test
```

This runs every check and guard, plus the type check. See [CONTRIBUTING.md](CONTRIBUTING.md).

## What it will never do on its own

- Deploy, go live, delete things or spend money: it asks you first, with buttons.
- Push to GitHub: finished work waits for your Accept, then a separate Push button.
- Read your sign-in files or anything outside the folders you gave it.

## How it is built

The pieces are in their own folders, each with a README: `board/` (the task list), `workers/` (the agents doing tasks), `fronts/` (Slack, Discord, Telegram, the terminal), `memory/` (the second brain), `learn/` (what the team learns from finished work), `proof/` (checks and guards), `relay/` (the small service that passes chat-app messages to your computer), and `desktop/` (the app).

## Licence

MIT. See [LICENSE](LICENSE).
