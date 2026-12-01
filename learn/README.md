# learn

**Its job.** The learning loop: turns signals from the board, proof and the fronts into lessons; runs the daily root-cause review; turns lessons into guards, checks, rules and skills, strongest first; keeps the weekly scoreboard. It acts only by putting tasks on the board and never edits a rule, skill or guard itself. It can tighten, never loosen: anything that loosens waits for the owner's tap.

**It may import.** core, common, config, memory and proof, plus the board's contract in core/contracts. Nothing imports learn.

**What is here.** rootcause.ts: the daily root cause. It reads the lessons the board kept since its last run (the owner sending work back), by area, and puts one plan-first task per area on the board for the manager: the strongest fix that holds (a guard, then a check, then a rule, then a skill; a skill at 3 or more lessons in an area), proven by planting the old mistake, tightening only. A lesson that asks for less becomes a held task waiting for the owner's own call. `node bin/learn.ts root-cause` runs it now; the back runs it daily at the install's learn.rootCauseAt and remembers its last run in learn.json in the data folder. proof/checks/learn.ts proves it.

**What moves in later.** Nothing moves in: it is new, built in place (step 10).

The rules are in ../AGENTS.md; `npm run check` enforces the imports.
