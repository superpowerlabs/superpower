/**
 * ═══ THE TEAM'S NAMES (#600) ═══
 *
 * One Superpower Slack app, and every agent speaks in it as itself (the owner, 30 Nov about 1:55 PM PST: adding an
 * agent must not mean another Slack app). The manager has a name (Max by default) and each worker one (Ada, Ben, …):
 * worker-1 is the first name, worker-2 the second, and so on. These are the one home of:
 *   - who speaks for a task: the worker that holds it, by its name; otherwise the manager;
 *   - which worker a name is;
 *   - whether a message is addressed to one agent ("@Superpower Ben, …", "Ben: …", "ben …"), and the ask that follows.
 * The names come from the install (config's teamOf); the defaults live in config. Pure: no reading, no clock.
 */
export interface Team {
  /** the manager's name, which also speaks for everything that is not one task's work */
  manager: string;
  /** the workers' names, in order: names[0] is worker-1 */
  names: string[];
}

/** How worker programs are named on the board ("worker-1", "worker-2", …: workers/pool.ts). */
export const WORKER_PREFIX = "worker";

/** The name of worker `agent` ("worker-2" → the second name), or null for anyone else. */
export function nameOfWorker(agent: string | undefined, team: Team): string | null {
  const m = agent ? new RegExp(`^${WORKER_PREFIX}-(\\d+)$`).exec(agent) : null;
  return m ? (team.names[Number(m[1]) - 1] ?? null) : null;
}

/** Who speaks for task `t`: its worker, by name, or the manager. */
export function speakerOf(t: { agent?: string }, team: Team): string {
  return nameOfWorker(t.agent, team) ?? team.manager;
}

/** The worker a team name is (any case), or null for the manager's name or a stranger's. */
export function workerOfName(name: string, team: Team): string | null {
  const i = team.names.findIndex((n) => n.toLowerCase() === name.trim().toLowerCase());
  return i < 0 ? null : `${WORKER_PREFIX}-${i + 1}`;
}

/**
 * A message addressed to one worker: it starts (after an optional mention of the app, "<@U…>") with a team name
 * followed by a comma, a colon or a space, and something more. Null otherwise (the message is no one's in particular,
 * so the manager's). A word that only begins with a name ("Benchmarks") is not addressed.
 */
export function addressedTo(text: string, team: Team): { name: string; worker: string; rest: string } | null {
  const m = /^\s*(?:<@[A-Z0-9]+>\s*)?([\p{L}][\p{L}'-]*)(?:\s*[,:]\s*|\s+)(\S[\s\S]*)$/u.exec(text);
  if (!m) return null;
  const worker = workerOfName(m[1]!, team);
  if (!worker) return null;
  return { name: team.names[Number(worker.split("-")[1]) - 1]!, worker, rest: m[2]!.trim() };
}

/** What a post in Slack is signed with: the agent's name and the product's, e.g. "Ada (Superpower)". */
export const signedName = (name: string): string => `${name} (Superpower)`;
