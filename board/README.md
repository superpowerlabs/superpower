# board

**Its job.** The tasks, and the one place they change: task storage with one writer; every change of state through one set of operations that refuses a bad move (done without a report, approved without a review receipt, an unknown note kind); questions and answers, plans, reviews, approvals; routines and wake-ups; the deputy that watches for stalls, reviews and keeps tasks moving. It publishes an event for every change; fronts and learn subscribe.

**It may import.** core, common and config. Never memory, proof, workers, fronts or learn: the board only stores and publishes (a receipt is a core type, so the board can check one without importing proof).

**What is here.** store.ts: the board's folder (a file per task, the next number, the history) and its one-writer lock. board.ts: every change to a task, along the status moves in core/contracts/index.ts, each saved and published as an event. serve.ts: the board on its local socket in the wire the client speaks, with the typed event feed. bin/board.ts starts it as its own program; proof/checks/board.ts drives it only through that wire.

**Asks and whys.** A task keeps the owner's words and where they were said (`ask`, whose place names the thread every front posts about it in) and its why (goal, project, task). A task with an ask but no full why is refused (whyProblem in core/contracts/front.ts); a sub-task takes its parent's why. A question for the owner needs 2 to 4 choices (choicesProblem), since it goes out as one card.

**Reports and lessons.** A report is refused (needs_proof) without the vault notes used, or, for done, without the proof the project's setup asks for (reportProblem in core). When the owner sends work back from review, a lesson is written to lessons.jsonl in the board's folder before the answer goes out: the task, its area (the task's area, else its project), the owner's words, the why and the report. `lessons.list` reads them, newest first.

**Reviews and sub-tasks.** Work reaches done only by a reviewer's pass: the project's manager (by its name in the install, or "manager") or the owner; where the setup says the owner looks last, the manager's pass only moves it on. Anyone else, a worker included, is refused. A sub-task keeps its parent's area and research mark (and why) unless it names its own.

**Claims.** `task.claim` is how a worker takes a task: refused by core's one rule (mayClaim in core/contracts/workers.ts: held, another worker's live claim, a wake-up not due, a failed report waiting for the manager), and answered one request at a time, so two workers never hold one task. `task.claim.renew` keeps it while the run lives (at most 4 hours at a time); the run's end lets it go. `task.block` is the worker stopping on a wake-up it set or on runs that kept hanging (stalled). The back starts the board from the install's `board` settings (bin/back.ts).

**What moves in later.** From am: src/swarm/store.ts, client.ts, claims.ts, autopilot.ts, triage.ts, and the board, task, review and scheduler slices of src/swarm/service.ts (steps 5 and 6).

The rules are in ../AGENTS.md; `npm run check` enforces the imports.
