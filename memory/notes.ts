/**
 * ═══ THE NOTE STEP: THE VAULT'S ONE WRITER ═══
 *
 * A research task's report becomes a note in the second brain's research/ folder, in the shape the vault's own note
 * tool makes (title, date, task, project, tags, report, status "to-read"; the ask, a summary, what was checked, what is
 * left, the notes it built on). It is its own step, taken once the work is accepted (the task is done), never while a
 * task runs or waits in review: the board's event says when. The note is committed in the vault's local copy and never
 * pushed from here. Its path is noted on the task.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { BoardClient, Unsubscribe, WireTask } from "../core/index.ts";
import { writeTextSafe } from "../common/files.ts";
import { dayOf } from "../common/time.ts";
import { RESEARCH_LIST } from "./fresh.ts";
import { vaultCommit } from "./vaultGit.ts";

const slugOf = (s: string) => s.toLowerCase().replace(/^[a-z]+:\s*/, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "") || "note";
const quoted = (s: unknown) => JSON.stringify(String(s ?? ""));

/** The note's words for a finished research task. */
export function researchNote(t: WireTask, timeZone: string): { path: string; text: string } {
  const r = t.report!;
  const day = dayOf(t.closedAt ?? Date.now(), timeZone);
  const used = r.notesUsed ?? [];
  const text = [
    "---",
    `title: ${quoted(t.title)}`,
    `date: ${day}`,
    `task: ${quoted(`#${t.id}`)}`,
    ...(t.project ? [`project: ${String(t.project)}`] : []),
    `tags: [${[t.area, "research"].filter(Boolean).join(", ")}]`,
    "status: to-read",
    "---",
    "",
    `# ${t.title}`,
    "",
    ...(t.ask ? [`**Ask:** ${t.ask.words}`, ""] : []),
    ...(t.why ? [`**Why:** ${t.why.goal}`, ""] : []),
    "## Summary",
    "",
    r.changed,
    "",
    "## How it was checked",
    "",
    r.verified,
    "",
    "## Left",
    "",
    r.left,
    "",
    "## Vault notes used",
    "",
    ...(used.length ? used.map((u) => `- [[${u.replace(/\.md$/, "").split("/").pop()}]] (${u})`) : ["none found"]),
    "",
  ].join("\n");
  return { path: join("research", `${day}-${slugOf(t.title)}.md`), text };
}

/** Writes the note for a done research task and commits it; refuses any other task. Gives back the note's path. */
export function saveResearchNote(vault: string, t: WireTask, timeZone: string): string {
  if (t.status !== "done" || !t.research || !t.report) throw new Error(`#${t.id} is not a finished research task; no note is written for it`);
  const note = researchNote(t, timeZone);
  const file = join(vault, note.path);
  if (existsSync(file)) return note.path;
  writeTextSafe(file, note.text);
  /** A vault made by `superpower init` lists its research in index.md, newest first; any other index is left alone. */
  const index = join(vault, "index.md");
  const listed = existsSync(index) && readFileSync(index, "utf8").includes(RESEARCH_LIST);
  if (listed) {
    const name = note.path.replace(/\.md$/, "").split("/").pop()!;
    writeTextSafe(index, readFileSync(index, "utf8").replace(RESEARCH_LIST, `${RESEARCH_LIST}\n- [[${name}]] ${t.title} (#${t.id})`));
  }
  if (existsSync(join(vault, ".git"))) {
    const paths = [note.path, ...(listed ? ["index.md"] : [])];
    vaultCommit(vault, `Research note for #${t.id}: ${t.title}`, paths);
  }
  return note.path;
}

/** The step, standing: each research task that becomes done gets its note, and the task says where it went. */
export function startNoteStep(board: BoardClient, vault: string, timeZone: string, log: (line: string) => void = () => {}): Unsubscribe {
  let queue = Promise.resolve();
  return board.subscribe((e) => {
    if (e.type !== "task.status" || e.to !== "done") return;
    queue = queue.then(async () => {
      const t = await board.task(e.ref.id);
      if (!t.research) return;
      const path = saveResearchNote(vault, t, timeZone);
      await board.note(t.id, "memory", "finding", `Saved to the second brain as ${path}.`);
      log(`memory: #${t.id}'s research note is ${path}`);
    }).catch((err) => log(`memory: #${e.ref.id}'s note: ${(err as Error).message}`));
  });
}
