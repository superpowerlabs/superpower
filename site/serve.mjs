#!/usr/bin/env node
// Superpower's landing page: serves site/dist/ and the downloads folder on this computer only (the public link is
// a Cloudflare tunnel in front of it). No packages. Downloads can be resumed (one byte range per ask).
//   node site/serve.mjs        PORT (default 4620), SUPERPOWER_DOWNLOADS (as build.mjs)
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { basename, dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DIST = join(dirname(fileURLToPath(import.meta.url)), "dist");
const DOWNLOADS = process.env.SUPERPOWER_DOWNLOADS ?? join(homedir(), "superpower-downloads");
const PORT = Number(process.env.PORT ?? 4620);
const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".png": "image/png", ".md": "text/plain; charset=utf-8", ".txt": "text/plain; charset=utf-8", ".zip": "application/zip", ".AppImage": "application/octet-stream", ".deb": "application/vnd.debian.binary-package", ".yml": "text/yaml; charset=utf-8" };

/** The file an address names: the page's own files, or one file of the downloads folder (never a folder, never "..") */
function fileFor(pathname) {
  let p; try { p = decodeURIComponent(pathname); } catch { return null; }
  if (p === "/") return join(DIST, "index.html");
  const m = /^\/downloads\/([^/]+)$/.exec(p);
  if (m) return m[1].startsWith(".") ? null : join(DOWNLOADS, basename(m[1]));
  const name = p.slice(1);
  return /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(name) ? join(DIST, name) : null;
}

createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://x");
  const file = req.method === "GET" || req.method === "HEAD" ? fileFor(url.pathname) : null;
  if (!file || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(file === null && req.method !== "GET" && req.method !== "HEAD" ? 405 : 404, { "content-type": "text/plain" }); res.end("Not found\n"); return; }
  const size = statSync(file).size;
  const isDownload = file.startsWith(DOWNLOADS);
  const head = {
    "content-type": TYPES[extname(file)] ?? "application/octet-stream",
    "accept-ranges": "bytes",
    "cache-control": isDownload ? "public, max-age=300" : "no-cache",
    "x-content-type-options": "nosniff",
    ...(isDownload && !file.endsWith(".txt") ? { "content-disposition": `attachment; filename="${basename(file)}"` } : {}),
  };
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
  let start = 0, end = size - 1, status = 200;
  if (range && (range[1] || range[2])) {
    start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start > end || start >= size) { res.writeHead(416, { "content-range": `bytes */${size}` }); res.end(); return; }
    status = 206; head["content-range"] = `bytes ${start}-${end}/${size}`;
  }
  head["content-length"] = String(end - start + 1);
  res.writeHead(status, head);
  if (req.method === "HEAD") { res.end(); return; }
  createReadStream(file, { start, end }).pipe(res);
}).listen(PORT, "127.0.0.1", () => console.log(`superpower site: http://127.0.0.1:${PORT}/ (downloads from ${DOWNLOADS})`));
