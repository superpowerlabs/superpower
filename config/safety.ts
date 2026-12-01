/**
 * Where an install keeps what keeps agents safe, and what one run may touch. The holds (actions waiting for the
 * owner) and the owner's signed decisions, the list of running agents (each its own process group) and the stop
 * mark live in the install's data folder; the private key that signs the owner's decisions lives in its secrets
 * folder, which no run may read (core/contracts/safety.ts). One home for these places: the gate, the workers, the
 * fronts and `superpower stop` all ask here.
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { decisionText, secretPlacesUnder, type HoldDecision, type Install, type Limits } from "../core/index.ts";
import { signedBy } from "../common/sign.ts";

export interface SafetyPlaces {
  /** One file per held action (<id>.json) and per owner decision (<id>.decision.json). */
  holds: string;
  /** One file per running agent (<board>-<task>.json: its process group), removed when it ends. */
  runs: string;
  /** One folder per run (<board>-<task>): its gate file and its engine's settings, out of the run's reach. */
  gates: string;
  /** Present while everything is stopped: no worker starts a run until `superpower resume`. */
  stopFile: string;
  /** Signs the owner's decisions; read by the fronts only. */
  privateKey: string;
  /** Checks them; read by the gate. */
  publicKey: string;
}

export function safetyPlaces(inst: Pick<Install, "paths">): SafetyPlaces {
  const d = join(inst.paths.data, "safety");
  return { holds: join(d, "holds"), runs: join(d, "runs"), gates: join(d, "gates"), stopFile: join(d, "stopped.json"), privateKey: join(inst.paths.secrets, "superpower-holds.key"), publicKey: join(d, "holds.pub") };
}

/** What a run for a task of `project` (if any), working in `folder`, may touch. */
export function limitsFor(inst: Pick<Install, "paths" | "projects" | "safety"> & Partial<Pick<Install, "accounts" | "memory">>, folder: string, project?: string): Limits {
  const home = homedir();
  const own = project && inst.projects[project] ? Object.values(inst.projects[project]!.folders) : [];
  return {
    allowed: [folder, ...own, ...(inst.safety?.folders ?? [])],
    home,
    // The second brain: every run may read it (about/me.md, past notes), none may change it.
    readable: inst.memory?.vault ? [inst.memory.vault] : [],
    // An engine folder outside the home folder (an account at /srv/x/.claude) keeps its sign-in file there: secret too.
    secret: [...secretPlacesUnder(home), ...(inst.accounts ?? []).flatMap((a) => [join(a.home, ".credentials.json"), join(a.home, "auth.json")]), inst.paths.secrets, join(inst.paths.data, "safety"), ...(inst.safety?.secret ?? [])],
  };
}

/** The owner's decision for hold `id`, if one is there and signed by the front; a forged or broken one is null. */
export function signedDecision(holds: string, id: string, publicKey: string): HoldDecision | null {
  const file = join(holds, `${id}.decision.json`);
  if (!existsSync(file)) return null;
  let d: HoldDecision;
  try { d = JSON.parse(readFileSync(file, "utf8")) as HoldDecision; } catch { return null; }
  if (!d || d.id !== id || (d.decision !== "allow" && d.decision !== "refuse")) return null;
  return signedBy(decisionText(d), d.sig, publicKey) ? d : null;
}

