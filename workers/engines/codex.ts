/**
 * ═══ CODEX, BEHIND THE ENGINE ADAPTER ═══
 *
 * The second engine (prd-any-agent.md): `codex exec --json <brief>` in the task's folder, on the account's own
 * settings folder (CODEX_HOME), resumed with `codex exec resume <conversation>`, as the earlier task runner runs it
 * (am/src/swarm/agents/codex.ts). Every line it prints counts as a sign of work; the conversation's id, its words and
 * its token counts are read from its lines, and the run hands back the OUTCOME line it ends with (workers/brief.ts).
 * The sandbox goes in as a setting, not a flag, because `exec resume` refuses the flag (am learned this).
 *
 * A guarded run may write only in its allowed folders and has no network (Codex's own sandbox). Codex's sandbox
 * cannot keep it from READING elsewhere: on Codex the secret places are kept out by the environment only (no secret
 * settings handed in), not by a rule; Claude Code runs have the full gate.
 *
 * No check runs the real Codex: proof/checks/door.ts hands `command` a stand-in that prints the same lines.
 */
import type { Brief, EngineAdapter, RunHandle, RunSettings } from "../../core/index.ts";
import { promptOf, runEnv, runProgram, type SignInCheck } from "./shared.ts";

export interface CodexOptions {
  /** The program and its first arguments (default: codex). */
  command?: string[];
  /** Codex's sandbox for the run: read-only, workspace-write or danger-full-access. */
  sandbox?: string;
}

export function codex({ command = ["codex"], sandbox = "workspace-write" }: CodexOptions = {}): EngineAdapter {
  return {
    id: "codex",
    start(b: Brief, run: RunSettings): RunHandle {
      const guard = run.guard ? ["-c", `sandbox_workspace_write.writable_roots=${JSON.stringify(run.guard.limits.allowed)}`, "-c", "sandbox_workspace_write.network_access=false", "-c", 'approval_policy="never"'] : [];
      const common = ["--json", "--skip-git-repo-check", "-c", `sandbox_mode=${JSON.stringify(run.guard ? "workspace-write" : sandbox)}`, ...guard];
      const args = [...command.slice(1), "exec", ...(run.resume ? ["resume", run.resume] : []), ...common, promptOf(b)];
      const env = runEnv(process.env, run.account?.home ? { CODEX_HOME: run.account.home } : {});
      return runProgram(command, args, run.folder, env, (m, got) => {
        const id = m.thread_id ?? m.session_id ?? m.conversation_id;
        if (typeof id === "string") got.session = id;
        const item = m.item ?? m.msg;
        if ((m.type === "item.completed" || m.type === "agent_message") && item && typeof item.text === "string" && (item.type === "agent_message" || item.type === undefined)) got.said += `${item.text}\n`;
        if (m.type === "turn.completed" && m.usage) got.tokens += ["input_tokens", "output_tokens", "cached_input_tokens"].reduce((n, k) => n + (Number(m.usage[k]) || 0), 0);
        if (m.type === "turn.failed" || m.type === "error") got.error = String(m.error?.message ?? m.message ?? "the run failed");
      });
    },
  };
}

/** `codex login status` on the account's settings folder: it ends with 0 and says "Logged in" when signed in. */
export const codexSignIn: SignInCheck = {
  program: "codex",
  args: ["login", "status"],
  env: (home) => ({ CODEX_HOME: home }),
  read: (printed, exitCode) => ({ signedIn: exitCode === 0 && /logged in/i.test(printed) && !/not logged in/i.test(printed) }),
  install: "install Codex: npm install -g @openai/codex",
  login: ["login"],
  logout: ["logout"],
  signIn: (home, program) => `CODEX_HOME=${home} ${program} login   (sign in with your ChatGPT subscription in the browser it opens)`,
};
