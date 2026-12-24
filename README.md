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

## Change details and prices

Business details, the example PT and platform tiers are in `src/config.ts`. Run the seed again after changing the example PT. Seeding resets only the example PT's rows.

## Deploy

The API token stays in Infisical. Wrangler reads it as `CLOUDFLARE_API_TOKEN`.

```sh
infisical run --env=<env> -- npx wrangler d1 migrations apply DB --remote
infisical run --env=<env> -- npm run db:seed:remote
infisical run --env=<env> -- npx wrangler deploy
```

The deployed site is read-only and set to noindex. `ALLOW_WRITES` and `INDEXING` in `wrangler.jsonc` control this; the static files' noindex line is in `public/_headers`.

## Branches

- `main`: integration branch. Feature branches start here and merge back by pull request.
- `production`: released code. Updated by pull request from `main`.
- `feature/<short-name>`: one piece of work, deleted after merging.
