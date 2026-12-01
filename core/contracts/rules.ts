/**
 * ═══ THE RULES: ALLOWED / ASK FIRST / OFF PER ACTION, AND THE FLOORS (prd-front-to-back.md §3) ═══
 *
 * Each project sets, per outside action, one of three answers (ProjectSetup.rules in project.ts):
 *   allowed     the worker goes ahead;
 *   ask-first   the owner gets one card: Do it / Always allow this / Don't;
 *   off         the worker may not do it at all.
 * "Always allow this" turns one approval into a standing "allowed" for that action.
 *
 * THE FLOORS: going live, spending money and deleting something for good always ask the owner first. No setting, no
 * "Always allow" and no person but the owner can lift that. A project may set a floor to "off" (stricter); a setting of
 * "allowed" on a floor is read as "ask-first". An action a project has not set asks first too: a missing rule never
 * lets anything through.
 *
 * These rules cover engineering actions only (architecture §6); posting and messaging rules live in the chat bots.
 */

/** The outside actions a rule can be set for. */
export const ACTIONS = ["go-live", "spend", "delete", "deploy", "touch-live-data", "change-scope", "loosen-rule"] as const;
export type Action = (typeof ACTIONS)[number];

/** The actions that always ask the owner first, whatever a project sets. */
export const FLOORS: readonly Action[] = ["go-live", "spend", "delete"];

export const RULE_SETTINGS = ["allowed", "ask-first", "off"] as const;
export type RuleSetting = (typeof RULE_SETTINGS)[number];

/** One project's rules. An action left out asks first. */
export type Rules = Partial<Record<Action, RuleSetting>>;

export const isAction = (value: unknown): value is Action => typeof value === "string" && (ACTIONS as readonly string[]).includes(value);
export const isFloor = (action: Action): boolean => FLOORS.includes(action);

/** The rule that really applies to `action` under `rules`, with the floors applied. */
export function ruleFor(rules: Rules, action: Action): RuleSetting {
  const set = rules[action] ?? "ask-first";
  if (isFloor(action)) return set === "off" ? "off" : "ask-first";
  return set;
}

/** What a worker hears when it asks "may I?" before an action. */
export type MayIAnswer = "allow" | "ask" | "deny";
export const mayI = (rules: Rules, action: Action): MayIAnswer => ({ allowed: "allow", "ask-first": "ask", off: "deny" } as const)[ruleFor(rules, action)];

/** Whether "Always allow this" may turn an approval of `action` into a standing rule: never for a floor. */
export const mayAlwaysAllow = (action: Action): boolean => !isFloor(action);
