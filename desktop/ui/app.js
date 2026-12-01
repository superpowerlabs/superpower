// Superpower's window: Welcome, then the 3 steps (Connect your Claude, Where to talk, Your first project), then
// "Your team is ready". Words and look follow the mockup; "Where to talk" follows's. Everything it knows comes from the onboarding core's
// status (core/contracts/onboarding.ts), through window.superpower (preload.cjs). No Node here.
const sp = window.superpower;
// (, owner 30 Nov: the 2-step design in research/superpower/trust-fixes/flow3) Step 1 is needed: connect your
// AI, approved by the person on the maker's own page. Step 2 is all optional: everything is filled in and editable in
// place. Nothing is connected without a press; every step has Back; the done step can be changed from the side list.
const STEPS = ["Connect your AI", "Ready to start"];
const SCREENS = ["welcome", "claude", "ready", "done"];
/** The team talks in this window: "In this app" picked on the picker. */
const inThisApp = (st) => st?.chats?.find((c) => c.id === "app")?.state === "connected";

const ui = {
  screen: "welcome",
  status: null,
  engine: "claude",
  busy: "", // the call now running, so its button shows it is working
  error: "",
  claudeAsked: false,
  signInOpened: false, // a sign-in page was opened: the paste box shows
  signCode: "",
  chat: "", // the chat app picked on "Where to talk"
  adding: false, // "Add another chat app…" from the menu: the picker, then back to "Your team is ready"
  tgUrl: "", // Telegram's link for this computer, and its scan code (a picture)
  tgQr: "",
  email: "",
  later: {}, // WhatsApp or WeChat: the email was left, by platform
  channel: "",
  github: null, // { userCode, verificationUrl } while GitHub's sign-in waits
  repos: null,
  repo: "",
  folder: "",
  oneLine: "",
  proj: "none", // the first project on "Ready to start": "none" (a fresh folder), "folder" or "repo"
  you: null, // the person's name as typed (null: the account's name)
  manager: "Max", // the manager's name
  githubOpen: false, // the repository picker is open under "First project"
  startedAt: Date.now(),
  finishedIn: "",
  openUrl: "",
  practice: false,
  version: "", // shown in the window's corner, so anyone can tell which build runs
  replaced: "", // the older version this copy took over from
  failed: null, // { reason, logFile }: set-up couldn't start; nothing else is shown
  copied: false,
  // Connected services: the list (null until read), the one being connected, its typed keys, the last answer
  svc: { list: null, loading: false, open: "", values: {}, result: null, confirm: "", from: "done" },
  // the conversation in this window
  convo: [],
  draft: "",
  replyTo: "", // the thread a reply goes into ("" = a new ask)
  open: {}, // threads shown whole
  sending: false,
};

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const $ = (sel) => document.querySelector(sel);

function side(now) {
  return `<div class="side"><div class="brand"><span class="logo">S</span>Superpower</div>
${STEPS.map((s, i) => i < now && ui.screen === "done"
    ? `<div class="st done"><span class="n">✓</span>${s}</div>`
    : i < now
    ? `<button class="st done" style="background:none;text-align:left" data-go="${SCREENS[i + 1]}"><span class="n">✓</span>${s}<span class="chg">Change</span></button>`
    : `<div class="st ${i === now ? "now" : ""}"><span class="n">${i + 1}</span>${s}</div>`).join("")}
<div class="foot">About 1 minute.<br>Only step 1 is needed. Everything else has a default you can change now or later.</div></div>`;
}

/** Problem cards: one card, one fix button. They show above whatever screen is open. */
function problems() {
  const list = ui.status?.problems ?? [];
  return list.map((p) => `<div class="card warn"><div class="ic" style="background:#e8912d">!</div><div class="grow"><div class="t">${esc(p.title)}</div><div class="s">${esc(p.body)}</div></div><button class="big" style="padding:12px 20px;font-size:15px" data-fix="${esc(p.id)}">${esc(p.fixLabel)}</button></div>
${p.id.startsWith("claude-sign") && ui.signInOpened ? pasteRow() : ""}`).join("");
}

/** When the browser can't hand the sign-in back to this computer, Anthropic's page shows a code to paste here. */
function pasteRow() {
  return `<div class="row small" style="gap:10px">Did the page show a code instead? <input class="input" id="signcode" type="text" autocomplete="off" spellcheck="false" style="flex:1;padding:9px 12px;font-size:14.5px" placeholder="Paste the code" value="${esc(ui.signCode)}"><button class="ghost" data-call="signcode" ${ui.signCode.trim() && !ui.busy ? "" : "disabled"}>Use this code</button></div>`;
}

function errorLine() {
  return ui.error ? `<div class="note" style="background:#fff3f1;color:#8a2a1a">${esc(ui.error)}</div>` : "";
}

function welcome() {
  return `<div class="wel"><div class="welc"><div class="lg">S</div><h1>Your own AI team</h1>
<p>A manager and a team that build, check and research for you,<br>running on <b>your own</b> Claude or ChatGPT subscription.</p>
<div class="trio"><div><b>1 · NEEDED</b>Connect your AI<br><span class="small">You approve it on the maker's own page</span></div><div><b>2 · OPTIONAL</b>Check your choices<br><span class="small">All filled in for you</span></div><div><b>3</b>Start<br><span class="small">Your manager says hi</span></div></div>
<p class="small" style="font-size:14px">Nothing connects until you press. About 1 minute.</p>
<button class="big" data-go="claude">Get started</button></div></div>`;
}

const makerOf = (engine) => engine === "codex" ? "OpenAI" : "Anthropic";
const aiName = (engine) => engine === "codex" ? "ChatGPT" : "Claude";
const kicker1 = `<div class="kicker">Step 1 of 2 <span class="tagx must">NEEDED</span></div>`;

