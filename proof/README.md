# proof

**Its job.** Showing a change works, in two halves. Build time: the guards in proof/guards (one-way imports, one home per thing, file size, nothing hard-wired, core and am agree), check kits and planted faults. Run time: the receipt that says what ran, which planted fault it caught and which pictures were made; a report carries one.

**It may import.** core, common and config.

**On the board.** A report is refused unless it lists the vault notes it used (an empty list says none were found), and a done report unless its receipt names at least one check, all passing. Where the project's setup asks (projects.<id>.proof in the install: faults, pictures), it must also name its planted faults, all caught, and its pictures. The one rule is reportProblem in core/contracts/proof.ts; the board reads the project's needs from config. proof/checks/memory.ts proves it through the running back.

**What moves in later.** From am: src/swarm/proveit.ts. From the earlier chat front: src/proof.mjs (before and after pictures), checks/kit.mjs and checks/faults.mjs. The guard design came from another product's scripts/guard-kit.mjs and is already here (step 9).

The rules are in ../AGENTS.md; `npm run check` enforces the imports.
