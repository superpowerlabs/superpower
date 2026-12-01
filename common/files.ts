// The ONE home of safe file writes: a file is written whole to a temporary name beside it, then renamed over the
// old one, so a reader or a crash never sees half a file. Only its owner can read it (0600), in a folder only its owner
// can open (0700). Anywhere else that renames a file over another is a second home (proof/guards/one-home.mjs).
//
// Moved, not rewritten, from am src/swarm/store.ts writeJsonAtomic (its temporary name, with the process and a random
// part, so two writers never share one) and the earlier chat front src/util.mjs StateFile.save (the 0700 folder) and its load.
// Behaviour checks: proof/checks/common.ts.
import { cpSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** Write `text` to `file` safely: whole, then renamed into place. */
export function writeTextSafe(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 7)}`;
  writeFileSync(tmp, text, { mode: 0o600 });
  renameSync(tmp, file);
}

/** Write `data` as JSON to `file` safely. */
export function writeJsonSafe(file: string, data: unknown): void {
  writeTextSafe(file, JSON.stringify(data, null, 2) + "\n");
}

/** A JSON file's contents laid over `empty`; `empty` alone when the file is missing or unreadable (a first start). */
export function readJsonOr<T extends object>(file: string, empty: T): T {
  try { return { ...empty, ...JSON.parse(readFileSync(file, "utf8")) }; } catch { return { ...empty }; }
}

/** Moves a file or folder to `to` (its folder made), as one rename; across two disks, copied whole and then
 *  removed from where it was. */
export function moveInto(from: string, to: string): void {
  mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
  try { renameSync(from, to); } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EXDEV") throw e;
    cpSync(from, to, { recursive: true });
    rmSync(from, { recursive: true, force: true });
  }
}
