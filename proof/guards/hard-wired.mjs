#!/usr/bin/env node
/**
 * ═══ NOTHING HARD-WIRED (§3: "nothing about one install is written into the code") ═══
 *
 * the earlier task runner and the earlier chat front had the owner's home folder, Slack channel ids and the Pacific time zone written straight into the code
 * (counted dozens), so neither could be installed for anyone else. Here, outside config/, no file may contain:
 *   a home folder path     a path that starts at the home folders of this machine
 *   a Slack id             a channel, user, group or team id (a capital C, U, D, G, T or W, then 8 to 11 capitals and
 *                          digits with at least one digit)
 *   the account name       any name listed in config/never-hard-wired.json (the owner's account names)
 *   a fixed time zone      a named zone (a region, a slash, a city) or a timeZone option set to a written-out value
 * Code, notes (.md) and settings (.json) are all read, comments included: a path in a comment gets copied into code.
 * config/ is the one place these may appear. package-lock.json is skipped: npm writes it, and its hashes look like ids.
 * The patterns below are written so this file does not match itself.
 *
 *   node proof/guards/hard-wired.mjs     check (exit 1 on anything hard-wired)
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { isMain, read, repoFiles, repoRoot } from "./kit.mjs";

const SKIP = /^(config\/|package-lock\.json$)/;
const WORDS_FILE = "config/never-hard-wired.json";

const ZONE_REGIONS = "Africa|America|Antarctica|Arctic|Asia|Atlantic|Australia|Europe|Indian|Pacific|Etc|US|Canada|Brazil|Mexico|Chile";

/** The account names from the config list, as one pattern of whole words (case ignored), or null when the list is empty. */
function accountPattern() {
  const names = JSON.parse(read(WORDS_FILE)).accountNames ?? [];
  const words = names.filter((n) => typeof n === "string" && n.trim()).map((n) => n.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return words.length ? new RegExp(`(?<![A-Za-z0-9_])(?:${words.join("|")})(?![A-Za-z0-9_])`, "i") : null;
}

export function kinds() {
  const out = [
    { kind: "home folder path", re: /\/home\/[A-Za-z0-9_.-]/, fix: "Read the folder from config (the install file) or build it from the user's home folder at run time." },
    { kind: "Slack id", re: /\b[CUDGTW](?=[A-Z0-9]*\d)[A-Z0-9]{8,11}\b/, fix: "Chat places and people live in the install file; look them up through config." },
    { kind: "fixed time zone", re: new RegExp(`\\b(?:${ZONE_REGIONS})\\/[A-Z][A-Za-z_]+|\\btimeZone\\s*:\\s*['"\`]`), fix: "The time zone is the install's; read it from config and format through common/time.ts." },
  ];
  const account = accountPattern();
  if (account) out.push({ kind: "account name", re: account, fix: "Name people through config; the account name belongs to one install." });
  return out;
}

export function check() {
  const problems = [];
  if (!existsSync(join(repoRoot, WORDS_FILE))) {
    return { name: "nothing hard-wired", problems: [`WORDS MISSING  ${WORDS_FILE} is gone; this guard cannot know the account names without it.`], warnings: [], summary: "" };
  }
  const rules = kinds();
  const files = repoFiles(/\.(ts|mts|mjs|js|md|json)$/).filter((f) => !SKIP.test(f));
  for (const file of files) {
    const lines = read(file).split("\n");
    for (const rule of rules) {
      const i = lines.findIndex((line) => rule.re.test(line));
      if (i >= 0) problems.push(`HARD-WIRED     ${rule.kind}: ${file}:${i + 1} "${lines[i].trim().slice(0, 90)}". ${rule.fix}`);
    }
  }
  return { name: "nothing hard-wired", problems, warnings: [], summary: `${files.length} files read for ${rules.length} kinds` };
}

if (isMain(import.meta.url)) {
  const r = check();
  for (const p of r.problems) console.log(p);
  console.log(r.problems.length === 0 ? `${r.name}: ok (${r.summary})` : `${r.name}: ${r.problems.length} problem(s)`);
  process.exit(r.problems.length === 0 ? 0 : 1);
}
