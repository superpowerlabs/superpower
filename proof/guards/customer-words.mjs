#!/usr/bin/env node
/**
 * ═══ THE CUSTOMER'S WORDS ═══
 *
 * the walkthrough, as a new customer sees Superpower, still found "the board" on screen: the home card said "the
 * board answers", the services card counted "the board's runs". A customer has no reason to know that name; the
 * place their tasks wait is "the task list". This guard fails on "the board" (and "its", "your", "and", "release's"
 * board) or "board's":
 *   - in any written-out text (quoted, outside comments) in the parts that print or post to a person: bin/, fronts/,
 *     workers/, board/, core/contracts/service-stats.ts;
 *   - anywhere in README.md and docs/setup.md, which a customer reads before anything else.
 * Comments and code are free to say "board": it is the part's name (board/README.md).
 *
 *   node proof/guards/customer-words.mjs     check (exit 1 on any)
 */
import { isMain, read, repoFiles, withoutComments } from "./kit.mjs";

const SAID = /(?:\b|(?<=\\n))(?:the|its|and|your|release's) board\b|\bboard's\b/i;   // "\nThe board" too
const CODE = /^(bin|fronts|workers|board)\/[^/]+\.ts$|^core\/contracts\/service-stats\.ts$/;
const DOCS = ["README.md", "docs/setup.md"];
const FIX = 'Say "the task list" (where the tasks wait), or say what happened without the name.';

export function check() {
  const problems = [];
  const files = repoFiles(/\.ts$/).filter((f) => CODE.test(f));
  for (const file of files) {
    const lines = withoutComments(read(file)).split("\n");
    // outside comments, words like these are only ever in written-out text (no name in code has a space in it)
    lines.forEach((line, i) => { if (SAID.test(line)) problems.push(`BOARD WORD     ${file}:${i + 1} "${line.trim().slice(0, 90)}". ${FIX}`); });
  }
  for (const doc of DOCS) {
    read(doc).split("\n").forEach((line, i) => { if (SAID.test(line)) problems.push(`BOARD WORD     ${doc}:${i + 1} "${line.trim().slice(0, 90)}". ${FIX}`); });
  }
  return { name: "the customer's words", problems, warnings: [], summary: `${files.length} files' written-out words and ${DOCS.length} guides read` };
}

if (isMain(import.meta.url)) {
  const r = check();
  for (const p of r.problems) console.log(p);
  console.log(r.problems.length ? `FAIL  ${r.name}: ${r.problems.length} problem(s)` : `ok    ${r.name} (${r.summary})`);
  process.exit(r.problems.length ? 1 : 0);
}
