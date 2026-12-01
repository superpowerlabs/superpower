# Engines: adding one

An engine is a program that does a task's work (Claude Code, Codex, then Grok Build and others). Every engine sits behind
the one shape in core/contracts/workers.ts (`EngineAdapter`): `start(brief, run)` gives back a run the workers can watch
(when it was last heard from), stop, and wait on for its result. Nothing else in Superpower knows which engine runs.

What is shared (shared.ts), so an adapter is a few lines:
- `promptOf(brief)`: the task, its notes, the matching second-brain notes and the rules of how to end, as words;
- `runProgram(command, args, folder, env, read)`: starts the program, counts any output as a sign of work, hands each
  line it prints (one JSON object a line) to `read`, and at the end reads the run's last `OUTCOME {…}` line.

To add one:
1. Write `workers/engines/<name>.ts` with a function giving an `EngineAdapter` (see codex.ts, about 30 lines): the
   program's arguments for a new run and for picking up a conversation again, the environment that points it at the
   account's own settings folder, and `read`, which takes from each line the conversation's id (`got.session`), the
   words it says (`got.said`), and its tokens and cost.
2. Add it to `ENGINES` in workers/index.ts under the name an install's account gives it (`accounts[].engine`).
3. Prove it with a stand-in: a small program printing the lines the real one prints, named as the account's `command`
   in a check's install (proof/checks/door.ts does it for Codex). No check runs a real engine or spends anything.
4. Plant the mistake an adapter is likeliest to make (dropping the OUTCOME line, so the report never reaches the board)
   in proof/guards/faults.mjs and show the check catches it.
