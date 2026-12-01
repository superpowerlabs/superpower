// The ONE home of a part's own log: one line per event, with its moment, never the text of a secret.
//
// Moved from the earlier chat front src/util.mjs makeLog. Two changes on the way: the quiet switch is an option, not the earlier chat front's own
// setting (PORTAL_QUIET), and every line goes through common/secrets.ts first, where the earlier chat front left that to each caller.
// Behaviour checks: proof/checks/common.ts.
import { appendFileSync } from "node:fs";
import { hideSecrets } from "./secrets.ts";

export type Log = (line: string) => void;

/**
 * A log that appends to `file` (only its owner can read it), or writes to the error stream when there is no file,
 * unless `quiet`. The moment is a machine time (UTC), for searching and sorting, not a time a person reads.
 */
export function makeLog(file: string | null, { quiet = false, now = Date.now }: { quiet?: boolean; now?: () => number } = {}): Log {
  return (line) => {
    const out = `${new Date(now()).toISOString()} ${hideSecrets(line)}\n`;
    if (file) appendFileSync(file, out, { mode: 0o600 });
    else if (!quiet) process.stderr.write(out);
  };
}
