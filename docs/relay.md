# Superpower's Slack relay

Every customer adds the **same** Superpower Slack app with one "Add to Slack" button. Nobody makes a Slack app, pastes
a manifest or copies a key. A small web service, the relay (`relay/`), does the part Slack needs a server for:

1. **Install:** the desktop app opens Slack's own Allow page. When the person presses Allow, Slack sends them back to the
   relay, which keeps that workspace's key, encrypted, in one database file, tied to that person's desktop.
2. **Slack to the desktop:** Slack sends each message and button press to the relay. The relay checks that Slack signed
   it and passes it to that workspace's desktop over a connection **the desktop opened**. Nothing on the person's
   computer accepts a connection.
3. **The desktop to Slack:** the desktop's replies go back over the same connection, and the relay posts them with that
   workspace's key. Only a short list of calls is allowed (post, edit its own message, a line only one person sees,
   read a channel's name, list the public channels so the person can pick one), plus making `#team-superpower`.

Developers can still use their own Slack app and keys (`slack-app-manifest.yaml`, `docs/setup.md`). It is one Slack
front with two ways in (`fronts/slack.ts`): an install with `front.slackRelayDevice` set goes through the relay.

## From the website first (#601)

A person can add Superpower to Slack from superpower.io with no app on their computer yet: the site's **Add to Slack**
button goes to the relay's `/add` with no computer. The relay keeps that workspace "waiting for a computer", makes
`#team-superpower` (inviting them), and Max, the team's manager, says hello there and how to start.

- A message written before a computer is linked gets Max's reply in its thread, saying it is kept. Up to 100 messages
  per workspace are kept, for 7 days, encrypted like the workspace's key; past that Max says plainly it was not kept.
- When the person opens the app and presses Add to Slack, Slack's own Allow page tells the relay who pressed it. The
  person who added Superpower is linked at once, with no codes, and the kept messages are handed over in order.
- Anyone else is never linked on guesswork: Max asks the person who added Superpower, in `#team-superpower`, with a
  **Link this computer** button only their press counts for. The same rule guards moving a linked workspace to another
  computer (`relay/server.ts` linkRule).

No new Slack permission or address is needed for this.

## On a computer: `superpower slack add`

```
superpower slack add --channel
```

It pairs this computer with the relay, opens Slack's Allow page, waits for Allow, makes `#team-superpower` (inviting
you), and switches this install's Slack to the relay. `superpower slack status` says which workspace it is in. The
desktop app does the same through `fronts/slack-relay.ts`.

## Running it on a test machine (now)

| What | Where |
|---|---|
| The relay | `superpower-relay.service` (user service), port 4610 on this machine only |
| Its public address | https://superpower-relay.magic.af, a Cloudflare named tunnel (`superpower-relay-tunnel.service`), made like dev.magic.af |
| Its secrets | `~/.superpower-relay/secrets/relay.env` (chmod 600): the app's three Slack values, the relay's own key, and the Discord bot's three values and the Telegram bot's two |
| Its database | `~/.superpower-relay/relay.db` |
| Its logs | `relay.log` and `tunnel.log` in the relay's log folder (the service's `RELAY_LOG`) |

`systemctl --user restart superpower-relay` after changing `relay.env`. `curl https://superpower-relay.magic.af/health`
says it is up and how many desktops are connected.

Until the app is made, the three Slack values are blank: the relay answers Slack's address check (so the app can be
made from its manifest) and refuses installs ("Not ready yet").

## Making the app (once, by the owner)

1. Open https://api.slack.com/apps and press **Create New App**, then **From a manifest**.
2. Pick the workspace the app lives in (any of yours; other workspaces can still add it) and press **Next**.
3. Open the **YAML** tab, delete what is there, paste all of `slack-app-relay-manifest.yaml`, press **Next**, then
   **Create**.
4. In the left menu press **Manage Distribution**. Under "Share Your App with Other Workspaces", open
   **Remove Hard Coded Information**, tick **I've reviewed and removed any hard-coded information**, then press
   **Activate Public Distribution**.
5. In the left menu press **Basic Information**. Under **App Credentials** are the **Client ID**, the **Client Secret**
   (press Show) and the **Signing Secret** (press Show). They go into `relay.env` as `SLACK_CLIENT_ID`,
   `SLACK_CLIENT_SECRET` and `SLACK_SIGNING_SECRET`, then the relay is restarted.

