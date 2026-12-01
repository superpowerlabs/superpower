// The problems a person can hit after setting up, each found from what is there now, never remembered: one card
// with one fix button, the same card in the desktop app (onboarding status) and in Slack (fronts/onboard.ts).
//
//   - Claude (or Codex) signed out, or its program gone: "Sign in again";
//   - Slack removed from the workspace (its key taken back): "Add to Slack again". Slack cannot carry this card, since
//     the team can no longer post there, so it shows in the app only;
//   - a project's folder moved: "Find it";
//   - the weekly limit used up (the last run of the engine said so, and none has worked since): "See when it resets".
// The tests are the ones doctor and connect use (bin/services.ts); nothing here changes anything.
import { existsSync, statSync } from "node:fs";
import type { BoardClient, Install, ProblemCard } from "../core/index.ts";
import { install, installFile, InstallError, movedProjects, resetInstall } from "../config/index.ts";
import { clockTime, whenText } from "../common/time.ts";
import { readSlackKeys, slackKeysProblem } from "../fronts/index.ts";
import { signInFound, slackBotFound } from "./services.ts";
import { frontsOf } from "./start.ts";

/** What an engine prints when the subscription's limit is used up (Claude Code: "usage limit reached|<when>", "You've
 *  hit your limit · resets 3pm"; Codex: "You've hit your usage limit"). */
/** How long before a sign-in ends the warning card shows. */
export const SIGN_IN_WARN_MS = 3 * 86_400_000;
const LIMIT = /usage limit|hit your (usage )?limit|limit reached|weekly limit/i;
/** Slack's answers that mean the app was removed or its key taken back. */
const REMOVED = /token_revoked|account_inactive|invalid_auth|taken back|was removed/;

export const ENGINE_TITLE: Record<string, string> = { "claude-code": "Claude", codex: "ChatGPT (Codex)" };

/** When the limit comes back, from the engine's words: "…|1764547200" (seconds) or "resets 3pm". */
export function resetOf(words: string, timeZone: string): { at?: number; said: string } {
  const epoch = /\|(\d{10})\b/.exec(words);
  if (epoch) { const at = Number(epoch[1]) * 1000; return { at, said: clockTime(at, timeZone) }; }
  const said = /resets?\s+(?:at\s+)?([^.·\n(]+?)(?:\s*\(|[.·\n]|$)/i.exec(words)?.[1]?.trim();
  return { said: said ?? "when your plan's week starts again (Claude shows the time in Settings, Usage)" };
}

const movedCard = (p: { id: string; name: string; folder: string }): ProblemCard => ({ id: `folder-moved:${p.id}`, title: `${p.name}'s folder moved`, body: `The team can't find ${p.folder} any more. Show it where the project is now.`, fixLabel: "Find it" });

/** The problems from the install file as it is, even when it no longer reads: a moved project folder makes the whole
 *  install refuse to read, so those cards come from the file itself, with one card for anything else wrong in it. */
export async function problemsHere(board: BoardClient | null, now = Date.now()): Promise<ProblemCard[]> {
  if (!existsSync(installFile())) return [];
  try { resetInstall(); return await problemsNow(install(), board, now); } catch (e) {
    if (!(e instanceof InstallError)) throw e;
    const out = movedProjects().map(movedCard);
    const other = e.problems.filter((p) => !/folders\.code: the folder .* is not there/.test(p));
    if (other.length) out.push({ id: "settings", title: "Superpower's settings have a problem", body: other.join("; "), fixLabel: "Show me" });
    return out;
  }
}

export async function problemsNow(inst: Install, board: BoardClient | null, now = Date.now()): Promise<ProblemCard[]> {
  const out: ProblemCard[] = [];
  const account = inst.accounts[0];
  const title = ENGINE_TITLE[account?.engine ?? ""] ?? "Your AI subscription";
  if (account) {
    const f = await signInFound(account);
    if (!f.ok) out.push(f.missing
      ? { id: "claude-signed-out", title: `${title} isn't installed any more`, body: `The team can't work until ${title} is back. Superpower installs it again from its maker's own installer, then you sign in on their page.`, fixLabel: "Install and sign in" }
      : { id: "claude-signed-out", title: `${title} isn't signed in`, body: `The team is paused until you sign in again, and picks up where it stopped once you have. You sign in on ${account.engine === "codex" ? "OpenAI" : "Anthropic"}'s own page; Superpower never sees your password.`, fixLabel: "Sign in again" });
    // (, owner 30 Nov: "before logged out you can give a notif") the engine says when its sign-in ends: warn ahead
    else if (f.endsAt && f.endsAt - now < SIGN_IN_WARN_MS) out.push({ id: "claude-signin-ending", title: `Your ${title} sign-in ends ${whenText(f.endsAt, inst.timeZone, now)}`, body: `Then the team pauses until you sign in again. Sign in again now, on ${account.engine === "codex" ? "OpenAI" : "Anthropic"}'s own page, and it carries on without a stop.`, fixLabel: "Sign in again now" });
  }
  // Slack through the relay keeps no keys here: whether the app is still in the workspace is the relay's to say
  if (frontsOf(inst).includes("slack") && !inst.front.slackRelayDevice) {
    const missing = slackKeysProblem(inst.front.slackKeysFile);
    const bot = missing ? null : await slackBotFound(inst.front.slackApi, readSlackKeys(inst.front.slackKeysFile).bot, inst.front.slackKeysFile);
    if (missing || (bot && !bot.ok && REMOVED.test(bot.said))) out.push({ id: "slack-removed", title: "Superpower was removed from Slack", body: "The team can't hear you or post in Slack until it is added back. Your work and notes are safe.", fixLabel: "Add to Slack again" });
  }
  for (const [id, p] of Object.entries(inst.projects)) {
    const folder = p.folders.code ?? "";
    if (!existsSync(folder) || !statSync(folder).isDirectory()) out.push(movedCard({ id, name: p.name, folder }));
  }
  if (board) {
    const runs = (await board.tasks({ whole: true }).catch(() => [])).flatMap((t) => t.runs).filter((r) => typeof r.endedAt === "number" && now - (r.endedAt as number) < 7 * 86_400_000).sort((a, b) => (a.endedAt as number) - (b.endedAt as number));
    const last = runs.at(-1);
    const words = typeof last?.exitNote === "string" ? last.exitNote : typeof last?.note === "string" ? last.note : "";
    if (last && last.exit === "failed" && LIMIT.test(words)) {
      const reset = resetOf(words, inst.timeZone);
      if (!reset.at || reset.at > now) out.push({ id: "weekly-limit", title: `Your ${title} limit is used up`, body: `The team has paused until it resets: ${reset.said}. Nothing is lost; when it resets, press Try again on the unfinished task.`, fixLabel: "See when it resets" });
    }
  }
  return out;
}
