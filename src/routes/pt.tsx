import { Hono } from "hono";
import { pageInfo, type AppEnv, type Ctx } from "../context.ts";
import { createPlan, getEntitlement, listPlans, listPts, setPlanArchived, updatePlan } from "../db/plans.ts";
import { archiveRehabPlan, createRehabPlan, getRehabDetail, listActivity, listRehabPlans, saveAnnotation, saveExercise, updateRehabPlan, type RehabDetail } from "../db/rehab.ts";
import { canEditPlan, canStartPlan, caseloadStatus, isActive } from "../domain/caseload.ts";
import { ukDay, weekOf } from "../domain/dates.ts";
import { penceToInput } from "../domain/money.ts";
import type { Pt } from "../domain/types.ts";
import { validateAnnotation, validateExercise, validatePlan, validateRehabPlan, type Form } from "../domain/validation.ts";
import type { FormState } from "../views/forms.tsx";
import { PlanBuilderPage, PlanFormPage } from "../views/plans.tsx";
import { CaseloadPage, EditEntryPage, RehabFormPage, RehabListPage, RehabPage } from "../views/rehab.tsx";
import { MessagePage } from "../views/site.tsx";

export const ptRoutes = new Hono<AppEnv>();
export const readForm = async (c: Ctx) => (await c.req.parseBody({ all: true })) as Form;

/** PLACEHOLDER for sign-in: the workspace always opens as the example PT. */
async function currentPt(c: Ctx): Promise<Pt> {
  const pt = (await listPts(c.env.DB)).find((p) => p.isExample);
  if (!pt) throw new Error("No example PT. Run the seed script.");
  return pt;
}
async function caseload(c: Ctx, pt: Pt, now: Date) {
  const [activity, entitlement] = await Promise.all([listActivity(c.env.DB, pt.id), getEntitlement(c.env.DB, pt.id)]);
  if (!entitlement) throw new Error(`No entitlement for ${pt.id}`);
  return { activity, entitlement, status: caseloadStatus(activity, entitlement, now) };
}
async function rehabRows(c: Ctx, pt: Pt, now: Date) {
  const load = await caseload(c, pt, now);
  const active = new Set(load.activity.filter((a) => isActive(a, now)).map((a) => a.id));
  return { ...load, rows: (await listRehabPlans(c.env.DB, pt.id)).map((plan) => ({ plan, active: active.has(plan.id) })) };
}

ptRoutes.get("/", async (c) => {
  const pt = await currentPt(c);
  const { entitlement, status, rows } = await rehabRows(c, pt, new Date());
  return c.html(<CaseloadPage page={pageInfo(c)} pt={pt} entitlement={entitlement} status={status} rows={rows} />);
});

// Client plans
ptRoutes.get("/plans", async (c) => c.html(<PlanBuilderPage page={pageInfo(c)} plans={await listPlans(c.env.DB, (await currentPt(c)).id)} />));
ptRoutes.get("/plans/new", (c) => c.html(<PlanFormPage page={pageInfo(c)} planId={null} state={{ values: { cadence: "monthly", minutes: "60", minQuantity: "1", maxQuantity: "10" }, errors: {} }} />));
ptRoutes.post("/plans/new", async (c) => {
  const pt = await currentPt(c);
  const values = await readForm(c);
  const result = validatePlan(values);
  if (!result.ok) return c.html(<PlanFormPage page={pageInfo(c)} planId={null} state={{ values, errors: result.errors }} />, 422);
  await createPlan(c.env.DB, pt.id, result.value, new Date());
  return c.redirect("/pt/plans", 303);
});
ptRoutes.on(["GET", "POST"], "/plans/:id/edit", async (c) => {
  const pt = await currentPt(c);
  const plan = (await listPlans(c.env.DB, pt.id)).find((p) => p.id === c.req.param("id") && !p.archivedAt);
  if (!plan) return c.notFound();
  if (c.req.method === "POST") {
    const values = await readForm(c);
    const result = validatePlan(values);
    if (!result.ok) return c.html(<PlanFormPage page={pageInfo(c)} planId={plan.id} state={{ values, errors: result.errors }} />, 422);
    await updatePlan(c.env.DB, pt.id, plan.id, result.value, new Date());
    return c.redirect("/pt/plans", 303);
  }
  const values: Form = {
    name: plan.name, suits: plan.suits, cadence: plan.cadence, sessions: String(plan.sessionsPerUnit), minutes: String(plan.sessionMinutes),
    price: penceToInput(plan.pricePence), joiningFee: plan.joiningFeePence ? penceToInput(plan.joiningFeePence) : "",
    minQuantity: String(plan.minQuantity), maxQuantity: String(plan.maxQuantity),
  };
  return c.html(<PlanFormPage page={pageInfo(c)} planId={plan.id} state={{ values, errors: {} }} />);
});
ptRoutes.post("/plans/:id/:action{archive|restore}", async (c) => {
  const pt = await currentPt(c);
  await setPlanArchived(c.env.DB, pt.id, c.req.param("id"), c.req.param("action") === "archive" ? new Date().toISOString() : null);
  return c.redirect("/pt/plans", 303);
});

