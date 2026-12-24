import type { Context } from "hono";
import type { PageInfo } from "./views/layout.tsx";

export interface AppEnv { Bindings: { DB: D1Database; INDEXING: string; ALLOW_WRITES: string } }
export type Ctx = Context<AppEnv>;

/**
 * The read-only preview holds example data only, so its clock stops when that data was seeded.
 * Otherwise every example client would drift into "late" within days.
 */
export async function currentTime(c: Ctx): Promise<Date> {
  if (c.env.ALLOW_WRITES === "true") return new Date();
  const seeded = await c.env.DB.prepare("SELECT MAX(created_at) AS at FROM client_plans WHERE is_example = 1").first<{ at: string | null }>();
  return seeded?.at ? new Date(seeded.at) : new Date();
}

export function pageInfo(c: Ctx): PageInfo {
  const url = new URL(c.req.url);
  return { origin: url.origin, path: url.pathname, indexing: c.env.INDEXING === "on", canWrite: c.env.ALLOW_WRITES === "true" };
}
