// The data steps of this release, run by `superpower update` (bin/update.ts) once the new release is in place,
// and only from it: the settings first (config/migrate.ts), so the install can be read, then the move of
// Superpower's own data to the folders the settings now name (config/datahome.ts), then the board's folder
// (board/migrate.ts). It prints one line a step ("step …") and "data up to date", or what failed (exit 1). It touches
// only the install file, the board's folder and Superpower's own items in its data folders: never the vault, never a
// project's folder. Each move is written to SUPERPOWER_MOVES (the update's backup folder) so a put-back can undo it;
// a failure here undoes the moves itself before it says so.
//
//   node bin/migrate.ts
import { readFileSync } from "node:fs";
import { writeJsonSafe } from "../common/files.ts";
import { join } from "node:path";
import { runBoardSteps } from "../board/index.ts";
import { backupsFolder, install, installFile, moveBack, moveDataHome, resetInstall, runConfigSteps } from "../config/index.ts";

const file = installFile();
const record = process.env.SUPERPOWER_MOVES || join(backupsFolder(), `moves-${Date.now()}.json`);
const settingsBefore = readFileSync(file, "utf8");
try {
  const before = JSON.parse(settingsBefore) as Record<string, unknown>;
  const done = runConfigSteps(file);
  const after = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  resetInstall();
  const inst = install();
  done.push(...moveDataHome(before, after, inst.board.name, record));
  done.push(...runBoardSteps(inst.board.folder));
  for (const d of done) console.log(`step ${d}`);
  console.log(`data up to date${done.length ? "" : " (no step to run)"}`);
} catch (e) {
  const back = (() => { try { return moveBack(record); } catch { return -1; } })();
  if (back >= 0) writeJsonSafe(file, JSON.parse(settingsBefore)); // the settings as they were, to match the data
  console.log(`a data step failed: ${(e as Error).message}${back > 0 ? ` (the ${back} item${back === 1 ? "" : "s"} moved were moved back)` : back < 0 ? " (MOVING THE DATA BACK FAILED; the moves are listed in " + record + ")" : ""}`);
  process.exit(1);
}
