// `superpower onboard`: the onboarding core (bin/onboard.ts) for the desktop app, and for developers.
//
//   superpower onboard --serve                 the app's line: one JSON request per line on standard input, one reply
//                                              per line on standard output ({ id, ok, result } or { id, ok: false,
//                                              error }), and { event: "status", status } whenever something changes.
//                                              Nothing else is written to standard output; words go to standard error.
//   superpower onboard status                  the same calls from a terminal, each printing its answer as JSON
//   superpower onboard connect [claude|codex]
//   superpower onboard project <folder|owner/repo> "<one line>"
//   superpower onboard skip-slack | finish | pause | resume | fix <card>
import { createInterface } from "node:readline";
import { ONBOARDING_CALLS, type OnboardingCall, type OnboardingReply, type OnboardingRequest } from "../core/index.ts";
import * as core from "./onboard.ts";
import * as svc from "./onboard-services.ts";

type Handler = (args: Record<string, any>) => Promise<unknown> | unknown;
const HANDLERS: Record<OnboardingCall, Handler> = {
  status: () => core.status(),
  connectClaude: (a) => core.connectClaude(a),
  claudeSignInCode: (a) => core.claudeSignInCode(a as { code: string }),
  connectChat: (a) => core.connectChat(a as { platform: never }),
  chatLater: (a) => core.chatLater(a as { platform: never; email?: string }),
  slackInstallLink: () => core.slackInstallLink(),
  skipSlack: () => core.skipSlack(),
  pickChannel: (a) => core.pickChannel(a as { channel: string }),
  setSlack: (a) => core.setSlack(a as Parameters<typeof core.setSlack>[0]),
  githubSignIn: () => core.githubSignIn(),
  githubRepos: () => core.githubRepos(),
  setProject: (a) => core.setProject(a as Parameters<typeof core.setProject>[0]),
  setNames: (a) => core.setNames(a as Parameters<typeof core.setNames>[0]),
  finish: () => core.finish(),
  pause: () => core.pause(),
  resume: () => core.resume(),
  fix: (a) => core.fix(a as { cardId: string }),
  services: () => svc.services(),
  connectService: (a) => svc.connectService(a as { id: string }),
  keepServiceKey: (a) => svc.keepServiceKey(a as Parameters<typeof svc.keepServiceKey>[0]),
  disconnectService: (a) => svc.disconnectService(a as { id: string }),
  chatHistory: () => core.chatHistory(),
  chatSend: (a) => core.chatSend(a as Parameters<typeof core.chatSend>[0]),
  chatPress: (a) => core.chatPress(a as Parameters<typeof core.chatPress>[0]),
};

/** One request answered; never throws. */
export async function answer(req: OnboardingRequest): Promise<OnboardingReply> {
  const id = req?.id ?? null as unknown as number;
  if (!ONBOARDING_CALLS.includes(req?.call)) return { id, ok: false, error: `there is no call "${String(req?.call)}"; there are ${ONBOARDING_CALLS.join(", ")}` };
  try { return { id, ok: true, result: (await HANDLERS[req.call](req.args ?? {})) ?? null }; } catch (e) { return { id, ok: false, error: (e as Error).message }; }
}

/** The app's line over standard input and output. */
export function serve(input: NodeJS.ReadableStream = process.stdin, output: NodeJS.WritableStream = process.stdout): Promise<number> {
  const write = (o: unknown) => output.write(`${JSON.stringify(o)}\n`);
  // every word the parts print goes to standard error, so standard output carries only the line
  for (const k of ["log", "info", "warn"] as const) console[k] = (...a: unknown[]) => { process.stderr.write(`${a.join(" ")}\n`); };
  let last = "";
  let timer: NodeJS.Timeout | null = null;
  /** A change is sent as the whole status, at most once every 300 ms, and only when it is different. */
  core.onChange(() => {
    if (timer) return;
    timer = setTimeout(() => { timer = null; void core.status().then((status) => { const j = JSON.stringify(status); if (j !== last) { last = j; write({ event: "status", status }); } }).catch(() => {}); }, 300);
  });
  /** Nothing else tells the app when Claude signs out, or its sign-in nears its end: looked at again every minute,
   *  so the card, the team's hold and the computer's notification follow within a minute. */
  const recheck = setInterval(() => { void core.status().then((status) => { const j = JSON.stringify(status); if (j !== last) { last = j; write({ event: "status", status }); } }).catch(() => {}); }, Number(process.env.SUPERPOWER_APP_RECHECK_MS) || 60_000);
  recheck.unref();
  /** The team's lines in the app's own window, passed on as they come ({ event: "chat", entry }). */
  const stopChat = core.followAppChat((entry) => write({ event: "chat", entry }));
  const lines = createInterface({ input });
  lines.on("line", (line) => {
    if (!line.trim()) return;
    let req: OnboardingRequest;
    try { req = JSON.parse(line) as OnboardingRequest; } catch { write({ id: null, ok: false, error: "that line is not JSON" }); return; }
    void answer(req).then(write);
  });
  /** The app stopped Superpower: a sign-in still waiting is stopped too, so nothing is left behind. */
  for (const sig of ["SIGTERM", "SIGINT"] as const) process.on(sig, () => { core.closeLive(); process.exit(0); });
  /** The app closed the line: whatever still waits is stopped, and onboarding ends. */
  return new Promise((resolve) => lines.on("close", () => { stopChat(); core.closeLive(); resolve(0); setTimeout(() => process.exit(0), 500).unref(); }));
}

export async function onboard(args: string[]): Promise<number> {
  if (args[0] === "--serve") return serve();
  const [cmd, a, b] = args;
  const call: Record<string, OnboardingRequest> = {
    status: { id: 1, call: "status" },
    connect: { id: 1, call: "connectClaude", args: { engine: a === "codex" ? "codex" : "claude" } },
    project: { id: 1, call: "setProject", args: { ...(a && /^[\w.-]+\/[\w.-]+$/.test(a) && !a.startsWith(".") ? { repo: a } : { folder: a }), oneLine: b ?? "" } },
    "skip-slack": { id: 1, call: "skipSlack" },
    finish: { id: 1, call: "finish" },
    pause: { id: 1, call: "pause" },
    resume: { id: 1, call: "resume" },
    fix: { id: 1, call: "fix", args: { cardId: a ?? "" } },
  };
  const req = cmd ? call[cmd] : undefined;
  if (!req) { console.log('usage: superpower onboard --serve | status | connect [claude|codex] | project <folder|owner/repo> "<one line>" | skip-slack | finish | pause | resume | fix <card>'); return cmd ? 1 : 0; }
  const r = await answer(req);
  console.log(JSON.stringify(r.ok ? r.result : { error: r.error }, null, 2));
  // a sign-in keeps waiting for the browser; a terminal says so and waits with it
  if (r.ok && req.call === "connectClaude" && r.result && "signInUrl" in (r.result as object)) {
    console.log("Open the link above and sign in; this waits until you have (Ctrl-C to stop).");
    for (;;) { await new Promise((x) => setTimeout(x, 2_000)); if ((await core.status()).claude.state === "connected") { console.log("Signed in."); return 0; } }
  }
  return r.ok ? 0 : 1;
}
