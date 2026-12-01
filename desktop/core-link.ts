// The desktop app's line to the onboarding core: the bundled Superpower runs as a child process and the two
// talk in JSON, one message per line, over its standard input and output (core/contracts/onboarding.ts). No port.
//
// Which core runs: a packaged app (what people download) ALWAYS runs the real core. The stand-in in fake-core.ts
// is not even shipped; it runs only from this folder, for tests, with SUPERPOWER_CORE=fake. When the real core is
// missing, or stops right after starting three times in a minute, the window shows "Superpower couldn't start its
// setup" with the reason and the log's place: never stand-in names or a stand-in "Connected".
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { AppChatLine, OnboardingCall, OnboardingCalls, OnboardingEvent, OnboardingReply, OnboardingStatus } from "../core/contracts/onboarding.ts";

/** Calls that may install an app or start the team wait longer than the rest. */
const SLOW: ReadonlySet<OnboardingCall> = new Set(["connectClaude", "finish", "githubSignIn", "services", "connectService", "keepServiceKey", "disconnectService"]);
const WAIT_MS = 30_000;
const SLOW_WAIT_MS = 5 * 60_000;

export interface CoreLinkOptions {
  /** The bundled Superpower folder (the repo's root). */
  root: string;
  /** This app's own folder, where fake-core.ts lives. */
  appDir: string;
  /** The program that runs TypeScript: Electron's own runtime, used as Node (ELECTRON_RUN_AS_NODE). */
  runtime: string;
  /** Extra environment for the core: PATH with the bundled node and superpower commands first. */
  env: NodeJS.ProcessEnv;
  onStatus: (s: OnboardingStatus) => void;
  /** A new line of the team's conversation in this window. */
  onChat?: (e: AppChatLine) => void;
  log: (line: string) => void;
  /** True for the downloaded app: the stand-in is never run, whatever the environment says. */
  packaged: boolean;
  /** The real core is missing, or keeps stopping: the reason, in words. */
  onFailed: (reason: string) => void;
}

/** Which core to run: "real", "fake" (tests from this folder only), or why the setup can't start. */
export function coreChoice(o: { packaged: boolean; choice?: string; realReady: boolean }): "real" | "fake" | { failed: string } {
  if (!o.packaged && o.choice === "fake") return "fake";
  if (o.realReady) return "real";
  if (!o.packaged && o.choice !== "real") return "fake";
  return { failed: "Superpower's setup files are missing from this copy of the app" };
}

export interface CoreLink {
  practice: boolean;
  /** Start the real core again after it failed ("Try again"). */
  retry(): void;
  call<C extends OnboardingCall>(name: C, args: Parameters<OnboardingCalls[C]>[0]): Promise<ReturnType<OnboardingCalls[C]>>;
  stop(): void;
}

/** True when the bundled Superpower has the onboarding core: its one command knows "onboard". */
export function realCoreReady(root: string): boolean {
  const cli = join(root, "bin", "superpower.ts");
  return existsSync(cli) && /["']onboard["']/.test(readFileSync(cli, "utf8"));
}

export function startCore(o: CoreLinkOptions): CoreLink {
  const picked = coreChoice({ packaged: o.packaged, choice: process.env.SUPERPOWER_CORE, realReady: realCoreReady(o.root) });
  const practice = picked === "fake";
  const args = practice ? [join(o.appDir, "fake-core.ts")] : [join(o.root, "bin", "superpower.ts"), "onboard", "--serve"];
  let child: ChildProcess | null = null;
  let nextId = 1;
  let stopping = false;
  const restarts: number[] = [];
  const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();

  let lastSaid = "";
  let failed = false;
  const fail = (reason: string) => { failed = true; o.log(`core: setup can't start: ${reason}`); o.onFailed(reason); };
  const launch = () => {
    if (typeof picked === "object") { fail(picked.failed); return; }
    failed = false;
    o.log(`core: starting the ${practice ? "stand-in" : "real"} onboarding core`);
    const c = spawn(o.runtime, args, { cwd: o.root, env: { ...o.env, ELECTRON_RUN_AS_NODE: "1" }, stdio: ["pipe", "pipe", "pipe"] });
    child = c;
    createInterface({ input: c.stdout! }).on("line", (line) => {
      let m: OnboardingReply | OnboardingEvent;
      try { m = JSON.parse(line) as OnboardingReply | OnboardingEvent; } catch { o.log(`core said: ${line}`); return; }
      if ("event" in m) { if (m.event === "status") o.onStatus(m.status); else if (m.event === "chat") o.onChat?.(m.entry); return; }
      const w = waiting.get(Number(m.id));
      if (!w) return;
      waiting.delete(Number(m.id));
      clearTimeout(w.timer);
      if (m.ok) w.resolve(m.result); else w.reject(new Error(m.error));
    });
    createInterface({ input: c.stderr! }).on("line", (line) => { o.log(`core: ${line}`); if (line.trim()) lastSaid = line.trim().slice(0, 300); });
    c.on("exit", (code) => {
      o.log(`core: stopped (${code})`);
      for (const [id, w] of waiting) { clearTimeout(w.timer); w.reject(new Error("Superpower's helper stopped")); waiting.delete(id); }
      if (child === c) child = null;
      if (stopping) return;
      // Start it again, but not in a tight loop: at most 3 times a minute.
      const now = Date.now();
      while (restarts.length && now - restarts[0]! > 60_000) restarts.shift();
      if (restarts.length < 3) { restarts.push(now); setTimeout(launch, 1_000); return; }
      // It keeps stopping: say so in the window, never carry on as if set-up worked.
      fail(`its setup helper stopped right after starting, ${restarts.length + 1} times${lastSaid ? `: "${lastSaid}"` : code !== null ? ` (code ${code})` : ""}`);
    });
  };
  launch();

  return {
    practice,
    retry() { if (child || !failed) return; restarts.length = 0; launch(); },
    call(name, callArgs) {
      return new Promise((resolve, reject) => {
        const c = child;
        if (!c?.stdin?.writable) { reject(new Error("Superpower's helper isn't running")); return; }
        const id = nextId++;
        const ms = SLOW.has(name) ? SLOW_WAIT_MS : WAIT_MS;
        const timer = setTimeout(() => { waiting.delete(id); reject(new Error(`no answer to ${name} in ${ms / 1000} seconds`)); }, ms);
        waiting.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
        c.stdin.write(JSON.stringify({ id, call: name, args: callArgs }) + "\n");
      });
    },
    stop() { stopping = true; child?.kill(); },
  };
}
