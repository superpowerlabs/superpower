// The front process: the fronts, each talking to the back only through the board's client, so a front
// restarting never stops work.
//
//   node bin/fronts.ts [slack] [terminal]
//
// With no names, the fronts the install's projects talk in. Each one is the shared part (fronts/front.ts) over its
// chat app. It says "fronts ready: <names>" once they hear, and stops on SIGTERM or when the terminal's input ends.
import { lineSocket } from "../common/socket.ts";
import { DEFAULTS, install, safetyPlaces, statsFile, statsFolder, teamNow } from "../config/index.ts";
import { countCallsIn } from "../common/counted.ts";
import { boardClient, type ChatAdapter } from "../core/index.ts";
import { appFront, discordFront, readDevice, readSlackKeys, relayChat, relayLink, slackFront, socketLink, startFront, startPage, telegramFront, terminalFront, type Front } from "../fronts/index.ts";
import { release } from "./release.ts";
import { frontsOf } from "./start.ts";
import { onboardHooks } from "./onboard-hooks.ts";

const say = (line: string) => console.log(line);
let inst;
try { inst = install(); } catch (e) { say((e as Error).message); process.exit(1); }
const asked = process.argv.slice(2);
const names = asked.length ? asked : frontsOf(inst);

countCallsIn(statsFolder(inst.paths));
const wire = lineSocket(inst.board.socket, { name: `board ${inst.board.name}`, timeoutMs: 20_000, retryMs: 5_000 });
const board = boardClient(inst.board.name, wire, { log: say });

const adapters: ChatAdapter[] = [];
for (const name of names) {
  if (name === "terminal") adapters.push(terminalFront({ input: process.stdin, output: process.stdout, owner: inst.owner }));
  /** The team in the desktop app's own window ("In this app"). */
  else if (name === "app") adapters.push(appFront({ dataFolder: inst.paths.data, owner: inst.owner, log: say }));
  else if (name === "slack") {
    // one front, two ways in: through the published app's relay when this computer has a device, else the developer's own keys
    try {
      const link = inst.front.slackRelayDevice ? relayLink(readDevice(inst.front.slackRelayDevice)) : socketLink({ keys: readSlackKeys(inst.front.slackKeysFile), api: inst.front.slackApi });
      /** (#600) each agent under its own name; its picture from the relay's address (Slack needs a public picture), the same for both ways in */
      const pictures = (inst.front.slackRelayDevice ? (() => { try { return readDevice(inst.front.slackRelayDevice!).relay; } catch { return undefined; } })() : undefined) ?? DEFAULTS.slackRelay;
      adapters.push(slackFront({ link, log: say, speakers: { manager: () => teamNow().manager, picture: (name) => `${pictures}/avatar/${encodeURIComponent(name)}.png` } }));
    } catch (e) { say(`slack: ${(e as Error).message}`); process.exit(1); }
  } else if (name === "discord" || name === "telegram") {
    // only through the relay: the one Superpower bot of each, with this computer's device
    const file = inst.front.relayDevice ?? inst.front.slackRelayDevice;
    if (!file) { say(`${name}: this computer is not paired with Superpower's relay yet; run superpower ${name} add`); process.exit(1); }
    try {
      const link = relayChat(readDevice(file), name);
      adapters.push(name === "discord" ? discordFront({ link, log: say }) : telegramFront({ link, log: say }));
    } catch (e) { say(`${name}: ${(e as Error).message}`); process.exit(1); }
  } else { say(`no front called "${name}" yet; there are slack, discord, telegram, app and terminal`); process.exit(1); }
}
/** The welcome, the "ask later" questions and the problem cards, in each front. */
const hooks = onboardHooks(board);
const fronts: Front[] = adapters.map((a) => startFront(board, a, { ...inst, release }, say, safetyPlaces(inst), hooks));
/** The services page, read-only, on this machine only. */
const page = startPage(inst.front.port, statsFile(inst.paths), inst.timeZone, say);
say(`fronts ready: ${names.join(", ")}`);

const stop = async () => { page.close(); await Promise.all(fronts.map((f) => f.stop())); process.exit(0); };
process.on("SIGTERM", () => void stop());
process.on("SIGINT", () => void stop());
if (names.includes("terminal")) process.stdin.on("end", () => void stop());
