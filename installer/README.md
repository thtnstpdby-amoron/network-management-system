# NMS installer

## How a fresh install actually works

1. Someone runs the one-line bootstrap command (see below) on a fresh
   Ubuntu/Debian VPS, as root.
2. `bootstrap.sh` downloads the latest release tarball from this repo's
   GitHub Releases (needs a token -- see "Private repo" below), extracts it,
   and hands off to `installer/install.sh`, which shipped inside that
   tarball.
3. `install.sh` does everything that genuinely needs root: installs
   Node/PostgreSQL/Caddy, creates a dedicated `nms` system user, sets up the
   database, generates every secret the app needs (`.env.production` is
   never hand-edited), writes the systemd unit and Caddy config, and starts
   the service.
4. It prints a URL: `https://yourdomain.com/setup`. That's where the actual
   first-run configuration happens -- as a browser form, not a terminal
   prompt, since most people running this aren't going to be comfortable
   finishing setup in a shell. The only thing left to do there is create the
   one admin (`SA(HAL)`) account. Everything else was already handled by
   step 3.

## What's in this folder

- `install.sh` -- the real installer, versioned with each release
- `systemd/nms.service` -- template, placeholders filled in at install time
- `proxy/Caddyfile.template` -- same
- `bin/nms` -- the CLI, copied to `/usr/local/bin/nms` during install

`bootstrap.sh` itself lives at the repo root, not in here -- it's
deliberately NOT versioned, since it needs to stay stable and fetchable from
a fixed URL even as the real installer changes underneath it.

## The one-line install command

```
curl -fsSL https://raw.githubusercontent.com/<owner>/<repo>/main/bootstrap.sh | sudo bash
```

## Private repo

If the repo is private (recommended until you have real paying customers --
see the licensing discussion), the bootstrap script will prompt for a GitHub
token. Use a fine-grained personal access token scoped to just this repo,
read-only on Contents, with an expiry -- one per customer, so revoking one
doesn't affect anyone else's install.

## client/ vs dist/ -- why client/ never gets shipped

The app only ever serves `dist/` in production (see `src/server/server.js`)
-- `client/` is Vite's source, `dist/` is what Vite builds it into. The
release workflow (`.github/workflows/release.yml`) runs `npm run build` and
packages `src/` + `dist/` + `installer/` + `package.json` -- it never
touches raw `client/`. So `client/` stays in git (it's the actual source,
you need it to keep developing), but nobody downloading a release -- on
first install or on every `nms update` after that -- ever receives it.
