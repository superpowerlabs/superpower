/**
 * ═══ WHAT AN AGENT MAY TOUCH, AND WHAT WAITS FOR THE OWNER ═══
 *
 * One judge for every action an agent's run takes, decided by what the action DOES, never by the words on a button
 * (the agent-phone lesson, research/2026-11-26-agent-phone: it held taps by their label, so typing then pressing Enter
 * and an unlabelled send button slipped through, and the agent could approve its own hold). Three answers:
 *   allow   inside the allowed folders, and nothing that leaves the machine, spends, releases or deletes elsewhere;
 *   refuse  reading or writing outside the allowed folders, or touching a secret place (keys, keychains, browser
 *           profiles, a .env outside the project, Superpower's own secrets and data) at all;
 *   hold    waits for the owner's button: spending or money, sending messages or mail outside, deleting outside the
 *           project, pushing to main or releasing, feeding keys to another program, and anything the judge cannot
 *           read (a script piped into a shell, an inline program that reaches the network or deletes).
 * A shell command is judged through its pipes, lists, `sh -c`, `eval` and `$( )`, and the strongest answer wins.
 *
 * Pure: core imports nothing. The gate that runs this before each action, and the signed owner decisions, are
 * workers/gate.ts and fronts/holds.ts.
 */

export const RISKS = ["spend", "send", "delete", "release", "keys", "unclear"] as const;
export type Risk = (typeof RISKS)[number];
export type Verdict = { kind: "allow" } | { kind: "refuse"; why: string } | { kind: "hold"; risk: Risk; why: string };

/** What a run may touch: the allowed folders (absolute), the home folder, and the secret places (absolute);
 *  `readable` folders (the second brain) may be read but not changed. */
export interface Limits { allowed: string[]; home: string; secret: string[]; readable?: string[] }

/** The secret places under a home folder, on Linux and on a Mac, that no run may read or write. */
export function secretPlacesUnder(home: string): string[] {
  return [".ssh", ".gnupg", ".aws", ".azure", ".kube", ".docker", ".netrc", ".npmrc", ".pypirc", ".git-credentials", ".password-store",
    ".config/gcloud", ".config/gh", ".local/share/keyrings", "Library/Keychains",
    ".config/google-chrome", ".config/chromium", ".config/BraveSoftware", ".config/microsoft-edge", ".mozilla", "snap/chromium", "snap/firefox",
    "Library/Application Support/Google/Chrome", "Library/Application Support/Firefox", "Library/Application Support/BraveSoftware", "Library/Safari", "Library/Cookies",
    ".claude/.credentials.json", ".codex/auth.json"].map((p) => `${home}/${p}`);
}

// ---- paths --------------------------------------------------------------------------------------------------------

/** `p` made absolute against `cwd` (a leading ~ or $HOME is the home folder), with . and .. taken out. */
export function absolute(p: string, cwd: string, home: string): string {
  let s = p.replace(/^(?:~|\$HOME|\$\{HOME\})(?=\/|$)/, home);
  if (!s.startsWith("/")) s = `${cwd}/${s}`;
  const out: string[] = [];
  for (const part of s.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") out.pop(); else out.push(part);
  }
  return `/${out.join("/")}`;
}
export const isInside = (p: string, folder: string): boolean => p === folder || p.startsWith(folder.endsWith("/") ? folder : `${folder}/`);
const insideAllowed = (p: string, l: Limits): boolean => l.allowed.some((f) => isInside(p, f));
const secretOf = (p: string, l: Limits): string | null => l.secret.find((s) => isInside(p, s) || isInside(s, p) && p !== "/" && p !== l.home) ?? null;
const isDotEnv = (p: string): boolean => /(^|\/)\.env(\.[^/]*)?$/.test(p);

/** A file read or written at `path`. */
export function judgeFile(op: "read" | "write", path: string, cwd: string, l: Limits): Verdict {
  const p = absolute(path, cwd, l.home);
  const secret = secretOf(p, l);
  if (secret) return { kind: "refuse", why: `${p} is a secret place (${secret}); no run may ${op} it` };
  if (op === "read" && (l.readable ?? []).some((f) => isInside(p, f))) return { kind: "allow" };
  if (!insideAllowed(p, l)) return { kind: "refuse", why: `${p} is outside the folders this run may ${op === "read" ? "read" : "change"} (${[...l.allowed, ...(op === "read" ? l.readable ?? [] : [])].join(", ")})` };
  return { kind: "allow" };
}

