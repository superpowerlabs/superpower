// board: keeps the tasks and publishes what changes (README.md). Others reach it through its wire (serve.ts)
// and the typed client in core/contracts/client.ts, never by importing these files.
export const part = "board";

export { BoardError, etaOf, TaskBoard } from "./board.ts";
export { BoardStore, SecondWriterError } from "./store.ts";
export { serveBoard, type Served } from "./serve.ts";
export { BOARD_STEPS, boardShape, runBoardSteps, shapeOf, shapeProblem, stampShape, type BoardStep } from "./migrate.ts";
