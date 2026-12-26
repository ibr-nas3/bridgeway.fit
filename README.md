# bridgeway.fit

One Cloudflare Worker (Hono, server-rendered JSX) with a D1 database. Terms are in `GLOSSARY.md`, decisions in `docs/adr/`.

## Run locally

```sh
npm install
npm run db:migrate   # local D1
npm run db:seed      # example data; safe to run again
npm run dev          # http://localhost:8787, with writes switched on
```

`npm run typecheck` and `npm test` check it. Run `npm run types` first on a fresh copy.

## Try it with accounts

A practice copy where people sign in, with its own database, so it never touches the example data above.

```sh
npm run dev:test:setup   # makes the database and prints your private link
npm run dev:test         # http://localhost:8788
```

Open the link, add a PT, then open the PT's link in a private window. The PT invites a client in the same way. `docs/pt-test.md` has the script for a watched sitting. Run the setup again for a new owner link.

`ACCOUNTS` must be exactly `"on"`. Anything else is the public preview, which refuses to save anywhere except on this computer. App feedback is always saved. It is also emailed if there is a send-email binding called `EMAIL` and a `FEEDBACK_TO` address. Set that address as a secret, not in this file.

- `RESEND_EMAIL_TOKEN` (a secret) lets Bridgeway email people their links. Set it only once the domain is verified in Resend.
- `HAND_LINKS` set to `"on"` shows links to pass on by hand. It is for invented clients only.
- `OWNER_LOGIN` is the Cloudflare Access login page that guards `/owner` and `/on` on the test copy. Without it, the browser stops at the Sign in button. If the Zero Trust team is renamed, change it here too.
- A daily timer deletes what is past its time. The limits are in `src/domain/retention.ts`.
- Daily limits on emails and app feedback are `LIMITS` in `src/db/service.ts`. The one on check-ins is `CHECK_INS_A_DAY` in `src/domain/review.ts`.

## Change details and prices

Business details, the example PT and platform tiers are in `src/config.ts`. Run the seed again after changing the example PT. Seeding resets only the example PT's rows.

## Change the colours

Colours live in `public/theme.css` (now `docs/design/palettes/5-morning.css`). `public/refine.css` loads last and overrides them, so change its first block too. Copy another set over it, such as `cp docs/design/palettes/2-coast.css public/theme.css`. Open `docs/design/colour-options.html` to compare them. The home page scene (`public/art/bridge.svg`), icon, share image and browser bar colour (`src/views/layout.tsx`) are set separately.

## Deploy

`scripts/remote.sh` takes the API token from Infisical (project "bridgeway fit", `prod`) for one command at a time.

```sh
scripts/remote.sh npx wrangler d1 migrations apply DB --remote
scripts/remote.sh npm run db:seed:remote
scripts/remote.sh npx wrangler deploy
```

The test copy at `test.bridgeway.fit` has its own Worker and EU database, set in `wrangler.test.jsonc`. Name that file every time, or the command acts on the live site. Invented clients only.

```sh
scripts/remote.sh npx wrangler d1 migrations apply DB --remote -c wrangler.test.jsonc   # first, so the new code finds its tables
scripts/remote.sh npx wrangler deploy -c wrangler.test.jsonc
scripts/remote.sh node scripts/owner-link.ts --test   # prints a new private owner link
```

The live site is read-only and set to noindex. `ALLOW_WRITES` and `INDEXING` in `wrangler.jsonc` control this; the static files' noindex line is in `public/_headers`.

## Versions

`CHANGELOG.md` says what each version changed. For a new one: change `version` in `package.json` (`npm version minor --no-git-tag-version`), add it to the changelog, commit, deploy the test copy, then tag it with `git tag -a v0.2.0 -m "Version 0.2.0"` and push the tag.

## Branches

- `main`: integration branch. Feature branches start here and merge back by pull request.
- `production`: released code. Updated by pull request from `main`.
- `feature/<short-name>`: one piece of work, deleted after merging.