/** Step 1, needed. The account is used only once the person pressed: a sign-in already on the computer is offered. */
function claude() {
  const c = ui.status.claude;
  const eng = c.engine ?? ui.engine;
  const icon = (px) => `<span class="ico" style="background:${eng === "codex" ? "#111" : "#d97757"};width:${px}px;height:${px}px;font-size:${Math.round(px * .47)}px">${eng === "codex" ? "◎" : "C"}</span>`;
  if (c.state === "connected" && c.approved) {
    return `${kicker1}<h1>${aiName(eng)} is connected</h1>
${problems()}
<div class="okcard">${icon(40)}<div><b style="font-size:16px" data-who>${esc(c.who ?? c.name ?? "your account")}</b><div class="small">${esc(c.plan ?? `Your ${aiName(eng)} plan`)} · approved by you on ${makerOf(eng)}'s page</div></div><span style="margin-left:auto;color:#1f9d5c;font-weight:700">✓ Connected</span><button class="chip" data-call="disconnect" ${ui.busy ? "disabled" : ""}>Disconnect</button></div>
<div class="small">The account is what ${makerOf(eng)}'s own app reports. Not you? Disconnect and sign in with another account.</div>
${errorLine()}
<div class="backrow"><button class="back" data-go="welcome">← Back</button><button class="big" data-go="ready">Continue</button></div>`;
  }
  if (c.state === "connected") {
    return `${kicker1}<h1>Use this ${aiName(eng)} account?</h1>
<p class="lead" style="font-size:16px">${eng === "codex" ? "Codex" : "Claude Code"} is already signed in for Superpower on this computer. Superpower uses it <b>only if you say so</b>.</p>
<div class="okcard" style="background:#faf8ff;border-color:#6d4aff">${icon(40)}<div><b style="font-size:16px" data-who>${esc(c.who ?? c.name ?? "an account")}</b><div class="small">${esc(c.plan ?? "")}${c.plan ? " · " : ""}read just now from ${makerOf(eng)}'s own app</div></div></div>
<div class="small">Your team's work counts against this subscription. Switch or disconnect any time.</div>
${errorLine()}
<div class="backrow"><button class="back" data-go="welcome">← Back</button><button class="big" data-call="connect" ${ui.busy ? "disabled" : ""}>Use this account</button><button class="ghost" data-call="disconnect" ${ui.busy ? "disabled" : ""}>Use a different account</button></div>`;
  }
  const waiting = ui.claudeAsked && (c.state === "signing-in" || c.state === "installing" || c.state === "signed-out");
  if (waiting) {
    const installing = c.state === "installing";
    return `${kicker1}<h1>Approve it on ${makerOf(eng)}'s page</h1>
<p class="lead" style="font-size:16px">${installing ? `Getting ${eng === "codex" ? "Codex" : "Claude Code"} ready first (${makerOf(eng)}'s own app, installed as published).` : `Your browser opened ${makerOf(eng)}'s sign-in. This window moves on by itself once you approve.`}</p>
<div class="steps3">
<div class="li"><span class="num ${installing ? "spin" : "ok"}">${installing ? '<span class="spinner"></span>' : "✓"}</span><span>${eng === "codex" ? "Codex" : "Claude Code"} installed (${makerOf(eng)}'s own app)</span></div>
<div class="li"><span class="num ${installing ? "" : "ok"}">${installing ? "2" : "✓"}</span><span>${makerOf(eng)}'s sign-in page opened in your browser</span></div>
<div class="li"><span class="num ${installing ? "" : "spin"}">${installing ? "3" : '<span class="spinner"></span>'}</span><span>Waiting for you to sign in and press <b>Authorize</b>…</span></div></div>
${c.state === "signing-in" ? pasteRow() : ""}
${errorLine()}
<div class="backrow"><button class="back" data-go="welcome">← Back</button><button class="ghost" data-call="connect" ${ui.busy || installing ? "disabled" : ""}>Open the page again</button></div>`;
  }
  return `${kicker1}<h1>Connect your AI</h1>
<p class="lead" style="font-size:17px">Your team runs on your own subscription. This is the only step you can't skip: nothing works without it.</p>
${problems()}
<div class="sum"><button class="r ${ui.engine === "claude" ? "pick" : ""}" data-engine="claude">${'<span class="ico" style="background:#d97757;width:34px;height:34px;font-size:17px">C</span>'}<span class="v"><b>Claude</b> (Pro or Max) <span class="s small">· recommended</span></span>${ui.engine === "claude" ? '<span style="margin-left:auto;color:#6d4aff">●</span>' : ""}</button>
<button class="r ${ui.engine === "codex" ? "pick" : ""}" data-engine="codex"><span class="ico" style="background:#111;width:34px;height:34px;font-size:15px">◎</span><span class="v"><b>ChatGPT</b> (Plus or Pro) <span class="s small">· uses Codex</span></span>${ui.engine === "codex" ? '<span style="margin-left:auto;color:#6d4aff">●</span>' : ""}</button></div>
<div class="ibox"><b>When you press Connect ${aiName(ui.engine)}</b><div class="steps3">
<div class="li"><span class="num">1</span><span>Superpower installs ${ui.engine === "codex" ? "Codex, OpenAI's" : "Claude Code, Anthropic's"} own app, unchanged.</span></div>
<div class="li"><span class="num">2</span><span>Your browser opens ${makerOf(ui.engine)}'s page. You press <b>Authorize</b> there.</span></div>
<div class="li"><span class="num">3</span><span>This screen shows your real account. Superpower never sees your password.</span></div></div></div>
${errorLine()}
<div class="backrow"><button class="back" data-go="welcome">← Back</button><button class="big" data-call="connect" ${ui.busy ? "disabled" : ""}>Connect ${aiName(ui.engine)}</button></div>`;
}

/** Each chat app's add moment: its button colour, words, and what a press does. */
const CHAT = {
  slack: { color: "#4a154b", add: "Add to Slack", title: "Add Superpower to your Slack", says: "You approve it on Slack's own page. It makes a #team-superpower channel, or uses one you pick.", waiting: "press Allow on Slack's page in your browser", open: "https://slack.com/app" },
  discord: { color: "#5865F2", add: "Add to Discord", title: "Add Superpower to your Discord server", says: "You approve it on Discord's own page. It makes a #team-superpower channel, or uses one you pick.", waiting: "press Authorize on Discord's page in your browser", open: "https://discord.com/app" },
  telegram: { color: "#2AABEE", add: "Open Telegram", title: "Open Superpower in Telegram, then tap Start", says: "Scan this with your phone's camera, or open Telegram on this computer. The link is yours alone: it joins that chat to this app.", waiting: "tap Start in the Superpower chat in Telegram", open: "https://t.me/" },
  whatsapp: { why: "WhatsApp needs a short check of each business before a team can message you there." },
  wechat: { why: "WeChat needs an official account for the team to message you." },
};
const chatLogo = (id, px) => id === "app"
  ? `<span class="logo" style="width:${px}px;height:${px}px;border-radius:${Math.round(px * 0.27)}px;font-size:${Math.round(px * 0.52)}px">S</span>`
  : `<img src="logos/${id}.svg" alt="" style="width:${px}px;height:${px}px;object-fit:contain">`;
const chats = () => ui.status.chats ?? [];
const chatOf = (id) => chats().find((c) => c.id === id);

function chatPanel(c) {
  const k = CHAT[c.id] ?? {};
  if (c.state === "connected") {
    const chans = c.channels && c.channels.length > 1 ? c.channels : null;
    const pick = ui.channel || chans?.[0];
    return `<div class="card ok">${chatLogo(c.id, 40)}<div class="grow"><div class="t">${esc(c.id === "app" ? "Your team talks to you right here" : pick && c.id !== "telegram" ? `${pick}${c.where?.includes(" in ") ? c.where.slice(c.where.indexOf(" in ")) : ""}` : c.where ?? c.name)}</div><div class="s">${c.id === "app" ? "Messages, questions and Go buttons show up in this window." : "Your team posts here and listens for you here"}</div></div><span class="tick">✓ Connected</span></div>
${chans ? `<div class="row small" style="gap:10px">Rather use a channel you already have? <select id="channel" class="pickone">${chans.map((ch, i) => `<option value="${esc(ch)}" ${ch === pick ? "selected" : ""}>${esc(ch)}${i === 0 ? " (new)" : ""}</option>`).join("")}</select></div>` : ""}`;
  }
  if (c.id === "app") {
    return `<div class="panel">${chatLogo("app", 40)}<div class="grow"><div class="t">Your team talks to you right here</div><div class="s">Messages, questions and Go buttons show up in this window, and Superpower lets you know from the ${sp.platform === "darwin" ? "menu bar" : "system tray"}. Add a chat app any time.</div></div><button class="big" data-chat-add="app" ${ui.busy ? "disabled" : ""}>Continue</button></div>`;
  }
  if (c.state === "soon") {
    if (ui.later[c.id]) {
      return `<div class="panel">${chatLogo(c.id, 40)}<div class="grow"><div class="t">Thanks. We'll set ${esc(c.name)} up with you.</div><div class="s">We'll write to ${esc(ui.later[c.id])}. Meanwhile your team talks to you <b>in this app</b>, and moves to ${esc(c.name)} once it's ready.</div></div><button class="big" data-chat-add="app" ${ui.busy ? "disabled" : ""}>Continue</button></div>`;
    }
    const ok = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ui.email.trim());
    return `<div class="panel" style="align-items:flex-start">${chatLogo(c.id, 40)}<div class="grow col" style="gap:10px"><div><div class="t">${esc(c.name)} is coming soon. We'll set it up with you.</div><div class="s">${k.why ?? "Superpower can't add it from here yet."} Leave your email and we'll do it together, or tell your team later and it will ask when it's ready.</div></div>
<div class="row" style="gap:10px"><input class="input" id="email" type="text" inputmode="email" style="flex:1;padding:11px 14px;font-size:15.5px" placeholder="you@example.com" value="${esc(ui.email)}"><button class="big" style="padding:12px 18px;font-size:15px" data-chat-later="${c.id}" ${ok && !ui.busy ? "" : "disabled"}>Set it up with me</button></div>
<div class="small">Meanwhile your team talks to you <b>in this app</b>. You lose nothing: it moves to ${esc(c.name)} once that's ready.</div></div></div>`;
  }
  const waiting = c.state === "waiting";
  const qr = c.id === "telegram" && ui.tgQr ? `<img class="qr" src="${ui.tgQr}" alt="">` : "";
  return `<div class="panel">${qr || chatLogo(c.id, 40)}<div class="grow"><div class="t">${k.title}</div><div class="s">${k.says}</div></div><button class="big" style="background:${k.color};box-shadow:none" data-chat-add="${c.id}" ${ui.busy ? "disabled" : ""}>${waiting && c.id !== "telegram" ? "Open the page again" : k.add}</button></div>
${waiting ? `<div class="note"><span class="spinner"></span>Waiting for ${esc(c.name)}… ${k.waiting}. This window moves on by itself.</div>` : ""}`;
}

