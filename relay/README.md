# relay

The one published Superpower Slack app's small web service. A customer presses **Add to Slack**, approves on
Slack's own page, and is done: no Slack app to make, no key to copy.

- **Pairing:** the desktop asks for a device (`POST /devices`) and gets an id, a secret shown once, and its own
  "Add to Slack" link (`/add?device=…`).
- **Install:** Slack sends the person back to `/slack/install` with a one-time code. The relay turns it into the
  workspace's key, keeps it encrypted in its database file (store.ts), and tells the desktop.
- **Slack to the desktop:** Slack's events (`/slack/events`) and button presses (`/slack/interactive`) are checked
  against the app's signing secret, answered at once, and passed to that workspace's desktop over the connection the
  desktop opened (`/connect`), in the same shape Slack's own app connection uses. Nothing on the person's computer
  accepts a connection.
- **The desktop to Slack:** its calls come back over that connection and are made with its workspace's key, from a
  short list only (slack.ts `ALLOWED_CALLS`), plus making `#team-superpower`.
- An uninstall deletes the workspace's key.

**Discord and Telegram.** One Superpower Discord bot and one Telegram bot for every customer, through the same
relay and the same desktop connection:

- **Discord** (discord.ts): `/add?device=…&to=discord` opens Discord's own "Add to server" page, asking for the bot with
  the smallest permissions (see channels, send messages, read message history, make `#team-superpower`) and the
  person's id. Discord sends the person back to `/discord/install`; the relay checks the server with Discord (the app's
  secret) and links it to that desktop. The relay keeps the bot's one live connection to Discord and passes each
  server's messages and button presses (answered at once) to that server's desktop only. A desktop may post and edit in
  its own server's channels, answer its own presses with a line only the presser sees, and make `#team-superpower`.
- **Telegram** (telegram.ts): `/add?device=…&to=telegram` opens `t.me/<bot>?start=<one-time code>`; pressing Start pairs
  that chat with the desktop. Telegram sends the bot's updates to `/telegram/updates` with a secret word the relay gave
  it (others are refused); presses are answered at once. A desktop may send and edit messages in its own chat only.
- They reach the desktop as envelopes of type `discord` and `telegram`. A desktop can also ask for its add link over its
  connection (`relay.addLink`), as the set-up screen's "connect" step does.
- The bots' keys are only in the relay's secrets file. Nothing is kept per server or chat but which desktop it is.

May import: common only. Nothing imports relay except its start file, `bin/relay.ts`.

The desktop side is `fronts/slack-relay.ts`, the second way into the one Slack front (`fronts/slack.ts`).
The app's manifest is `slack-app-relay-manifest.yaml`. Running it on a test machine: `docs/relay.md`.
Checks: `node proof/checks/relay.ts` (Slack) and `node proof/checks/relay-chats.ts` (Discord, Telegram).
The desktop side for Discord and Telegram: `fronts/discord.ts`, `fronts/telegram.ts`, over `fronts/slack-relay.ts`
`relayChat`.
