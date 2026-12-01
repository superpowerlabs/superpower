/**
 * ═══ THE BOARD'S FILES, AND ITS ONE WRITER ═══
 *
 * One folder per board:
 *   tasks/<n>.json   one file per task, written whole and renamed into place (common/files.ts)
 *   next.json        the number the next task gets
 *   history.jsonl    one line per change, oldest first (the board's `events` request reads it newest first)
 *   writer.lock      the process that writes this folder
 *
 * ONE WRITER. Opening a folder takes `writer.lock`, made only if it is not there yet. While the process named in it is
 * alive, a second board on the same folder is refused, so two processes never write the same tasks. A lock left by a
 * process that is gone (a crash) is taken over, and the log says so. the earlier task runner's store relied on there being one task manager
 * and had no lock (am/src/swarm/store.ts).
 *
 * A task file this version cannot read is named in the log and left out, never dropped in silence, and a note of a kind
 * this version does not know is kept as it is (core/contracts/task.ts Note).
 */
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeSync } from "node:fs";
import { join } from "node:path";
import { readJsonOr, writeJsonSafe } from "../common/files.ts";
import { isStatus } from "../core/index.ts";
import type { HistoryEntry, Lesson, WireTask } from "../core/index.ts";

/** Another live process writes this folder. */
export class SecondWriterError extends Error {
  pid: number;
  constructor(folder: string, pid: number) {
    super(`another board (process ${pid}) already writes ${folder}; only one may`);
    this.pid = pid;
  }
}

/** For the planted faults (proof/guards/faults.mjs) only. */
export const storeSeams = { now: (): number => Date.now() };

const alive = (pid: number): boolean => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
};

export class BoardStore {
  readonly folder: string;
  private readonly tasksDir: string;
  private readonly lockFile: string;
  private readonly tasks = new Map<number, WireTask>();
  private locked = false;
  private readonly log: (line: string) => void;

  constructor(folder: string, log: (line: string) => void = () => {}) {
    this.folder = folder;
    this.log = log;
    this.tasksDir = join(folder, "tasks");
    this.lockFile = join(folder, "writer.lock");
    mkdirSync(this.tasksDir, { recursive: true, mode: 0o700 });
    this.lock();
    this.load();
  }

  /** Takes the folder for this process, or refuses when a live process holds it. */
  private lock(): void {
    for (let tries = 0; tries < 2; tries += 1) {
      try {
        const fd = openSync(this.lockFile, "wx", 0o600);
        writeSync(fd, String(process.pid));
        closeSync(fd);
        this.locked = true;
        return;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
        const pid = Number(readFileSync(this.lockFile, "utf8").trim());
        /** Alive, this process included: a second board inside one process is a second writer too. */
        if (alive(pid)) throw new SecondWriterError(this.folder, pid);
        /** said plainly: a run that ended without stopping (a crash, a closed laptop) left its mark behind */
        this.log(`The last run didn't stop cleanly (its process ${pid} is gone); starting fresh, with every task as it was saved.`);
        rmSync(this.lockFile, { force: true });
      }
    }
    throw new Error(`board ${this.folder}: could not take the writer lock`);
  }

  /** Lets the folder go (the lock file is removed only when it is still this process's). */
  close(): void {
    if (!this.locked) return;
    this.locked = false;
    try { if (Number(readFileSync(this.lockFile, "utf8").trim()) === process.pid) rmSync(this.lockFile, { force: true }); } catch { /* already gone */ }
  }

  private load(): void {
    for (const f of readdirSync(this.tasksDir)) {
      if (!/^\d+\.json$/.test(f)) continue;
      const file = join(this.tasksDir, f);
      let t: WireTask;
      try { t = JSON.parse(readFileSync(file, "utf8")) as WireTask; } catch (e) { this.log(`board: task file ${file} could not be read (${String(e).slice(0, 120)}); left out until fixed`); continue; }
      if (typeof t?.id !== "number" || !isStatus(t.status)) { this.log(`board: task file ${file} has no number or a status this version does not know (${JSON.stringify(t?.status)}); left out until fixed`); continue; }
      this.tasks.set(t.id, { ...t, notes: t.notes ?? [], questions: t.questions ?? [], runs: t.runs ?? [], activity: t.activity ?? [] });
    }
  }

  /** The next task number, kept on disk so a number is never given twice, even after tasks are removed. */
  nextId(): number {
    const kept = readJsonOr(join(this.folder, "next.json"), { next: 0 }).next;
    const next = Math.max(kept, 1, ...[...this.tasks.keys()].map((k) => k + 1));
    writeJsonSafe(join(this.folder, "next.json"), { next: next + 1 });
    return next;
  }

  all(): WireTask[] { return [...this.tasks.values()].sort((a, b) => a.id - b.id); }
  get(id: number): WireTask | undefined { return this.tasks.get(id); }

  /** Saves the task: on disk first, then the copy everyone reads. */
  save(t: WireTask): WireTask {
    if (!this.locked) throw new Error(`board ${this.folder}: closed; nothing more is written`);
    t.updatedAt = storeSeams.now();
    writeJsonSafe(join(this.tasksDir, `${t.id}.json`), t);
    this.tasks.set(t.id, t);
    return t;
  }

  /** One lesson, written to disk at once (lessons.jsonl), so a miss the owner flags is never lost. */
  lesson(l: Lesson): void {
    appendFileSync(join(this.folder, "lessons.jsonl"), JSON.stringify(l) + "\n", { mode: 0o600 });
  }
  lessons(limit = 200): Lesson[] {
    const file = join(this.folder, "lessons.jsonl");
    if (!existsSync(file)) return [];
    const out: Lesson[] = [];
    for (const line of readFileSync(file, "utf8").split("\n")) { if (!line.trim()) continue; try { out.push(JSON.parse(line) as Lesson); } catch { /* a torn line */ } }
    return out.slice(-limit).reverse();
  }

  /** One line of history. */
  append(e: HistoryEntry): void {
    appendFileSync(join(this.folder, "history.jsonl"), JSON.stringify(e) + "\n", { mode: 0o600 });
  }

  /** History newest first, for one task or all; a torn line is skipped. */
  history(limit = 200, task?: number): HistoryEntry[] {
    const file = join(this.folder, "history.jsonl");
    if (!existsSync(file)) return [];
    const out: HistoryEntry[] = [];
    for (const line of readFileSync(file, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try { const e = JSON.parse(line) as HistoryEntry; if (task === undefined || e.task === task) out.push(e); } catch { /* a torn line */ }
    }
    return out.slice(-limit).reverse();
  }
}