function talk() {
  const picked = ui.chat ? chatOf(ui.chat) : null;
  const connected = chats().filter((c) => c.state === "connected");
  return `<div class="kicker">${ui.adding ? "Add a chat app" : "Step 2 of 3"}</div>
<h1>Where should your team talk to you?</h1>
${picked ? "" : `<p class="lead" style="font-size:16px">Pick the app you already use on your phone. You can add more later from the Superpower menu.</p>`}
${ui.adding ? "" : problems()}
<div class="grid">${chats().map((c) => `<button class="tile ${c.id === ui.chat ? "pick" : ""}" data-chat="${c.id}">${c.state === "connected" ? '<span class="chk">✓</span>' : c.state === "soon" ? '<span class="tag">Soon</span>' : ""}${chatLogo(c.id, 52)}<span class="nm">${esc(c.name)}</span></button>`).join("")}</div>
${picked ? chatPanel(picked) : ""}
${errorLine()}
${picked?.state === "connected"
  ? `<div class="row" style="margin-top:auto"><button class="big" data-call="talked" ${ui.busy ? "disabled" : ""}>Continue</button><span class="small">Add another later from the Superpower menu.</span></div>`
  : !picked ? `<div class="small" style="margin-top:auto">Your team only reads the one place you pick, and messages sent to it there.${connected.length && ui.adding ? ` Already connected: ${connected.map((c) => esc(c.name)).join(", ")}.` : ""}</div>` : ""}`;
}

function ago(ms) {
  const h = (Date.now() - ms) / 3_600_000;
  if (!ms) return "";
  if (h < 1) return "Updated just now";
  if (h < 24) return `Updated ${Math.round(h)} hour${Math.round(h) === 1 ? "" : "s"} ago`;
  const d = Math.round(h / 24);
  if (d < 7) return `Updated ${d} day${d === 1 ? "" : "s"} ago`;
  if (d < 14) return "Updated last week";
  const m = Math.round(d / 30);
  return m < 12 ? `Updated ${m} month${m === 1 ? "" : "s"} ago` : "Updated over a year ago";
}

/** One line of "Ready to start": its name, a default tag, what is in it, and a hint under it. */
const field = (k, tag, inner, hint) => `<div class="field"><div class="top"><span class="k">${k}<span class="tagx def">${tag}</span></span>${inner}</div>${hint ? `<div class="hint">${hint}</div>` : ""}</div>`;
const ADDS = { slack: ["#4a154b", "#"], discord: ["#5865f2", "D"], telegram: ["#229ed9", "➤"] };

