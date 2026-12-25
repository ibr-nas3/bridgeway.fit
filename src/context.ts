import type { Context } from "hono";
import type { Account } from "./domain/accounts.ts";
import type { PageInfo } from "./views/layout.tsx";

export interface AppEnv {
  Bindings: {
    DB: D1Database; INDEXING: string; ALLOW_WRITES: string;
    /** "on" makes everyone sign in. Anything else is the public preview. */ ACCOUNTS?: string;
    /** Where app feedback is sent as well as saved. Both are needed. */ EMAIL?: SendEmail; FEEDBACK_TO?: string;
    /** Lets Bridgeway email people their links, through Resend. */ RESEND_EMAIL_TOKEN?: string;
    /** "on" lets a link be shown to pass on by hand. Only for a test with invented clients. */ HAND_LINKS?: string;
    /** The Cloudflare Access login that guards /owner, such as https://team.cloudflareaccess.com. Unset where nothing guards it. */ OWNER_LOGIN?: string;
  };
  Variables: { account: Account | null };
}
export type Ctx = Context<AppEnv>;

export const hasAccounts = (c: Ctx) => c.env.ACCOUNTS === "on";
/**
 * Without accounts, anyone can open every page, so saving then works only on this computer (or in tests, which
 * use the reserved .test ending). A setting that is missing or mistyped online leaves the site read-only.
 */
const canWrite = (c: Ctx) => c.env.ALLOW_WRITES === "true" && (hasAccounts(c) || /^(localhost|127\.0\.0\.1|\[::1\]|.+\.test)$/.test(new URL(c.req.url).hostname));

/**
 * The read-only preview holds example data only, so its clock stops when that data was seeded.
 * Otherwise every example client would drift into "late" within days.
 */
export async function currentTime(c: Ctx): Promise<Date> {
  if (canWrite(c)) return new Date();
  const seeded = await c.env.DB.prepare("SELECT MAX(created_at) AS at FROM client_plans WHERE is_example = 1").first<{ at: string | null }>();
  return seeded?.at ? new Date(seeded.at) : new Date();
}

export function pageInfo(c: Ctx): PageInfo {
  const url = new URL(c.req.url);
  return { origin: url.origin, path: url.pathname, indexing: c.env.INDEXING === "on", canWrite: canWrite(c), hasAccounts: hasAccounts(c), account: c.get("account") ?? null, links: { email: Boolean(c.env.RESEND_EMAIL_TOKEN), hand: c.env.HAND_LINKS === "on" } };
}
