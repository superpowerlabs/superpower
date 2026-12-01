#!/usr/bin/env node
/**
 * Runs every guard and fails when any one finds a problem. `npm run check` runs this, then the type check.
 *
 *   node proof/guards/run.mjs                 all guards
 *   node proof/guards/run.mjs --only <name>   the guards whose file name starts with <name> (import, one, file, hard, the earlier task runner, customer)
 */
import * as importDirection from "./import-direction.mjs";
import * as oneHome from "./one-home.mjs";
import * as fileSize from "./file-size.mjs";
import * as hardWired from "./hard-wired.mjs";
import * as amDrift from "./am-drift.mjs";
import * as customerWords from "./customer-words.mjs";

export const GUARDS = { "import-direction": importDirection, "one-home": oneHome, "file-size": fileSize, "hard-wired": hardWired, "am-drift": amDrift, "customer-words": customerWords };

const at = process.argv.indexOf("--only");
const only = at >= 0 ? process.argv[at + 1] ?? "" : "";
let failed = 0;
for (const [file, guard] of Object.entries(GUARDS)) {
  if (only && !file.startsWith(only)) continue;
  const r = await guard.check();
  for (const p of r.problems) console.log(p);
  for (const w of r.warnings) console.log(w);
  console.log(r.problems.length === 0
    ? `ok    ${r.name} (${r.summary}${r.warnings.length ? `; ${r.warnings.length} warning(s)` : ""})`
    : `FAIL  ${r.name}: ${r.problems.length} problem(s)`);
  if (r.problems.length) failed += 1;
}
process.exit(failed ? 1 : 0);
