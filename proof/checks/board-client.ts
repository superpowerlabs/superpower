#!/usr/bin/env node
/**
 * ═══ THE BOARD'S TYPED CLIENT, OVER A REAL SOCKET ═══
 *
 * core/contracts/client.ts over common/socket.ts, against a stand-in task manager on a socket in a throwaway folder:
 * the requests go out by name, tasks come back checked, the feed's events come through as plain fields, and what this
 * version does not know (a renamed status, an unknown event) is refused out loud, never shown wrong in silence.
 * proof/guards/faults.mjs plants the old behaviour back ("behaviour: board …") and proves this file fails.
 *
 *   node proof/checks/board-client.ts
 */
import { mkdtempSync, rmSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boardClient, UnknownStatusError, type BoardEvent } from "../../core/index.ts";
import { lineSocket, SocketError } from "../../common/socket.ts";

let failed = 0;
function same(name: string, got: unknown, want: unknown): void {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed += 1;
  console.log(ok ? `ok    ${name}` : `FAIL  ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The stand-in task manager: what it answers to each request, what it pushes to the typed feed, and what it heard. */
const heard: { method: string; params: unknown }[] = [];
let tasks: unknown[] = [];
let feedServed = true;
let pushes: unknown[] = [];
const task = (id: number, status: string) => ({ id, title: `task ${id}`, description: "", status, notes: [], questions: [], runs: [], activity: [], createdAt: 1, updatedAt: 2 });

const dir = mkdtempSync(join(tmpdir(), "superpower-board-client-"));
const path = join(dir, "board.sock");
const server = net.createServer((s) => {
  s.setEncoding("utf8");
  let buf = "";
  s.on("data", (chunk: string) => {
    buf += chunk;
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const req = JSON.parse(buf.slice(0, nl)) as { id: number; method: string; params?: Record<string, unknown> };
      buf = buf.slice(nl + 1);
      heard.push({ method: req.method, params: req.params ?? null });
      const answer = (m: unknown) => s.write(JSON.stringify(m) + "\n");
      if (req.method === "board.subscribe") {
        if (!feedServed) { answer({ id: req.id, error: { message: "unknown method board.subscribe", code: "unknown" } }); continue; }
        answer({ id: req.id, result: true });
        for (const p of pushes) answer({ event: "board", data: p });
      } else if (req.method === "task.list") answer({ id: req.id, result: tasks });
      else if (req.method === "task.get") {
        const t = tasks.find((x) => (x as { id: number }).id === req.params?.id);
        answer(t ? { id: req.id, result: t } : { id: req.id, error: { message: `no task #${String(req.params?.id)}`, code: "not_found" } });
      } else answer({ id: req.id, result: { ok: true } });
    }
  });
});
await new Promise<void>((r) => server.listen(path, r));

try {
  const logs: string[] = [];
  const b = boardClient("lead", lineSocket(path, { name: "board lead", timeoutMs: 3000, retryMs: 60_000 }), { log: (l) => logs.push(l) });

  // ── requests and checked tasks ──
  tasks = [task(1, "open"), task(2, "in_progress"), task(3, "review")];
  same("board: the task list comes back typed", (await b.tasks()).map((t) => [t.id, t.status]), [[1, "open"], [2, "in_progress"], [3, "review"]]);
  same("board: a light list is asked for", heard.at(-1), { method: "task.list", params: { light: true } });
  tasks = [task(1, "open"), task(4, "reviewing")];
  let refused: unknown = null;
  try { await b.tasks(); } catch (e) { refused = e instanceof UnknownStatusError ? e.status : String(e); }
  same("board: a renamed status is refused out loud, never counted wrong", refused, "reviewing");
  let code: unknown = null;
  try { await b.task(99); } catch (e) { code = e instanceof SocketError ? e.code : String(e); }
  same("board: the task manager's error code is kept", code, "not_found");
  tasks = [task(2, "in_progress"), task(5, "open")];
  heard.length = 0;
  await b.pause(2, "owner");
  same("board: pausing a running task stops its agent", heard.map((h) => h.method), ["task.get", "task.reject"]);
  heard.length = 0;
  await b.pause(5, "owner");
  same("board: pausing a waiting task only holds it", heard.map((h) => h.method), ["task.get", "task.update"]);

  // ── the typed feed ──
  const ref = { board: "lead", id: 2 };
  pushes = [
    { type: "task.status", ref, from: "open", to: "in_progress", at: 1 },
    { type: "task.activity", ref, what: "running", target: "npm test", at: 2 },
    { type: "task.exploded", ref, at: 3 },
    { type: "task.status", ref, from: "in_progress", to: "reviewing", at: 4 },
    { type: "task.progress", ref: { board: "lead", id: 7 }, words: "half way", percent: 50, at: 5 },
  ];
  const heardEvents: BoardEvent[] = [];
  const stop = b.subscribe((e) => heardEvents.push(e));
  await wait(300);
  stop();
  same("board: the feed is asked for by its own request", heard.some((h) => h.method === "board.subscribe"), true);
  same("board: a status change arrives as fields", heardEvents.find((e) => e.type === "task.status"), { type: "task.status", ref, from: "open", to: "in_progress", at: 1 });
  same("board: an agent's step arrives as its kind and target", heardEvents.find((e) => e.type === "task.activity"), { type: "task.activity", ref, what: "running", target: "npm test", at: 2 });
  same("board: every known event arrives, in order", heardEvents.map((e) => e.type), ["task.status", "task.activity", "task.progress"]);
  same("board: an unknown event and an unknown status are dropped, and said", logs.filter((l) => /dropped/.test(l)).length, 2);

  const onlyTwo: BoardEvent[] = [];
  const stop2 = b.subscribe((e) => onlyTwo.push(e), { task: ref, types: ["task.status"] });
  await wait(300);
  stop2();
  same("board: a listener hears only the task and types it asked for", onlyTwo.map((e) => e.type), ["task.status"]);

  feedServed = false;
  logs.length = 0;
  const stop3 = b.subscribe(() => {});
  await wait(300);
  stop3();
  same("board: a task manager without the typed feed is said, not waited on in silence", logs.some((l) => /does not serve the typed feed/.test(l)), true);
} finally {
  server.close();
  rmSync(dir, { recursive: true, force: true });
}

console.log(failed ? `${failed} board client check(s) failed` : "all board client checks passed");
process.exit(failed ? 1 : 0);
