#!/usr/bin/env node
/**
 * ═══ IMPORTS ONLY POINT ONE WAY (, the arrows of the architecture §3) ═══
 *
 * "A → B" means files in A may import B. Anything not listed fails:
 *   common  → nothing (Node's own modules only)        core → nothing at all, not even Node's own modules
 *   config  → core, common
 *   memory  → core, common, config                     proof → core, common, config
 *   board   → core, common, config                     (never memory, proof, workers, fronts or learn)
 *   workers → core, common, config, memory, proof      (the board only through its contract in core/contracts)
 *   learn   → core, common, config, memory, proof      (the same)
 *   fronts  → core, common, config                     (the same)
 *   relay   → common                                   (the Slack app's web service, apart from any install)
 *   start (bin/) → everything.
 * Never: anything → fronts, anything → workers, anything → learn, anything → relay, anything → start. No import loops at all.
 * A part importing its own files is always fine. `import type` counts too: the arrows are about who knows whom.
 *
 * Adapted from another product's scripts/import-direction.mjs, without its allow-list: Superpower starts empty.
 *
 *   node proof/guards/import-direction.mjs     check (exit 1 on any wrong-way import or loop)
 */
import { PARTS, importsOf, isMain, loopsOf, partOf, read, repoFiles, resolveImport } from "./kit.mjs";

export const ALLOWED = {
  common: [],
  core: [],
  config: ["core", "common"],
  memory: ["core", "common", "config"],
  proof: ["core", "common", "config"],
  board: ["core", "common", "config"],
  workers: ["core", "common", "config", "memory", "proof"],
  learn: ["core", "common", "config", "memory", "proof"],
  fronts: ["core", "common", "config"],
  relay: ["common"],
  start: ["core", "common", "config", "board", "workers", "fronts", "memory", "proof", "learn", "relay"],
};
/** Parts nothing else may import, and why (said in the failure). */
const NOBODY_IMPORTS = {
  start: "nothing imports a start file; start files only wire the parts together",
  fronts: "nothing imports fronts; fronts call the board's operations and hear its events",
  workers: "nothing imports workers; they reach the board through its contract",
  learn: "nothing imports learn; it acts only by putting tasks on the board",
  relay: "nothing imports relay; it is its own web service, started by bin/relay.ts",
};

/** The rule an import from part `a` (file `from`) to `to` breaks, or null. `spec` is the import as written. */
export function ruleBroken(from, to, spec) {
  const a = partOf(from);
  if (a === null) return null;
  if (to === null) {
    // A package or one of Node's own modules.
    if (a === "core") return { rule: "core-imports-something", why: "core imports nothing, not even Node's own modules" };
    if (a === "common" && !spec.startsWith("node:")) return { rule: "common-imports-a-package", why: "common imports only Node's own modules (node:…)" };
    return null;
  }
  const b = partOf(to);
  if (b === null) return { rule: "imports-outside-the-parts", why: `${to} is not in any part` };
  if (a === b) return null;
  if (NOBODY_IMPORTS[b] && a !== "start") return { rule: `imports-${b}`, why: NOBODY_IMPORTS[b] };
  if (a === "board" && !ALLOWED.board.includes(b)) return { rule: "board-imports-up", why: "the board imports nothing above it (core, common and config only); it stores and publishes" };
  if (!ALLOWED[a].includes(b)) return { rule: "wrong-way", why: `${a} may import only ${ALLOWED[a].length ? ALLOWED[a].join(", ") : "nothing"}` };
  return null;
}

export function check() {
  const problems = [];
  const edges = new Map();
  const files = repoFiles().filter((f) => partOf(f) !== null);
  for (const from of files) {
    edges.set(from, new Set());
    for (const imp of importsOf(read(from))) {
      const to = resolveImport(from, imp.spec);
      if (to !== null) edges.get(from).add(to);
      const broken = ruleBroken(from, to, imp.spec);
      if (broken) problems.push(`WRONG WAY      ${broken.rule}: ${from}:${imp.line} imports ${to ?? imp.spec}. ${broken.why}.`);
    }
  }
  for (const group of loopsOf(edges)) problems.push(`IMPORT LOOP    ${group.join(" → ")} → ${group[0]}: these files import each other round in a circle. Move what both need into a file neither imports from the other side.`);
  const parts = new Set(files.map(partOf));
  const missing = PARTS.map((p) => (p === "bin" ? "start" : p)).filter((p) => !parts.has(p));
  for (const p of missing) problems.push(`MISSING PART   ${p}: its folder has no code file; every part keeps at least its index file.`);
  return { name: "import direction", problems, warnings: [], summary: `${files.length} files, ${[...edges.values()].reduce((n, s) => n + s.size, 0)} imports between them` };
}

if (isMain(import.meta.url)) {
  const r = check();
  for (const p of r.problems) console.log(p);
  console.log(r.problems.length === 0 ? `${r.name}: ok (${r.summary})` : `${r.name}: ${r.problems.length} problem(s)`);
  process.exit(r.problems.length === 0 ? 0 : 1);
}
