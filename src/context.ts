import type { Context } from "hono";
import type { PageInfo } from "./views/layout.tsx";

export interface AppEnv { Bindings: { DB: D1Database; INDEXING: string; ALLOW_WRITES: string } }
export type Ctx = Context<AppEnv>;

export function pageInfo(c: Ctx): PageInfo {
  const url = new URL(c.req.url);
  return { origin: url.origin, path: url.pathname, indexing: c.env.INDEXING === "on", canWrite: c.env.ALLOW_WRITES === "true" };
}
