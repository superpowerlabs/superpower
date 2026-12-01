# pairing, a message and a reply on each app, recorded against the stand-in Discord and Telegram

Until the owner makes the real Superpower Discord bot and Telegram bot, these are the stand-ins of proof/checks/chat-stand-ins.ts,
answering the way Discord and Telegram answer. Written by `RECORD=<file> node proof/checks/relay-chats.ts` on 2026-11-30.

- Discord pairing: the desktop's "Add to Discord" opened http://127.0.0.1:46355/oauth2/authorize?scope=bot identify&permissions=68624; Authorize on server "Pat's Shop" came back to /discord/install, and the relay linked the server to device d_ScGN…
- Discord message: "make checkout faster" in #general of Pat's Shop reached device d_ScGN… only; the reply "On it." was posted by the bot into #general as a reply to it.
- Telegram pairing: the desktop's Telegram button opened https://t.me/SuperpowerTestBot?start=<code>; pressing Start sent the bot "/start <code>", the relay linked chat 111 to device d_ScGN…, and the bot wrote "Paired with your Superpower. Your team will talk with you here."
- Telegram message: "make checkout faster" in chat 111 reached device d_ScGN… only; the reply "On it." was sent by the bot into chat 111.
- Discord, end to end: the owner wrote "Make the shoe page load faster" in Kim's Studio; it became task #1 on the board, and the front's answer "On the task list as #1: Shop: Make the shoe page load faster / Why: Sell more shoe" came back as a reply to it.
- Telegram, end to end: the owner wrote "Add a size guide" in chat 444; it became task #2 on the board, and the front's answer "On the task list as #2: Shop: Add a size guide / Why: Sell more shoes" came back as a reply to it.
- Discord, a card: the worker's question "Shrink the hero_image to #7 size?" went out as a card with Yes and No buttons; a member's press got a line only they saw; the owner's press answered "Yes" on the board, and the card was edited to "Shrink the hero\_image to #7 size? / ✅ Pat chose Yes · 12:22 A" with its buttons gone.
- Telegram, a card: the worker's question went out with Yes and No buttons (sent again as plain words when Telegram refused the formatting); the owner's press answered "Yes" on the board and the card was edited to "Show sizes in cm? refuse-format / ✅ Pat chose Yes · 12:22 AM P"; the owner's reply to the card landed on task #2.

Result: every check passed.
