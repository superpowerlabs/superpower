# safety on the customer's machine

## What each agent run may touch
- **Its folders only.** The task's own work folder, its project's folders, and any extra folders in the install's
  `safety.folders`. Reading or writing anywhere else is refused.
- **Never the secret places**, even for reading:
  - ~/.ssh, ~/.gnupg, cloud and package keys;
  - keychains and browser profiles;
  - Claude's and Codex's own sign-in files;
  - Superpower's own secrets and safety folders;
  - a .env file outside the project.
- **The judge** (core/contracts/safety.ts) decides by what an action does, never by the words on a button:
  - A shell command is read through its pipes, `sh -c`, `eval` and `$( )`.
  - Spending, sending outside, deleting outside, pushing to main or releasing, and typing keys into another program are
    held for the owner.
  - So is anything the judge cannot read, such as a script piped into a shell.
- **How Claude Code is held to it.** Each run gets its own settings file with deny rules for the secret places. A gate
  (workers/gate.ts) runs the judge before every action.
- **How Codex is held to it.** Its own sandbox: it may write only in the allowed folders, and it has no network.
  - **Limit:** Codex cannot be told what not to READ. On Codex the secret places are kept out only by not handing secret
    settings to the run.

## Held actions
- **The card.** A held action becomes a card in the task's thread, with the buttons "Allow once" and "Don't".
- **Only the owner's press counts.** The front signs the decision with a key that only it reads. The gate accepts a
  decision only with that signature.
- **No run can approve itself.** A decision the run wrote itself, or signed with a key it made, counts for nothing. It
  is proven both by the check and by the planted fault.
- **"Allow once" allows one time, and only that exact action.** Another try is held again.

## Stop
- **Ways to stop:** `superpower stop`, typing "stop all", or the "Stop all" button on the card the owner gets by typing
  "home".
- **What a stop does:**
  - every agent's whole process group (it and everything it started) gets SIGTERM, then SIGKILL at 2 s;
  - the agents' tasks are put on hold and keep their conversations;
  - no worker starts a task until `superpower resume` or the Resume button;
  - each front posts what was stopped.

## Proof (26 Nov, 3:15 to 3:30 PM PST)
- **The checks.** `node proof/checks/safety.ts` passes all 32 checks.
  - The judge's cases, the gate program, and a live run of the back and the terminal front with a stand-in agent that
    runs the gate from its settings file.
  - The live demo: a delete outside the folder is held as a card, someone else's press is refused, the owner's press
    lets it run once, and a run's forged approval is refused.
  - `superpower stop` and the card end two agents and their child programs in about 0.1 s. The tasks go on hold,
    nothing new starts while stopped, and resume restarts them.
- **The planted faults.** `node proof/guards/faults.mjs --only safety` catches all 3: self-approval (the signature not
  checked), a delete outside the folder not held, and stop leaving a process (child programs not in the agent's group).
- **The real Claude Code program** (2.x, with this settings file and gate):
  - `ls` in the folder ran.
  - `rm -rf` of a folder outside was held, and a hold file was written.
  - After a signed "Allow once", the same command ran once and the decision was used up.
  - Reading ~/.ssh/known_hosts was refused both by the Read tool's deny rule and by the gate for `wc -l`.
  - First-run finding, fixed: the run tried to set its own reminder, and that was held as an unknown action. The held
    message now tells it to end with the board's wake-up instead.
- **`npm run check`** passes.