/** Step 2, all optional: everything filled in, each line changed in place. Only "Start my team" starts anything. */
function ready() {
  const c = ui.status.claude, g = ui.status.github;
  const youName = ui.you ?? c.name ?? "";
  const added = chats().filter((x) => x.state === "connected" && x.id !== "app");
  const talkPills = [`<span class="opill ${added.length ? "" : "on"}">${added.length ? "" : "✓ "}This app</span>`, ...["slack", "discord", "telegram"].map((id) => {
    const x = chatOf(id); if (!x) return "";
    const [bg, ch] = ADDS[id];
    const ico = `<span class="ico" style="background:${bg}">${ch}</span>`;
    if (x.state === "connected") return `<span class="opill on" data-chat-state="${id}">${ico}✓ ${esc(x.name)} · ${esc(x.where ?? "")}</span>`;
    if (x.state === "waiting") return `<button class="opill add" data-chat-add="${id}" data-chat-state="${id}">${ico}<span class="spinner" style="width:12px;height:12px"></span> Waiting for ${esc(x.name)}… open again</button>`;
    return `<button class="opill add" data-chat-add="${id}" ${ui.busy ? "disabled" : ""}>${ico}+ ${esc(x.name)}</button>`;
  })].join("");
  const waitingOn = chats().find((x) => x.state === "waiting");
  const slack = chatOf("slack");
  const chans = slack?.state === "connected" && slack.channels?.length > 1 ? slack.channels : null;
  const talkHint = waitingOn ? `Press ${waitingOn.id === "telegram" ? "Start in Telegram" : `Allow on ${esc(waitingOn.name)}'s own page in your browser`}. Nothing is added until you do.`
    : added.length ? `${added.map((x) => esc(x.name)).join(", ")} added after you approved it on its own page.${chans ? ` Talk in: <select id="channel" class="pickone" style="padding:4px 8px;font-size:13px">${chans.map((ch, i) => `<option value="${esc(ch)}" ${ch === (ui.channel || chans[0]) ? "selected" : ""}>${esc(ch)}${i === 0 ? " (new)" : ""}</option>`).join("")}</select>` : ""}`
    : "Adding a chat app opens its own Allow page. Skip it to use only this app.";
  const repoName = ui.repo ? ui.repo : "";
  const projPills = `<button class="opill ${ui.proj === "none" ? "on" : "add"}" data-proj="none">${ui.proj === "none" ? "✓ " : ""}None yet</button>`
    + `<button class="opill ${ui.proj === "folder" ? "on" : "add"}" data-call="folder">${ui.proj === "folder" ? `✓ ${esc(ui.folder.split(/[\\/]/).pop())}` : "+ Pick a folder"}</button>`
    + `<button class="opill ${ui.proj === "repo" ? "on" : "add"}" data-call="github" ${ui.busy ? "disabled" : ""}>${ui.proj === "repo" ? `✓ ${esc(repoName)}` : "+ A GitHub repository"}</button>`;
  const gh = ui.githubOpen ? (g.state === "signed-in"
      ? (ui.repos ? `<div class="list" style="max-height:150px">${ui.repos.map((r) => `<button class="card ${ui.repo === r.fullName ? "pick" : ""}" data-repo="${esc(r.fullName)}"><span class="grow"><b style="font-size:15px">${esc(r.fullName)}</b> <span class="small">· ${esc(ago(r.updatedAt))}${r.private ? " · private" : ""}</span></span></button>`).join("")}</div>` : `<div class="note"><span class="spinner"></span>Reading your repositories…</div>`)
      : ui.github ? `<div class="note" style="justify-content:space-between"><span>Type this code on GitHub's own page:</span><span class="code">${esc(ui.github.userCode)}</span><button class="ghost" data-open="${esc(ui.github.verificationUrl)}">Open GitHub</button></div>` : "") : "";
  const projHint = ui.proj === "none" ? `None yet: ${esc(ui.manager || "Max")}'s first message asks what you want to work on.`
    : `<input class="input" id="oneLine" maxlength="200" style="padding:7px 10px;font-size:14px;margin-top:2px" placeholder="What is it for? One line (optional)" value="${esc(ui.oneLine)}">`;
  const runs = c.plan ? `Best for your plan <span class="small">· ${esc(c.plan)}</span>` : "Best for your plan";
  return `<div class="kicker">Step 2 of 2 <span class="tagx def">ALL OPTIONAL</span></div>
<h1 style="font-size:30px">Ready to start</h1>
<p style="font-size:15px;color:#4d475f;margin-top:-4px">We filled everything in. Change anything now, or later.</p>
${problems()}
${field("Your name", c.name ? `from ${aiName(c.engine)}` : "default", `<input class="input fin" id="you" maxlength="40" value="${esc(youName)}" placeholder="Your name">`, "How your team calls you.")}
${field("Manager's name", "default", `<input class="input fin" id="manager" maxlength="40" value="${esc(ui.manager)}" placeholder="Max">`, `The one you talk to. ${esc(ui.manager || "Max")} runs the team for you.`)}
${field("Where to talk", "default", `<div class="opills">${talkPills}</div>`, talkHint)}
${field("First project", "default", `<div class="opills">${projPills}</div>`, `${projHint}${gh ? `<div style="margin-top:8px">${gh}</div>` : ""}`)}
${field("Runs on", "default", `<div class="val">${runs}</div>`, "The best your plan allows. Nothing to choose.")}
${errorLine()}
<div class="backrow"><button class="back" data-go="claude">← Back</button><button class="big" data-call="start" ${ui.busy ? "disabled" : ""}>${ui.busy === "start" ? "Starting your team…" : "Start my team"}</button><span class="small" style="margin-left:8px">Nothing else connects without you.</span></div>`;
}

function done() {
  const chat = chats().find((c) => c.state === "connected" && c.id !== "app");
  const where = chat ? `It has said hello in <b>${esc(chat.where ?? chat.name)}</b>. Answer there, from your phone or your computer.` : "It will talk to you in this window.";
  const set = ui.status.defaults;
  const paused = ui.status.team.state === "paused";
  const hasProblems = (ui.status.problems ?? []).length > 0;
  const lead = paused
    ? `Nothing is lost: it picks up where it stopped when you start it again, here or from Superpower in your ${sp.platform === "darwin" ? "menu bar" : "system tray"}.`
    : `${where} You can close this window: Superpower keeps working in your ${sp.platform === "darwin" ? "menu bar" : "system tray"}.`;
  return `<div class="kicker">${hasProblems || paused ? "Your team" : `All set${ui.finishedIn ? ` · ${ui.finishedIn}` : ""}`}</div>
<h1>${hasProblems ? "Something needs you" : paused ? "Your team is paused" : "Your team is ready"}</h1>
${problems()}
${hasProblems ? "" : `<p class="lead">${lead}</p>
<div class="row" style="gap:12px;flex-wrap:wrap;align-items:stretch">
 ${[["Manager", "Plans the work, asks your Go on anything risky"], ["Builder", "Turns ideas into working changes"], ["Checker", "Proves each job like you would"], ["Researcher", "Reads up and keeps your notes"]].map(([t, d], i) => `<div class="card" style="width:calc(50% - 6px);padding:12px 16px;${i === 0 ? "background:#f4f1ff;border-color:#d9cfff" : ""}"><div><div class="t" style="font-size:15.5px">${t}</div><div class="s">${d}</div></div></div>`).join("")}
</div>
${set ? `<div class="note">Already set for you: ${esc(set.zoneWords)}, from this computer; a notes folder for what the team learns; and daily summaries at ${esc(set.dailySummary)}. Change any of it by just telling your team.</div>` : ""}`}
${errorLine()}
<div style="margin-top:auto" class="row">${inThisApp(ui.status) ? `<button class="big" data-go="chat">💬 Talk to your team</button>` : ""}<button class="ghost" data-nav="services">Connected services</button>${chat && CHAT[chat.id] ? `<button class="big" style="background:${CHAT[chat.id].color};box-shadow:none" data-open-chat="${chat.id}">${chatLogo(chat.id, 22).replace("<img ", '<img class="white" ')} Open ${esc(chat.name)}</button>` : ""}${paused ? `<button class="ghost" data-call="resume">Start the team again</button>` : ""}</div>`;
}

/** Each service's mark: its initials on its own colour. */
const SVC_MARK = { "claude-code": ["C", "#d97757"], codex: ["◎", "#111"], github: ["GH", "#16131f"], cloudflare: ["CF", "#f38020"], digitalocean: ["DO", "#0080ff"], helius: ["He", "#e84142"], alchemy: ["Al", "#363ff9"], slack: ["Sl", "#4a154b"] };
const svcMark = (r, px = 38) => { const [t, c] = SVC_MARK[r.id] ?? [r.title.slice(0, 2), "#8a84a0"]; return `<div class="ic" style="background:${c};width:${px}px;height:${px}px;font-size:${Math.round(px * 0.4)}px;border-radius:10px">${esc(t)}</div>`; };
const STATE_WORDS = { connected: ["Connected", "on"], missing: ["Not connected", "off"], broken: ["Needs you", "bad"] };

/** The window's side once set-up is done: your team, connected services, where to talk. */
function navSide(now) {
  const items = [["done", "✓", "Your team"], ["services", "⚙", "Connected services"], ["add-chat", "💬", "Where to talk"]];
  return `<div class="side"><div class="brand"><span class="logo">S</span>Superpower</div>
${items.map(([id, n, t]) => `<button class="st ${id === now ? "now" : ""}" style="background:${id === now ? "" : "none"};text-align:left" data-nav="${id}"><span class="n">${n}</span>${t}</button>`).join("")}
<div class="foot">Every key is kept on this computer only, readable by you. Superpower never shows a key back.</div></div>`;
}

