# site

Superpower's landing page: what it is, three steps, what it costs, the downloads (Mac Apple silicon and Intel,
Linux; Windows "coming soon"), run-from-source for developers, and a short FAQ. Plain HTML and CSS, light and dark,
390 px to desktop. No packages.

- `index.template.html`, `style.css`: the page.
- `build.mjs`: writes `dist/` (gitignored). Each download's name, size and SHA-256 checksum is read from the real files
  in the downloads folder (`SUPERPOWER_DOWNLOADS`, default `~/superpower-downloads`), and `SHA256SUMS.txt` is
  written beside them. The newest version of each kind is offered. `SUPERPOWER_GITHUB_URL` turns on the GitHub link once
  the repository is public. The app's own icon (desktop/assets/icon.png) and this repository's README.md are copied in.
- `serve.mjs`: serves `dist/` and the downloads on 127.0.0.1:4620 only; downloads can be resumed.
- `deploy/`: the two user services on a test machine: `superpower-site` (build, then serve) and `superpower-site-tunnel` (the
  Cloudflare named tunnel `superpower-site` that publishes https://superpower.io and https://www.superpower.io (and still the first address,
  superpower.magic.af); its key and config are in
  `~/.superpower-old/secrets/superpower-site/`, never in this repository).

To publish a new build: copy the new files from desktop's build into the downloads folder, then
`systemctl --user restart superpower-site`.
