import { Hono } from "hono";
import { currentTime, hasAccounts, pageInfo, type AppEnv, type Ctx } from "../context.ts";
import { getConsent } from "../db/accounts.ts";
import { addCheckIn, getRehabDetail, listOwnPlans } from "../db/rehab.ts";
import { validateCheckIn } from "../domain/validation.ts";
import { CheckInPage, ClientPage, ClosedPage, ExampleSentPage } from "../views/client.tsx";
import { ClientStartPage } from "../views/access.tsx";
import { signedIn } from "./account.tsx";
import { readForm } from "./pt.tsx";

export const clientRoutes = new Hono<AppEnv>();

/** With accounts on, only the client's own plans exist. */
const load = (c: Ctx, id: string) => getRehabDetail(c.env.DB, id, hasAccounts(c) ? { clientAccountId: signedIn(c).id } : "preview");
/** Agreeing to older wording isn't enough to send something new. */
async function hasAgreed(c: Ctx): Promise<boolean> {
  if (!hasAccounts(c)) return true;
  const consent = await getConsent(c.env.DB, signedIn(c).id);
  return consent.givenAt !== null && !consent.isOutdated;
}

clientRoutes.get("/", async (c) => {
  if (!hasAccounts(c)) return c.notFound();
  const plans = await listOwnPlans(c.env.DB, signedIn(c).id);
  return plans.length === 1 ? c.redirect(`/client/${plans[0]!.id}`, 303) : c.html(<ClientStartPage page={pageInfo(c)} plans={plans} />);
});

clientRoutes.get("/:id", async (c) => {
  const detail = await load(c, c.req.param("id"));
  if (!detail) return c.notFound();
  const page = pageInfo(c);
  return c.html(<ClientPage page={page} detail={detail} now={await currentTime(c)} mode={(await hasAgreed(c)) ? "client" : "read"} sent={page.canWrite && c.req.query("sent") === "1"} />);
});

const NOT_SENT = {
  limit: "You've sent a lot of check-ins today, so this one wasn't sent. Please contact your PT directly.",
  withdrawn: "This wasn't sent, because you no longer agree to share check-ins. Please contact your PT directly.",
};

// Check-ins are accepted whatever the PT's cap says. Only a day's limit far above real use turns one away, and says so.
clientRoutes.on(["GET", "POST"], "/:id/check-in/:method", async (c) => {
  const detail = await load(c, c.req.param("id"));
  const method = detail?.plan.methods.find((m) => m === c.req.param("method"));
  if (!detail || !method) return c.notFound();
  const { plan } = detail;
  const page = pageInfo(c);
  if (!plan.archivedAt && !(await hasAgreed(c))) return c.redirect("/consent", 303);
  if (c.req.method !== "POST" && !plan.archivedAt) return c.html(<CheckInPage page={page} plan={plan} method={method} state={{ values: {}, errors: {} }} />);
  const values = c.req.method !== "POST" ? {} : await readForm(c);
  if (plan.archivedAt) return c.html(<ClosedPage page={page} plan={plan} note={typeof values.note === "string" ? values.note : ""} />, 409);
  // The public preview takes taps only and stores nothing. See docs/adr/0001.
  if (!page.canWrite) delete values.note;
  const result = validateCheckIn(method, values);
  if (!result.ok) return c.html(<CheckInPage page={page} plan={plan} method={method} state={{ values, errors: result.errors }} />, 422);
  if (!page.canWrite) return c.html(<ExampleSentPage page={page} plan={plan} method={method} answers={result.value.answers} />);
  const outcome = await addCheckIn(c.env.DB, plan, method, result.value, new Date(), hasAccounts(c));
  if (outcome === "stored" || outcome === "repeat") return c.redirect(`/client/${plan.id}?sent=1`, 303);
  // Closed between loading the page and saving.
  if (outcome === "archived") return c.html(<ClosedPage page={page} plan={plan} note={result.value.note} />, 409);
  return c.html(<CheckInPage page={page} plan={plan} method={method} state={{ values, errors: {} }} notSent={NOT_SENT[outcome]} />, outcome === "limit" ? 429 : 409);
});