// Rehab plans
ptRoutes.get("/rehab", async (c) => {
  const { rows, status } = await rehabRows(c, await currentPt(c), new Date());
  return c.html(<RehabListPage page={pageInfo(c)} rows={rows} status={status} canStart={canStartPlan(status)} />);
});
ptRoutes.on(["GET", "POST"], "/rehab/new", async (c) => {
  const pt = await currentPt(c);
  const now = new Date();
  if (!canStartPlan((await caseload(c, pt, now)).status)) return overCap(c);
  if (c.req.method === "POST") {
    const values = await readForm(c);
    const result = validateRehabPlan(values);
    if (!result.ok) return c.html(<RehabFormPage page={pageInfo(c)} planId={null} state={{ values, errors: result.errors }} />, 422);
    return c.redirect(`/pt/rehab/${await createRehabPlan(c.env.DB, pt.id, result.value, now)}`, 303);
  }
  return c.html(<RehabFormPage page={pageInfo(c)} planId={null} state={{ values: { startDate: ukDay(now), sessionsPerWeek: "2", painCap: "4", checkInEveryDays: "7", methods: ["pulse", "symptoms", "flare_up"] }, errors: {} }} />);
});

const overCap = (c: Ctx) => c.html(
  <MessagePage page={pageInfo(c)} title="Active plan cap reached"><p>Nothing was saved. Archive a plan or raise your cap to start or resume others.</p><p><a href="/pt">See your caseload</a></p></MessagePage>, 409);
const readOnly = (c: Ctx) => c.html(
  <MessagePage page={pageInfo(c)} title="This rehab plan is archived"><p>Nothing was saved. Archived plans are read-only.</p><p><a href="/pt/rehab">All rehab plans</a></p></MessagePage>, 409);

async function openPlan(c: Ctx, id: string, now: Date) {
  const pt = await currentPt(c);
  const [detail, load] = await Promise.all([getRehabDetail(c.env.DB, id), caseload(c, pt, now)]);
  const activity = load.activity.find((a) => a.id === id);
  if (!detail || !activity) return null;
  return { detail, status: load.status, edit: canEditPlan(activity, load.status, now) };
}
const blankAnnotation = (detail: RehabDetail, now: Date): FormState => ({ values: { week: String(weekOf(detail.plan.startDate, now)), kind: "general" }, errors: {} });
const blankExercise: FormState = { values: {}, errors: {} };

ptRoutes.get("/rehab/:id", async (c) => {
  const now = new Date();
  const open = await openPlan(c, c.req.param("id"), now);
  if (!open) return c.notFound();
  return c.html(<RehabPage page={pageInfo(c)} {...open} now={now} annotation={blankAnnotation(open.detail, now)} exercise={blankExercise} />);
});
ptRoutes.post("/rehab/:id/archive", async (c) => {
  const now = new Date();
  const open = await openPlan(c, c.req.param("id"), now);
  if (!open) return c.notFound();
  if (open.edit === "archived") return readOnly(c);
  // Archiving is always allowed, including over the cap, because it is how a PT makes room.
  if ((await readForm(c)).confirm !== "yes") {
    return c.html(<MessagePage page={pageInfo(c)} title="Confirm the archive"><p>Tick the box to confirm. Nothing was changed.</p><p><a href={`/pt/rehab/${open.detail.plan.id}#archive`}>Back to the plan</a></p></MessagePage>, 422);
  }
  await archiveRehabPlan(c.env.DB, open.detail.plan.id, now);
  return c.redirect(`/pt/rehab/${open.detail.plan.id}`, 303);
});

