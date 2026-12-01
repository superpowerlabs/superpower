#!/usr/bin/env node
/**
 * ═══ CORE AND AM KEEP THE SAME LISTS (the the earlier chat front copy that missed statuses) ═══
 *
 * Until am imports core, the earlier task runner keeps its own task statuses, note kinds and the reasons a blocked task waits, in
 * am/src/swarm/model.ts. This guard reads that file as text and fails when any of the three lists in core
 * (core/contracts/index.ts) differs from the earlier task runner's: an entry one side has and the other does not. Order is not judged.
 *
 * It also fails when AM_ROOT names a folder without the earlier task runner's source, or a list cannot be read from it. Skipping instead
 * would let the lists drift with nobody told (the earlier chat front's old check skipped when am was missing).
 *
 * A copy of the earlier task runner's five lists is kept in the repo, proof/guards/am-lists.json, so a fresh clone without am still
 * checks something real:
 *   - am found (AM_ROOT, else the "am" folder beside this repo's main checkout): core is compared with the earlier task runner, and the saved
 *     copy must match am too. When it doesn't, run `node proof/guards/am-drift.mjs --write` and commit the file.
 *   - no am here (AM_ROOT unset and no am folder beside the repo, or AM_ROOT=none): core is compared with the saved copy,
 *     and the summary says so.
 *
 *   node proof/guards/am-drift.mjs            check (exit 1 on a difference)
 *   node proof/guards/am-drift.mjs --write    save the earlier task runner's lists into proof/guards/am-lists.json (needs the earlier task runner)
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { amRoot, isMain, repoRoot, withoutComments } from "./kit.mjs";

const MODEL = join("src", "swarm", "model.ts");
const words = (text) => [...(text ?? "").matchAll(/['"]([a-z_-]+)['"]/g)].map((m) => m[1]);

/** The three lists as the earlier task runner's model writes them; a list it cannot find is null. */
export function amLists(source) {
  const code = withoutComments(source);
  const statuses = /StatusSchema\s*=\s*z\.enum\(\s*\[([^\]]*)\]/.exec(code)?.[1];
  const noteKinds = /NOTE_KINDS\s*=\s*\[([^\]]*)\]/.exec(code)?.[1];
  const activity = /ACTIVITY_KINDS\s*=\s*\[([^\]]*)\]/.exec(code)?.[1];
  const autoNotes = /AUTO_NOTES\s*=\s*\[([^\]]*)\]/.exec(code)?.[1];
  const blockedOn = /BlockedOnSchema\s*=\s*z\.discriminatedUnion\(\s*['"]kind['"]\s*,\s*\[([\s\S]*?)\]\s*\)\s*;/.exec(code)?.[1];
  return {
    statuses: statuses === undefined ? null : words(statuses),
    "note kinds": noteKinds === undefined ? null : words(noteKinds),
    "blocked-on kinds": blockedOn === undefined ? null : [...blockedOn.matchAll(/kind:\s*z\.literal\(\s*['"]([a-z_]+)['"]\s*\)/g)].map((m) => m[1]),
    // The typed feed's lists: what an agent's step is, and the board's own notes.
    "activity kinds": activity === undefined ? null : words(activity),
    "automatic notes": autoNotes === undefined ? null : words(autoNotes),
  };
}

/** The saved copy of the earlier task runner's lists, for a clone without the earlier task runner. */
export const SAVED = join(repoRoot, "proof", "guards", "am-lists.json");

/** Where the earlier task runner's model is, or null when this machine has no the earlier task runner (AM_ROOT unset and nothing beside the repo, or AM_ROOT=none). */
function amModel() {
  if (process.env.AM_ROOT === "none") return null;
  const model = join(amRoot(), MODEL);
  if (!process.env.AM_ROOT && !existsSync(model)) return null;
  return model;
}

export async function check() {
  const problems = [];
  const name = "core and am agree";
  const model = amModel();
  if (model !== null && !existsSync(model)) {
    problems.push(`AM NOT FOUND   ${model} is not there, so core's lists cannot be compared with am's. Set AM_ROOT to am's folder, or AM_ROOT=none to use the saved lists.`);
    return { name, problems, warnings: [], summary: "am not found" };
  }
  if (model === null && !existsSync(SAVED)) {
    problems.push(`NO SAVED LISTS ${SAVED} is missing and am is not here, so core's lists cannot be checked. Run node proof/guards/am-drift.mjs --write where am is.`);
    return { name, problems, warnings: [], summary: "nothing to compare with" };
  }
  const core = await import(pathToFileURL(join(repoRoot, "core", "contracts", "index.ts")).href);
  const board = await import(pathToFileURL(join(repoRoot, "core", "contracts", "board.ts")).href);
  const ours = { statuses: core.STATUSES, "note kinds": core.NOTE_KINDS, "blocked-on kinds": core.BLOCKED_ON_KINDS, "activity kinds": board.ACTIVITY_KINDS, "automatic notes": board.AUTO_NOTES };
  const saved = existsSync(SAVED) ? JSON.parse(readFileSync(SAVED, "utf8")) : null;
  const theirs = model === null ? saved.lists : amLists(readFileSync(model, "utf8"));
  const whose = model === null ? "am (saved copy)" : "am";
  const from = model === null ? SAVED : model;
  for (const [list, am] of Object.entries(theirs)) {
    if (!am?.length) { problems.push(`AM UNREADABLE  ${list}: could not read the list from ${from}; its shape changed. Update proof/guards/am-drift.mjs.`); continue; }
    for (const w of am.filter((x) => !ours[list].includes(x))) problems.push(`DRIFT          ${list}: ${whose} has "${w}", core does not. Add it to core/contracts/index.ts.`);
    for (const w of ours[list].filter((x) => !am.includes(x))) problems.push(`DRIFT          ${list}: core has "${w}", ${whose} does not. Remove it from core, or add it to am first.`);
  }
  // With am here, the saved copy must be the earlier task runner's lists now, or a clone without am would be checked against old ones.
  if (model !== null && saved !== null) {
    for (const [list, am] of Object.entries(theirs)) {
      const kept = saved.lists?.[list] ?? [];
      if ((am ?? []).length !== kept.length || (am ?? []).some((x) => !kept.includes(x))) problems.push(`SAVED LISTS OLD ${list}: proof/guards/am-lists.json differs from am. Run node proof/guards/am-drift.mjs --write and commit it.`);
    }
  } else if (model !== null) problems.push(`NO SAVED LISTS proof/guards/am-lists.json is missing. Run node proof/guards/am-drift.mjs --write and commit it.`);
  const counts = Object.entries(ours).map(([list, l]) => `${l.length} ${list}`).join(", ");
  return { name, problems, warnings: [], summary: model === null ? `${counts} compared with am's saved lists (am is not on this machine)` : `${counts} compared with am's model` };
}

/** Saves the earlier task runner's lists into the repo, for clones without the earlier task runner. */
function write() {
  const model = amModel();
  if (model === null || !existsSync(model)) { console.log("am is not here: nothing to save. Set AM_ROOT to am's folder."); return 1; }
  const lists = amLists(readFileSync(model, "utf8"));
  writeFileSync(SAVED, JSON.stringify({ about: "am's lists (src/swarm/model.ts), saved by node proof/guards/am-drift.mjs --write, for clones without am", lists }, null, 2) + "\n");
  console.log(`saved ${Object.entries(lists).map(([k, v]) => `${v?.length ?? 0} ${k}`).join(", ")} to ${SAVED}`);
  return 0;
}

if (isMain(import.meta.url)) {
  if (process.argv.includes("--write")) process.exit(write());
  const r = await check();
  for (const p of r.problems) console.log(p);
  console.log(r.problems.length === 0 ? `${r.name}: ok (${r.summary})` : `${r.name}: ${r.problems.length} problem(s)`);
  process.exit(r.problems.length === 0 ? 0 : 1);
}
