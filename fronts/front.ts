/**
 * ═══ THE SHARED PART OF EVERY FRONT ═══
 *
 * The same for Slack, the terminal and any chat app to come; the app itself is a ChatAdapter (core/contracts/front.ts)
 * that only hears and posts. The back is reached only through the board's client.
 *
 * In:
 *   - the owner writes in a project's place, outside any task's thread: a task, carrying the owner's own words as the
 *     ask (with the place, so the thread is known) and the why (the project's goal, else the owner's words; the
 *     project; the task). The thread is the message's own thread, or the message itself: one ask, one thread;
 *   - the owner writes in a task's thread: the answer to its open question for the owner, else a note on the task;
 *   - "approve #12", "send back #12 <words>", "cancel #12", "hold #12", "let go #12": the owner's own steps;
 *   - a button pressed on a card: the answer to that question, or the owner accepting or sending back work;
 *   - "Allow once"/"Don't" on a held action, "home", "stop all", "resume all" and the Stop all card
 *     (fronts/holds.ts);
 *   - "rules", "rule add …", "rule 3: …", "rule drop 3": the owner's standing rules (fronts/rules.ts);
 *   - a direct message to the bot: the same as in a project's place; with several projects it starts with the
 *     project's name ("shop: …"). One ask, one thread there too.
 *   The owner's own steps and presses are refused from anyone else, with a line only they see; anyone else's message
 *   starts nothing either (only the owner gives the team work).
 * Out, always into the thread of the task's ask (threadOf), never another:
 *   - a question for the owner: one card with its choices;
 *   - a report: what changed, how it was checked, what is left, and the why; for work the owner reviews, a card;
 *   - a line when work starts, waits, is done or is cancelled.
 */
import { addTeamName, teamNow, writeProject, type SafetyPlaces } from "../config/index.ts";
import { safetyFront, STOP_WORDS, type SafetyFront } from "./holds.ts";
import { servicesFront, SERVICE_WORDS, type ServicesFront } from "./services.ts";
import { RULE_TEXT, RULE_WORDS, rulesFront, SETTING_WORDS } from "./rules.ts";
import { onboardFront, type OnboardFront, type OnboardHooks } from "./onboard.ts";
import { addressedTo, speakerOf, areaOf, CHOICES, ROUTINE_TEXT, choicesProblem, isFinished, isResearchAsk, mayTake, setupOf, type InstallProject as SetupProject, type Receipt, type Rules, type BoardClient, type BoardEvent, type ChatAdapter, type ChatMessage, type ChatPlace, type ChatPress, type Install, type InstallProject, type OwnerStep, type Unsubscribe, type WireTask } from "../core/index.ts";
import { clockTime as clockTimeOf } from "../common/time.ts";
import { cutWords } from "../common/words.ts";

export interface Front { stop(): Promise<void> }

/** What the front needs from the install. */
export type FrontInstall = Pick<Install, "owner" | "people" | "projects" | "timeZone"> & Partial<Pick<Install, "caps" | "paths">> & { /** the Superpower release running, for the home card */ release?: string };

