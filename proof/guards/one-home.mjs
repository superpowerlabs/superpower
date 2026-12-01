#!/usr/bin/env node
/**
 * ═══ ONE HOME PER THING (another product's "one of everything", owner 25 Nov) ═══
 *
 * the earlier task runner and the earlier chat front each grew their own copies of the same small things, and the copies drifted apart (found the status
 * list written out by hand in four the earlier chat front files, and five separate lists of secret patterns). Here each thing has ONE
 * home file, and a copy anywhere else fails:
 *   status list     the task statuses and note kinds                     home: core/contracts/index.ts
 *   time helper     formatting or reading times in a time zone           home: common/time.ts
 *   secret hider    hiding keys and tokens in text, its list of patterns home: common/secrets.ts
 *   safe write      writing a file whole, then renaming it into place    home: common/files.ts
 *   retry           waiting as long as a service's retry-after says       home: common/retry.ts
 *   outside call    calling an outside service (fetch), counted           home: common/counted.ts
 *   handshake       answering a live two-way connection's handshake       home: common/websocket.ts
 *
 * It matches a copy by WHAT IT DOES, not by its name (another product's small-helper rule):
 *   - a status list: the words "open", "in_progress" and "done" written as quoted words close together;
 *   - a time helper: a date written for people in a time zone (Intl.DateTimeFormat or toLocale…String). A setting
 *     or field named timeZone is not a helper (the install file holds the zone); a zone written out is the
 *     nothing-hard-wired guard's job.
 *   - a secret hider: a pattern for a key's shape (Slack "xox…", GitHub "ghp_…"/"github_pat_…", Anthropic "sk-ant…",
 *     Amazon "AKIA…"), or a function made with a name like redact/scrub/mask/hide…secret, key or token;
 *   - a safe write: a rename call;
 *   - a retry: the words "retry-after".
 * The guards' own files are not judged: they hold these patterns in order to find them.
 * A home file that has gone missing fails too, so this list and the code stay in step.
 *
 * Adapted from another product's scripts/shared-pieces.mjs, without its allow-list: Superpower starts empty.
 *
 *   node proof/guards/one-home.mjs     check (exit 1 on a second home)
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { isMain, read, repoFiles, repoRoot, withoutComments } from "./kit.mjs";

const GUARDS = /^proof\/guards\//;

/** Each thing: its home, and a test over one file's code (comments blanked) that answers the lines of each copy. */
export const THINGS = {
  "status list": {
    home: "core/contracts/index.ts",
    find(code) {
      const lines = [];
      for (const m of code.matchAll(/['"`]in_progress['"`]/g)) {
        const near = code.slice(Math.max(0, m.index - 400), m.index + 400);
        if (/['"`]open['"`]/.test(near) && /['"`]done['"`]/.test(near)) lines.push(code.slice(0, m.index).split("\n").length);
      }
      return lines;
    },
  },
  "time helper": {
    home: "common/time.ts",
    find: (code) => linesMatching(code, /\bIntl\.DateTimeFormat\b|\.toLocale(?:Date|Time)?String\s*\(/),
  },
  "secret hider": {
    home: "common/secrets.ts",
    // A name counts where it is made (function, "name =", "name:" or a method "name(…) {"), not where the one from
    // its home is imported or called (common/log.ts calls hideSecrets).
    find: (code) => linesMatching(code, /xox[[a-z]|ghp_|github_pat_|sk-ant|AKIA|\b(?:redact|scrub|mask|hide)\w*(?:secret|key|token)s?\s*(?:=(?!=)|:|\([^)]*\)\s*(?::[^{]*)?\{)/i),
  },
  "safe write": {
    home: "common/files.ts",
    // Writing a file whole and renaming it into place (the earlier task runner's writeJsonAtomic and its two copies, the earlier chat front's StateFile).
    find: (code) => linesMatching(code, /\brename(?:Sync)?\s*\(/),
  },
  "outside call": {
    home: "common/counted.ts",
    // Every call to an outside service is counted (countedFetch), so the services' stats see it.
    find: (code) => linesMatching(code, /(?<![\w.'"`])fetch\s*\(/),
  },
  "live connection handshake": {
    home: "common/websocket.ts",
    // Answering a live connection's handshake (the accept hash, or its fixed words): the relay and the stand-in
    // Slack both use the one in common/websocket.ts.
    find: (code) => linesMatching(code, /Sec-WebSocket-Accept|5AB0DC85B11/i),
  },
  "retry": {
    home: "common/retry.ts",
    // Reading the service's "retry-after" wait (the earlier chat front's Slack call, and the web hook and bridge that ignored it).
    find: (code) => linesMatching(code, /retry-after/i),
  },
};

function linesMatching(code, re) {
  const out = [];
  code.split("\n").forEach((line, i) => { if (re.test(line)) out.push(i + 1); });
  return out;
}

export function check() {
  const problems = [];
  let judged = 0;
  for (const file of repoFiles()) {
    if (GUARDS.test(file)) continue;
    judged += 1;
    const code = withoutComments(read(file));
    for (const [thing, rule] of Object.entries(THINGS)) {
      if (file === rule.home) continue;
      const lines = rule.find(code);
      if (lines.length) problems.push(`SECOND HOME    ${thing}: ${file}:${lines[0]} writes its own ${thing}. Its one home is ${rule.home}; import it from there.`);
    }
  }
  for (const [thing, rule] of Object.entries(THINGS)) {
    if (!existsSync(join(repoRoot, rule.home))) problems.push(`HOME MISSING   ${thing}: its home ${rule.home} is gone. Put it back, or move the home in proof/guards/one-home.mjs and AGENTS.md together.`);
  }
  return { name: "one home", problems, warnings: [], summary: `${judged} files judged for ${Object.keys(THINGS).length} things` };
}

if (isMain(import.meta.url)) {
  const r = check();
  for (const p of r.problems) console.log(p);
  console.log(r.problems.length === 0 ? `${r.name}: ok (${r.summary})` : `${r.name}: ${r.problems.length} problem(s)`);
  process.exit(r.problems.length === 0 ? 0 : 1);
}
