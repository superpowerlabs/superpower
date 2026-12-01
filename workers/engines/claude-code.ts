/**
 * ═══ CLAUDE CODE, BEHIND THE ENGINE ADAPTER ═══
 *
 * The first engine (prd-any-agent.md): `claude -p <brief>` in the task's folder, on the account's own settings folder
 * (CLAUDE_CONFIG_DIR, as the earlier task runner's provider does: am/src/providers/claude-code.ts), printing stream-json so every line it
 * writes counts as a sign of work for the hang watch. The last message's OUTCOME line (workers/brief.ts) is what the
 * run hands back; its result line gives the cost and the conversation to resume.
 *
 * A guarded run gets its own settings file (--settings): the other allowed folders, deny rules for the secret
 * places, and the gate (workers/gate.ts) before every tool use, which allows, refuses, or holds the action for the
 * owner's button.
 *
 * No check runs the real Claude: proof/checks/workers.ts hands `command` a stand-in program that prints the same lines.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Brief, EngineAdapter, RunGuard, RunHandle, RunSettings } from "../../core/index.ts";
import { promptOf, runEnv, runProgram, type SignInCheck } from "./shared.ts";

/** Claude Code's settings for a guarded run working in `folder`. */
export function claudeSettings(g: RunGuard, folder: string): Record<string, unknown> {
  const deny = g.limits.secret.flatMap((p) => [`Read(/${p}/**)`, `Read(/${p})`, `Edit(/${p}/**)`, `Edit(/${p})`]);
  return {
    permissions: { deny, additionalDirectories: [...g.limits.allowed, ...(g.limits.readable ?? [])].filter((f) => f !== folder) },
    hooks: { PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command: g.gate, timeout: 30 }] }] },
  };
}

export interface ClaudeCodeOptions {
  /** The program and its first arguments (default: claude). */
  command?: string[];
  /** Claude Code's permission mode for the run (am passes its own the same way). */
  permissionMode?: string;
}

export function claudeCode({ command = ["claude"], permissionMode = "acceptEdits" }: ClaudeCodeOptions = {}): EngineAdapter {
  return {
    id: "claude-code",
    start(b: Brief, run: RunSettings): RunHandle {
      const args = [...command.slice(1), "-p", promptOf(b), "--output-format", "stream-json", "--verbose", "--permission-mode", permissionMode];
      if (run.resume) args.push("--resume", run.resume);
      if (run.guard) {
        const file = join(run.guard.files, "claude-settings.json");
        writeFileSync(file, JSON.stringify(claudeSettings(run.guard, run.folder), null, 2));
        args.push("--settings", file);
      }
      const env = runEnv(process.env, run.account?.home ? { CLAUDE_CONFIG_DIR: run.account.home } : {});
      /** Each line it prints: the conversation, the words it says, and at the end what it cost. */
      return runProgram(command, args, run.folder, env, (m, got) => {
        if (typeof m.session_id === "string") got.session = m.session_id;
        if (m.type === "assistant") for (const c of m.message?.content ?? []) if (c?.type === "text") got.said += `${c.text}\n`;
        if (m.type === "result") {
          if (typeof m.result === "string") got.said += `${m.result}\n`;
          got.usd = Number(m.total_cost_usd) || 0;
          const u = m.usage ?? {};
          got.tokens = ["input_tokens", "output_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"].reduce((n, k) => n + (Number(u[k]) || 0), 0);
          if (m.is_error) got.error = String(m.result ?? m.subtype ?? "the run failed");
        }
      });
    },
  };
}

/** `claude auth status --json` on the account's settings folder: signed in or not, and the plan (max, pro). */
export const claudeCodeSignIn: SignInCheck = {
  program: "claude",
  args: ["auth", "status", "--json"],
  env: (home) => ({ CLAUDE_CONFIG_DIR: home }),
  read: (printed) => {
    try {
      const j = JSON.parse(printed.slice(printed.indexOf("{"))) as { loggedIn?: unknown; subscriptionType?: unknown; email?: unknown; loginExpiresAt?: unknown };
      // loginExpiresAt: when this sign-in ends (Claude Code renews its short-lived key by itself until then)
      const endsAt = typeof j.loginExpiresAt === "string" ? Date.parse(j.loginExpiresAt) : NaN;
      return { signedIn: j.loggedIn === true, ...(typeof j.subscriptionType === "string" ? { plan: j.subscriptionType } : {}), ...(typeof j.email === "string" && j.email ? { who: j.email } : {}), ...(Number.isFinite(endsAt) ? { endsAt } : {}) };
    } catch { return { signedIn: false }; }
  },
  install: "install Claude Code: curl -fsSL https://claude.ai/install.sh | bash (or see https://docs.claude.com/en/docs/claude-code/setup)",
  login: ["auth", "login"],
  logout: ["auth", "logout"],
  signIn: (home, program) => `CLAUDE_CONFIG_DIR=${home} ${program} auth login   (sign in with your Claude subscription in the browser it opens)`,
};
