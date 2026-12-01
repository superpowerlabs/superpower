// The board as its own program: it opens a board's folder, takes its one-writer lock and answers on a local
// socket in the wire the client speaks, until it is told to stop.
//
//   node bin/board.ts <board name> <folder> <socket file>
//
// It says "board <name> ready on <socket>" once it answers. A second board on a folder another live board writes is
// refused: it says why and stops with exit 3. The back process (back.ts) starts it from the install's board settings.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { boardShape, SecondWriterError, serveBoard, shapeProblem, stampShape, TaskBoard } from "../board/index.ts";

const [name, folder, socket] = process.argv.slice(2);
if (!name || !folder || !socket) {
  console.log("usage: node bin/board.ts <board name> <folder> <socket file>");
  process.exit(1);
}
/** Only a folder in the shape this release reads; a new one is stamped with it. */
const shape = shapeProblem(folder);
if (shape) { console.log(`board ${name} not started: ${shape}`); process.exit(4); }
let board: TaskBoard;
try {
  board = new TaskBoard(name, folder, (line) => console.log(line));
  if (!existsSync(join(folder, "version.json"))) stampShape(folder, boardShape());
} catch (e) {
  console.log((e as Error).message);
  process.exit(e instanceof SecondWriterError ? 3 : 1);
}
const served = await serveBoard(board, socket, (line) => console.log(line));
console.log(`board ${name} ready on ${socket}`);
const stop = async () => { await served.close(); board.close(); process.exit(0); };
process.on("SIGTERM", () => void stop());
process.on("SIGINT", () => void stop());
