/**
 * What every engine adapter shares: the brief in words, and reading back the one OUTCOME line a run ends with
 * (workers/brief.ts says how). One home, so Claude Code, Codex and the engines to come read runs the same way.
 */
import { spawn } from "node:child_process";
import type { Brief, Outcome, RunHandle, RunResult } from "../../core/index.ts";

/** The brief as an engine's prompt. */
export function promptOf(b: Brief): string {
  const notes = b.notes.map((n) => `- (${n.kind}, ${n.author}) ${n.text}`).join("\n");
  const vault = b.vault.map((v) => `- ${v.path}: ${v.title}${v.lines.length ? `\n  ${v.lines.join("\n  ")}` : ""}`).join("\n");
  return [`Task ${b.task.board}#${b.task.id}: ${b.title}`, b.description, notes ? `Notes on the task, oldest first:\n${notes}` : "",
    vault ? `Second-brain notes that match the ask (read them first, and list the ones you used):\n${vault}` : "Second-brain notes that match the ask: none found.", b.rules].filter(Boolean).join("\n\n");
}

/** The last OUTCOME line of `text`, read; null when there is none or it is not an outcome. */
export function outcomeOf(text: string): Outcome | null {
  const lines = [...text.matchAll(/^OUTCOME\s+(\{.*\})\s*$/gm)];
  const last = lines.at(-1)?.[1];
  if (!last) return null;
  try {
    const o = JSON.parse(last) as Outcome;
    return o && ["done", "failed", "wake", "ask"].includes(o.kind) ? o : null;
  } catch { return null; }
}


/** What a run has gathered so far: its cost, its conversation, and everything it said (for the OUTCOME line). */
export type Gathered = RunResult & { said: string };

/** Settings whose names say they hold a secret: not handed to an agent's run (the engine signs in from its own
 *  settings folder). An engine's own key, when the install runs it on one, is kept. */
const SECRET_NAME = /TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|PRIVATE|COOKIE|SESSION|AUTH|API_?KEY|ACCESS_?KEY|_KEY$|^KEY$|DATABASE_URL|_DSN$/i;
const ENGINE_KEYS = new Set(["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "CODEX_API_KEY"]);
export function runEnv(base: NodeJS.ProcessEnv, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(base)) if (!SECRET_NAME.test(k) || ENGINE_KEYS.has(k)) out[k] = v;
  return { ...out, ...extra };
}

/** Sends `signal` to the whole process group led by `pid` (the program and everything it started). */
const toGroup = (pid: number | undefined, signal: NodeJS.Signals) => { if (!pid) return; try { process.kill(-pid, signal); } catch { /* gone */ } };

/**
 * Runs an engine's program in `cwd` and watches it, the same for every engine: each line of output (one JSON object a
 * line) is handed to `read`; any output counts as a sign of work for the hang watch; at the end the OUTCOME line is
 * read from what it said. The program leads its own process group, so stopping reaches everything it started:
 * SIGTERM to the group, then SIGKILL after 2 s.
 */
export function runProgram(command: string[], args: string[], cwd: string, env: NodeJS.ProcessEnv, read: (m: Record<string, any>, got: Gathered) => void): RunHandle {
  const child = spawn(command[0]!, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"], detached: true });
  let heard = Date.now(), partial = "", err = "";
  const got: Gathered = { tokens: 0, usd: 0, said: "" };
  const line = (l: string) => { let m: Record<string, any>; try { m = JSON.parse(l); } catch { return; } if (m && typeof m === "object") read(m, got); };
  child.stdout!.setEncoding("utf8").on("data", (chunk: string) => {
    heard = Date.now();
    partial += chunk;
    let nl: number;
    while ((nl = partial.indexOf("\n")) >= 0) { line(partial.slice(0, nl)); partial = partial.slice(nl + 1); }
  });
  child.stderr!.setEncoding("utf8").on("data", (chunk: string) => { heard = Date.now(); err = (err + chunk).slice(-400); });
  const result = new Promise<RunResult>((resolve) => {
    child.on("error", (e) => resolve({ tokens: got.tokens, usd: got.usd, error: `could not start ${command[0]}: ${e.message}` }));
    child.on("exit", (code, signal) => {
      if (partial.trim()) line(partial);
      const { said, ...rest } = got;
      const outcome = outcomeOf(said);
      resolve({ ...rest, ...(outcome ? { outcome } : {}), ...(!outcome && !rest.error ? { error: signal ? `stopped (${signal})` : `ended with exit ${code}${err ? `: ${err.trim()}` : ""}` } : {}) });
    });
  });
  const pid = child.pid;
  return { lastHeard: () => heard, stop: () => { toGroup(pid, "SIGTERM"); setTimeout(() => toGroup(pid, "SIGKILL"), 2000).unref(); }, result, ...(pid ? { group: pid } : {}) };
}

/**
 * How to ask an engine's program whether the person's subscription is signed in, for `superpower doctor`: the
 * arguments, the setting that points it at the account's own settings folder, how to read its answer (never a key: only
 * signed in or not, and the plan's name), and the one line that fixes each failure.
 */
export interface SignInCheck {
  /** The program, when the account names none. */
  program: string;
  args: string[];
  env: (home: string) => Record<string, string>;
  read: (printed: string, exitCode: number) => { signedIn: boolean; plan?: string; /** the person's name or email, for the team's first message */ who?: string;
    /** when the sign-in itself ends (ms), as the engine says; the person must sign in again then */ endsAt?: number };
  /** How to get the program when it is not there. */
  install: string;
  /** How to sign in, on that settings folder. */
  signIn: (home: string, program: string) => string;
  /** The arguments that sign in (`superpower connect` runs them, with env, for the person). */
  login: string[];
  /** The arguments that sign out (the app's "Sign out" on Connected services runs them, with env). */
  logout: string[];
}
