# memory

**Its job.** What the team knows: reading and searching the second brain and its index, each project's memory notes, writing research notes, and the skill library (skills/ holds the format and, later, the skills). The second brain stays its own repository; memory is the only part that touches it.

**It may import.** core, common and config.

**What is here.** vault.ts: the second brain, read only. The notes that match an ask (searched in the folders the install's memory.search names, best match first) and one note read whole; `refresh` brings the local copy up to date when it has a remote. Every run is handed up to memory.notesPerBrief matching notes in its brief (workers/brief.ts), and its report must list the notes it used, or none (the board refuses it otherwise: reportProblem in core/contracts/proof.ts). notes.ts: the note step, the vault's one writer. Once a research task is accepted (done), its report becomes a note in research/, in the shape the vault's own note tool makes, committed in the local copy and never pushed from here; the task gets a note saying where it went. Lessons (the owner sending work back) are recorded by the board the moment it happens, against the task's area, and read through the board's client (`lessons`).

**A new person's vault.** fresh.ts: `superpower init` makes it, in the folder they name: about/, projects/, topics/, sources/, decisions/ and research/ (config DEFAULTS.vaultFolders), each with a README saying what goes in it; an index.md; and about/me.md, the first note, from their answers (who they are, what they are building, what matters, their goals). Optionally kept in git, and linked to their own private repository (never pushed from here). A folder that already holds notes is left as it is, and keeps its own layout (the install's memory.search names its folders). An empty vault is fine: runs are told "none found". Research notes land in the vault's research/ and, in a vault made here, are listed in index.md.

**What moves in later.** From am: src/core/memory.ts and memorytidy.ts (step 9).

The rules are in ../AGENTS.md; `npm run check` enforces the imports.
