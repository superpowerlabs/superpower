// memory: what the team knows (README.md). The second brain, read only (vault.ts), and its one writer, the note
// step (notes.ts); a new person's vault is made by fresh.ts at init. Lessons are kept by the board the moment the owner sends work back (core/contracts/board.ts Lesson).
export const part = "memory";

export { openVault, termsOf, type Vault, type VaultNote } from "./vault.ts";
export { researchNote, saveResearchNote, startNoteStep } from "./notes.ts";
export { ABOUT_NOTE, freshFiles, holdsNotes, keepInGit, makeFreshVault, setAbout, remoteProblem, RESEARCH_LIST, type AboutAnswers, type FreshResult } from "./fresh.ts";