async function loadServices() {
  if (ui.svc.loading) return;
  ui.svc.loading = true; render();
  try { ui.svc.list = await sp.call("services", {}); } catch (e) { ui.error = `Couldn't check your services: ${String(e?.message ?? e).replace(/^Error: /, "")}.`; ui.svc.list = ui.svc.list ?? []; }
  ui.svc.loading = false; render();
}
const svcRow = (id) => (ui.svc.list ?? []).find((r) => r.id === id);
function svcPut(row) { if (!row) return; const l = ui.svc.list ?? []; const i = l.findIndex((r) => r.id === row.id); if (i >= 0) l[i] = row; else l.push(row); ui.svc.list = l; }

function svcButtons(r) {
  const busy = ui.busy ? "disabled" : "";
  if (ui.svc.confirm === r.id) return `<div class="ask"><span class="grow small" style="color:#16131f">${r.kind === "sign-in" ? "Sign out? Your team stops until you sign in again." : `Disconnect ${esc(r.title)}? Its key is taken off this computer, and the team can't use ${esc(r.title)} until you connect it again.`}</span><button class="btn p" data-svc-off="${r.id}" ${busy}>${r.kind === "sign-in" ? "Sign out" : "Disconnect"}</button><button class="btn" data-svc-confirm="" ${busy}>Keep it</button></div>`;
  if (r.kind === "chat") return `<button class="btn" data-nav="add-chat">Where to talk</button>`;
  if (r.kind === "sign-in") return r.state === "connected" ? `<button class="btn" data-svc-confirm="${r.id}" ${busy}>Sign out</button>` : `<button class="btn p" data-svc-on="${r.id}" ${busy}>Sign in</button>`;
  if (r.state === "connected") return `<button class="btn" data-svc-on="${r.id}" ${busy}>Reconnect</button><button class="btn" data-svc-confirm="${r.id}" ${busy}>Disconnect</button>`;
  return `<button class="btn p" data-svc-on="${r.id}" ${busy}>${r.state === "broken" ? "Fix" : "Connect"}</button>`;
}

function svcLine(r) {
  const [word, cls] = STATE_WORDS[r.state] ?? STATE_WORDS.missing;
  const who = r.kind === "key" ? /\(([^)]+)\)\s*$/.exec(r.said)?.[1] : "";
  const sub = r.state === "connected" ? `${esc(r.for)}${who ? ` · <b>${esc(who)}</b>` : ""}` : r.state === "broken" ? `${esc(r.said)}. Make a new key to fix it.` : esc(r.for);
  const asking = ui.svc.confirm === r.id;
  return `<div class="svc" data-row="${r.id}">${svcMark(r)}<div class="grow"><div class="t">${esc(r.title)}</div><div class="s">${sub}</div></div><span class="state ${cls}">${word}</span>${asking ? "" : svcButtons(r)}${asking ? svcButtons(r) : ""}</div>`;
}

function servicesScreen() {
  if (ui.svc.open) return svcConnect(svcRow(ui.svc.open));
  const list = ui.svc.list;
  if (!list) { if (!ui.svc.loading) setTimeout(loadServices); return `<div class="kicker">Connected services</div><h1>What your team can use</h1><div class="note"><span class="spinner"></span>Checking each service with one quick read…</div>`; }
  const need = list.filter((r) => r.needed), more = list.filter((r) => !r.needed);
  const said = ui.svc.result ? `<div class="note" style="${ui.svc.result.ok ? "" : "background:#fff3f1;color:#8a2a1a"}">${esc(ui.svc.result.said)}</div>` : "";
  return `<div class="kicker">Connected services</div>
<h1 style="font-size:28px">What your team can use</h1>
${said}${errorLine()}
${need.length ? `<div class="hd">Your team needs these</div>${need.map(svcLine).join("")}` : ""}
${more.length ? `<div class="hd">More your team can use</div>${more.map(svcLine).join("")}` : ""}
<div class="small">${ui.svc.loading ? '<span class="spinner"></span> Checking again…' : `<button class="btn" data-svc-again="1">Check them again</button>`}</div>`;
}

/** Connecting one: its own sign-in page, or the paste-a-key box tested at once. */
function svcConnect(r) {
  if (!r) return "";
  const res = ui.svc.result;
  const okCard = res?.ok ? `<div class="card ok" style="padding:14px 16px"><div class="ic" style="background:#1f9d5c;width:34px;height:34px;font-size:16px">✓</div><div class="grow"><div class="t">${esc(res.said.split(". ")[0])}</div><div class="s">Your team can use ${esc(r.title)} now.</div></div><button class="big" style="padding:12px 20px;font-size:15px" data-svc-back="1">Done</button></div>` : "";
  const bad = res && !res.ok ? `<div class="note" style="background:#fff3f1;color:#8a2a1a;flex-direction:column;align-items:flex-start"><b>${esc(res.said.charAt(0).toUpperCase() + res.said.slice(1))}</b>${res.fix ? `<span>What to do: ${esc(res.fix)}</span>` : ""}</div>` : "";
  if (r.kind === "sign-in") {
    return `<div class="kicker">${esc(r.title)}</div><h1 style="font-size:28px">Sign in on ${esc(r.title)}'s own page</h1>
<p class="lead">Your browser opened its sign-in. Superpower never sees your password. This window moves on by itself.</p>
<div class="note"><span class="spinner"></span>Waiting for the sign-in…</div>${errorLine()}
<div class="row"><button class="ghost" data-svc-back="1">Back</button></div>`;
  }
  const filled = r.keys.every((k) => (ui.svc.values[k.name] ?? "").trim());
  return `<div class="kicker">Connect ${esc(r.title)}</div>
<h1 style="font-size:28px">Make a key on ${esc(r.title)}'s page, then paste it here</h1>
${r.offer ? `<div class="card pick" style="padding:14px 16px">${svcMark(r, 34)}<div class="grow"><div class="t">${esc(r.offer)} is already signed in on this computer</div><div class="s">Use its key: it's tested the same way before it's kept.</div></div><button class="big" style="padding:12px 20px;font-size:15px" data-svc-offer="${r.id}" ${ui.busy ? "disabled" : ""}>Use it</button></div><div class="small">Or make a new one:</div>` : ""}
<div class="note"><b>1</b>&nbsp; <span class="grow">Open ${esc(r.title)}'s key page</span><button class="ghost" data-open="${esc(r.page)}">Open ${esc(r.title)} ↗</button></div>
<div class="note"><b>2</b>&nbsp; <span class="grow">Tick: ${esc(r.tick)}</span></div>
${r.keys.map((k, i) => `<div class="note" style="flex-direction:column;align-items:stretch"><span><b>${3 + i}</b>&nbsp; Paste ${esc(k.ask)}</span><input class="input" type="password" autocomplete="off" spellcheck="false" id="key-${esc(k.name)}" data-key="${esc(k.name)}" value="${esc(ui.svc.values[k.name] ?? "")}"></div>`).join("")}
${okCard}${bad}${errorLine()}
${res?.ok ? "" : `<div class="row"><button class="big" style="padding:14px 30px" data-svc-keep="${r.id}" ${filled && !ui.busy ? "" : "disabled"}>${ui.busy === "keep" ? "Testing…" : "Test and keep"}</button><button class="ghost" data-svc-back="1">Cancel</button></div>`}`;
}