Nothing else is set by hand: the permissions, the events, the buttons' address and the way back from Slack's Allow
page are all in the manifest.

## Hosting it later

One host, picked: **Fly.io**. One always-on machine (shared processor, 256 MB) is $2.19 a month at Fly's prices from
1 Oct 2026. A 1 GB disk for the database file is about $0.15 a month (a third party's figure; check Fly's page). That
makes about **$2.35 a month**. Fly keeps long-lived connections open, gives a web address with a certificate, and needs
no second server. The relay moves as it is: the same program, its database file and its secrets file. Then the app's
three addresses in the manifest change to the new one.

## Discord and Telegram

The same relay carries **one Superpower Discord bot** and **one Superpower Telegram bot** for every customer. Nobody makes
a bot or copies a key: in Superpower they press **Discord** or **Telegram** (or run `superpower discord add` /
`superpower telegram add`).

- **Discord:** Discord's own "Add to server" page opens. The person picks a server and presses **Authorize**. Discord
  sends them back to the relay, which checks the server with Discord and links it to their desktop. `--channel` (or the
  set-up screen) makes `#team-superpower` there. The bot asks only to see channels, send messages, read message history
  and make that one channel.
- **Telegram:** the chat with Superpower's bot opens (`t.me/<bot>?start=<a one-time code>`). Pressing **Start** pairs
  that chat with the desktop; the bot says "Paired with your Superpower." To use a group instead, the person adds the
  bot to it with the same code (`?startgroup=`).
- Messages, buttons and Go asks then go both ways exactly as in Slack: the same cards, one button per choice, the card
  edited to say what was chosen. A thread is a chain of replies.

Until the bots exist their values are blank, and pressing Discord or Telegram says "Not ready yet". The relay says which
values it is still waiting for when it starts.

### Making the Discord bot (once, by the owner)

1. Open https://discord.com/developers/applications and press **New Application**. Name it **Superpower**, tick the
   terms, press **Create**.
2. In the left menu press **Installation**. Under **Installation Contexts** keep **Guild Install** ticked and untick
   **User Install**. Set **Install Link** to **None** (people add it through Superpower's own link). Press
   **Save Changes**.
3. In the left menu press **Bot**. Keep **Public Bot** on. Under **Privileged Gateway Intents** turn on **Message Content
   Intent** (the bot reads the words of messages in its channel). Press **Save Changes**. Then press **Reset Token**,
   **Yes, do it!**, and **Copy**: that is `DISCORD_BOT_TOKEN`.
4. In the left menu press **OAuth2**. Under **Redirects** press **Add Redirect**, paste
   `https://superpower-relay.magic.af/discord/install`, and press **Save Changes**. The **Client ID** there is
   `DISCORD_APPLICATION_ID`. Press **Reset Secret**, **Yes, do it!**, and **Copy**: that is `DISCORD_CLIENT_SECRET`.

### Making the Telegram bot (once, by the owner)

1. In Telegram, open a chat with **@BotFather** (the one with the blue tick) and send `/newbot`.
2. Name it **Superpower**. Then give it a username ending in `bot`, for example `SuperpowerTeamBot` (it must be free).
   BotFather answers with the bot's key (`123456789:AA…`): that is `TELEGRAM_BOT_TOKEN`. The username, without the @,
   is `TELEGRAM_BOT_NAME`.
3. Send `/setprivacy`, pick the bot, press **Disable**, so in a group the bot hears the team's messages, not only those
   addressed to it. (A chat with the bot itself works either way.)
4. Optional: `/setdescription` and `/setuserpic`, for what people see when they open the chat.

### Where the values go

The five values are secrets: send them privately, never in a channel. They go into `relay.env` as
`DISCORD_APPLICATION_ID`, `DISCORD_CLIENT_SECRET`, `DISCORD_BOT_TOKEN`, `TELEGRAM_BOT_TOKEN` and `TELEGRAM_BOT_NAME`, then
`systemctl --user restart superpower-relay`. On its start the relay tells Telegram where to send the bot's updates (with
a secret word) and opens the Discord bot's connection; nothing else is set by hand.
