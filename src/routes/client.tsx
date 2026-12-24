import { Hono } from "hono";
import { pageInfo, type AppEnv } from "../context.ts";
import { addCheckIn, getRehabDetail } from "../db/rehab.ts";
import { validateCheckIn } from "../domain/validation.ts";
import { CheckInPage, ClientPage } from "../views/rehab.tsx";
import { readForm } from "./pt.tsx";

export const clientRoutes = new Hono<AppEnv>();

clientRoutes.get("/:id", async (c) => {
  const detail = await getRehabDetail(c.env.DB, c.req.param("id"));
  if (!detail) return c.notFound();
  return c.html(<ClientPage page={pageInfo(c)} detail={detail} now={new Date()} saved={c.req.query("saved") === "1"} />);
});

// Check-ins are accepted whatever the PT's cap says, so a flare-up is never turned away.
clientRoutes.on(["GET", "POST"], "/:id/check-in/:method", async (c) => {
  const detail = await getRehabDetail(c.env.DB, c.req.param("id"));
  const method = detail?.plan.methods.find((m) => m === c.req.param("method"));
  if (!detail || !method || detail.plan.archivedAt) return c.notFound();
  const { plan } = detail;
  if (c.req.method === "GET") return c.html(<CheckInPage page={pageInfo(c)} plan={plan} method={method} state={{ values: {}, errors: {} }} />);
  const values = await readForm(c);
  const result = validateCheckIn(method, values);
  if (!result.ok) return c.html(<CheckInPage page={pageInfo(c)} plan={plan} method={method} state={{ values, errors: result.errors }} />, 422);
  await addCheckIn(c.env.DB, plan.id, method, result.value, new Date());
  return c.redirect(`/client/${plan.id}?saved=1`, 303);
});
