# Outside services

Every outside service the team can use, in one place. Connect each one with `bin/superpower connect <name>`: it says
what the service is for, opens the page where the key is made, asks for the key without showing it, tests it with one
read-only call, and only then keeps it. `bin/superpower connect` lists each one as connected, missing or broken;
`bin/superpower doctor` checks the ones your install needs.

Keys are kept in one file, `secrets.env` next to your install file (`~/.superpower/secrets.env`), readable by you
only. No key is ever shown back. Running connect again replaces a key.

Which ones you need: your engine's sign-in, Slack when you talk to the team there, and any a project lists in its
`services` (for example `"services": ["github", "helius"]`).

| Service | What it is for | Where the key is made | What to tick | Kept as | The check |
|---|---|---|---|---|---|
| Alchemy (`alchemy`) | A project's chain data (only asked for when a project lists it). | https://dashboard.alchemy.com/apps | Create an app for the chain your project uses; copy its API key. | `ALCHEMY_API_KEY` | Asks the chain for its latest block, with the key. |
| Claude Code (`claude-code`) | Your own Claude subscription: the team's agents do their work with it. Nothing is bought. | https://claude.ai/login | Sign in with the Claude account whose subscription the team should use. | its own sign-in | The program says it is signed in. |
| Cloudflare (`cloudflare`) | Domains and the pages in front of your sites: the team can read and change DNS and caching (going live still waits for your go). | https://dash.cloudflare.com/profile/api-tokens | Create Token, then Custom: Zone, DNS, Edit and Zone, Cache Purge, Purge, for the zones your projects use. | `CLOUDFLARE_API_TOKEN` | Cloudflare's own token check says the token is active. |
| Codex (`codex`) | Your own ChatGPT subscription, when the team runs on Codex instead of Claude Code. | https://chatgpt.com/auth/login | Sign in with the ChatGPT account whose subscription the team should use. | its own sign-in | The program says it is signed in. |
| DigitalOcean (`digitalocean`) | Hosting: the team can see and deploy your apps and servers there (deploying still waits for your go). | https://cloud.digitalocean.com/account/api/tokens/new | Full Access, or Custom Scopes with account read plus what your projects deploy (app, droplet). | `DIGITALOCEAN_TOKEN` | Reads your DigitalOcean account. |
| GitHub (`github`) | The team's work copies, branches and pull requests on your repositories. | https://github.com/settings/tokens/new?description=Superpower&scopes=repo,workflow | repo and workflow (a classic token). A fine-grained one works too: Contents and Pull requests, read and write. | `GITHUB_TOKEN` | Reads your own GitHub account (who the key belongs to) and that the key carries repo. |
| Helius (`helius`) | A project's Solana data (only asked for when a project lists it). | https://dashboard.helius.dev/api-keys | Any plan's key; copy the API key. | `HELIUS_API_KEY` | Asks the Solana node whether it is healthy, with the key. |
| Slack (`slack`) | Where you talk to the team: asks, questions as buttons, approvals, the daily update. | https://api.slack.com/apps?new_app=1 | Create New App, From a manifest, paste slack-app-manifest.yaml, then Install to Workspace. | `SLACK_BOT_TOKEN`, `SLACK_APP_TOKEN` | Slack takes the bot key with every permission the team needs, and the app key opens the live connection. |

To add one: a new file in `config/services/` (copy one of the `key` ones), then `node proof/checks/connect.ts --write`
to write this list again. This file is written from those files; a check fails when they differ.
