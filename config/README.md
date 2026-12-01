# config

**Its job.** Everything about one install: reading, checking and handing out the one install file. It names the owner and people, projects and their folders, chat places, the GitHub account, subscriptions, the time zone, caps, the port and the files that hold secrets (never the secrets). No other part reads a settings file or the environment.

**The files.**
- `install.ts`: the reader. It reads `~/.superpower/superpower.json`, or the file `SUPERPOWER_INSTALL` names, checks it against core's `Install` type (core/contracts/install.ts) and fills in the defaults. A broken file stops start-up with a plain list of what is wrong: a missing setting, a setting of the wrong kind, a path that does not start at /, or a folder that is not there. While no install file is written, it reads the earlier task runner's and chat front's settings instead, through the importer, so both keep starting.
- `import.ts`: the importer. It reads the earlier task runner's settings (`swarms.json`, `profiles.json`, `swarm-config.json` in the earlier task runner's folder) and the earlier chat front's settings file into the install's shape. It only reads; those files stay and keep working.
- `door.ts`: a new person's answers made into a whole install: the owner, the subscription's account (the engine's own settings folder unless given), the front, the second brain, and the first project built by core's `setupOf`, the same set-up the "set up project" card uses, so it carries every engineering rule. It is checked whole by `checkInstall` before bin/install.ts writes anything. `summary` (install.ts) is the one install summary the door and `config check` both print.
- `services.ts` and `services/`: every outside service, one small file each (what it is for, the page where its key is made, what to tick, the names its keys are kept under, one read-only test). Adding a service is adding a file there, then `node proof/checks/connect.ts --write` to write SERVICES.md again. `neededServices` says which ones an install needs (its engine's sign-in, Slack when it talks there, each project's `services`); `secretsFile` (install.ts) is the one file keys are kept in, `~/.superpower/secrets.env` next to the install file. A service file's `stats` says where its use is read from (`read`: the provider's own usage answer; `counted`: our own calls), and the install's `serviceLimits` gives each plan's limit and price; `statsFile` is the services' one stats store in the data folder.
- `defaults.ts`: the values every new install starts with (the zone, the port, the caps, the folders under the home folder, the board's name and the workers' hang limits; the board's folder and socket sit in paths.data unless the install names them).
- `never-hard-wired.json`: the account names the nothing-hard-wired guard looks for outside config.

**Commands.**
- `bin/superpower config check`: reads the install the way start-up does, and says where it came from and what it holds (counts and names only; no ids or keys).
- `bin/superpower config import`: reads the earlier task runner's and chat front's settings and checks them; `--write` writes the install file, readable by its owner only.

**Checks.** `node proof/checks/config.ts` (stand-in files only). `npm run faults -- --only config` puts each mistake back into a copy and proves the check fails.

**It may import.** core and common.

**** `standingRules`: the owner's standing rules in their own words, at most 40, changed from the rules card (config/write.ts writeStandingRules, checked whole first) and read fresh for every run (standingRulesNow). A project's `routines` are `{ name, at: "09:00", what?, perDay? }`.

**Who reads it so far.** Superpower's own time zone (config/index.ts). the earlier chat front 1.1.20 reads its zone, folders, GitHub account, port and key files through its src/install.mjs. am still reads its own files; moving am is a later step (it is built and released on its own).

The rules are in ../AGENTS.md; `npm run check` enforces the imports.
