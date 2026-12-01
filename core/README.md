# core

**Its job.** The shared language: the types and pure rules every part speaks. The task, the ask (the owner's own words), the why chain, statuses and note kinds, the rulebook of who may do what, the floors no rule can lift (go live, spend, irreversible delete), the shape of a project's setup, and every contract between parts (core/contracts).

**It may import.** Nothing at all: no other part and no package, not even Node's own modules. core holds no time or wording code.

**What is here (step 3).** core/contracts/index.ts is the one home of the task statuses, the note kinds and the reasons a blocked task waits, each a table with what every entry means, plus small read helpers (isFinished, isOpen, isWaiting, isNoteKind). Beside it, one subject a file: task.ts (the task, the ask, the why chain, notes, questions, reports, runs, claims), rules.ts (Allowed / Ask first / Off and the floors), project.ts (a project's setup), proof.ts (the receipt) and board.ts (the board's operations, actors, events, approvals and the earlier task runner's wire). They came from the earlier task runner's src/swarm/model.ts and src/swarm/protocol.ts, and architecture §2. proof/guards/am-drift.mjs fails when the earlier task runner's lists and core's differ.

**The board's typed client (step 5).** core/contracts/client.ts is the one way a front, a worker or the earlier chat front talks to today's board (the earlier task runner's task manager): each request by name, tasks checked against the statuses here (a status this version does not know is refused out loud), and the board's events as plain fields from the earlier task runner's typed feed (am 0.14.9: "board.subscribe"). It is pure: the connection is handed in, from common/socket.ts. board.ts gained the fields that replace the earlier task runner's sentences: an agent step's kind and target (ACTIVITY_KIND_TABLE), a progress line's words and percent (HistoryEntry), the board's own notes' tags (AUTO_NOTE_TABLE), and the progress, changed, team and board events. proof/guards/am-drift.mjs compares the two new lists with the earlier task runner's. Check: proof/checks/board-client.ts.

**Still to move in.** the earlier task runner's src/swarm/rulebook.mjs (who may do what, per actor) and its copy in the earlier chat front; the earlier task runner's model.ts itself becoming an import of core; the earlier chat front's remaining hand-made status words (digest.mjs, home.mjs, boardlist.mjs, livecard.mjs).

The rules are in ../AGENTS.md; `npm run check` enforces the imports.