function openServices(id) {
  if (ui.screen !== "services") ui.svc.from = ui.screen;
  ui.screen = "services"; ui.error = ""; ui.svc.result = null; ui.svc.confirm = ""; ui.svc.values = {};
  ui.svc.open = id && svcRow(id)?.kind === "key" ? id : "";
  ui.svc.list = null;
  render();
  if (id) loadServices().then(() => { const r = svcRow(id); if (r?.kind === "key" && r.state !== "connected") { ui.svc.open = id; render(); } });
}

async function svcOn(id) {
  const r = await call("connectService", { id }, "svc");
  if (!r) return;
  svcPut(r.row);
  if (r.chat) { ui.adding = true; ui.chat = r.chat; ui.screen = "talk"; render(); return; }
  if (r.row.kind === "sign-in") { if (r.openUrl) { sp.open(r.openUrl); ui.svc.open = id; } render(); return; }
  ui.svc.open = id; ui.svc.values = {}; ui.svc.result = null;
  render();
}

// ── the conversation ──

/** A card's buttons, or its answer once pressed. The first choice is the main one (Go, Yes, a suggested ask). */
function cardOf(e, closed) {
  if (!e.card) return "";
  if (closed) return `<div class="cardx closed"><div class="s" style="margin:0">${esc(closed.text.split("\n").slice(-1)[0])}</div></div>`;
  const go = e.card.choices.length <= 3 && /^(go|yes)/i.test(e.card.choices[0] ?? "");
  return `<div class="btns">${e.card.choices.map((c, i) => `<button class="btn ${go && i === 0 ? "main" : ""}" data-press="${esc(e.card.id)}" data-choice="${i}" ${ui.sending ? "disabled" : ""}>${esc(c)}</button>`).join("")}</div>`;
}
function lineOf(e, closedBy) {
  if (e.kind === "person") return `<div class="msg me"><div class="bubble">${esc(e.text)}</div></div>`;
  if (e.kind === "note") return `<div class="onlyyou">Only you see this: ${esc(e.text)}</div>`;
  const closed = e.card ? closedBy[e.card.id] : null;
  const words = e.layout ? e.layout.parts.join("\n\n") : e.text;
  const body = e.card && !closed && /\?\s*$/.test(e.text.split("\n")[0]) && e.card.choices.length <= 3 ? `<div class="cardx"><div class="bubble">${esc(words)}</div>${cardOf(e, null)}</div>` : `<div class="bubble">${esc(words)}</div>${cardOf(e, closed)}`;
  return `<div class="msg"><div class="av">S</div><div style="min-width:0"><div class="who"><b>Your team</b>${esc(e.when ?? "")}</div>${body}</div></div>`;
}
function convoView() {
  const closedBy = {};
  for (const e of ui.convo) if (e.kind === "closed") closedBy[e.card] = e;
  const top = ui.convo.filter((e) => e.kind !== "closed" && !e.thread);
  const inThread = (id) => ui.convo.filter((e) => e.kind !== "closed" && e.thread === id);
  const feed = top.map((e) => {
    const rest = inThread(e.id);
    const shown = ui.open[e.id] || rest.length <= 3 ? rest : rest.slice(-2);
    const more = rest.length - shown.length;
    const thread = rest.length ? `<div class="thread">${more ? `<button class="link" data-thread="${esc(e.id)}">${more} earlier in this thread ›</button>` : ""}${shown.map((x) => lineOf(x, closedBy)).join("")}<button class="link" data-reply="${esc(e.id)}">Reply in this thread</button></div>` : "";
    return lineOf(e, closedBy) + thread;
  }).join("") || `<div class="note"><span class="spinner"></span>Your team is getting ready. Its first message shows here in a moment.</div>`;
  const askOf = (id) => ui.convo.find((e) => e.id === id)?.text ?? "";
  const p = ui.status.project;
  const working = ui.status.team.state === "running";
  return `<div class="app"><div class="side"><div class="brand"><span class="logo">S</span>Superpower</div>
<div class="st now"><span class="n">💬</span>${esc(ui.manager || "Max")} · your manager</div>
<div class="st done link2" data-go="done"><span class="n">✓</span>Set-up</div>
<div class="st done link2" data-nav="services"><span class="n">⚙</span>Connected services</div>
${p.state === "set" ? `<div class="proj"><b>${esc(p.repo ?? (p.folder ?? "").split("/").pop())}</b><br><span class="small">${esc(p.oneLine ?? "")}</span><br><span class="small"><span class="dot ${working ? "" : "off"}"></span>${working ? "Working" : ui.status.team.state === "paused" ? "Paused" : "Stopped"}</span></div>` : ""}
<div class="foot">Your team talks to you here. You can add Slack or another chat app later.</div></div>
<div class="chat"><div class="top"><span class="logo" style="width:28px;height:28px;font-size:14px">S</span><div><b>Your team</b><div class="s">In this app</div></div></div>
${(ui.status.problems ?? []).length ? `<div style="padding:12px 28px 0">${problems()}</div>` : ""}
<div class="feed" id="feed">${feed}</div>
<div class="box">${ui.replyTo ? `<div class="replying">Replying in: <b>${esc(askOf(ui.replyTo).slice(0, 60))}</b><button class="link" data-reply="">× new ask instead</button></div>` : ""}
${errorLine()}
<div class="row"><input class="input" id="draft" maxlength="8000" placeholder="${ui.replyTo ? "Write your reply…" : "Ask your team anything…"}" value="${esc(ui.draft)}"><button class="big" style="padding:12px 20px;font-size:15px" data-call="send" ${ui.draft.trim() && !ui.sending ? "" : "disabled"}>Send</button></div></div>
</div></div>`;
}

async function send() {
  const text = ui.draft.trim();
  if (!text || ui.sending) return;
  ui.sending = true; ui.error = "";
  try { await sp.call("chatSend", { text, ...(ui.replyTo ? { thread: ui.replyTo } : {}) }); ui.draft = ""; }
  catch (e) { ui.error = `That didn't send: ${String(e?.message ?? e).replace(/^Error: /, "")}.`; }
  finally { ui.sending = false; render(); }
}

/** Set-up couldn't start. Says why and where the log is; never stand-in names or a stand-in "Connected". */
function failedView() {
  const f = ui.failed;
  return `<div class="errwin"><div class="errcard">
<div class="row"><div class="ic" style="background:#d8492f">!</div><h1 style="font-size:28px">Superpower couldn't start its setup</h1></div>
<p class="lead" style="font-size:16px">${esc(f.reason.charAt(0).toUpperCase() + f.reason.slice(1))}.</p>
<p class="small">Nothing was connected and nothing was changed on this computer. Please send us this log, and we'll sort it out:</p>
<div class="path">${esc(f.logFile)}</div>
<div class="row"><button class="big" style="padding:13px 22px;font-size:15px" data-app="show-log">Show the log</button><button class="ghost" data-app="copy-log">${ui.copied ? "Copied ✓" : "Copy the log"}</button><button class="ghost" data-app="retry">Try again</button><button class="ghost" data-app="quit">Quit</button></div>
</div></div>`;
}
const corner = () => `<div class="ver">Superpower ${esc(ui.version)}${ui.replaced ? ` · replaced the older ${esc(ui.replaced)} that was running` : ""}</div>`;

