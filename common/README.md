# common

**Its job.** Small helpers that know nothing about tasks. One file each, and each is the one home of its thing:

| File | What it does | Moved from |
|---|---|---|
| time.ts | times a person reads in the install's zone (label worked out, never "PST" by hand, never UTC), reading a typed time back, wall-clock times across summer-time changes, when a usage limit lifts, durations and "ago" | the earlier chat front src/pacific.mjs; am src/swarm/claims.ts (Pacific readers, span) and src/swarm/service.ts (limitUntil); the earlier chat front src/running.mjs (age's days) |
| secrets.ts | the one list of what a key looks like, and hiding keys in text | the earlier chat front plugin/secrets.mjs |
| files.ts | safe writes: whole to a temporary name, then renamed into place, owner-only | am src/swarm/store.ts writeJsonAtomic; the earlier chat front src/util.mjs StateFile |
| retry.ts | retrying a call told to slow down, as long as its retry-after says, at most 30 s | the earlier chat front src/fronts/slack.mjs SlackApi.call |
| log.ts | a part's own log, one line per event, keys hidden | the earlier chat front src/util.mjs makeLog |
| words.ts | dollars, large counts, plurals, lists, cutting text at a word | am src/ui/format.ts, src/commands/memory.ts; the earlier chat front src/taskthread.mjs |
| socket.ts | talking to a local program over its file socket, one JSON object per line: a request and its answer, and a followed connection that reconnects | the earlier chat front src/board-am.mjs AmBoard.call and follow |

Every time helper takes the zone as a parameter. The zone is the install's: callers read it from config (config/index.ts `timeZone`).

What each helper does is checked by proof/checks/common.ts (part of `npm run check`); `npm run faults -- --only behaviour` puts each old wrong copy's behaviour back and proves the check fails.

**It may import.** Nothing but Node's own modules (node:...), and other common files.

**Still to move (later).** am src/ui/format.ts's colour and width helpers (they need a package); describeTool from am src/swarm/transcript.ts; "at most N per minute" limits and lists of ids already seen from the earlier chat front.

The rules are in ../AGENTS.md; `npm run check` enforces the imports.
