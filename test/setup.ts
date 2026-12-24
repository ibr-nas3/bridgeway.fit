import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach } from "vitest";
import { seedStatements } from "../src/db/seed.ts";

const db = (env as unknown as { DB: D1Database }).DB;
await applyD1Migrations(db, (env as unknown as { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
// Every test starts from the seed. Running it each time also proves it is repeatable.
beforeEach(async () => { await db.batch(seedStatements(new Date()).map((sql) => db.prepare(sql))); });