function render() {
  if (ui.failed) { document.body.innerHTML = failedView() + corner(); return; }
  if (!ui.status) { document.body.innerHTML = `<div class="welcome"><span class="spinner"></span></div>`; return; }
  const focused = document.activeElement?.id;
  const typing = focused === "oneLine" || focused === "you" || focused === "manager" || focused === "email" || focused === "signcode" || focused?.startsWith("key-") || focused === "draft";
  const caret = typing ? document.activeElement.selectionStart : null;
  const feedEl = $("#feed");
  const atBottom = !feedEl || feedEl.scrollHeight - feedEl.scrollTop - feedEl.clientHeight < 40;
  if (ui.screen === "chat") {
    document.body.innerHTML = convoView() + corner() + (ui.practice ? `<div class="practice">Practice run: a stand-in for the onboarding core</div>` : "");
    const f = $("#feed"); if (f) f.scrollTop = atBottom ? f.scrollHeight : feedEl.scrollTop;
    if (focused === "draft" || !focused) { const el = $("#draft"); el.focus(); if (caret !== null) el.setSelectionRange(caret, caret); }
    return;
  }
  const now = SCREENS.indexOf(ui.screen) - 1;
  const body = ui.screen === "welcome" ? welcome()
    : ui.screen === "services" ? `<div class="app">${navSide("services")}<div class="main" style="padding:40px 48px;gap:12px">${servicesScreen()}</div></div>`
    : ui.screen === "talk" ? `<div class="app">${navSide("add-chat")}<div class="main">${talk()}</div></div>`
    : `<div class="app">${side(now)}<div class="main" style="${ui.screen === "ready" ? "padding:26px 48px 18px;gap:9px" : "padding:44px 56px;gap:18px"}">${({ claude, ready, done })[ui.screen]()}</div></div>`;
  document.body.innerHTML = body + corner() + (ui.practice ? `<div class="practice">Practice run: a stand-in for the onboarding core</div>` : "");
  const el = typing ? $(`#${focused}`) : null;
  if (el) { el.focus(); el.setSelectionRange(caret, caret); }
}

/** A call to the core that shows its error in the window instead of losing it. */
async function call(name, args = {}, label = name) {
  ui.busy = label; ui.error = ""; render();
  try { return await sp.call(name, args); }
  catch (e) { ui.error = `That didn't work: ${String(e?.message ?? e).replace(/^Error: /, "")}. Try again.`; return null; }
  finally { ui.busy = ""; render(); }
}

function minutesSince(t) {
  const s = Math.round((Date.now() - t) / 1000);
  return `${Math.floor(s / 60)} min ${s % 60} s`;
}

async function onClick(e) {
  const el = e.target.closest("button,[data-open]");
  if (!el || el.disabled) return;
  const d = el.dataset;
  if (d.app) {
    if (d.app === "show-log") sp.showLog();
    else if (d.app === "copy-log") { ui.copied = !!(await sp.copyLog()); render(); }
    else if (d.app === "retry") { ui.failed = null; ui.copied = false; render(); sp.retry(); }
    else if (d.app === "quit") sp.quit();
    return;
  }
  if (d.go) { ui.screen = d.go; ui.error = ""; if (d.go === "claude") ui.startedAt = Date.now(); render(); return; }
  if (d.engine) { ui.engine = d.engine; render(); return; }
  if (d.chat) { await pickChat(d.chat); return; }
  if (d.chatAdd) { await addChat(d.chatAdd); return; }
  if (d.chatLater) {
    const email = ui.email.trim();
    if (!(await call("chatLater", { platform: d.chatLater, email }, "later"))) return;
    ui.later[d.chatLater] = email; render();
    return;
  }
  if (d.openChat) { sp.open(ui.openUrl || CHAT[d.openChat].open); return; }
  if (d.repo) { ui.repo = d.repo; ui.folder = ""; ui.proj = "repo"; render(); return; }
  if (d.proj) { ui.proj = d.proj; ui.githubOpen = false; render(); return; }
  if (d.open) { sp.open(d.open); return; }
  if (d.nav) { if (d.nav === "services") openServices(); else if (d.nav === "add-chat") { ui.adding = true; ui.chat = ""; ui.screen = "talk"; render(); } else { ui.screen = d.nav === "done" && inThisApp(ui.status) ? "chat" : d.nav; render(); } return; }
  if (d.svcOn) { await svcOn(d.svcOn); return; }
  if (d.svcConfirm !== undefined) { ui.svc.confirm = d.svcConfirm; render(); return; }
  if (d.svcOff) { const r = await call("disconnectService", { id: d.svcOff }, "svc"); ui.svc.confirm = ""; if (r) { svcPut(r.row); ui.svc.result = { ok: true, said: r.said }; } render(); return; }
  if (d.svcBack) { ui.svc.open = ""; ui.svc.values = {}; if (!ui.svc.result?.ok) ui.svc.result = null; render(); return; }
  if (d.svcAgain) { ui.svc.list = null; render(); return; }
  if (d.svcKeep || d.svcOffer) {
    const id = d.svcKeep || d.svcOffer;
    const r = await call("keepServiceKey", d.svcOffer ? { id, useOffer: true } : { id, values: ui.svc.values }, "keep");
    if (!r) return;
    svcPut(r.row); ui.svc.result = r;
    if (r.ok) ui.svc.values = {};
    render();
    return;
  }
  if (d.press) {
    ui.sending = true; ui.error = ""; render();
    try { await sp.call("chatPress", { card: d.press, choice: Number(d.choice) }); }
    catch (err) { ui.error = `That didn't go through: ${String(err?.message ?? err).replace(/^Error: /, "")}.`; }
    finally { ui.sending = false; render(); }
    return;
  }
  if (d.thread) { ui.open[d.thread] = true; render(); return; }
  if (d.reply !== undefined) { ui.replyTo = d.reply; render(); $("#draft")?.focus(); return; }
  if (d.fix) { const r = await call("fix", { cardId: d.fix }, "fix"); if (r?.openUrl) { sp.open(r.openUrl); if (d.fix.startsWith("claude-sign")) { ui.signInOpened = true; render(); } } return; }
  if (d.call === "signcode") {
    if (!(await call("claudeSignInCode", { code: ui.signCode.trim() }, "signcode"))) return;
    ui.signCode = ""; ui.signInOpened = false; render();
    return;
  }
  switch (d.call) {
    case "connect": {
      const r = await call("connectClaude", { engine: ui.engine }, "connect");
      if (!r) return;
      ui.claudeAsked = true;
      if (r.signInUrl) sp.open(r.signInUrl);
      render();
      return;
    }
    // Disconnect (or "Use a different account"): the maker's own sign-out; connecting again asks again
    case "disconnect": {
      const eng = ui.status.claude.engine ?? ui.engine;
      if (!(await call("disconnectService", { id: eng === "codex" ? "codex" : "claude-code" }, "disconnect"))) return;
      ui.claudeAsked = false;
      ui.status = await sp.call("status", {}).catch(() => ui.status);
      render();
      return;
    }
    case "talked": {
      const c = chatOf(ui.chat);
      if (ui.channel && c?.channels && ui.channel !== c.channels[0] && !(await call("pickChannel", { platform: ui.chat, channel: ui.channel }, "talked"))) return;
      leaveTalk();
      return;
    }
    case "github": {
      ui.githubOpen = true;
      if (ui.status.github.state === "signed-in") { if (!ui.repos) { render(); ui.repos = await sp.call("githubRepos", {}).catch(() => []); } render(); return; }
      const r = await call("githubSignIn", {}, "github");
      if (!r) return;
      ui.github = r; sp.open(r.verificationUrl); render();
      return;
    }
    case "folder": { const f = await sp.pickFolder(); if (f) { ui.folder = f; ui.repo = ""; ui.proj = "folder"; ui.githubOpen = false; render(); } return; }
    case "start": {
      // the names, then the project (none: a fresh folder), then the team; nothing ran before this press
      if (!(await call("setNames", { you: (ui.you ?? "").trim(), manager: ui.manager.trim() }, "start"))) return;
      const chosen = ui.proj === "repo" && ui.repo ? { repo: ui.repo } : ui.proj === "folder" && ui.folder ? { folder: ui.folder } : { none: true };
      if (!(await call("setProject", { oneLine: ui.proj === "none" ? "" : ui.oneLine.trim(), ...chosen }, "start"))) return;
      const sl = chatOf("slack");
      if (ui.channel && sl?.state === "connected" && sl.channels && ui.channel !== sl.channels[0] && !(await call("pickChannel", { platform: "slack", channel: ui.channel }, "start"))) return;
      const r = await call("finish", {}, "start");
      if (!r) return;
      ui.openUrl = r.slackUrl ?? ""; ui.finishedIn = minutesSince(ui.startedAt); ui.screen = inThisApp(ui.status) ? "chat" : "done";
      sp.setupDone();
      render();
      return;
    }
    case "resume": await call("resume", {}, "resume"); return;
    case "send": await send(); return;
  }
}

