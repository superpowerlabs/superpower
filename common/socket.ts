// Talking to a local program over its file socket, one JSON object per line: a request and its answer, and a
// long-lived connection that hears what the program pushes. It knows nothing about tasks; core/contracts/client.ts
// turns it into the board's typed client.
//
// Moved, not rewritten, from the earlier chat front src/board-am.mjs (AmBoard.call and AmBoard.follow), the copy of the earlier task runner's own client
// that the earlier chat front kept. Two changes on the way: the error code the program sends is kept on the error (the earlier chat front's copy
// dropped it), and `follow` hands on the program's answers too, so a caller hears when its subscribe request is
// refused instead of waiting for pushes that never come.
import net from "node:net";

/** What the program sends back: an answer to request `id`, or a push. */
export interface LineMessage { id?: number; result?: unknown; error?: { message: string; code?: string }; event?: string; data?: unknown }

/** An error the program answered with, its code kept. */
export class SocketError extends Error {
  code: string;
  constructor(message: string, code = "error") { super(message); this.code = code; }
}

export interface LineSocket {
  /** One request on its own connection (a whole task list is megabytes; a fresh connection keeps it simple). */
  call(method: string, params?: Record<string, unknown>): Promise<unknown>;
  /**
   * Sends `method` on a long-lived connection and hands every message after it to `onMessage`: its answer, then each
   * push. Reconnects every `retryMs` while the program is down. Returns a stop function.
   */
  follow(method: string, onMessage: (m: LineMessage) => void): () => void;
}

/** `name` says whose socket it is in errors ("board lead"). */
export function lineSocket(path: string, { name = path, timeoutMs = 20_000, retryMs = 10_000, log = (_line: string) => {} }: { name?: string; timeoutMs?: number; retryMs?: number; log?: (line: string) => void } = {}): LineSocket {
  return {
    call(method, params = {}) {
      return new Promise((resolve, reject) => {
        const s = net.createConnection(path);
        const parts: string[] = [];
        const timer = setTimeout(() => { s.destroy(); reject(new SocketError(`${name}: no answer to ${method} in ${timeoutMs / 1000} s`, "timeout")); }, timeoutMs);
        s.setEncoding("utf8");
        s.on("connect", () => s.write(JSON.stringify({ id: 1, method, params }) + "\n"));
        s.on("error", (e: NodeJS.ErrnoException) => { clearTimeout(timer); reject(new SocketError(`${name} unreachable: ${e.code ?? e.message}`, "unreachable")); });
        s.on("data", (chunk: string) => {
          const nl = chunk.indexOf("\n");
          if (nl < 0) { parts.push(chunk); return; }
          parts.push(chunk.slice(0, nl));
          const line = parts.join("");
          parts.length = 0;
          let msg: LineMessage;
          try { msg = JSON.parse(line) as LineMessage; } catch { return; }
          if (msg.id !== 1) return; // a pushed event on this connection
          clearTimeout(timer);
          s.end();
          if (msg.error) reject(new SocketError(`${name}: ${msg.error.message}`, msg.error.code));
          else resolve(msg.result);
        });
      });
    },
    follow(method, onMessage) {
      let s: net.Socket | undefined;
      let stopped = false;
      let timer: NodeJS.Timeout | undefined;
      const open = () => {
        if (stopped) return;
        s = net.createConnection(path);
        s.setEncoding("utf8");
        let partial = "";
        s.on("connect", () => { log(`${name}: following changes`); s?.write(JSON.stringify({ id: 1, method }) + "\n"); });
        s.on("data", (chunk: string) => {
          partial += chunk;
          let nl: number;
          while ((nl = partial.indexOf("\n")) >= 0) {
            const line = partial.slice(0, nl);
            partial = partial.slice(nl + 1);
            let m: LineMessage;
            try { m = JSON.parse(line) as LineMessage; } catch { continue; }
            onMessage(m);
          }
        });
        s.on("error", () => {});
        s.on("close", () => { if (!stopped) { log(`${name}: connection lost, again in ${retryMs / 1000} s`); timer = setTimeout(open, retryMs); } });
      };
      open();
      return () => { stopped = true; clearTimeout(timer); s?.destroy(); };
    },
  };
}
