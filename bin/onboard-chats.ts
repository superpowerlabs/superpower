// (, with and) Adding a chat app from onboarding, through Superpower's one relay: Slack, Discord and
// Telegram, with no app to make and no key to copy. The same steps as `superpower slack add` and `superpower discord
// add` / `telegram add`, called from the desktop app's connectChat:
//   - this computer is paired with the relay once (the device file Slack's and the others share);
//   - the add link goes back to the app to open (Slack's Allow page, Discord's Authorize page, Telegram's Start);
//   - here, a watch waits for the person to press it, then makes #team-superpower (Slack, Discord) and keeps where the
//     team talks in onboarding's state. finish() then points the install at the relay (relayInstall).
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { moveInto } from "../common/files.ts";
import { changeOnboarding, install, installFile, readOnboarding, relayAddress, writeOwnerIds, writeProject, writeRelayDevice, writeSlackRelay } from "../config/index.ts";
import type { Install } from "../core/index.ts";
import { chatAddLink, makeDiscordChannel, makeTeamChannel, pairDevice, readDevice, relayChat, relayLink, waitForChat, waitForSlack, type RelayDevice } from "../fronts/index.ts";
import { deviceFileOf } from "./slack.ts";

export type RelayApp = "slack" | "discord" | "telegram";

async function device(): Promise<RelayDevice> {
  const file = deviceFileOf();
  return existsSync(file) ? readDevice(file) : pairDevice(relayAddress(), file);
}

/** The add link for `app`; a watch then waits for the person and tells `changed` when it is done (or failed). */
export async function relayAdd(app: RelayApp, changed: () => void): Promise<{ url: string }> {
  if (app === "slack") {
    const d = await device();
    changeOnboarding((x) => { x.slack = { state: "waiting", relay: true }; });
    void watchSlack(d, changed);
    return { url: d.add };
  }
  const { url, device: d } = await chatAddLink(app, { relay: relayAddress(), deviceFile: deviceFileOf() });
  changeOnboarding((x) => { x.chats = { ...x.chats, [app]: { state: "waiting" } }; });
  void watchChat(d, app, changed);
  return { url };
}

async function watchSlack(d: RelayDevice, changed: () => void): Promise<void> {
  const link = relayLink(d);
  try {
    await link.listen(() => {}, () => {});
    const w = await waitForSlack(link);
    const c = await makeTeamChannel(link);
    /** the workspace's public channels, to pick another one ("#name" → id); none when Slack does not list them */
    const listed = await link.call("conversations.list", { types: "public_channel", exclude_archived: true, limit: 200 }, () => {}).catch(() => null);
    const channelIds = Object.fromEntries((listed?.ok && Array.isArray(listed.channels) ? listed.channels as { id?: string; name?: string }[] : []).filter((x) => x.id && x.name).slice(0, 50).map((x) => [`#${x.name}`, x.id!]));
    changeOnboarding((x) => { x.slack = { state: "connected", relay: true, team: w.teamName || w.team, teamId: w.team, channel: c.channel, channelName: c.name, member: w.installer, ...(Object.keys(channelIds).length ? { channelIds } : {}) }; });
    afterSetUp();
  } catch (e) {
    changeOnboarding((x) => { x.slack = { state: "skipped", relay: true, error: (e as Error).message }; if (!x.app) delete x.slack; });
  } finally { link.stop(); changed(); }
}

async function watchChat(d: RelayDevice, app: "discord" | "telegram", changed: () => void): Promise<void> {
  const link = relayChat(d, app);
  try {
    await link.listen(() => {}, () => {});
    const c = await waitForChat(link);
    const ch = app === "discord" ? await makeDiscordChannel(link) : { channel: c.id, name: "" };
    changeOnboarding((x) => { x.chats = { ...x.chats, [app]: { state: "connected", name: c.name, channel: ch.channel, ...(ch.name ? { channelName: ch.name } : {}), user: c.installer } }; });
    afterSetUp();
  } catch (e) {
    changeOnboarding((x) => { const next = { ...x.chats }; delete next[app]; x.chats = next; });
    void e;
  } finally { link.stop(); changed(); }
}

/** Added from the menu after setting up: the install learns it at once (the team talks there from its next start). */
function afterSetUp(): void {
  if (!existsSync(installFile())) return;
  try { const inst = install(); const project = readOnboarding().welcome?.project ?? Object.keys(inst.projects)[0]; if (project) relayInstall(inst, project); } catch { /* written at finish instead */ }
}

/** After the install is written: Slack, Discord and Telegram added through the relay become the project's places,
 *  with the owner's own id in each, and the install's fronts go through the relay. */
export function relayInstall(inst: Install, project: string): void {
  const s = readOnboarding();
  const file = deviceFileOf();
  /** Paired before the install existed, the device was kept beside the install file; from now on it lives where every
   *  other part looks for it (the install's secrets folder, bin/slack.ts). */
  const before = join(dirname(installFile()), "slack-relay-device.json");
  if (file !== before && existsSync(before) && !existsSync(file)) moveInto(before, file);
  const ids: Record<string, string> = {};
  const places = [...(inst.projects[project]?.places ?? [])];
  if (s.slack?.state === "connected" && s.slack.relay) { writeSlackRelay(file); if (s.slack.member) ids.slack = s.slack.member; }
  const added = Object.entries(s.chats ?? {}).filter(([, c]) => c.state === "connected" && c.channel);
  for (const [app, c] of added) {
    if (!places.some((p) => p.front === app)) places.push({ front: app, channel: c.channel! });
    if (c.user) ids[app] = c.user;
  }
  if (added.length) {
    writeRelayDevice(file);
    // a terminal place only stood in while no chat app was connected
    writeProject(project, { places: places.filter((p) => p.front !== "terminal" || places.length === 1) });
  }
  if (Object.keys(ids).length) writeOwnerIds(ids);
}
