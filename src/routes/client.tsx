import { Hono } from "hono";
import { currentTime, pageInfo, type AppEnv } from "../context.ts";
import { addCheckIn, getRehabDetail } from "../db/rehab.ts";
import { validateCheckIn } from "../domain/validation.ts";
import { CheckInPage, ClientPage, ClosedPage, ExampleSentPage } from "../views/client.tsx";
import { readForm } from "./pt.tsx";

export const clientRoutes = new Hono<AppEnv>();

clientRoutes.get("/:id", async (c) => {
  const detail = await getRehabDetail(c.env.DB, c.req.param("id"));
  if (!detail) return c.notFound();
  const page = pageInfo(c);
  return c.html(<ClientPage page={page} detail={detail} now={await currentTime(c)} mode="client" sent={page.canWrite && c.req.query("sent") === "1"} />);
});

// Check-ins are accepted whatever the PT's cap says, so a flare-up is never turned away.
clientRoutes.on(["GET", "POST"], "/:id/check-in/:method", async (c) => {
  const detail = await getRehabDetail(c.env.DB, c.req.param("id"));
  const method = detail?.plan.methods.find((m) => m === c.req.param("method"));
  if (!detail || !method) return c.notFound();
  const { plan } = detail;
  const page = pageInfo(c);
  if (c.req.method === "GET" && !plan.archivedAt) return c.html(<CheckInPage page={page} plan={plan} method={method} state={{ values: {}, errors: {} }} />);
  const values = c.req.method === "GET" ? {} : await readForm(c);
  if (plan.archivedAt) return c.html(<ClosedPage page={page} plan={plan} note={typeof values.note === "string" ? values.note : ""} />, 409);
  // The public preview takes taps only and stores nothing. See docs/adr/0001.
  if (!page.canWrite) delete values.note;
  const result = validateCheckIn(method, values);
  if (!result.ok) return c.html(<CheckInPage page={page} plan={plan} method={method} state={{ values, errors: result.errors }} />, 422);
  if (!page.canWrite) return c.html(<ExampleSentPage page={page} plan={plan} method={method} answers={result.value.answers} />);
  await addCheckIn(c.env.DB, plan, method, result.value, new Date());
  return c.redirect(`/client/${plan.id}?sent=1`, 303);
});