/** A tile was picked. Telegram's link (and its scan code) is made at once, so the phone can scan it straight away. */
async function pickChat(id) {
  ui.chat = id; ui.channel = ""; ui.error = ""; render();
  const c = chatOf(id);
  if (id === "telegram" && c?.state === "ready") await addChat("telegram", false);
}

/** The one-tap add: open the platform's own page (or, for "In this app", just connect). */
async function addChat(id, open = true) {
  const c = chatOf(id);
  if (c?.state === "connected") { if (id === "app") leaveTalk(); return; }
  if (id === "telegram" && ui.tgUrl && open) { sp.open(ui.tgUrl); return; }
  const r = await call("connectChat", { platform: id }, "chat");
  if (!r) return;
  if (r.url) {
    if (id === "telegram") { ui.tgUrl = r.url; ui.tgQr = await sp.qr(r.url); }
    if (open) sp.open(r.url);
  }
  if (id === "app") leaveTalk(); else render();
}

function leaveTalk() {
  ui.chat = ""; ui.channel = "";
  ui.screen = ui.adding ? "done" : "ready"; ui.adding = false;
  render();
}

async function onStatus(status) {
  const before = ui.status;
  ui.status = status;
  if (ui.screen === "services" && ui.svc.open && svcRow(ui.svc.open)?.kind === "sign-in" && status.claude.state === "connected" && before?.claude.state !== "connected") { ui.svc.open = ""; ui.svc.list = null; }
  // GitHub just finished signing in: fetch the repos once.
  if (status.github.state === "signed-in" && before?.github.state !== "signed-in") {
    ui.repos = await sp.call("githubRepos", {}).catch(() => []);
    if (!ui.repo && ui.repos[0] && ui.githubOpen) { ui.repo = ui.repos[0].fullName; ui.proj = "repo"; }
  }
  render();
}

document.addEventListener("click", (e) => { onClick(e); });
document.addEventListener("change", (e) => {
  if (e.target.id === "channel") { ui.channel = e.target.value; render(); }
});
document.addEventListener("input", (e) => {
  if (e.target.dataset?.key) {
    ui.svc.values[e.target.dataset.key] = e.target.value;
    ui.svc.result = null; render();
    return;
  }
  if (e.target.id === "draft") { const had = ui.draft.trim().length > 0; ui.draft = e.target.value; if (had !== ui.draft.trim().length > 0) render(); return; }
  if (e.target.id === "signcode") { const had = ui.signCode.trim().length > 0; ui.signCode = e.target.value; if (had !== (ui.signCode.trim().length > 0)) render(); return; }
  if (e.target.id === "email") {
    const ok = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());
    const had = ok(ui.email); ui.email = e.target.value;
    if (had !== ok(ui.email)) render();
    return;
  }
  // the names on "Ready to start": kept as typed, no redraw needed
  if (e.target.id === "you") { ui.you = e.target.value; return; }
  if (e.target.id === "manager") { ui.manager = e.target.value; return; }
  if (e.target.id !== "oneLine") return;
  const had = ui.oneLine.trim().length > 0;
  ui.oneLine = e.target.value;
  if (had !== ui.oneLine.trim().length > 0) render();
});
sp.onShow((screen) => {
  if (!screen) return;
  // "Add another chat app…" from the menu: the picker, then back to "Your team is ready".
  if (screen === "add-chat") { ui.adding = true; ui.chat = ""; ui.screen = "talk"; }
  // "Connected services…" from the menu, or a press of "Connect <service>" on the team's card in chat
  else if (screen === "services" || screen.startsWith("services:")) { openServices(screen.slice("services:".length)); return; }
  else ui.screen = screen === "done" && inThisApp(ui.status) ? "chat" : screen;
  render();
});
document.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.id === "draft" && !e.shiftKey) { e.preventDefault(); send(); } });
sp.onChat((entry) => { if (!ui.convo.some((x) => x.id === entry.id)) { ui.convo.push(entry); if (ui.screen === "chat") render(); } });

(async () => {
  const info = await sp.info();
  ui.practice = info.practice;
  ui.version = info.version;
  ui.replaced = info.replaced ?? "";
  if (info.failed) ui.failed = { reason: info.failed, logFile: info.logFile };
  sp.onFailed((f) => { ui.failed = f; ui.copied = false; render(); });
  sp.onStatus(onStatus);
  // The core can take a while to start on a slow or busy computer: ask again until it answers, instead of
  // leaving the window on its spinner for good when the first ask times out.
  let status = null;
  for (let wait = 1000; !status; wait = Math.min(wait * 2, 10_000)) {
    if (ui.failed) render();
    status = ui.failed ? null : await sp.call("status", {}).catch(() => null);
    if (!status) await new Promise((r) => setTimeout(r, wait));
  }
  ui.status = status;
  // Set up already: open on "Your team is ready" (or its problem cards).
  if (status.team.state !== "stopped" && status.project.state === "set" && ui.screen === "welcome") ui.screen = inThisApp(status) ? "chat" : "done";
  ui.convo = await sp.call("chatHistory", {}).catch(() => []);
  if (status.claude.engine) ui.engine = status.claude.engine;
  if (status.github.state === "signed-in") await onStatus(status);
  render();
})();
