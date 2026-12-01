# Setting up Superpower

This guide takes you from nothing to your team doing its first task. It takes about 30 minutes. Do the steps in order.
At any point, `bin/superpower doctor` checks every step so far and says exactly what to do about anything wrong.

The pictures of Slack's pages are drawn mockups, not screenshots. Slack's pages may look a little different, but the
names of the buttons and pages are the same.

## What you need

- A computer running Linux or macOS, where Superpower will run. It must stay on while the team works.
- Node 22.18 or newer (https://nodejs.org) and git.
- One subscription for the work: Claude (Pro or Max) or ChatGPT (for Codex). Superpower uses your own subscription and
  buys nothing.
- A Slack workspace where you may add apps. You can also skip Slack and talk to the team in this terminal; then skip
  steps 3 to 5.
- The project you want help with, as a folder on this computer kept in git.

## 1. Get Superpower

```sh
git clone <the Superpower repository you were given> superpower
cd superpower
node --version          # must say v22.18 or newer
```

No install step and no build step: Node runs it as it is.

## 2. Install your engine and sign in with your subscription

The engine is the program that does the work. Pick one.

**Claude Code** (with a Claude subscription):

```sh
curl -fsSL https://claude.ai/install.sh | bash
claude auth login       # a browser opens: sign in with your Claude account
claude auth status      # should say you are logged in
```

**Codex** (with a ChatGPT subscription):

```sh
npm install -g @openai/codex
codex login             # a browser opens: sign in with your ChatGPT account
codex login status      # should say "Logged in"
```

Superpower runs the engine on its usual settings folder (`~/.claude` or `~/.codex`), so the sign-in you just did is
the one it uses.

## 3. Create your Slack app from the manifest

The manifest is a file that sets the app up for you, with exactly the permissions Superpower needs and nothing more:
posting and editing its own messages, hearing messages in channels it has been invited to and direct messages sent
to it, and checking that it is in its channels. It also turns on buttons and Socket Mode. With Socket Mode, Superpower connects out to Slack, so your computer
needs no public web address.

1. Open https://api.slack.com/apps and press **Create New App**, then **From a manifest**.
2. Pick your workspace, choose the **YAML** tab, delete what is there and paste the whole of
   [`slack-app-manifest.yaml`](../slack-app-manifest.yaml) from this folder. You may change the app's name.
3. Press **Next**, then **Create**.

![Create New App, From a manifest: pick the workspace, choose YAML, paste the file, press Next](setup/1-create-from-manifest.svg)

The manifest has already set **Event Subscriptions** (messages in public and private channels, and direct messages), **Interactivity**
(the buttons) and **Socket Mode**. Leave them on. Doctor cannot see these settings, so if the bot never answers, check
here first that all three are still on.

## 4. Make the app's two keys

Superpower needs two keys: the bot's key, to post, and the app's key, to hear messages and button presses.

**The bot's key.** In your app's page, open **OAuth & Permissions** and press **Install to Workspace**, then **Allow**.
Copy the **Bot User OAuth Token** that appears.

![OAuth & Permissions: Install to Workspace, then copy the Bot User OAuth Token](setup/2-bot-key.svg)

**The app's key.** Open **Basic Information**, scroll to **App-Level Tokens** and press **Generate Token and Scopes**.
Name it `superpower`, add the scope `connections:write`, press **Generate**, and copy the token.

![App-Level Tokens: name it, add connections:write, Generate, copy the token](setup/3-app-key.svg)

Keep both pages open. Init (step 7) asks for the two keys right after its questions: each one without showing it,
both tested with Slack (the bot's permissions too), and only then kept in `~/.superpower/secrets.env`, readable by
you only. A key Slack refuses is not kept, and it says what to do. There is no keys file to make yourself.

Later, to give it new keys (a reinstalled app, a key taken back), run the same steps on their own:

```sh
bin/superpower connect slack
```

Running it again replaces them. The same command connects every other outside service (GitHub, DigitalOcean,
Cloudflare and any a project needs): `bin/superpower connect` lists the ones your projects need, then the others
apart, and [SERVICES.md](../SERVICES.md) says what each is for.

(By hand instead: put `SLACK_BOT_TOKEN=` and `SLACK_APP_TOKEN=` lines, each key after its `=`, in the keys file your
install names, then `chmod 600` it. Superpower refuses a file others can read.)

Never paste the keys anywhere else. Superpower never prints them: doctor and every message hide them.

## 5. Make the project's channel and invite the bot

1. In Slack, make a channel for the project (for example `#my-shop`). It can be private.
2. In the channel, write `/invite @superpower` (or the name you gave the app) and send it.
3. Copy the channel's id: press the channel's name at the top, and the **Channel ID** is at the bottom of **About**.

![The channel's details: About, Channel ID at the bottom, Copy](setup/4-channel-id.svg)

4. Copy your own member id: press your picture, then **Profile**, the three dots, **Copy member ID**.

Only you, the owner, give the team work. Messages from anyone else in the channel start nothing.

## 6. Have your project folder and a second-brain folder

- **The project**: a folder on this computer kept in git. If it is not in git yet: `git -C <the folder> init`.
- **The second brain**: a folder of notes the team reads before it starts any job (your goals, how you like things
  done, what you have learned). If the folder is empty or not there, init makes a new one: its folders, an index, and
  a first note from three questions it asks. A folder that already holds notes is left as it is.

The team never works in your own checkout of the project: it makes its own copy on a branch for each task.

## 7. Run init

```sh
bin/superpower init
```

It asks, one at a time (press Enter to take the answer shown in brackets):

| Question | What to answer |
|---|---|
| Your name | your name |
| Which engine your subscription runs | `claude-code` or `codex`, from step 2 |
| Where it is signed in | Enter (its usual settings folder) |
| Talk to the team in slack or terminal | `slack` (or `terminal` to skip Slack) |
| The project's Slack channel id | the Channel ID from step 5 |
| Your Slack member id | your member id from step 5 |
| Your second-brain folder | the folder from step 6 |
| (a new second brain only) what you are building, what matters most, your goals | a line or two each, for its first note |
| (a new second brain only) keep it in git, and your own private repository to link | `yes` or `no`; a link, or blank for none (nothing is pushed for you) |
| Your first project: the folder its code is in | the project folder from step 6 |
| Its short name | Enter (taken from the folder's name), or a short name of your own |
| What it is for, in a line | one line, or Enter to skip |
| Your GitHub account | the account new repositories go under |

Init checks every answer before it writes anything. If an answer is wrong, it writes nothing and says what to fix.
Then it writes your settings to `~/.superpower/superpower.json` (readable by you only). With Slack, it then asks for
the two keys from step 4: paste the Bot User OAuth Token, then the App-Level Token (neither is shown as you paste).
Then it offers to connect anything else your install needs, runs doctor (step 8), and starts the team if doctor finds
nothing wrong.

## 8. Doctor: check every step

```sh
bin/superpower doctor
```

When everything is right it ends with "Everything is ready". Each line is one step:

```
Superpower doctor: checking each step of the set-up.
  ok    Node: Node 22.23.5 (needs 22.18 or newer)
  ok    install: the install reads, from ~/.superpower/superpower.json
  ok    subscription: claude-code is signed in (plan: max), settings folder ~/.claude
  ok    Slack keys file: ~/.superpower/secrets.env holds both keys and only you can read it
  ok    Slack bot: Slack takes the bot key, for the bot "superpower" in the workspace "My shop", with every permission the team needs
  ok    Slack app: Slack takes the app key and Socket Mode is on: the team can hear messages and button presses
  ok    Slack channel: the bot is in #my-shop
  ok    project my-shop (code): ~/projects/my-shop is a git folder
  ok    second brain: the second-brain folder ~/second-brain is there
  ok    port: port 8790 is free for the services page
Everything is ready. Start the team with: bin/superpower start
```

A line marked `FIX` is wrong, and the line under it says what to do. Do the first one, then run doctor again. A
line marked `--` waits for an earlier step. A line marked `note` is said but does not stop the team. The ones people
meet most:

| Doctor says | What happened | What to do |
|---|---|---|
| Node … is too old | an old Node | install Node 22 or newer from https://nodejs.org |
| the program "claude" is not installed | step 2 not done | the install line it shows |
| … is not signed in | the engine is not signed in on that folder | the sign-in line it shows |
| Slack keys file: … does not exist yet / … is missing | step 4 not done, or a line missing | `bin/superpower connect slack` |
| … must be readable by its owner only | the keys file can be read by others | `chmod 600` the file |
| Slack refused the bot key | the key was copied wrong, or the app was reinstalled | Reinstall to Workspace, copy the new bot key |
| the bot is missing a permission … | the app was not made from the manifest, or a permission was removed | add the permission it names under Bot Token Scopes, then Reinstall to Workspace and copy the new bot key |
| SLACK_BOT_TOKEN is not the bot's key | a different key in its place | copy the Bot User OAuth Token |
| SLACK_APP_TOKEN is not an app key | the bot key in the app key's place | generate an App-Level Token (step 4) |
| the bot is not in #… | step 5's invite not done | `/invite @superpower` in the channel |
| Slack cannot find the channel … | the id is wrong, or a private channel the bot is not in | copy the Channel ID again; invite the bot first |
| … is not a git folder | the project is not in git | `git -C <folder> init` |
| the second-brain folder … is not there | the folder is missing | `mkdir -p <folder>` |
| port … is used by another program (note) | another program uses the port | nothing for now; later, set `front.port` in your settings |

Doctor changes nothing and posts nothing in Slack.

## 9. Start the team and give it a first task

```sh
bin/superpower start
```

It says "Superpower is running". Keep this terminal open; Ctrl-C stops the team. To keep the team running after you
close the terminal, start it with `bin/superpower start --background` instead: it answers in Slack the same way,
`bin/superpower status` says it runs, its words go to `~/.superpower/data/superpower.log`, and
`bin/superpower shutdown` stops it. Then, in the project's channel, write
what you want done in plain words, as a new message. For example:

> Add a section to the README that says how to run the tests.

The team answers in that message's thread: the task goes on its list, an agent works on it in your project folder, and
it reports back in the same thread with what it changed and how it checked it. When it needs a decision from you, it
posts a card with buttons; press one. Work that needs your review waits for you: press the card's button to accept it
or send it back, or write `approve #1` (with the task's number) in the thread. Accepting brings the work into your
code; pushing it to GitHub waits for its own Push button. A task that could not be finished says why, with two
buttons: Try again (it carries on from where it stopped) and Drop it.

Every project posts a daily update at 9 AM in your time zone, in its channel: what was finished, what is being worked
on, what waits on you, and anything stuck. It posts and closes by itself; there is nothing to accept. To change it,
write in the project's channel:

- `daily update at 8` (or `at 8:30`, `at 8 pm`, `at 20:00`): a card shows the change; press Write it.
- `daily update off` turns it off; `daily update on` turns it back on.

It counts from the next minute; the team does not need starting again.

Deploying, going live and deleting always wait for your button, and spending money is switched off for a new project.

## 10. When a project needs another outside service

A project that uses an outside service (for example Helius for Solana data) lists it, so Superpower checks its key
and counts its use. One command lists it and connects it:

```sh
bin/superpower connect helius --project my-shop
```

It writes the service into the project's settings (checked first; nothing else in the file changes), then connects it
as `bin/superpower connect helius` does, unless it is already connected. You never edit the settings file by hand.
`bin/superpower connect` then shows it among the services your install needs.

## If something goes wrong

- Run `bin/superpower doctor` first. It checks every step above.
- The bot never answers in its channel, but doctor says everything is ready: in your app's page, check that **Event
  Subscriptions**, **Interactivity** and **Socket Mode** are on (step 3), and that you wrote a new message, not a reply
  in an old thread.
- To change your answers: `bin/superpower init --replace`.
- To change a project's branch, dev site, proof or routines: write `set up project <name> folder=<its folder> branch=main`
  (with what you want changed) in its channel, then press Write it on the card.
- Start says "The last run didn't stop cleanly; starting fresh": the team was stopped by a crash or a closed laptop.
  Nothing is lost: every task is as it was last saved.
- Start says your second brain "is not kept in git, which is fine": it is. `git -C <the folder> init` keeps a history
  of its changes if you want one.
