// `superpower discord add` and `superpower telegram add`: Discord and Telegram through the one Superpower bot of
// each, with no bot to make and no key to copy. It pairs this computer with the relay (or uses the pairing Slack made),
// opens Discord's own "Add to server" page or the Telegram chat with Superpower's bot, waits until the person has added
// it, makes #team-superpower in Discord when asked, and points the install at this computer's device. The desktop app
// (the connectChat) and the onboarding core do the same through fronts/slack-relay.ts.
//
//   superpower discord add [--channel] [--relay <address>] | discord status
//   superpower telegram add [--relay <address>] | telegram status
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { DEFAULTS, install, installFile, writeRelayDevice } from "../config/index.ts";
import { chatAddLink, makeDiscordChannel, pairDevice, readDevice, relayChat, waitForChat } from "../fronts/index.ts";

/** This computer's one device at the relay, shared with Slack's (bin/slack.ts keeps it in the same file). */
const deviceFileOf = () => { try { return join(install().paths.secrets, "slack-relay-device.json"); } catch { return join(dirname(installFile()), "slack-relay-device.json"); } };

function openPage(url: string): boolean {
  if (!process.stdout.isTTY || process.env.SUPERPOWER_NO_OPEN) return false;
  const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : process.env.DISPLAY || process.env.WAYLAND_DISPLAY ? "xdg-open" : null;
  if (!opener) return false;
  try { spawn(opener, [url], { stdio: "ignore", detached: true }).on("error", () => {}).unref(); return true; } catch { return false; }
}

export async function chatApp(app: "discord" | "telegram", args: string[]): Promise<number> {
  const word = app === "discord" ? "Discord" : "Telegram";
  const [sub] = args;
  const at = args.indexOf("--relay");
  const relay = (at >= 0 ? args[at + 1] : undefined) ?? DEFAULTS.slackRelay;
  const file = deviceFileOf();
  if (sub === "status") {
    if (!existsSync(file)) { console.log(`${word} is not added on this computer. Run: superpower ${app} add`); return 1; }
    const link = relayChat(readDevice(file), app);
    try {
      await link.listen(() => {}, () => {});
      const c = link.chat();
      console.log(c ? `${word}: added to ${c.name}, through ${readDevice(file).relay}` : `${word}: this computer is paired, but Superpower is not added yet. Run: superpower ${app} add`);
      return c ? 0 : 1;
    } catch (e) { console.log(`${word}: ${(e as Error).message}`); return 1; } finally { link.stop(); }
  }
  if (sub !== "add") { console.log(`usage: superpower ${app} add${app === "discord" ? " [--channel]" : ""} [--relay <address>] | ${app} status`); return 1; }
  const device = existsSync(file) ? readDevice(file) : await pairDevice(relay.replace(/\/+$/, ""), file);
  const link = relayChat(device, app);
  try {
    await link.listen(() => {}, () => {});
    if (!link.chat()) {
      /** the same one call the core makes for the connectChat */
      const { url } = await chatAddLink(app, { relay: device.relay, deviceFile: file });
      const ask = app === "discord" ? "pick your server and press Authorize" : "press Start";
      console.log(openPage(url) ? `${word}'s page is open in your browser: ${ask}.` : `Open this link and ${ask}:\n  ${url}`);
    }
    const c = await waitForChat(link);
    console.log(`Superpower is in ${c.name}.`);
    if (app === "discord" && args.includes("--channel")) {
      const ch = await makeDiscordChannel(link);
      console.log(ch.made ? `Made #${ch.name}.` : `Using #${ch.name}, which is already there.`);
      console.log(`Its channel id, for a project's place: ${ch.channel}`);
    } else if (app === "telegram") console.log(`Its chat id, for a project's place: ${c.id}`);
    try { writeRelayDevice(file); console.log(`Superpower's ${word} now goes through its bot; no keys of your own are needed.`); }
    catch (e) { console.log(`Added, but the install was not pointed at it: ${(e as Error).message}`); }
    return 0;
  } catch (e) { console.log((e as Error).message); return 1; } finally { link.stop(); }
}
