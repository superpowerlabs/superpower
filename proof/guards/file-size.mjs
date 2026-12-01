#!/usr/bin/env node
/**
 * ═══ NO FILE GROWS PAST WHAT ONE PERSON CAN READ (found the earlier task runner's service file at 3,420 lines) ═══
 *
 * Every code file (.ts, .mts, .mjs, .js, and the start command) warns at WARN_AT lines and fails at FAIL_AT. A warning
 * does not stop the check; it says the file should be split before it reaches the limit.
 *
 *   node proof/guards/file-size.mjs     check (exit 1 when a file reaches FAIL_AT lines)
 */
import { isMain, read, repoFiles } from "./kit.mjs";

export const WARN_AT = 800;
export const FAIL_AT = 1500;

export function check() {
  const problems = [], warnings = [];
  let biggest = { file: "", lines: 0 };
  const files = repoFiles();
  for (const file of files) {
    const text = read(file);
    const lines = text.length === 0 ? 0 : text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
    if (lines > biggest.lines) biggest = { file, lines };
    if (lines >= FAIL_AT) problems.push(`TOO LONG       ${file}: ${lines} lines (the limit is ${FAIL_AT - 1}). Split it by what each piece does.`);
    else if (lines >= WARN_AT) warnings.push(`GETTING LONG   ${file}: ${lines} lines (warns at ${WARN_AT}, fails at ${FAIL_AT}). Plan the split now.`);
  }
  return { name: "file size", problems, warnings, summary: `${files.length} files, longest ${biggest.file} at ${biggest.lines} lines` };
}

if (isMain(import.meta.url)) {
  const r = check();
  for (const p of [...r.problems, ...r.warnings]) console.log(p);
  console.log(r.problems.length === 0 ? `${r.name}: ok (${r.summary}${r.warnings.length ? `; ${r.warnings.length} warning(s)` : ""})` : `${r.name}: ${r.problems.length} problem(s)`);
  process.exit(r.problems.length === 0 ? 0 : 1);
}
