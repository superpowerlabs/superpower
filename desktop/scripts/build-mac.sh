#!/bin/sh
# The unsigned Mac app, built from Linux: Intel and Apple silicon, each as a .zip.
#   sh scripts/build-mac.sh <output folder> [<rcodesign program>]
# Not signed with an Apple account (that needs the $99 a year program), so a Mac warns on first open: right-click,
# Open. Apple-silicon Macs refuse apps whose signature is broken, and packaging breaks Electron's, so each app gets an
# "ad-hoc" signature (no account needed) when rcodesign is given (github.com/indygreg/apple-platform-rs).
# A .dmg needs a Mac's own tools: on a Mac, run electron-builder --mac dmg instead.
set -eu
out=$1
sign=${2:-}
here=$(cd "$(dirname "$0")/.." && pwd)
cd "$here"
npx electron-builder --mac dir --x64 --arm64 -c.directories.output="$out"
version=$(node -p 'require("./package.json").version')
for d in mac mac-arm64; do
  app="$out/$d/Superpower.app"
  [ -d "$app" ] || continue
  if [ -n "$sign" ]; then "$sign" sign "$app"; fi
  arch=x64; [ "$d" = mac-arm64 ] && arch=arm64
  zipfile="$out/Superpower-$version-mac-$arch.zip"
  rm -f "$zipfile"
  # A zip that keeps the app's internal links as links (a Mac app breaks without them) and its run permissions.
  python3 - "$out/$d" "$zipfile" <<'PY'
import os, stat, sys, zipfile
base, dest = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(dest, "w", zipfile.ZIP_DEFLATED) as z:
    for top, dirs, files in os.walk(os.path.join(base, "Superpower.app")):
        for name in sorted(dirs + files):
            full = os.path.join(top, name)
            rel = os.path.relpath(full, base)
            st = os.lstat(full)
            if stat.S_ISLNK(st.st_mode):
                info = zipfile.ZipInfo(rel); info.create_system = 3; info.external_attr = 0o120755 << 16
                z.writestr(info, os.readlink(full))
            elif stat.S_ISREG(st.st_mode):
                info = zipfile.ZipInfo.from_file(full, rel); info.create_system = 3; info.external_attr = (st.st_mode & 0xFFFF) << 16
                info.compress_type = zipfile.ZIP_DEFLATED
                with open(full, "rb") as f: z.writestr(info, f.read())
        dirs[:] = [x for x in dirs if not os.path.islink(os.path.join(top, x))]
PY
  echo "built $zipfile"
done
