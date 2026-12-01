// workers: the back's standing engineers (README.md). They take the next task from the board through core's
// clients, run it on an engine adapter and hand it back through the board's rules.
export const part = "workers";

export { startPool, type Pool, type PoolSafety, type PoolSettings } from "./pool.ts";
export { BACKUPS_KEPT, cleanableFolders, oldBackups, dailyFacts, slotOf, startRoutines, type Routines } from "./routines.ts";
export { gate, holdId, type GateAnswer, type GateFile } from "./gate.ts";
export { brief, OUTCOME_RULES, outcomeRules, type Reviewer } from "./brief.ts";
export { claudeCode, type ClaudeCodeOptions } from "./engines/claude-code.ts";
export { codex, type CodexOptions } from "./engines/codex.ts";
export { outcomeOf, promptOf, runEnv, runProgram, type SignInCheck } from "./engines/shared.ts";
export { claudeSettings } from "./engines/claude-code.ts";

import type { Account, EngineAdapter } from "../core/index.ts";
import { claudeCode, claudeCodeSignIn } from "./engines/claude-code.ts";
import { codex, codexSignIn } from "./engines/codex.ts";
import type { SignInCheck } from "./engines/shared.ts";

/** Every engine there is an adapter for, by the name an account gives it (workers/engines/README.md: adding one). */
export const ENGINES: Record<string, (command?: string[]) => EngineAdapter> = {
  "claude-code": (command) => claudeCode(command ? { command } : {}),
  codex: (command) => codex(command ? { command } : {}),
};

/** Each engine's program, how a new person gets it, how they sign their own subscription in, and how to ask
 *  whether it is signed in: `superpower doctor` asks it, and a start names what is missing. One list, by the
 *  same names as ENGINES. */
export const SIGN_IN: Record<string, SignInCheck> = { "claude-code": claudeCodeSignIn, codex: codexSignIn };

/** The engine an account names, run as the account says. */
export function engineFor(account: Account): EngineAdapter {
  const make = ENGINES[account.engine];
  if (!make) throw new Error(`no engine adapter for "${account.engine}"; there are: ${Object.keys(ENGINES).join(", ")}`);
  return make(account.command);
}
export { mergeInto, startLanding, type Landing, type LandingProject } from "./land.ts";
