// `superpower slack add`: Slack through the one published Superpower app, with no Slack app to make and no key
// to copy. It pairs this computer with the relay, opens Slack's own Allow page for it, waits until the person has
// pressed Allow, makes #team-superpower when asked, and points the install's Slack front at the relay. The desktop app
// and the onboarding core do the same through fronts/slack-relay.ts.
//
//   superpower slack add [--channel] [--relay <address>]
//   superpower slack status
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { DEFAULTS, install, installFile, writeSlackRelay } from "../config/index.ts";
import { makeTeamChannel, pairDevice, readDevice, relayLink, waitForSlack } from "../fronts/index.ts";

/** Where this computer keeps its device: beside the install file, readable by its owner only. */
export const deviceFileOf = () => { try { return join(install().paths.secrets, "slack-relay-device.json"); } catch { return join(dirname(installFile()), "slack-relay-device.json"); } };

function openPage(url: string): boolean {
  if (!process.stdout.isTTY || process.env.SUPERPOWER_NO_OPEN) return false;
  const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : process.env.DISPLAY || process.env.WAYLAND_DISPLAY ? "xdg-open" : null;
  if (!opener) return false;
  try { spawn(opener, [url], { stdio: "ignore", detached: true }).on("error", () => {}).unref(); return true; } catch { return false; }
}

export async function slack(args: string[]): Promise<number> {
  const [sub] = args;
  const at = args.indexOf("--relay");
  const relay = (at >= 0 ? args[at + 1] : undefined) ?? DEFAULTS.slackRelay;
  const file = deviceFileOf();
  if (sub === "status") {
    if (!existsSync(file)) { console.log("Slack is not added through Superpower's app on this computer. Run: superpower slack add"); return 1; }
    const link = relayLink(readDevice(file));
    try {
      await link.listen(() => {}, () => {});
      const w = link.workspace();
      console.log(w ? `Slack: added to ${w.teamName || w.team}, through ${readDevice(file).relay}` : "Slack: this computer is paired, but Superpower is not added to a workspace yet. Run: superpower slack add");
      return w ? 0 : 1;
    } catch (e) { console.log(`Slack: ${(e as Error).message}`); return 1; } finally { link.stop(); }
  }
  if (sub !== "add") { console.log("usage: superpower slack add [--channel] [--relay <address>] | slack status"); return 1; }
  const device = existsSync(file) ? readDevice(file) : await pairDevice(relay.replace(/\/+$/, ""), file);
  const link = relayLink(device);
  try {
    await link.listen(() => {}, () => {});
    if (!link.workspace()) {
      console.log(openPage(device.add) ? "Slack's page is open in your browser: press Allow." : `Open this link and press Allow:\n  ${device.add}`);
    }
    const w = await waitForSlack(link);
    console.log(`Superpower is in ${w.teamName || w.team}.`);
    if (args.includes("--channel")) {
      const c = await makeTeamChannel(link);
      console.log(c.made ? `Made #${c.name}, and invited you to it.` : `Using #${c.name}, which Superpower is already in.`);
      console.log(`Its channel id, for a project's place: ${c.channel}`);
    }
    try { writeSlackRelay(file); console.log("Superpower's Slack now goes through its app; no Slack keys of your own are needed."); }
    catch (e) { console.log(`Added, but the install was not switched: ${(e as Error).message}`); }
    return 0;
  } catch (e) { console.log((e as Error).message); return 1; } finally { link.stop(); }
}