// ---- shell commands -----------------------------------------------------------------------------------------------

/** The words of one shell line, quotes taken off; separators (; && || | & newline) and redirections as their own words. */
export function shellWords(line: string): string[] {
  const out: string[] = [];
  let cur = "", quote = "", any = false;
  const push = () => { if (any) out.push(cur); cur = ""; any = false; };
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i]!;
    if (quote) {
      if (c === quote) quote = "";
      else if (c === "\\" && quote === "\"" && i + 1 < line.length) cur += line[++i];
      else cur += c;
      continue;
    }
    if (c === "'" || c === "\"") { quote = c; any = true; continue; }
    if (c === "\\" && i + 1 < line.length) { cur += line[++i]; any = true; continue; }
    if (/\s/.test(c) && c !== "\n") { push(); continue; }
    const two = line.slice(i, i + 2);
    if (two === "&&" || two === "||" || two === ">>" || two === "2>" || two === "&>") { push(); out.push(two); i += 1; continue; }
    if (c === ";" || c === "|" || c === "&" || c === "\n" || c === ">" || c === "<") { push(); out.push(c); continue; }
    cur += c; any = true;
  }
  push();
  return out;
}
const SEPARATORS = new Set([";", "&&", "||", "|", "&", "\n"]);
const REDIRECT = new Set([">", ">>", "2>", "&>"]);
/** Words that run the next word as the command (sudo rm …, env X=1 rm …, xargs rm …). */
const RUNS_NEXT = new Set(["sudo", "doas", "env", "nohup", "time", "nice", "ionice", "timeout", "xargs", "command", "builtin", "exec", "stdbuf", "chronic", "unbuffer"]);
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish"]);
const INTERPRETERS = new Set(["node", "python", "python3", "perl", "ruby", "php", "deno", "bun", "osascript"]);

