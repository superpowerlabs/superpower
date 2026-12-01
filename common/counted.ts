// The ONE way Superpower calls an outside service: every call goes through countedFetch, which notes the service,
// when, how long it took, its status, and whether it failed or was refused (status 401, 403 or 429). Never the address,
// the key or anything sent or answered. The notes go in one file per day in the folder countCallsIn names (the install's
// data folder, set by each process as it starts), a line each, added at the end, so several processes can count at
// once. The back reads them for the services' stats (bin/service-stats.ts); nothing else reads them.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
/** One counted call: core's CountedCall (core/contracts/service-stats.ts), written out here because common imports
 *  only Node's own modules. */
interface CountedCall { s: string; at: number; ms: number; status: number; refused?: boolean; failed?: boolean }

let folder: string | null = null;

/** Where this process's calls are counted; until it is set, calls are made but not counted. */
export function countCallsIn(dir: string | null): void { folder = dir; }

const fileOf = (dir: string, at: number) => join(dir, `calls-${new Date(at).toISOString().slice(0, 10)}.jsonl`);

/** Notes one call. */
export function countCall(c: CountedCall): void {
  if (!folder) return;
  try {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    appendFileSync(fileOf(folder, c.at), JSON.stringify(c) + "\n", { mode: 0o600 });
  } catch { /* a call is never stopped by its count */ }
}

/** fetch, counted under `service`. */
export async function countedFetch(service: string, url: string | URL, init?: RequestInit): Promise<Response> {
  const at = Date.now();
  try {
    const res = await fetch(url, init);
    countCall({ s: service, at, ms: Date.now() - at, status: res.status, ...([401, 403, 429].includes(res.status) ? { refused: true } : res.status >= 500 ? { failed: true } : {}) });
    return res;
  } catch (e) {
    countCall({ s: service, at, ms: Date.now() - at, status: 0, failed: true });
    throw e;
  }
}

/** The calls counted since `since`. */
export function countedCalls(dir: string, since: number): CountedCall[] {
  if (!existsSync(dir)) return [];
  const first = new Date(since).toISOString().slice(0, 10);
  const out: CountedCall[] = [];
  for (const f of readdirSync(dir).filter((n) => /^calls-\d{4}-\d\d-\d\d\.jsonl$/.test(n) && n.slice(6, 16) >= first)) {
    for (const line of readFileSync(join(dir, f), "utf8").split("\n")) {
      if (!line) continue;
      try { const c = JSON.parse(line) as CountedCall; if (c.at >= since) out.push(c); } catch { /* a half-written line */ }
    }
  }
  return out;
}

/** The day files older than `days` deleted (only the ones this file names). */
export function pruneCounted(dir: string, days: number, now = Date.now()): void {
  if (!existsSync(dir)) return;
  const keep = new Date(now - days * 86_400_000).toISOString().slice(0, 10);
  for (const f of readdirSync(dir)) if (/^calls-\d{4}-\d\d-\d\d\.jsonl$/.test(f) && f.slice(6, 16) < keep) rmSync(join(dir, f));
}
