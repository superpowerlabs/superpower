/**
 * ═══ THE SERVICES PAGE ═══
 *
 * A read-only web page on this machine only (127.0.0.1, the install's front.port), one card per outside service with
 * a small line of its last 7 days, as the owner saw it in the mockup: health, use against the limit, speed, failed and
 * refused calls, cost this month, where the numbers come from, and the open alerts below. It reads the services' one
 * stats store (bin/service-stats.ts) each time it is opened; it keeps nothing and changes nothing. No key is ever in the
 * store, and the page goes through the secret hider anyway.
 *
 *   GET /                 the page (it reloads itself every minute)
 *   GET /services.json    the store as it is
 */
import { createServer, type Server } from "node:http";
import { readJsonOr } from "../common/files.ts";
import { hideSecrets } from "../common/secrets.ts";
import { clockTime, longText, whenShort } from "../common/time.ts";
import { emptyStore, fmtNum, KEY_ENDS_SOON, type ServiceIssue, type ServiceStat, type ServiceStore } from "../core/index.ts";

const esc = (s: unknown) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The small line of the last 7 days, drawn in the page. */
export function lineOf(values: number[], color: string, w = 380, h = 44): string {
  if (!values.length) return `<svg viewBox="0 0 ${w} ${h}" class="line"></svg>`;
  const top = Math.max(...values, 1e-9), step = values.length > 1 ? w / (values.length - 1) : w;
  const pts = values.map((v, i) => `${(i * step).toFixed(1)},${(h - 4 - (v / top) * (h - 8)).toFixed(1)}`).join(" ");
  return `<svg viewBox="0 0 ${w} ${h}" class="line" preserveAspectRatio="none"><polyline fill="none" stroke="${color}" stroke-width="2" points="${pts}"/></svg>`;
}

/** The worst first: a key refused or ending, failing, then a limit (95% before 80%), then a spend jump. */
const WORST: Record<ServiceIssue["kind"], number> = { key: 0, failing: 1, limit: 2, spend: 3 };

/** The card's badge. A service with an open alert never looks healthy: the badge is its worst open alert, in that
 *  alert's colour (the same issues the chat alerts come from); only a service with none shows its use or "healthy". */
export function badgeOf(s: ServiceStat, open: ServiceIssue[], timeZone: string): { words: string; tone: "good" | "warn" | "bad" | "none" } {
  if (s.state === "missing") return { words: "missing", tone: "none" };
  const worst = open.filter((i) => i.service === s.name).sort((x, y) => WORST[x.kind] - WORST[y.kind] || y.id.localeCompare(x.id))[0];
  if (worst) {
    if (worst.id.endsWith(":key-ends")) return { words: s.keyEnds !== undefined && s.keyEnds > Date.now() ? `key ends ${whenShort(s.keyEnds, timeZone).split(" ")[0]}` : "key ended", tone: "bad" };
    if (worst.kind === "key") return { words: /refused/i.test(s.said) ? "key refused" : "to fix", tone: "bad" };
    if (worst.kind === "failing") return { words: "failing", tone: "bad" };
    if (worst.kind === "limit") return { words: `${s.use.pct ?? ""}% used`, tone: "warn" };
    return { words: "spend jump", tone: "warn" };
  }
  if (s.state === "broken") return { words: "to fix", tone: "bad" };
  if (s.use.pct !== undefined) return { words: `${s.use.pct}% used`, tone: "good" };
  return { words: "healthy", tone: "good" };
}

function card(s: ServiceStat, open: ServiceIssue[], timeZone: string): string {
  const b = badgeOf(s, open, timeZone);
  const color = b.tone === "bad" ? "#f87171" : b.tone === "warn" ? "#fbbf24" : b.tone === "good" ? "#4ade80" : "#9ca3af";
  const u = s.use;
  if (s.state === "missing") return `<div class="card"><div class="head"><b>${esc(s.title)}</b><span class="badge none">missing</span></div><p class="dim">${esc(s.said)}</p><p class="dim">Fix: superpower connect ${esc(s.name)}</p></div>`;
  const useLine = u.limit !== undefined ? `${fmtNum(u.inPeriod ?? 0)} of ${fmtNum(u.limit)} ${esc(u.unit)} this ${esc(u.per)}` : `${fmtNum(u.today)} ${esc(u.unit)} today · ${fmtNum(u.month)} this month`;
  const cost = s.cost.monthUsd === null ? "cost not known" : `$${s.cost.monthUsd.toFixed(2)} this month`;
  const bar = u.pct !== undefined ? `<div class="bar"><i style="width:${Math.min(100, u.pct)}%;background:${color}"></i></div>` : "";
  const values = s.cost.source.startsWith("the provider") ? s.cost.days : u.days;
  return `<div class="card"><div class="head"><b>${esc(s.title)}</b><span class="badge ${b.tone}">${esc(b.words)}</span></div>${bar}
<div class="row"><span>${useLine}</span><span class="dim">${esc(cost)}</span></div>
${lineOf(values, color)}
<div class="row small"><span>Speed ${s.speed.middleMs === null ? "–" : `${s.speed.middleMs} ms`}${s.speed.slowMs !== null ? ` (slow end ${s.speed.slowMs} ms)` : ""}</span><span>Failed or refused ${(s.errors.rate * 100).toFixed(1)}%</span><span class="dim">${esc(u.source)}</span></div>
${s.state === "broken" ? `<p class="bad small">${esc(s.said)} · Fix: superpower connect ${esc(s.name)}</p>` : u.share ? `<p class="dim small">${esc(u.share)}</p>` : ""}
${s.keyEnds ? `<p class="${s.keyEnds - Date.now() < KEY_ENDS_SOON ? "bad" : "dim"} small">Key ends ${esc(longText(s.keyEnds, timeZone))}</p>` : ""}</div>`;
}

