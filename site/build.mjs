#!/usr/bin/env node
// Superpower's landing page: writes site/dist/ from index.template.html and style.css, with each download's real
// name, size and checksum read from the downloads folder, and SHA256SUMS.txt beside the downloads. No packages.
//   node site/build.mjs        SUPERPOWER_DOWNLOADS=<folder> (default ~/superpower-downloads)
//                              SUPERPOWER_GITHUB_URL=<link> once the repository is public (until then: "coming soon")
import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync, copyFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SITE = dirname(fileURLToPath(import.meta.url));
const REPO = join(SITE, "..");
const DIST = join(SITE, "dist");
export const DOWNLOADS = process.env.SUPERPOWER_DOWNLOADS ?? join(homedir(), "superpower-downloads");
const GITHUB = process.env.SUPERPOWER_GITHUB_URL ?? "";
const version = JSON.parse(readFileSync(join(REPO, "desktop/package.json"), "utf8")).version;

/** The downloads the page offers, newest version's file for each, as the desktop build names them (desktop/package.json). */
export const KINDS = [
  { id: "mac-arm64", title: "Mac · Apple silicon", note: "M1, M2, M3, M4 and later", match: /^Superpower-[\d.]+-mac-arm64\.zip$/ },
  { id: "mac-x64", title: "Mac · Intel", note: "Macs from before late 2020", match: /^Superpower-[\d.]+-mac-x64\.zip$/ },
  { id: "linux-deb", title: "Linux · Ubuntu, Debian", note: "Double-click to install, 64-bit", match: /^Superpower-[\d.]+-linux-amd64\.deb$/ },
  { id: "linux", title: "Linux · other", note: "AppImage, 64-bit", match: /^Superpower-[\d.]+\.AppImage$/ },
];
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const mb = (n) => `${Math.round(n / 1_000_000)} MB`;
const sha256 = (file) => new Promise((done, fail) => { const h = createHash("sha256"); createReadStream(file).on("data", (b) => h.update(b)).on("end", () => done(h.digest("hex"))).on("error", fail); });
const newest = (names) => names.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0];

const files = existsSync(DOWNLOADS) ? readdirSync(DOWNLOADS) : [];
const found = [];
for (const k of KINDS) {
  const name = newest(files.filter((f) => k.match.test(f)));
  if (!name) { console.error(`build: no ${k.title} file in ${DOWNLOADS}; its card says "not built yet"`); found.push({ ...k, name: null }); continue; }
  const path = join(DOWNLOADS, name);
  found.push({ ...k, name, size: statSync(path).size, sum: await sha256(path) });
}
const cards = found.map((k) => k.name === null
  ? `      <div class="card soon-card" data-file="${k.id}"><h3>${esc(k.title)}</h3><p class="meta">Not built yet</p></div>`
  : [`      <div class="card" data-file="${k.id}">`,
    `        <h3>${esc(k.title)}</h3>`,
    `        <p class="meta">${esc(k.note)} · ${mb(k.size)}</p>`,
    `        <a class="button primary" href="downloads/${encodeURIComponent(k.name)}" download>Download</a>`,
    `        <p class="sum" title="SHA-256 checksum of ${esc(k.name)}">SHA-256 ${k.sum}</p>`,
    `      </div>`].join("\n")).join("\n");
const github = GITHUB ? `The source is on <a href="${esc(GITHUB)}">GitHub</a>.` : "The source goes on GitHub soon.";
const html = readFileSync(join(SITE, "index.template.html"), "utf8")
  .replace("{{DOWNLOADS}}", cards)
  .replaceAll("{{VERSION_LINE}}", `version ${esc(version)}`)
  .replace("{{GITHUB}}", github)
  .replace("{{GITHUB_SHORT}}", GITHUB ? `<a href="${esc(GITHUB)}">GitHub</a>` : "GitHub · coming soon");
mkdirSync(DIST, { recursive: true });
writeFileSync(join(DIST, "index.html"), html);
copyFileSync(join(SITE, "style.css"), join(DIST, "style.css"));
/** one of everything: the app's own icon, and the repository's own README for "run from source" */
copyFileSync(join(REPO, "desktop/assets/icon.png"), join(DIST, "icon.png"));
copyFileSync(join(REPO, "README.md"), join(DIST, "README.md"));
const sums = found.filter((k) => k.name).map((k) => `${k.sum}  ${k.name}\n`).join("");
if (existsSync(DOWNLOADS)) writeFileSync(join(DOWNLOADS, "SHA256SUMS.txt"), sums);
console.log(`build: site/dist/ written (version ${version}); ${found.filter((k) => k.name).length} of ${KINDS.length} downloads:\n${sums}`);
