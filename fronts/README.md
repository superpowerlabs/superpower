# fronts

**Its job.** Where people and outside assistants reach the team: Slack (threads, cards, the Home tab, the board as a list), Telegram, Feishu, WeChat, the incoming web hook, the door for outside assistants, and the terminal. Fronts call the board's operations and subscribe to its events; they never read task files, never parse sentences back into data, and never call each other.

**It may import.** core, common and config, plus the board's contract in core/contracts. Nothing imports fronts, and a front never imports another front's files.

**What is here.** front.ts: the shared part, the same for every chat app. An owner's message in a project's place becomes a task carrying the owner's own words (with where they were said) and its why (the project's goal, else the owner's words; the project; the task). A reply in a task's thread answers its open question for the owner, else lands as a note. Questions for the owner go out as one card with their choices; reports and the start, wait, done and cancelled lines go back into the thread of the task's ask (`threadOf`: one ask, one thread). Approving, sending back, cancelling, holding, letting go and pressing a card's choice are the owner's alone; anyone else gets a line only they see, and nothing is done. terminal.ts: the terminal as a chat app, for local use and checks. slack.ts: Slack's live connection and web calls, behaviour read from the earlier chat front's src/fronts/slack.mjs. The shape a chat app fills in, the choices rule and the owner's steps are in core/contracts/front.ts. bin/fronts.ts starts them; proof/checks/fronts.ts drives them with a stand-in Slack.

**Discord and Telegram.** discord.ts and telegram.ts: the same shared part over the one Superpower Discord bot and
the one Telegram bot, reached only through the relay (slack-relay.ts `relayChat`; this computer holds no key). One
connection to the relay per computer, shared by every front that uses it. chat-words.ts is the one home of what the
apps share: a button's words (`choiceKey`, `readChoice`, Slack's too), a card's words for an app that shows a card as
text (`cardWords`, `boldRuns`), and a thread followed through replies (`replyThreads`). proof/checks/relay-chats.ts
drives both with a stand-in Discord and Telegram.

**Set up and the why chain.** "set up project <id> folder=… repo=… branch=… dev=… faults=yes pictures=no routines=\"name@09:00\" priority=1 share=30 areas=a,b" from the owner answers with one card showing the whole setup, the engineering rules always in it (core/contracts/project.ts ENGINEERING_RULES: deploy waits for the owner's go, spending off, live data read only, going live and deleting ask the owner); "Write it" writes it to the install through config (config/write.ts), checked first. A new task is marked research when the owner's words open like one (isResearchAsk) and filed under the project's area they name (areaOf). The review card shows the report's proof: checks, planted faults, pictures, vault notes.

**** The rules card (fronts/rules.ts): "rules" lists the owner's standing rules and each project's settings; "rule add …", "rule 3: …" and "rule drop 3" are shown on a card and written into the install only on the owner's "Write it". Direct messages to the bot work like a project's place: one ask, one thread, answers and updates in that thread; with several projects the message starts with the project's name. A routine's task is posted top level where its project talks, and that post is its thread (posted on start-up too, if it was made while the front was away). The Slack app needs to hear direct messages (the message.im event and the im:history permission).

**** The outside services, from their one stats store (bin/service-stats.ts writes it; core/contracts/service-stats.ts has its shape and the alert rules): "services" posts the card (fronts/services.ts), and each open issue is posted once to the owner's alert place, remembered in a file per front next to the store; the home card has a line for them (health.ts); fronts/page.ts is the read-only page on 127.0.0.1 at the install's front.port, one card per service with its 7-day line. Every Slack call is counted (common/counted.ts).

** In this app.** app.ts: the team in the desktop app's own window, for a person who uses no chat app. A chat app adapter like the terminal's (everything else is front.ts, the same as Slack): one channel "app", each ask its own thread, cards with their choices. The conversation is kept in the data folder (app-chat.jsonl) and served on a socket file beside it (app-chat.sock, owner-only, no network port): history, send, press, and follow for new lines. The onboarding core passes it to and from the window (bin/onboard.ts chatHistory, chatSend, chatPress, followAppChat). proof/checks/app-front.ts proves it.

**Not yet.** The Home tab, the board as a list, pictures and files, Telegram and the other apps, and catching up on the other things the board published while a front was down.

**What moves in later.** All of the earlier chat front's src/ (its main file split into queue, thinking, deliver, buttons, pictures), plugin/bridge.mjs, door/a helper bot-door.mjs, and the earlier task runner's src/commands/*, src/cli.ts and src/ui/* as the terminal front (step 8). the earlier chat front's own board client src/board-am.mjs is removed, not moved.

The rules are in ../AGENTS.md; `npm run check` enforces the imports.
