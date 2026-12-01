/**
 * The parts every guard shares: where the repo is, walking its files, reading a file's imports, and finding import
 * loops.
 *
 * Adapted from another product's repo: scripts/guard-kit.mjs for walking files, and
 * scripts/import-direction.mjs for reading imports with comments blanked and for the loop finder. Changes here:
 * the repo root can be pointed elsewhere (SUPERPOWER_ROOT), so the planted-fault runner can check a copy; and there are
 * no allow-lists, because Superpower starts empty and every guard fails from day one.
 */
import { readdirSync, statSync, existsSync, readFileSync } from "node:fs";
import { dirname, join, normalize, relative } from "node:path";

/** The repo the guards judge: SUPERPOWER_ROOT (a copy, for the planted faults), else this repo. */
export const repoRoot = process.env.SUPERPOWER_ROOT ?? new URL("../..", import.meta.url).pathname;

/** The parts, by their top folder. `bin` is the start part. (relay, the Slack app's web service, is the eleventh.) */
export const PARTS = ["core", "common", "config", "board", "workers", "fronts", "memory", "proof", "learn", "relay", "bin"];

/** Folders no guard reads: packages, git, and the saved Graphify baseline (a picture of the code, not code). */
const NEVER = /^(node_modules|\.git|\.superpower)$/;
const NEVER_PATH = /^proof\/baseline\//;

/** Every file under the repo whose name matches `ext`, as repo-relative paths, sorted. */
export function repoFiles(ext = /\.(ts|mts|mjs|js)$/) {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (NEVER.test(name)) continue;
      const p = join(dir, name);
      const rel = relative(repoRoot, p);
      if (NEVER_PATH.test(`${rel}/`) || NEVER_PATH.test(rel)) continue;
      if (statSync(p).isDirectory()) { walk(p); continue; }
      if (ext.test(name) || (dir.endsWith("/bin") && !name.includes("."))) out.push(rel);
    }
  };
  walk(repoRoot);
  return out.sort();
}

export const read = (rel) => readFileSync(join(repoRoot, rel), "utf8");

/** Which part a repo path is in, or null for files outside the parts (package.json, AGENTS.md…). */
export function partOf(rel) {
  const top = rel.split("/")[0];
  return PARTS.includes(top) && rel.includes("/") ? (top === "bin" ? "start" : top) : null;
}

/** The code with comments blanked (strings kept), so a commented-out import is not read. From another product's guard. */
export function withoutComments(src) {
  let out = "", i = 0, quote = null;
  while (i < src.length) {
    const c = src[i], d = src[i + 1];
    if (quote) {
      out += c;
      if (c === "\\") { out += d ?? ""; i += 2; continue; }
      if (c === quote) quote = null;
      i += 1; continue;
    }
    if (c === "'" || c === '"' || c === "`") { quote = c; out += c; i += 1; continue; }
    if (c === "/" && d === "/") { while (i < src.length && src[i] !== "\n") i += 1; continue; }
    if (c === "/" && d === "*") { const end = src.indexOf("*/", i + 2); const gap = src.slice(i, end < 0 ? src.length : end + 2); out += gap.replace(/[^\n]/g, " "); i = end < 0 ? src.length : end + 2; continue; }
    out += c; i += 1;
  }
  return out;
}

const STATIC = /(?:^|[;\n}])\s*(import|export)\s+(type\s+)?([^;'"`]*?)\s*from\s*['"]([^'"]+)['"]|(?:^|[;\n}])\s*import\s*['"]([^'"]+)['"]/g;
const DYNAMIC = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;

/** Every import in one file: { spec, typeOnly, line }. From another product's guard. */
export function importsOf(src) {
  const code = withoutComments(src);
  const lineAt = (index) => code.slice(0, index).split("\n").length;
  const out = [];
  for (const m of code.matchAll(STATIC)) {
    if (m[5]) { out.push({ spec: m[5], typeOnly: false, line: lineAt(m.index + m[0].indexOf(m[5])) }); continue; }
    const clause = (m[3] ?? "").trim();
    const names = /^\{([\s\S]*)\}$/.exec(clause)?.[1];
    const everyNameIsType = names !== undefined && names.split(",").map((x) => x.trim()).filter(Boolean).every((x) => /^type\s/.test(x));
    out.push({ spec: m[4], typeOnly: Boolean(m[2]) || everyNameIsType, line: lineAt(m.index + m[0].indexOf(m[4])) });
  }
  for (const m of code.matchAll(DYNAMIC)) out.push({ spec: m[1], typeOnly: false, line: lineAt(m.index) });
  return out;
}

/** The repo file a relative import points at (as written, or with .ts/.mjs/index added), or null for a package. */
export function resolveImport(fromRel, spec) {
  if (!spec.startsWith(".")) return null;
  const base = normalize(join(dirname(fromRel), spec));
  for (const p of [base, `${base}.ts`, `${base}.mts`, `${base}.mjs`, join(base, "index.ts"), join(base, "index.mjs")]) {
    if (existsSync(join(repoRoot, p)) && statSync(join(repoRoot, p)).isFile()) return p;
  }
  return base;
}

/** The groups of files in a loop (each reaches every other through imports), biggest first. From another product's guard. */
export function loopsOf(edges) {
  const index = new Map(), low = new Map(), onStack = new Set(), stack = [], groups = [];
  let next = 0;
  for (const start of edges.keys()) {
    if (index.has(start)) continue;
    const work = [[start, [...(edges.get(start) ?? [])], 0]];
    index.set(start, next); low.set(start, next); next += 1; stack.push(start); onStack.add(start);
    while (work.length) {
      const top = work[work.length - 1];
      const [v, outs] = top;
      if (top[2] < outs.length) {
        const w = outs[top[2]++];
        if (!edges.has(w)) continue;
        if (!index.has(w)) {
          index.set(w, next); low.set(w, next); next += 1; stack.push(w); onStack.add(w);
          work.push([w, [...edges.get(w)], 0]);
        } else if (onStack.has(w)) low.set(v, Math.min(low.get(v), index.get(w)));
        continue;
      }
      work.pop();
      if (work.length) { const u = work[work.length - 1][0]; low.set(u, Math.min(low.get(u), low.get(v))); }
      if (low.get(v) === index.get(v)) {
        const group = [];
        let w;
        do { w = stack.pop(); onStack.delete(w); group.push(w); } while (w !== v);
        if (group.length > 1 || (edges.get(v)?.has(v) ?? false)) groups.push(group.sort());
      }
    }
  }
  return groups.sort((a, b) => b.length - a.length || a[0].localeCompare(b[0]));
}

/** True when this module is the program being run (not imported by run.mjs or faults.mjs). */
export const isMain = (url) => Boolean(process.argv[1]) && new URL(url).pathname === process.argv[1];

/**
 * Where the earlier task runner's source is, for the drift guard: AM_ROOT if set (the planted faults set it for their copies), else
 * the folder named "am" beside this repo's main checkout. In a git worktree the main checkout is found through the
 * worktree's .git file, which points back into it.
 */
export function amRoot() {
  if (process.env.AM_ROOT) return process.env.AM_ROOT;
  let main = repoRoot;
  const git = join(repoRoot, ".git");
  if (existsSync(git) && statSync(git).isFile()) {
    const m = /gitdir:\s*(.+)/.exec(readFileSync(git, "utf8"));
    if (m) main = normalize(join(m[1].trim(), "..", "..", ".."));
  }
  return join(main, "..", "am");
}
