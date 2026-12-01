/**
 * ═══ THE SETTINGS' DATA STEPS ═══
 *
 * The install file says which shape it is in (`version`). Each step takes the file's settings from one shape to the
 * next, one step each, and `superpower update` runs the ones a new release brings (bin/migrate.ts), on a copy it can
 * put back. The person's own values are carried over as they are: a step only moves or adds what its release needs.
 * The reader (install.ts) knows the newest shape only, so an old file is brought up to date before it is read.
 * Shape 2: Superpower's data moves from ~/.superpower-old to ~/.superpower (datahome.ts).
 */
import { readFileSync } from "node:fs";
import { writeJsonSafe } from "../common/files.ts";
import { dataHomeStep } from "./datahome.ts";

export interface ConfigStep { to: number; what: string; run(raw: Record<string, unknown>): Record<string, unknown> }

/** Every step, oldest first. A step's `to` is the shape it leaves the file in. */
export const CONFIG_STEPS: ConfigStep[] = [dataHomeStep];

/** The newest shape this release reads. */
export const configShape = (): number => Math.max(1, ...CONFIG_STEPS.map((s) => s.to));

/** Runs the steps from the file's shape to the newest and writes it once at the end. Gives back what each did. */
export function runConfigSteps(file: string): string[] {
  let raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  const from = Number.isInteger(raw.version) ? raw.version as number : 1;
  const done: string[] = [];
  for (const s of CONFIG_STEPS) {
    if (s.to <= from) continue;
    raw = { ...s.run(raw), version: s.to };
    done.push(`settings shape ${s.to}: ${s.what}`);
  }
  if (done.length) writeJsonSafe(file, raw);
  return done;
}
