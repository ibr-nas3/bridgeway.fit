#!/bin/sh
# Runs one command with the Cloudflare token from Infisical, e.g. scripts/remote.sh npx wrangler deploy
# The token is renamed for this command only and is never written down.
exec infisical run --env=prod --silent -- sh -c 'CLOUDFLARE_API_TOKEN="$CF_SUPERADMIN_TOKEN" exec "$@"' sh "$@"
