#!/bin/bash
# a stranger's path, run as a fresh Linux user: the page → the Linux download → check it → allow it to run → open
# it on a virtual screen → a picture of what opens. Uses only what the page says.
set -u
cd "$HOME"
say() { echo "[$(TZ=America/Los_Angeles date +%H:%M:%S) PST] $*"; }
say "1. open the page"
curl -sf https://superpower.io/ -o page.html || { say "FAIL the page did not load"; exit 1; }
LINK=$(grep -A4 'data-file="linux"' page.html | grep -o 'href="downloads/[^"]*"' | head -1 | sed 's/href="//; s/"$//')
SUM=$(grep -A4 'data-file="linux"' page.html | grep -o 'SHA-256 [0-9a-f]\{64\}' | cut -d' ' -f2)
say "   the page's Linux button: $LINK, checksum shown: $SUM"
say "2. download it"
mkdir -p Downloads && curl -sf -o "Downloads/$(basename "$LINK")" "https://superpower.io/$LINK" || { say "FAIL the download"; exit 1; }
F="Downloads/$(basename "$LINK")"
say "3. check it as the page says (sha256sum)"
GOT=$(sha256sum "$F" | cut -d' ' -f1); [ "$GOT" = "$SUM" ] && say "   checksum matches" || { say "FAIL checksum $GOT"; exit 1; }
say "4. allow it to run (chmod +x, as the page says) and open it"
chmod +x "$F"
xvfb-run -a -s "-screen 0 1440x900x24" bash -c "
  ( \"$HOME/$F\" > \"$HOME/app.log\" 2>&1 & echo \$! > \"$HOME/app.pid\" )
  sleep 25
  import -window root \"$HOME/screen-25s.png\"
  kill \$(cat \"$HOME/app.pid\") 2>/dev/null; sleep 2; pkill -u \$(id -u) -f '$(basename "$LINK")' 2>/dev/null; true
"
say "5. what happened"
head -c 1500 app.log | sed 's/^/   app: /' | head -20
ls -la screen-25s.png 2>/dev/null
