/**
 * ═══ THE BOARD ON ITS LOCAL SOCKET, IN THE WIRE'S CLIENT SPEAKS ═══
 *
 * One JSON object per line (core/contracts/board.ts WireRequest / WireResponse / WirePush). A request is answered with
 * its own id; a refusal keeps its code. "board.subscribe" answers true and then pushes every board event on that
 * connection as `{ event: "board", data }`, plain fields, never sentences.
 *
 * The names are the ones today's task manager answers to (am/src/swarm/service.ts), so a front built on the client
 * talks to either. The socket file is made readable by its owner only.
 */
import { chmodSync, rmSync } from "node:fs";
import net from "node:net";
import { FEED_PUSH, FEED_REQUEST, type WireRequest } from "../core/index.ts";
import { BoardError, TaskBoard } from "./board.ts";

type Params = Record<string, unknown>;

/** Each request name and what answers it. */
function methods(b: TaskBoard): Record<string, (p: Params) => unknown> {
  const id = (p: Params) => {
    if (typeof p.id !== "number") throw new BoardError("missing id (a whole number)", "bad_request");
    return p.id;
  };
  return {
    ping: () => "pong",
    summary: () => b.summary(),
    "task.list": (p) => b.list(p.light === true),
    "task.get": (p) => b.task(id(p)),
    "task.create": (p) => b.create(p),
    "task.update": (p) => b.update(p),
    "task.dispatch": (p) => b.dispatch(p),
    "task.claim": (p) => b.claim(p),
    "task.claim.renew": (p) => b.renew(p),
    "task.block": (p) => b.block(p),
    "task.wake": (p) => b.wake(p),
    "lessons.list": (p) => b.lessons(p),
    "task.reassign": (p) => b.reassign(p),
    "task.note": (p) => b.note(p),
    "task.progress": (p) => b.progress(p),
    "task.eta": (p) => b.eta(p),
    "task.activity": (p) => b.activity(p),
    "task.ask": (p) => b.ask(p),
    "task.answer": (p) => b.answer(p),
    "task.report": (p) => b.report(p),
    "task.approve": (p) => b.approve(p),
    "task.reject": (p) => b.reject(p),
    "task.cancel": (p) => b.cancel(p),
    "task.run.start": (p) => b.runStart(p),
    "task.run.end": (p) => b.runEnd(p),
    events: (p) => b.events(typeof p.limit === "number" ? p.limit : 100, typeof p.taskId === "number" ? p.taskId : undefined),
    /** No models are chosen on this board yet: the workers' step brings them. */
    "models.get": () => ({}),
  };
}

export interface Served { close(): Promise<void> }

/** Serves `board` on the socket file `path` (an old socket file left there is replaced). */
export async function serveBoard(board: TaskBoard, path: string, log: (line: string) => void = () => {}): Promise<Served> {
  const table = methods(board);
  const open = new Set<net.Socket>();
  rmSync(path, { force: true });
  const server = net.createServer((s) => {
    open.add(s);
    s.setEncoding("utf8");
    let buf = "";
    let stopFeed: (() => void) | undefined;
    const send = (m: unknown) => { if (!s.destroyed) s.write(JSON.stringify(m) + "\n"); };
    s.on("data", (chunk: string) => {
      buf += chunk;
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        if (!line.trim()) continue;
        let req: WireRequest;
        try { req = JSON.parse(line) as WireRequest; } catch { send({ id: 0, error: { message: "a line that is not a request", code: "bad_request" } }); continue; }
        if (req.method === FEED_REQUEST) {
          stopFeed?.();
          stopFeed = board.listen((e) => send({ event: FEED_PUSH, data: e }));
          send({ id: req.id, result: true });
          continue;
        }
        const run = table[req.method];
        if (!run) { send({ id: req.id, error: { message: `unknown method ${req.method}`, code: "no_method" } }); continue; }
        try { send({ id: req.id, result: run(req.params ?? {}) ?? null }); } catch (e) {
          const code = e instanceof BoardError ? e.code : "error";
          if (!(e instanceof BoardError)) log(`board: ${req.method} failed: ${(e as Error).message}`);
          send({ id: req.id, error: { message: (e as Error).message, code } });
        }
      }
    });
    const done = () => { stopFeed?.(); open.delete(s); };
    s.on("close", done);
    s.on("error", done);
  });
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(path, () => resolve()); });
  chmodSync(path, 0o600);
  return {
    close: () => new Promise<void>((resolve) => {
      for (const s of open) s.destroy();
      server.close(() => { rmSync(path, { force: true }); resolve(); });
    }),
  };
}
