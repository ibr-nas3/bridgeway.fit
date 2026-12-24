// Usage: node scripts/seed.ts --local | --remote
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { seedStatements } from "../src/db/seed.ts";

const target = process.argv[2];
if (target !== "--local" && target !== "--remote") {
  console.error("Say where to seed: --local or --remote");
  process.exit(1);
}
mkdirSync(".wrangler", { recursive: true });
const file = ".wrangler/seed.sql";
writeFileSync(file, `${seedStatements(new Date()).join(";\n")};\n`);
const run = spawnSync("npx", ["wrangler", "d1", "execute", "DB", target, "--yes", "--file", file], { stdio: "inherit" });
process.exit(run.status ?? 1);