/** (#600) "team add <name>" */
const TEAM_ADD = /^\s*team\s+add\s+([\p{L}][\p{L}'-]{0,19})\s*$/iu;
const STEP = /^\s*(approve|send back|cancel|hold|let go)\s+#(\d+)\b\s*(.*)$/is;
const STEP_OF: Record<string, OwnerStep> = { approve: "approve", "send back": "reject", cancel: "cancel", hold: "hold", "let go": "release" };

/** "set up project <id> key=value …". */
const SETUP = /^\s*set up project\s+([a-z0-9][a-z0-9-]*)\b\s*(.*)$/is;
/** key=value pairs; a value with spaces in quotes. */
export function optionsOf(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of text.matchAll(/(\w+)=(?:"([^"]*)"|(\S+))/g)) out[m[1]!.toLowerCase()] = (m[2] ?? m[3] ?? "").trim();
  return out;
}
/** The whole setup in words, as the card shows it. */
export function setupText(id: string, s: SetupProject): string {
  const rules = Object.entries(s.rules ?? {} as Rules).map(([a, v]) => `  ${RULE_WORDS[a] ?? a}: ${SETTING_WORDS(a, String(v))}`).join("\n");
  return [
    `Set up project ${id} (${s.name}):`, `Folder: ${s.folders.code}`, ...(s.repo ? [`Repository: ${s.repo}`] : []), `Branch: ${s.branch ?? "main"}`, ...(s.devSite ? [`Dev site: ${s.devSite}`] : []),
    `Rules:\n${rules}`, `Done and tested means: passing checks${s.proof?.faults ? ", planted faults caught" : ""}${s.proof?.pictures ? ", pictures of the result" : ""}`,
    `Routines: ${s.routines?.length ? s.routines.map((r) => `${r.name} at ${r.at}`).join(", ") : "none"}`, `Priority: ${s.priority ?? 2}${s.share !== undefined ? `, share ${s.share}%` : ""}`,
    ...(s.areas?.length ? [`Areas: ${s.areas.join(", ")}`] : []),
  ].join("\n");
}
/** The proof on a review card: the checks, the planted faults, the pictures, the vault notes. */
export function proofLines(r: Receipt | undefined, notes: string[] | undefined): string {
  const out: string[] = [];
  if (r?.checks?.length) out.push(`Proof: ${r.checks.map((c) => `${c.command} (${c.passed} passed, ${c.failed} failed)`).join("; ")}`);
  if (r?.faults?.length) out.push(`Planted faults: ${r.faults.map((f) => `${f.name} ${f.caught ? "caught" : "NOT caught"}`).join("; ")}`);
  if (r?.pictures?.length) out.push(`Pictures: ${r.pictures.join(", ")}`);
  if (notes) out.push(`Vault notes used: ${notes.length ? notes.join(", ") : "none found"}`);
  return out.length ? `\n${out.join("\n")}` : "";
}

/** Where everything about `t` is posted: the thread its ask came from. */
export function threadOf(t: WireTask): ChatPlace | null {
  const p = t.ask?.place;
  /** A routine's task before the front has posted it has no thread yet: nowhere to post. */
  return p && p.thread ? { channel: p.channel, thread: p.thread } : null;
}

export function startFront(board: BoardClient, chat: ChatAdapter, inst: FrontInstall, log: (line: string) => void = () => {}, safety?: SafetyPlaces, onboarding?: OnboardHooks): Front {
  const safe: SafetyFront | null = safety ? safetyFront(board, chat, inst, safety, threadOf, log) : null;
  /** The services card and their alerts, where the install's data folder is known. */
  const svc: ServicesFront | null = inst.paths ? servicesFront(chat, { projects: inst.projects, timeZone: inst.timeZone, paths: inst.paths }, log, Number(process.env.SUPERPOWER_SERVICE_ALERTS_EVERY_MS) || 30_000) : null;
  const rules = rulesFront(chat, inst);
  /** The welcome, the "ask later" questions and the problem cards, where the start part gives their hooks. */
  let ob: OnboardFront | null = null;
  /** The person who wrote: by their id on this app; on the terminal, by their name in the install. */
  const personOf = (user: string): { id: string; level: string; name: string } | null => {
    for (const [id, p] of Object.entries(inst.people)) if (p.ids?.[chat.name] === user || (chat.name === "terminal" && id === user)) return { id, level: p.level, name: p.name };
    return null;
  };
  const projectOf = (place: ChatPlace): [string, InstallProject] | null =>
    Object.entries(inst.projects).find(([, p]) => p.places.some((pl) => pl.front === chat.name && pl.channel === place.channel)) ?? null;
  /** The task whose ask came from this thread. */
  const taskOf = async (place: ChatPlace): Promise<WireTask | null> => {
    if (!place.thread) return null;
    const t = (await board.tasks()).find((x) => x.ask?.place.front === chat.name && x.ask.place.channel === place.channel && x.ask.place.thread === place.thread);
    return t ? board.task(t.id) : null;
  };
  /** The owner is the project's manager (a new person's install: no manager program runs), so the manager's
   *  questions are theirs: shown as cards, answered by button or in the thread. */
  const ownerManages = (t: WireTask): boolean => typeof t.project === "string" && inst.projects[t.project]?.reviewBy === "owner";
  const post = async (t: WireTask, text: string, card?: { id: string; choices: string[] }) => {
    const where = threadOf(t);
    if (!where || t.ask?.place.front !== chat.name) return;
    /** (#600) the task's worker speaks for it, by its name; a task no worker holds is the manager's */
    await chat.post(where, { text, ...(card ? { card } : {}), as: speakerOf(t, teamNow()) });
  };
  const why = (t: WireTask) => (t.why ? `\nWhy: ${t.why.goal}` : "");

  /** The owner's steps: refused from anyone else. */
  async function step(m: { user: string; place: ChatPlace }, who: ReturnType<typeof personOf>, name: OwnerStep, id: number, words: string): Promise<void> {
    if (!mayTake(who?.level, name)) { await chat.tell(m.place, m.user, `Only the owner may ${name === "reject" ? "send work back" : name === "release" ? "let a task go" : name} here; nothing was done on #${id}.`); return; }
    const by = "owner";
    try {
      if (name === "approve") await board.approve(id, by, words);
      else if (name === "reject") await board.reject(id, by, words);
      else if (name === "cancel") await board.cancel(id, words || "cancelled by the owner");
      else if (name === "hold") await board.pause(id, by);
      else await board.release(id, by);
      const t = await board.task(id).catch(() => null);
      await chat.post((t && threadOf(t)) ?? m.place, { text: `Done: ${name === "reject" ? "sent back" : name === "release" ? "let go" : name === "hold" ? "on hold" : `${name}d`} #${id}.` });
    } catch (e) {
      await chat.tell(m.place, m.user, `#${id}: ${(e as Error).message}`);
    }
  }

  async function onMessage(m: ChatMessage): Promise<void> {
    const who = personOf(m.user);
    const su = SETUP.exec(m.text);
    if (su) return setUp(m, who, su[1]!, su[2] ?? "");
    const s = STEP.exec(m.text);
    if (s) return step(m, who, STEP_OF[s[1]!.toLowerCase()]!, Number(s[2]), s[3]!.trim());
    if (safe && STOP_WORDS.test(m.text)) {
      if (!mayTake(who?.level, "hold")) { await chat.tell(m.place, m.user, "Only the owner may stop or resume the agents; nothing was done."); return; }
      return safe.words(m.text, m.place, who!);
    }
    if (svc && SERVICE_WORDS.test(m.text) && !(await taskOf(m.place))) return svc.words(m.place);
    if (RULE_TEXT.test(m.text) && !(await taskOf(m.place))) {
      if (!mayTake(who?.level, "setup")) { await chat.tell(m.place, m.user, "Only the owner sees and changes the standing rules; nothing was changed."); return; }
      return rules.words(m.text, m.place, m.user);
    }
    /** (#600) "team add Zoe": a new agent on the team, addressable at once ("Zoe, …"), saying hello as herself */
    const joining = TEAM_ADD.exec(m.text);
    if (joining && !(await taskOf(m.place))) {
      if (!mayTake(who?.level, "setup")) { await chat.tell(m.place, m.user, "Only the owner adds agents to the team; nothing was changed."); return; }
      try {
        const name = joining[1]!.charAt(0).toUpperCase() + joining[1]!.slice(1);
        addTeamName(name);
        await chat.post({ channel: m.place.channel, thread: m.place.thread ?? m.id }, { text: `Hi, I'm ${name}, new on the team. Write "${name}, …" to give me something, or just write as usual and ${teamNow().manager} shares it out.`, as: name });
      } catch (e) { await chat.tell(m.place, m.user, `Not added: ${(e as Error).message}`); }
      return;
    }
    if (ROUTINE_TEXT.test(m.text) && !(await taskOf(m.place))) {
      if (!mayTake(who?.level, "setup")) { await chat.tell(m.place, m.user, "Only the owner changes a project's routines; nothing was changed."); return; }
      const mine = Object.keys(inst.projects).filter((id) => inst.projects[id]!.places.some((pl) => pl.front === chat.name));
      const id = projectOf(m.place)?.[0] ?? (mine.length === 1 ? mine[0] : undefined);
      if (!id) { await chat.tell(m.place, m.user, "Say it in the project's own channel, so it is clear which project's routine changes; nothing was changed."); return; }
      return rules.routine(m.text, id, m.place, m.user);
    }
    if (who?.level !== "owner") { await chat.tell(m.place, m.user, "Only the owner gives the team work here; nothing was started."); return; }
    if (ob && await ob.reply(m)) return;
    const t = await taskOf(m.place);
    if (t) {
      const owners = ownerManages(t);
      const open = [...t.questions].reverse().find((q) => (q.to === "user" || (owners && q.to === "gm")) && !q.answer);
      if (open) await board.answer(t.id, m.text, "owner", open.id);
      else await board.note(t.id, "owner", "context", m.text);
      return;
    }
    /** In a direct message: the only project, or the one named first ("shop: …"). */
    let words = m.text;
    let proj = projectOf(m.place);
    if (!proj && m.direct) {
      const mine = Object.entries(inst.projects).filter(([, x]) => x.places.some((pl) => pl.front === chat.name));
      const named = /^\s*([\w.-]+)\s*:\s*([\s\S]+)$/.exec(m.text);
      const hit = named ? mine.find(([id, x]) => id.toLowerCase() === named[1]!.toLowerCase() || x.name.toLowerCase() === named[1]!.toLowerCase()) : undefined;
      if (hit) { proj = hit; words = named![2]!.trim(); } else if (mine.length === 1) proj = mine[0]!;
      else { await chat.tell(m.place, m.user, `Which project is this for? Start the message with its name: ${mine.map(([id]) => `"${id}: …"`).join(", ") || "(there is no project here yet)"}. Nothing was started.`); return; }
    }
    if (!proj) { await chat.tell(m.place, m.user, "This place belongs to no project in the install, so nothing was started."); return; }
    /** One ask, one thread: the message's own thread, in a channel and in a direct message alike (the earlier chat front). */
    await makeTask(proj[0], words, { channel: m.place.channel, thread: m.place.thread ?? m.id }, who.id, m.at);
  }

  /** The owner's words made a task in `project`, its thread `place` (a message, or the suggested first ask). */
  async function makeTask(projectId: string, words: string, place: ChatPlace, by: string, at: number): Promise<void> {
    const p = inst.projects[projectId];
    if (!p) return;
    /** (#600) "@Superpower Ben, …" or "Ben: …": asked of Ben's worker, and titled from what follows his name */
    const to = addressedTo(words, teamNow());
    const said = to?.rest ?? words.replace(/^\s*<@[A-Z0-9]+>\s*/, "");
    const title = `${p.name}: ${cutWords(said.split("\n").find((l) => l.trim()) ?? said, 80)}`;
    const area = areaOf(words, p.areas);
    const made = await board.create({
      title, description: words, project: projectId, ...(to ? { agent: to.worker } : {}), ...(area ? { area } : {}), ...(isResearchAsk(words) ? { research: true } : {}), reviewBy: p.reviewBy === "owner" ? "user" : "gm", by,
      ask: { words, by, at, place: { front: chat.name, channel: place.channel, thread: place.thread! } },
      why: { goal: p.goal?.trim() || words, project: p.name, task: title },
    });
    await post(made, `On the task list as #${made.id}: ${title}${why(made)}`);
    /** the owner gave work: the moment an "ask later" question first matters */
    void ob?.asked(words, projectId);
  }

  async function onPress(p: ChatPress): Promise<void> {
    const who = personOf(p.user);
    if (!mayTake(who?.level, "press")) { await chat.tell(p.place, p.user, "Only the owner's press counts here; nothing was chosen."); return; }
    const [kind, idText, qid] = p.card.split(".");
    if (kind === "s") return pressSetup(p, who!);
    if (kind === "h" || kind === "x") { if (safe) await safe.press(p, who!); return; }
    if (kind === "u") return rules.press(p, who!);
    if (kind === "w" || kind === "a" || kind === "p") { if (ob) await ob.press(p, who!); return; }
    const t = await board.task(Number(idText));
    /** The card sits in the task's thread, whatever the app said about where the press came from. */
    p = { ...p, place: threadOf(t) ?? p.place };
    try {
      if (kind === "q") {
        const q = t.questions.find((x) => x.id === qid);
        const label = q?.options[p.choice];
        if (!q || label === undefined) throw new Error("that question or choice is not on the task");
        await board.answer(t.id, label, "owner", q.id);
        await chat.close(p.place, p.card, `${q.question}\n✅ ${who!.name} chose ${label} · ${clockTimeOf(p.at, inst.timeZone)}`);
      } else if (kind === "f") {
        if (t.status !== "open" || t.report?.status !== "failed") throw new Error(`it is ${t.status} now, so there is nothing to try again or drop`);
        if (p.choice === 0) await board.start(t.id, "owner");
        else await board.cancel(t.id, `Dropped by the owner after it could not be finished: ${t.report.left}`);
        await chat.close(p.place, p.card, `#${t.id} ${p.choice === 0 ? "started again" : "dropped"} by ${who!.name} · ${clockTimeOf(p.at, inst.timeZone)}`);
      } else if (kind === "r") {
        if (p.choice === 0) await board.approve(t.id, "owner");
        else await board.reject(t.id, "owner", "sent back from the card");
        await chat.close(p.place, p.card, `#${t.id} ${p.choice === 0 ? "accepted" : "sent back"} by ${who!.name} · ${clockTimeOf(p.at, inst.timeZone)}`);
      }
    } catch (e) {
      await chat.tell(p.place, p.user, `#${t.id}: ${(e as Error).message}`);
    }
  }

  // ---- set up a project from one card ------------------------------------------------------------------------
  const pending = new Map<string, { id: string; setup: SetupProject; place: ChatPlace }>();
  let cards = 0;
  async function setUp(m: ChatMessage, who: ReturnType<typeof personOf>, id: string, rest: string): Promise<void> {
    if (!mayTake(who?.level, "setup")) { await chat.tell(m.place, m.user, "Only the owner sets up a project; nothing was changed."); return; }
    const opts = optionsOf(rest);
    const place = { channel: m.place.channel, thread: m.place.thread ?? m.id };
    if (!opts.folder) { await chat.tell(place, m.user, `Say where the code is: set up project ${id} folder=/the/folder (and repo=, branch=, dev=, faults=, pictures=, routines=, priority=, share=, areas=).`); return; }
    const here = projectOf(m.place)?.[1];
    const old = inst.projects[id];
    const setup = setupOf({
      id, folder: opts.folder, manager: old?.manager ?? here?.manager ?? "manager", board: old?.board ?? here?.board ?? "superpower", place: { front: chat.name, channel: m.place.channel },
      ...(opts.name ? { name: opts.name } : old ? { name: old.name } : {}), ...(opts.goal ? { goal: opts.goal } : {}), ...(opts.repo ? { repo: opts.repo } : {}),
      ...(opts.branch ? { branch: opts.branch } : {}), ...(opts.dev ? { devSite: opts.dev } : {}), ...(opts.faults ? { faults: opts.faults === "yes" } : {}),
      ...(opts.pictures ? { pictures: opts.pictures === "yes" } : {}), ...(opts.priority ? { priority: Number(opts.priority) as 0 | 1 | 2 | 3 } : {}),
      ...(opts.share ? { share: Number(opts.share) } : {}), ...(opts.areas ? { areas: opts.areas.split(",").map((a) => a.trim()).filter(Boolean) } : {}),
      ...(opts.routines ? { routines: /^(none|off)$/i.test(opts.routines.trim()) ? [] : opts.routines.split(";").map((r) => r.trim()).filter(Boolean).map((r) => { const [name, at] = r.split("@"); return { name: name!.trim(), at: (at ?? "").trim() }; }) }
        : old?.routines ? { routines: old.routines } : {}),
    }) as SetupProject;
    const card = `s.${id}-${++cards}`;
    pending.set(card, { id, setup, place });
    await chat.post(place, { text: setupText(id, setup), card: { id: card, choices: ["Write it", "Not now"] } });
  }
  async function pressSetup(p: ChatPress, who: { name: string }): Promise<void> {
    const s = pending.get(p.card);
    if (!s) { await chat.tell(p.place, p.user, "That set-up card is no longer open; write the set-up again."); return; }
    pending.delete(p.card);
    if (p.choice !== 0) { await chat.close(s.place, p.card, `Set-up of ${s.id} not written (${who.name} · ${clockTimeOf(p.at, inst.timeZone)}).`); return; }
    try {
      const { file } = writeProject(s.id, s.setup);
      await chat.close(s.place, p.card, `${setupText(s.id, s.setup)}\n✅ Written to the install (${file}) by ${who.name} · ${clockTimeOf(p.at, inst.timeZone)}`);
    } catch (e) {
      await chat.tell(s.place, p.user, `The set-up of ${s.id} was not written: ${(e as Error).message}`);
    }
  }

  const LINES: Partial<Record<string, string>> = { in_progress: "started", blocked: "waits", done: "done", cancelled: "cancelled" };
  /** A routine's task: posted top level where the project talks; that post is its thread from then on. */
  async function postRoutine(t: WireTask): Promise<void> {
    if (!t.routine || !t.ask || t.ask.place.thread || t.ask.place.front !== chat.name) return;
    const ts = await chat.post({ channel: t.ask.place.channel }, { text: `#${t.id} ${t.title}${why(t)}` });
    await board.linkThread(t.id, ts, "front");
  }
  async function onEvent(e: BoardEvent): Promise<void> {
    if (e.type === "task.created") return postRoutine(await board.task(e.task.ref.id));
    if (e.type === "question.asked" && (e.question.to === "owner" || e.question.to === "manager")) {
      const t = await board.task(e.ref.id);
      if (e.question.to === "manager" && !ownerManages(t)) return;
      const q = e.question;
      // never dropped: a worker's long choices are shortened on the buttons and written out in full above them;
      // choices no button can carry leave the question to be answered in its thread (before, it was not posted at all)
      const labels = q.options.map((o) => { const l = String(o ?? "").replace(/\s+/g, " ").trim(); return l.length > CHOICES.labelMax ? `${l.slice(0, CHOICES.labelMax - 1).trimEnd()}…` : l; });
      const bad = choicesProblem(labels);
      const full = labels.some((l, i) => l !== q.options[i]) || bad ? `\nChoices:\n${q.options.map((o, i) => `  ${i + 1}) ${o}`).join("\n")}` : "";
      if (bad) log(`front ${chat.name}: #${t.id}'s question has choices no button can carry (${bad}); posted to answer in its thread`);
      await post(t, `Question on #${t.id}: ${q.question}\n${q.about}\nWhat is known: ${q.known}${full}${bad ? "\nAnswer by writing in this thread." : ""}\nIf nobody answers: ${q.default}${why(t)}`, bad ? undefined : { id: `q.${t.id}.${q.id}`, choices: labels });
    } else if (e.type === "task.reported") {
      const t = await board.task(e.ref.id);
      const r = e.report;
      /** Where the owner reviews (an install with no manager), an unfinished task is theirs to start again or drop:
       *  before, it went back open "for the manager" with no button, and sat there for good. */
      const owners = ownerManages(t) || t.reviewBy === "user";
      /** A routine's post is the post itself: no review card, nothing to press. */
      if (r.status === "done" && t.routine) { await post(t, `${r.changed}${why(t)}`); return; }
      if (r.status === "done") void ob?.reviewed();
      const text = `#${t.id} ${r.status === "done" ? "is done and waits for review" : "could not be finished"}.\nChanged: ${r.changed}\nChecked: ${r.verified}\nLeft: ${r.left}${proofLines(t.report?.receipt, t.report?.notesUsed)}${r.status === "failed" && owners ? "\nTry again runs it again from where it stopped; Drop it cancels it." : ""}${why(t)}`;
      await post(t, text, r.status === "done" && t.reviewBy === "user" ? { id: `r.${t.id}`, choices: ["Accept", "Send back"] }
        : r.status === "failed" && owners ? { id: `f.${t.id}`, choices: ["Try again", "Drop it"] } : undefined);
    } else if (e.type === "task.status" && LINES[e.to]) {
      const t = await board.task(e.ref.id);
      const waits = e.to === "blocked" && t.blockedOn ? ` on ${t.blockedOn.kind}` : "";
      await post(t, `#${t.id} ${LINES[e.to]}${waits} · ${clockTimeOf(e.at, inst.timeZone)}`);
    }
  }

  /** One thing at a time, in the order heard, so a thread reads in the order things happened. */
  let queue = Promise.resolve();
  const safely = (what: string, f: () => Promise<void>) => { queue = queue.then(f).catch((e) => log(`front ${chat.name}: ${what}: ${(e as Error).message}`)); };
  let unsubscribe: Unsubscribe = () => {};
  const started = chat.start({ message: (m) => safely("a message", () => onMessage(m)), press: (p) => safely("a press", () => onPress(p)) })
    .then(() => {
      unsubscribe = board.subscribe((e) => safely(e.type, () => onEvent(e)));
      if (onboarding) ob = onboardFront(chat, inst, onboarding, (project, words, place, by, at) => {
        const who = personOf(by);
        return who?.level === "owner" ? makeTask(project, words, place, who.id, at) : Promise.resolve();
      }, Object.values(inst.people).find((x) => x.level === "owner")?.ids?.[chat.name] ?? inst.owner, log, Number(process.env.SUPERPOWER_PROBLEMS_EVERY_MS) || undefined);
      /** Routine tasks made while this front was away are posted now; anything newer comes as its event. */
      safely("routine tasks made while away", async () => { for (const t of await board.tasks()) if (t.routine && t.ask && !t.ask.place.thread && !isFinished(t.status)) await postRoutine(await board.task(t.id)); });
      log(`front ${chat.name} ready on board ${board.board}`);
    });
  started.catch((e) => log(`front ${chat.name} could not start: ${(e as Error).message}`));
  return { async stop() { await started.catch(() => {}); safe?.stop(); svc?.stop(); ob?.stop(); unsubscribe(); await queue; await chat.stop(); } };
}
