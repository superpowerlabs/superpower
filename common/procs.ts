/**
 * Stopping whole process groups: a program started as the head of its own group (spawn's `detached`) takes
 * every program it starts with it. Asked to end (SIGTERM), then ended (SIGKILL) after `graceMs`; each group is then
 * checked again, so the caller knows exactly which, if any, are still there.
 */

/** Whether any process of group `pgid` is alive. */
export function groupAlive(pgid: number): boolean {
  try { process.kill(-pgid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Stops every group in `pgids`; resolves with the groups still alive after `graceMs` and a last SIGKILL. */
export async function stopGroups(pgids: number[], graceMs = 2_000): Promise<number[]> {
  const send = (pgid: number, sig: NodeJS.Signals) => { try { process.kill(-pgid, sig); } catch { /* gone */ } };
  for (const g of pgids) send(g, "SIGTERM");
  const until = Date.now() + graceMs;
  while (Date.now() < until && pgids.some(groupAlive)) await wait(50);
  for (const g of pgids.filter(groupAlive)) send(g, "SIGKILL");
  const deadline = Date.now() + 1_000;
  while (Date.now() < deadline && pgids.some(groupAlive)) await wait(50);
  return pgids.filter(groupAlive);
}
