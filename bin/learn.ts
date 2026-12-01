// The learning loop, run once: the root cause of the lessons since its last run, put on the board as tasks for
// the manager. The back runs the same every day at the install's learn.rootCauseAt; this runs it now.
//
//   node bin/learn.ts root-cause
//
// It remembers when it last ran in learn.json in the install's data folder, so a lesson is proposed once.
import { join } from "node:path";
import { lineSocket } from "../common/socket.ts";
import { readJsonOr, writeJsonSafe } from "../common/files.ts";
import { install } from "../config/index.ts";
import { boardClient, type Install } from "../core/index.ts";
import { runRootCause } from "../learn/index.ts";

/** One run against the install's board; gives back what it put on the board. */
export async function rootCauseNow(inst: Install, say: (line: string) => void): Promise<number[]> {
  const state = join(inst.paths.data, "learn.json");
  const { lastRun } = readJsonOr(state, { lastRun: 0 });
  const board = boardClient(inst.board.name, lineSocket(inst.board.socket, { name: `board ${inst.board.name}`, timeoutMs: 20_000 }), { log: say });
  const started = Date.now();
  const names = Object.fromEntries(Object.entries(inst.projects).map(([id, p]) => [id, p.name]));
  const made = await runRootCause(board, lastRun, names);
  writeJsonSafe(state, { lastRun: started });
  say(`root cause: ${made.length ? `proposed ${made.map((n) => `#${n}`).join(", ")}` : "nothing new to propose"}`);
  return made;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (process.argv[2] !== "root-cause") { console.log("usage: node bin/learn.ts root-cause"); process.exit(1); }
  try { await rootCauseNow(install(), (l) => console.log(l)); process.exit(0); } catch (e) { console.log((e as Error).message); process.exit(1); }
}
