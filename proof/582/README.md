# Connected services, proven

**What it shows.**
- Every outside service Superpower can use can be connected, reconnected and disconnected from the desktop app, with no terminal.
- It works from the menu-bar menu ("Connected services…") and from a press of "Connect <service>" on the team's card in chat.

**The checks** (both run by `npm run check` or by hand):
- `node proof/checks/onboard-services.ts`: the real core's four calls (services, connectService, keepServiceKey, disconnectService) against stand-in services. 9 checks.
- `node proof/guards/faults.mjs --only "connected services:"`: its 5 planted faults, all caught.

**The pictures** (stand-in core): `cd desktop && xvfb-run -a node scripts/services-walkthrough.ts --out <folder>`.
- The list, opened from the menu-bar menu.
- The paste-a-key box: a refused key, then a kept one.
- GitHub's "gh is already signed in".
- Disconnect, with its question.
- The window opened at Cloudflare by a press in chat.

**The recorded run** (30 Nov 2026, about 9:29 AM PST). It used a fresh Linux account made for it (`sp582`, deleted after), the packaged Linux app built from this branch, and the real onboarding core. Each service was connected and disconnected with its real key:
- GitHub: a made-up key refused by GitHub itself; the real key tested and kept; disconnected.
- Helius: the same steps.
- After both were disconnected, the account's keys file held no key (readable by that account only).

The keys were read from a file only that account could read, typed into the masked box, and never printed. The video was a screen recording of the virtual screen:

    xvfb-run -n 99 -s "-screen 0 1280x800x24" sh -c '
      ffmpeg -f x11grab -video_size 1280x800 -framerate 10 -i :99 -c:v libx264 -pix_fmt yuv420p out/connect-disconnect.mp4 &
      node desktop/scripts/services-walkthrough.ts --out out --app <unpacked app>/superpower --core real \
        --services github,helius --keys <keys file>; kill -INT %1'

The pictures and the video are kept on a test machine at `~/.superpower-old/work/signals/tmp/582/real/` (not in the repo).

**Found on the way, and fixed here.**
- Built with a linked (symlinked) package folder, the Linux app left out the QR-code library's own packages, and the packaged app would not start. Build from `npm ci` in desktop/.
- The window asked the core for its status once at start. When that first ask timed out on a busy computer, the window stayed on its spinner for good. It now asks again until the core answers.
