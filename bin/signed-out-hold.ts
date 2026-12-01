// (found `superpower start` ran the team while Claude was signed out) While the engine is signed out, the
// team is held with the same stop as "Pause the team" (fronts/stop.ts), marked as Superpower's own (why "signed-out"):
// no worker takes a task, so none fails on a missing sign-in. The chat side and the app still run, so the "isn't signed
// in" card reaches the person. Once the engine is signed in again, the hold is lifted by itself and the held tasks go
// on. A pause the person made is never lifted here.
import type { BoardClient, Install, ProblemCard } from "../core/index.ts";
import { safetyPlaces } from "../config/index.ts";
import { resumeAll, stopAll, stopMarkOf } from "../fronts/stop.ts";
import { signInFound } from "./services.ts";

export const SIGNED_OUT_BY = "Superpower, because Claude isn't signed in";

/** Holds or lifts by the problems just found. Gives back what it did, for the log. */
export async function holdWhileSignedOut(inst: Install, board: BoardClient | null, problems: Pick<ProblemCard, "id">[]): Promise<"held" | "lifted" | null> {
  const p = safetyPlaces(inst);
  const mark = stopMarkOf(p);
  const signedOut = problems.some((x) => x.id === "claude-signed-out");
  if (signedOut && !mark) { await stopAll(p, board, SIGNED_OUT_BY, 2_000, "signed-out"); return "held"; }
  if (!signedOut && mark?.why === "signed-out") { await resumeAll(p, board); return "lifted"; }
  return null;
}

/** At start: whether the engine is signed in; when not, the hold goes down before anything runs. */
export async function holdAtStart(inst: Install): Promise<string | null> {
  const account = inst.accounts[0];
  if (!account) return null;
  const f = await signInFound(account);
  if (f.ok || f.missing) return null;
  await holdWhileSignedOut(inst, null, [{ id: "claude-signed-out" }]);
  return `${f.said}. The team is held until you sign in again (${f.fix ?? "superpower connect"}); the chat side runs, so you are told there too.`;
}