ptRoutes.on(["GET", "POST"], "/rehab/:id/edit", async (c) => {
  const open = await openPlan(c, c.req.param("id"), new Date());
  if (!open) return c.notFound();
  if (open.edit !== "ok") return open.edit === "archived" ? readOnly(c) : overCap(c);
  const { plan } = open.detail;
  if (c.req.method === "POST") {
    const values = await readForm(c);
    const result = validateRehabPlan(values);
    if (!result.ok) return c.html(<RehabFormPage page={pageInfo(c)} planId={plan.id} state={{ values, errors: result.errors }} />, 422);
    await updateRehabPlan(c.env.DB, plan.id, result.value);
    return c.redirect(`/pt/rehab/${plan.id}`, 303);
  }
  const values: Form = {
    clientLabel: plan.clientLabel, title: plan.title, goal: plan.goal, startDate: plan.startDate, sessionsPerWeek: String(plan.sessionsPerWeek),
    painCap: String(plan.painCap), checkInEveryDays: String(plan.checkInEveryDays), methods: plan.methods,
  };
  return c.html(<RehabFormPage page={pageInfo(c)} planId={plan.id} state={{ values, errors: {} }} />);
});

/** Adds (no entry id) or edits an annotation or exercise. */
ptRoutes.on(["GET", "POST"], ["/rehab/:id/:what{annotations|exercises}", "/rehab/:id/:what{annotations|exercises}/:entry"], async (c) => {
  const now = new Date();
  const open = await openPlan(c, c.req.param("id")!, now);
  if (!open) return c.notFound();
  if (open.edit !== "ok") return open.edit === "archived" ? readOnly(c) : overCap(c);
  const { detail } = open;
  const kind = c.req.param("what") === "annotations" ? "annotation" : "exercise";
  const entryId = c.req.param("entry") ?? null;
  const annotation = detail.annotations.find((a) => a.id === entryId);
  const exercise = detail.exercises.find((x) => x.id === entryId);
  if (entryId && !(kind === "annotation" ? annotation : exercise)) return c.notFound();
  const back = `/pt/rehab/${detail.plan.id}`;

  if (c.req.method === "GET") {
    if (!entryId) return c.redirect(back);
    const values: Form = annotation
      ? { week: String(annotation.week), kind: annotation.kind, exerciseId: annotation.exerciseId ?? "", body: annotation.body }
      : { name: exercise!.name, sets: String(exercise!.sets), reps: exercise!.reps, tempo: exercise!.tempo };
    return c.html(<EditEntryPage page={pageInfo(c)} plan={detail.plan} exercises={detail.exercises} state={{ values, errors: {} }} action={c.req.path} kind={kind} />);
  }

  const values = await readForm(c);
  let state: FormState;
  if (kind === "annotation") {
    const result = validateAnnotation(values, detail.exercises.map((x) => x.id));
    if (result.ok) { await saveAnnotation(c.env.DB, detail.plan.id, entryId, result.value, now); return c.redirect(back, 303); }
    state = { values, errors: result.errors };
  } else {
    const result = validateExercise(values);
    if (result.ok) { await saveExercise(c.env.DB, detail.plan.id, entryId, result.value); return c.redirect(back, 303); }
    state = { values, errors: result.errors };
  }
  if (entryId) return c.html(<EditEntryPage page={pageInfo(c)} plan={detail.plan} exercises={detail.exercises} state={state} action={c.req.path} kind={kind} />, 422);
  return c.html(
    <RehabPage page={{ ...pageInfo(c), path: back }} {...open} now={now}
      annotation={kind === "annotation" ? state : blankAnnotation(detail, now)} exercise={kind === "exercise" ? state : blankExercise} />, 422);
});