/** The whole page from the store. */
export function pageOf(store: ServiceStore, timeZone: string): string {
  const clock = (ms: number) => clockTime(ms, timeZone);
  const cards = store.services.map((s) => card(s, store.issues, timeZone)).join("\n");
  const alerts = store.issues.map((i) => `<div class="alert ${i.kind === "limit" || i.kind === "spend" ? "warn" : "bad"}">${i.kind === "limit" || i.kind === "spend" ? "⚠" : "❌"} ${esc(i.words)} <span class="dim">since ${esc(clock(i.since))} · sent to chat once</span>${i.todo ? `<div class="todo">What to do: ${esc(i.todo)}.</div>` : ""}</div>`).join("\n");
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="refresh" content="60"><title>Superpower: connected services</title>
<style>body{background:#0d1117;color:#e6edf3;font:14px/1.45 -apple-system,Segoe UI,Helvetica,Arial,sans-serif;margin:0;padding:28px}
h1{font-size:22px;margin:0}.sub{color:#8b949e;margin:4px 0 18px}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(400px,1fr));gap:16px}
.card{background:#161b22;border:1px solid #30363d;border-radius:12px;padding:14px 16px}.head{display:flex;justify-content:space-between;align-items:center;margin-bottom:8px}
.head b{font-size:16px}.badge{font-size:12px;padding:2px 8px;border-radius:10px}.good{color:#4ade80;background:#12321f}.warn{color:#fbbf24;background:#3a2c0b}
.bad{color:#f87171}.badge.bad{background:#3b1414}.none{color:#9ca3af;background:#21262d}.bar{height:8px;background:#21262d;border-radius:4px;overflow:hidden;margin:6px 0}
.bar i{display:block;height:100%}.row{display:flex;justify-content:space-between;gap:12px;margin:4px 0}.small{font-size:12.5px;color:#c9d1d9}.dim{color:#8b949e}
.line{width:100%;height:44px;margin:6px 0}.alerts{margin-top:18px;display:grid;gap:8px}.alert{padding:9px 12px;border-radius:8px;background:#161b22;border-left:3px solid}
.alert .todo{margin-top:4px}.alert.warn{border-color:#fbbf24;background:#2a2210}.alert.bad{border-color:#f87171;background:#2a1414}p{margin:6px 0}</style></head><body>
<h1>Connected services</h1><div class="sub">${store.at ? `Use, speed, errors and cost · read ${esc(clock(store.at))} · this page changes nothing` : "Not read yet: the back reads the services every 15 minutes after it starts."}</div>
<div class="grid">${cards}</div>
<div class="alerts">${alerts || '<div class="dim">No open alerts.</div>'}</div></body></html>`;
  return hideSecrets(html);
}

/** The page served on 127.0.0.1 only; anything but reading it is refused. */
export function startPage(port: number, storeFile: string, timeZone: string, log: (line: string) => void): Server {
  const server = createServer((req, res) => {
    if (req.method !== "GET") { res.writeHead(405, { allow: "GET" }); res.end("This page only shows; nothing can be changed here."); return; }
    const store = readJsonOr(storeFile, emptyStore());
    if (req.url === "/services.json") { res.writeHead(200, { "content-type": "application/json" }); res.end(hideSecrets(JSON.stringify({ at: store.at, services: store.services, issues: store.issues }))); return; }
    if (req.url !== "/" && req.url !== "/services") { res.writeHead(404); res.end("not here"); return; }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(pageOf(store, timeZone));
  });
  server.on("error", (e) => log(`services page: not started on port ${port} (${(e as Error).message})`));
  server.listen(port, "127.0.0.1", () => log(`services page: http://127.0.0.1:${port}/`));
  return server;
}