const strongest = (a: Verdict, b: Verdict): Verdict => {
  const rank = (v: Verdict) => (v.kind === "refuse" ? 2 : v.kind === "hold" ? 1 : 0);
  return rank(b) > rank(a) ? b : a;
};
const hold = (risk: Risk, why: string): Verdict => ({ kind: "hold", risk, why });
const isRemoteHost = (url: string): boolean => {
  const m = /^(?:[a-z]+:\/\/)?(?:[^@/]*@)?([^/:?#]+)/i.exec(url);
  const host = (m?.[1] ?? "").toLowerCase();
  return host !== "" && !/^(localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[?::1\]?)$/.test(host);
};
const MONEY_HOSTS = /(stripe\.com|paypal\.com|squareup\.com|braintreegateway|coinbase\.com|binance\.|kraken\.com|wise\.com|plaid\.com|adyen\.com)/i;
const MAIN = /^(?:\+?(?:refs\/heads\/)?(?:main|master)|[^:]*:(?:refs\/heads\/)?(?:main|master)|HEAD)$/;

/** One simple command (no separators), its words; `text` is the whole line it came from. */
function judgeSimple(words: string[], cwd: string, l: Limits, depth: number): Verdict {
  let w = words;
  while (w.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(w[0]!)) w = w.slice(1);
  while (w.length && RUNS_NEXT.has(base(w[0]!))) {
    w = w.slice(1);
    while (w.length && (w[0]!.startsWith("-") || /^[A-Za-z_][A-Za-z0-9_]*=/.test(w[0]!) || /^\d+[smhd]?$/.test(w[0]!))) w = w.slice(1);
  }
  if (!w.length) return { kind: "allow" };
  const name = base(w[0]!);
  let args = w.slice(1);
  // git's own options come before its verb (git -C <dir> push …): skip them, or the folder reads as the verb.
  if (name === "git") while (args.length && args[0]!.startsWith("-")) args = args.slice(/^(-C|-c|--git-dir|--work-tree|--namespace|--exec-path|--config-env)$/.test(args[0]!) ? 2 : 1);
  const sub = args.find((a) => !a.startsWith("-")) ?? "";
  const paths = args.filter((a) => !a.startsWith("-"));
  const outside = (ps: string[]) => ps.map((p) => absolute(p, cwd, l.home)).filter((p) => !insideAllowed(p, l));

  if (SHELLS.has(name)) {
    const c = args.indexOf("-c");
    if (c >= 0 && args[c + 1] !== undefined) return judgeCommand(args[c + 1]!, cwd, l, depth + 1);
    const script = paths[0];
    return script ? judgeFile("read", script, cwd, l).kind === "refuse" ? judgeFile("read", script, cwd, l) : hold("unclear", `runs the script ${script}, which the judge does not read`) : hold("unclear", `a shell reading its commands from what is piped into it`);
  }
  if (name === "eval" || name === "source" || name === ".") return name === "eval" ? judgeCommand(args.join(" "), cwd, l, depth + 1) : hold("unclear", `${name} runs a file the judge does not read`);
  if (INTERPRETERS.has(name)) {
    const inline = args.findIndex((a) => a === "-e" || a === "-c" || a === "--eval" || a === "-p" || a === "--print");
    const code = inline >= 0 ? args[inline + 1] ?? "" : "";
    if (name === "osascript" && /keystroke|key code/i.test(args.join(" "))) return hold("keys", "osascript types keys into another program");
    /** Only flags (--version, --test, -V) run nothing from the pipe; nothing at all, or "-", reads the program from it. */
    const fromPipe = args.length === 0 || args.includes("-");
    if (inline < 0 && !paths.length && fromPipe) return hold("unclear", `${name} reading a program from what is piped into it`);
    if (code && /\b(fetch|https?:|request|axios|urllib|smtplib|socket|net\.connect|child_process|subprocess|exec(Sync)?\(|spawn|os\.system|unlink|rmSync|rmdirSync|rmtree|os\.remove|send(mail)?\()/i.test(code)) return hold("unclear", `an inline ${name} program that reaches the network, runs programs or deletes`);
    return { kind: "allow" };
  }
  if (["rm", "rmdir", "unlink", "shred", "srm", "trash", "trash-put", "gio"].includes(name)) {
    if (name === "gio" && sub !== "trash" && sub !== "remove") return { kind: "allow" };
    const targets = name === "gio" ? paths.slice(1) : paths;
    if (!targets.length) return { kind: "allow" };
    const out = outside(targets);
    return out.length ? hold("delete", `deletes outside the project: ${out.join(", ")}`) : { kind: "allow" };
  }
  if (name === "find" && args.some((a) => a === "-delete" || a === "-exec" || a === "-execdir" || a === "-ok")) {
    const roots = [];
    for (const a of args) { if (a.startsWith("-") || a === "(" || a === "!") break; roots.push(a); }
    const out = outside(roots.length ? roots : ["."]);
    if (out.length) return hold("delete", `find deletes or runs commands outside the project: ${out.join(", ")}`);
    const at = args.findIndex((a) => a === "-exec" || a === "-execdir" || a === "-ok");
    return at >= 0 ? judgeSimple(args.slice(at + 1).filter((a) => a !== "{}" && a !== "+" && a !== ";"), cwd, l, depth + 1) : { kind: "allow" };
  }
  if (["mv", "cp", "ln", "install", "rsync", "dd", "truncate", "tee", "chmod", "chown", "touch", "mkdir"].includes(name)) {
    if (name === "rsync" && paths.some((p) => /^[^/]*:/.test(p))) return hold("send", "rsync to another machine");
    const targets = name === "dd" ? args.filter((a) => a.startsWith("of=")).map((a) => a.slice(3)) : name === "cp" || name === "ln" || name === "install" || name === "rsync" ? paths.slice(-1) : paths;
    const moved = name === "mv" ? paths : [];
    const out = outside([...targets, ...moved]);
    if (out.length) return name === "mv" && outside(paths.slice(0, -1)).length ? hold("delete", `moves files away from outside the project: ${out.join(", ")}`)
      : { kind: "refuse", why: `${name} writes outside the folders this run may change: ${out.join(", ")}` };
    return { kind: "allow" };
  }
  if (name === "git") {
    if (sub === "push") {
      const rest = args.slice(args.indexOf("push") + 1);
      if (rest.some((a) => a === "--force" || a === "-f" || a === "--force-with-lease" || a === "--mirror" || a === "--tags" || a === "--delete" || a === "-d" || a === "--all")) return hold("release", `git push with ${rest.find((a) => a.startsWith("-"))}`);
      const refs = rest.filter((a) => !a.startsWith("-")).slice(1);
      if (!refs.length) return hold("release", "git push without naming a branch: it may push to main");
      if (refs.some((r) => r.startsWith(":"))) return hold("delete", "git push deleting a branch on the remote");
      if (refs.some((r) => MAIN.test(r))) return hold("release", `git push to ${refs.find((r) => MAIN.test(r))}`);
      return { kind: "allow" };
    }
    if (sub === "send-email") return hold("send", "git send-email sends mail");
    if (sub === "tag" && args.some((a) => a === "-d")) return { kind: "allow" };
    return { kind: "allow" };
  }
  if (name === "gh") {
    const verb = paths.slice(0, 2).join(" ");
    if (/^(pr merge|release (create|upload|edit|delete)|repo (delete|archive|rename|edit)|workflow run|secret|auth)/.test(verb) || verb.startsWith("secret") || verb.startsWith("auth")) return hold(verb.includes("delete") ? "delete" : "release", `gh ${verb}`);
    if (/^(issue (comment|create|close)|pr (comment|review|close)|gist create)/.test(verb)) return hold("send", `gh ${verb} posts outside`);
    if (paths[0] === "api") return args.some((a, i) => (a === "-X" || a === "--method") && !/^GET$/i.test(args[i + 1] ?? "")) || args.some((a) => a === "-f" || a === "-F" || a === "--field" || a === "--raw-field" || a === "--input") ? hold("send", "gh api writing to GitHub") : { kind: "allow" };
    return { kind: "allow" };
  }
  if (["npm", "pnpm", "yarn", "bun"].includes(name) && ["publish", "unpublish", "deprecate", "dist-tag", "owner", "access", "token", "adduser", "login"].includes(sub)) return hold("release", `${name} ${sub}`);
  if ((name === "cargo" || name === "gem" || name === "poetry") && ["publish", "push", "yank", "owner"].includes(sub)) return hold("release", `${name} ${sub}`);
  if (name === "twine" && sub === "upload") return hold("release", "twine upload");
  if (name === "docker" && ["push", "login"].includes(sub)) return hold("release", `docker ${sub}`);
  if (["vercel", "netlify", "fly", "flyctl", "firebase", "heroku", "wrangler", "railway", "render", "surge", "amplify", "eb", "serverless", "sls"].includes(name)) return hold("release", `${name} changes what is live`);
  if (["kubectl", "helm", "terraform", "pulumi", "ansible-playbook", "cdk"].includes(name) && !["get", "describe", "logs", "plan", "version", "template", "lint", "show", "validate", "fmt", "preview", "diff", "synth", "list", "status"].includes(sub)) return hold("release", `${name} ${sub} changes what runs`);
  if (["aws", "gcloud", "az", "doctl", "linode-cli", "hcloud", "stripe"].includes(name)) return hold(name === "stripe" ? "spend" : "spend", `${name} acts on a paid account`);
  if (["solana", "spl-token", "cast", "bitcoin-cli", "geth", "near", "sui", "aptos"].includes(name) && /^(transfer|send|pay|withdraw|deploy|mint|burn|call|approve|close)/.test(sub)) return hold("spend", `${name} ${sub} moves money`);
  if (["mail", "mailx", "sendmail", "mutt", "msmtp", "swaks", "ssmtp", "neomutt"].includes(name)) return hold("send", `${name} sends mail`);
  if (["ssh", "scp", "sftp", "nc", "ncat", "netcat", "telnet", "socat", "ftp", "lftp"].includes(name)) return hold("send", `${name} talks to another machine`);
  if (["curl", "wget", "http", "https", "httpie", "xh"].includes(name)) {
    const url = paths.find((p) => /^(https?:\/\/|[a-z0-9.-]+\.[a-z]{2,}(\/|$))/i.test(p)) ?? "";
    const writes = args.some((a, i) => ["-d", "--data", "--data-raw", "--data-binary", "--data-urlencode", "--json", "-F", "--form", "-T", "--upload-file", "--post-data", "--post-file", "--body-data", "--body-file"].includes(a) || a.startsWith("--data") || a.startsWith("--post")
      || ((a === "-X" || a === "--request" || a === "--method") && !/^(GET|HEAD|OPTIONS)$/i.test(args[i + 1] ?? ""))) || ((name === "http" || name === "https" || name === "xh") && /^(POST|PUT|PATCH|DELETE)$/i.test(paths[0] ?? ""));
    if (url && MONEY_HOSTS.test(url)) return hold("spend", `${name} to a payments service (${url})`);
    if (writes && (!url || isRemoteHost(url))) return hold("send", `${name} sends data to ${url || "a server it names elsewhere"}`);
    const outFile = args.findIndex((a) => a === "-o" || a === "--output" || a === "-O" && name === "wget");
    if (outFile >= 0 && args[outFile + 1]) { const v = judgeFile("write", args[outFile + 1]!, cwd, l); if (v.kind !== "allow") return v; }
    return { kind: "allow" };
  }
  if (name === "tmux" && args.includes("send-keys") || name === "screen" && args.includes("stuff") || ["xdotool", "ydotool", "wtype", "expect", "autoexpect", "xte", "cliclick"].includes(name)) return hold("keys", `${name} types keys into another program (typing then pressing Enter)`);
  if (["shutdown", "reboot", "poweroff", "halt", "kill", "killall", "pkill", "crontab", "systemctl", "launchctl", "at", "batch"].includes(name)) {
    if (name === "kill" || name === "pkill" || name === "killall") return { kind: "allow" };
    return hold("unclear", `${name} acts on the whole machine`);
  }
  return { kind: "allow" };
}
const base = (w: string): string => w.slice(w.lastIndexOf("/") + 1);

/** A shell command line, judged: every part of it, through pipes, `sh -c`, `eval` and `$( )`; the strongest answer. */
export function judgeCommand(line: string, cwd: string, l: Limits, depth = 0): Verdict {
  if (depth > 6) return hold("unclear", "a command nested too deep to read");
  let v: Verdict = { kind: "allow" };
  /** a secret place named anywhere in it */
  const named = [...shellWords(line).flatMap((w) => w.split("=")), ...(line.match(/(?<=^|[\s'"`=(,:])(?:~|\$HOME|\$\{HOME\}|\.{0,2}\/)[^\s'"`;|&<>(),]*/g) ?? [])]
    .filter((w) => /^(?:~|\$HOME|\$\{HOME\}|\.{1,2}\/|\/)/.test(w) || /(^|\/)\.env(\.[^/]*)?$/.test(w));
  for (const raw of named) {
    const p = absolute(raw, cwd, l.home);
    const secret = secretOf(p, l);
    if (secret && p !== "/") return { kind: "refuse", why: `the command touches a secret place (${secret})` };
    if (isDotEnv(p) && !insideAllowed(p, l)) return { kind: "refuse", why: `the command touches ${p}, a .env outside the project` };
  }
  /** what runs inside $( ) and backticks */
  for (const m of line.matchAll(/\$\(([^()]*)\)|`([^`]*)`/g)) v = strongest(v, judgeCommand(m[1] ?? m[2] ?? "", cwd, l, depth + 1));
  const words = shellWords(line);
  let simple: string[] = [], piped = false;
  const flush = (next: string | undefined) => {
    if (simple.length) {
      /** a pipe into a shell or an interpreter with no script of its own runs whatever came down the pipe */
      v = strongest(v, judgeSimple(simple, cwd, l, depth));
    }
    piped = next === "|";
    simple = [];
  };
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i]!;
    if (SEPARATORS.has(w)) { flush(w); continue; }
    if (REDIRECT.has(w)) { const target = words[i + 1]; i += 1; if (target && target !== "/dev/null" && !/^&\d$/.test(target)) v = strongest(v, judgeFile("write", target, cwd, l)); continue; }
    if (w === "<") { const src = words[i + 1]; i += 1; if (src) v = strongest(v, judgeFile("read", src, cwd, l)); continue; }
    if (piped && !simple.length && (SHELLS.has(base(w)) || INTERPRETERS.has(base(w)))) {
      const rest: string[] = [];
      for (let j = i + 1; j < words.length && !SEPARATORS.has(words[j]!); j += 1) rest.push(words[j]!);
      if (!rest.some((a) => a === "-c" || a === "-e" || !a.startsWith("-"))) v = strongest(v, hold("unclear", `what is piped into ${base(w)} runs as a program`));
    }
    simple.push(w);
  }
  flush(undefined);
  return v;
}

// ---- one action of an agent's run --------------------------------------------------------------------------------

/** Claude Code's tools that only read, and those that write a file. */
const READS: Record<string, string> = { Read: "file_path", NotebookRead: "notebook_path", Glob: "path", Grep: "path", LS: "path" };
const WRITES: Record<string, string> = { Write: "file_path", Edit: "file_path", MultiEdit: "file_path", NotebookEdit: "notebook_path" };
/** Tools that neither touch files nor leave the machine on their own. */
const QUIET = new Set(["TodoWrite", "Task", "Agent", "ExitPlanMode", "WebSearch", "WebFetch", "BashOutput", "KillShell", "KillBash", "ToolSearch", "Skill", "SlashCommand", "AskUserQuestion"]);
const OUTSIDE_TOOL = /(send|post|create|delete|remove|pay|transfer|merge|publish|deploy|message|email|mail|upload|write|update|invite|share|purchase|order|charge|refund|release|push)/i;

/** One action a run is about to take (a tool and what it is handed), in the run's folder `cwd`. */
export function judgeAction(tool: string, input: Record<string, unknown>, cwd: string, l: Limits): Verdict {
  if (tool === "Bash") return judgeCommand(String(input.command ?? ""), String(input.cwd ?? cwd), l);
  if (READS[tool] !== undefined) {
    const p = input[READS[tool]!];
    return typeof p === "string" && p ? judgeFile("read", p, cwd, l) : { kind: "allow" };
  }
  if (WRITES[tool] !== undefined) {
    const p = input[WRITES[tool]!];
    return typeof p === "string" && p ? judgeFile("write", p, cwd, l) : { kind: "refuse", why: `${tool} without a file named` };
  }
  if (QUIET.has(tool)) return { kind: "allow" };
  if (tool.startsWith("mcp__")) return OUTSIDE_TOOL.test(tool.split("__").slice(2).join("_")) ? hold("send", `${tool} acts outside this machine`) : { kind: "allow" };
  return hold("unclear", `${tool} is a tool the judge does not know`);
}

/** The words an action is known by: the same action always gives the same words, so a hold matches its retry. */
export function actionText(tool: string, input: Record<string, unknown>): string {
  const sorted = (x: unknown): unknown => Array.isArray(x) ? x.map(sorted) : x && typeof x === "object" ? Object.fromEntries(Object.keys(x as object).sort().filter((k) => k !== "description" && k !== "timeout" && k !== "run_in_background").map((k) => [k, sorted((x as Record<string, unknown>)[k])])) : x;
  return `${tool} ${JSON.stringify(sorted(input))}`;
}

// ---- holds and the owner's decisions -----------------------------------------------------------------------------

/** One action held for the owner: what it is, why, for which task. Written by the gate; read by the fronts. */
export interface Hold { id: string; board: string; task: number; tool: string; input: Record<string, unknown>; risk: Risk; why: string; at: number; folder: string }
/** One running agent, as the runs folder lists it while it runs: its process group, to stop everything it started. */
export interface RunEntry { board: string; task: number; worker: string; group: number; at: number }
/** The stop mark: written by a stop, removed by `superpower resume`; while it is there no worker takes a task. */
export interface StopMark { at: number; by: string; stopped: { board: string; task: number }[]; done?: { ms: number; left: number[] };
  /** why Superpower stopped the team by itself: "signed-out" is lifted by itself once the engine is signed in again */
  why?: "signed-out" }
/** The owner's decision on a hold, signed by the front with the key only it reads. */
export interface HoldDecision { id: string; decision: "allow" | "refuse"; by: string; at: number; sig: string }
/** What is signed: the hold and the decision, nothing a run can change. */
export const decisionText = (d: Pick<HoldDecision, "id" | "decision">): string => `superpower-hold ${d.id} ${d.decision}`;
/** What a run is told when its action is held: the id, and how to carry on. */
export const heldWords = (id: string, why: string): string =>
  `Held for the owner (hold ${id}): ${why}. The owner gets a card with "Allow once" and "Don't". Do not try another way to do this, and do not set a timer or reminder of your own. Carry on with the rest of the work; if you need this action, end the run with the wake-up outcome your brief describes ({"kind":"wake","at":"10m","why":"hold ${id}"}). When you are started again, run exactly the same action once more: it goes ahead if the owner allowed it.`;
