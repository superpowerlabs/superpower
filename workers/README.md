# workers

**Its job.** Running agents: the pool of standing engineers, taking a claim on a task, the brief, starting and ending a run, work copies, usage limits and switching accounts, the memory guard, the long-job queue, and the engine adapters (Claude Code first, then others).

**It may import.** core, common, config, memory and proof. It reaches the board only through the board's contract in core/contracts, never board/'s files. Nothing imports workers.

**What is here.** pool.ts: as many standing workers as caps.agentsAtOnce, each taking the next task it may (core's mayClaim and pickOrder: the most urgent, then the one next to its own work, then the nearest eta), claiming it on the board, running it through an engine adapter, watching it (silent for workers.quietMinutes or running past workers.runHours counts as hung: stopped and started again workers.restartsOnHang times, then the task waits as stalled), and handing back the run's report, wake-up or question through the board's rules. A task held, cancelled or given away while it runs is stopped at the next renewal. brief.ts: what a run is handed and how it must end (one OUTCOME line). engines/claude-code.ts: Claude Code behind the adapter shape in core/contracts/workers.ts. engines/codex.ts: Codex behind the same shape; both run through engines/shared.ts (the brief as words, the program run, the OUTCOME line read), and `ENGINES` in index.ts is the one list of engines there are (`engineFor` picks the one an account names). engines/README.md is the guide for adding one; proof/checks/door.ts runs a task on a stand-in Codex. proof/checks/workers.ts runs the back with a stand-in engine program; no real Claude runs in checks.

** Routines** (workers/routines.ts): each project's routines fire at their time in the install's zone as normal tasks, with the earlier task runner's autopilot rules (core/contracts/routines.ts): never while the last run is open, at most `perDay` a day, once on return after missed times, paused after two failures in a row with a question to the owner. Built in: "daily update" (the board's facts, written up by the agent) and "nightly clean-up" (the work folders of tasks finished over a day ago, which the safety gate lets that run, and only it, delete). Every run's brief carries the owner's standing rules, read fresh from the install.

**Not yet.** Work copies (a run works in an empty folder under paths.work for now), switching accounts at the usage limit, the memory guard and the long-job queue.

**What moves in later.** From am: src/swarm/agents/*, src/providers/*, autoswitch.ts, memguard.ts, guard.ts with bin/am-guard.cjs, hooks.ts, transcript.ts, prompts.ts, gmlaunch.ts, src/usage/*, scripts/labs-queue, and the runner, watchdog, autoswitch-runner, limits and tm-lifecycle slices of service.ts (step 7).

The rules are in ../AGENTS.md; `npm run check` enforces the imports.
