// Prints a private link that signs in as the owner. Usage: node scripts/owner-link.ts --local (or --test, for test.bridgeway.fit)
// It works once, within 7 days. Running it again makes a new link and stops an unused older one.
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { hashToken, INVITE_DAYS, newToken } from "../src/domain/accounts.ts";

const PLACES = {
  "--local": { address: "http://localhost:8788", where: ["--local", "--persist-to", ".wrangler/accounts"] },
  "--test": { address: "https://test.bridgeway.fit", where: ["--remote", "-c", "wrangler.test.jsonc"] },
};
const place = PLACES[process.argv[2] as keyof typeof PLACES];
if (!place) {
  console.error("Say which copy the link is for: --local or --test.");
  process.exit(1);
}
const now = new Date();
const token = newToken();
const file = ".wrangler/owner-link.sql";
mkdirSync(".wrangler", { recursive: true });
// Holds only the hash, so the file is no use to anyone who reads it.
writeFileSync(file, [
  `INSERT INTO accounts (id, role, name, created_at) SELECT 'owner', 'owner', 'Owner', '${now.toISOString()}' WHERE NOT EXISTS (SELECT 1 FROM accounts WHERE id = 'owner')`,
  "DELETE FROM invites WHERE account_id = 'owner' AND used_at IS NULL",
  `INSERT INTO invites (token_hash, account_id, created_at, expires_at) VALUES ('${await hashToken(token)}', 'owner', '${now.toISOString()}', '${new Date(now.getTime() + INVITE_DAYS * 86_400_000).toISOString()}')`,
].join(";\n") + ";\n");
const run = spawnSync("npx", ["wrangler", "d1", "execute", "DB", ...place.where, "--yes", "--file", file], { stdio: ["ignore", "ignore", "inherit"] });
if (run.status !== 0) process.exit(run.status ?? 1);
console.log(`\nYour private link:\n${place.address}/join/${token}\n`);
