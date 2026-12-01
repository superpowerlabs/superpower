# start (bin/)

**Its job.** The start-up files: `bin/superpower` (one command: `init`, `start`, `status`) and the two process entry
points, `bin/back.ts` (the board, workers, memory, proof, learn) and `bin/fronts.ts` (Slack, the other chat apps, the
door for outside assistants, the terminal). They wire the parts together. `bin/connect.ts` is `superpower connect`, setting up each outside service from config/services/; `bin/services.ts` is the one home of testing a service's keys, which connect and `bin/doctor.ts` both use. `bin/service-stats.ts` reads every service's health, use, speed, failures and cost into the one stats store, every 15 minutes in the back.

`node bin/back.ts` reads the install, starts the board program (bin/board.ts) on the install's board folder and
socket unless a board already answers there, then the standing workers on the first account's engine. It stops both
on SIGTERM.

`node bin/fronts.ts [slack] [terminal]` starts the named fronts (with none named, the ones the install's projects
talk in) on the install's board. They reach the back only through the board's client.

`node bin/install.ts` (also `bin/superpower init`) is the door for a new person: the few questions (or
`--answers <file>`), the install built and checked whole by config (config/door.ts) with nothing written while anything
is wrong, written readable by its owner only, read back, and started. `--no-start` stops after writing; an existing
install is never written over without `--replace`.

`bin/superpower start` (bin/start.ts) checks first what a start needs (a subscription on an engine Superpower
runs; for Slack, both keys in the keys file, shown when one is missing with every key hidden), then starts the back and,
once it is ready, the fronts on this terminal. Stopping stops both. proof/checks/door.ts runs all of it from a clean
copy with a stand-in Codex.

**It may import.** Every part.

**Nothing imports it.** No file outside bin/ may import a file in bin/; start files may import each other, never round in a circle.

**What moves in later.** the earlier task runner's and the earlier chat front's start files, once their parts have moved (steps 6 to 8). The old `am` and

