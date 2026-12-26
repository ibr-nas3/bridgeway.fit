import { Hono } from "hono";
import { currentTime, hasAccounts, pageInfo, type AppEnv, type Ctx } from "../context.ts";
import { addClientAccount, endAllSessions, linkClient, listClientAccess, setEmail } from "../db/accounts.ts";
import { createPlan, getEntitlement, listPlans, listPts, setPlanArchived, updatePlan } from "../db/plans.ts";
import { addExercise, addNote, archiveRehabPlan, changeExercise, createRehabPlan, editNote, getRehabDetail, listActivity, listClients, listFilesToDelete, listLeavers, markLookedAt, recordCopy, removeNote, updateRehabPlan, type RehabDetail, type Reply } from "../db/rehab.ts";
import { canEditPlan, canStartPlan, caseloadStatus, isActive } from "../domain/caseload.ts";
import { ukDay } from "../domain/dates.ts";
import { currentWeek, openCheckIns } from "../domain/review.ts";
import { penceToInput } from "../domain/money.ts";
import type { Exercise, Pt, RehabPlan } from "../domain/types.ts";
import { validateAnnotation, validateEmail, validateExercise, validatePlan, validateRehabPlan, type Form } from "../domain/validation.ts";
import type { FormState } from "../views/forms.tsx";
import { PlanBuilderPage, PlanFormPage } from "../views/plans.tsx";
import { clientRows, isWaiting } from "../views/clients.tsx";
import { ExercisePage, NotePage, RehabFormPage, RehabListPage, RehabPage, TodayPage } from "../views/workspace.tsx";
import { ClientPage } from "../views/client.tsx";
import { CheckInsCopy, copyName, PlanCopy } from "../views/copy.tsx";
import { canEmailLinks, canHandLinks } from "../email.ts";
import { MessagePage } from "../views/site.tsx";
import { giveLink, signedIn, watch } from "./account.tsx";

export const ptRoutes = new Hono<AppEnv>();
export const readForm = async (c: Ctx) => (await c.req.parseBody({ all: true })) as Form;

/** The signed-in PT. On the public preview, where nobody signs in, it is always the example PT. */
async function currentPt(c: Ctx): Promise<Pt> {
  if (hasAccounts(c)) {
    const { role, ptId } = signedIn(c);
    const own = role === "pt" && (await listPts(c.env.DB)).find((p) => p.id === ptId);
    if (!own) throw new Error("Signed in without a PT");
    return own;
  }
  const pt = (await listPts(c.env.DB)).find((p) => p.isExample);
  if (!pt) throw new Error("No example PT. Run the seed script.");
  return pt;
}
async function caseload(c: Ctx, pt: Pt, now: Date) {
  const [activity, entitlement] = await Promise.all([listActivity(c.env.DB, pt.id, now), getEntitlement(c.env.DB, pt.id)]);
  if (!entitlement) throw new Error(`No entitlement for ${pt.id}`);
  return { activity, entitlement, status: caseloadStatus(activity, entitlement, now) };
}
async function rehabRows(c: Ctx, pt: Pt, now: Date) {
  const load = await caseload(c, pt, now);
  const active = new Set(load.activity.filter((a) => isActive(a, now)).map((a) => a.id));
  return { ...load, rows: clientRows(await listClients(c.env.DB, pt.id, now), now).map((row) => ({ ...row, active: active.has(row.plan.id) })) };
}

ptRoutes.get("/", async (c) => {
  const pt = await currentPt(c);
  const now = await currentTime(c);
  const { entitlement, status, rows } = await rehabRows(c, pt, now);
  return c.html(<TodayPage page={pageInfo(c)} pt={pt} entitlement={entitlement} status={status} rows={rows} leavers={hasAccounts(c) ? await listLeavers(c.env.DB, pt.id) : []} toDelete={hasAccounts(c) ? await listFilesToDelete(c.env.DB, pt.id, now) : []} now={now} />);
});

// Client plans
ptRoutes.get("/plans", async (c) => c.html(<PlanBuilderPage page={pageInfo(c)} plans={await listPlans(c.env.DB, (await currentPt(c)).id)} saved={c.req.query("saved")} />));
ptRoutes.get("/plans/new", (c) => c.html(<PlanFormPage page={pageInfo(c)} planId={null} state={{ values: { cadence: "monthly", minutes: "60", minQuantity: "1", maxQuantity: "10" }, errors: {} }} />));
ptRoutes.post("/plans/new", async (c) => {
  const pt = await currentPt(c);
  const values = await readForm(c);
  const result = validatePlan(values);
  if (!result.ok) return c.html(<PlanFormPage page={pageInfo(c)} planId={null} state={{ values, errors: result.errors }} />, 422);
  await createPlan(c.env.DB, pt.id, result.value, new Date());
  return c.redirect("/pt/plans?saved=created", 303);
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
    return c.redirect("/pt/plans?saved=edited", 303);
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
  const archive = c.req.param("action") === "archive";
  if (!(await listPlans(c.env.DB, pt.id)).some((p) => p.id === c.req.param("id"))) return c.notFound();
  await setPlanArchived(c.env.DB, pt.id, c.req.param("id"), archive ? new Date().toISOString() : null);
  return c.redirect(`/pt/plans?saved=${archive ? "archived" : "restored"}`, 303);
});

// Rehab plans
ptRoutes.get("/rehab", async (c) => {
  const now = await currentTime(c);
  const { rows, status } = await rehabRows(c, await currentPt(c), now);
  const search = (c.req.query("q") ?? "").trim().slice(0, 80);
  const isArchive = c.req.query("show") === "archived";
  const wanted = search.toLocaleLowerCase("en-GB");
  const shown = rows.filter(({ plan }) => Boolean(plan.archivedAt) === isArchive && `${plan.clientLabel} ${plan.title}`.toLocaleLowerCase("en-GB").includes(wanted));
  return c.html(<RehabListPage page={pageInfo(c)} rows={shown} search={search} isArchive={isArchive} status={status} canStart={canStartPlan(status)} now={now} />);
});
ptRoutes.on(["GET", "POST"], "/rehab/new", async (c) => {
  const pt = await currentPt(c);
  const now = await currentTime(c);
  if (!canStartPlan((await caseload(c, pt, now)).status)) return overCap(c);
  if (c.req.method === "POST") {
    const values = await readForm(c);
    const result = validateRehabPlan(values, now);
    // Real clients stay out until the consent and privacy wording has been checked.
    if (hasAccounts(c) && values.invented !== "yes") {
      const invented = "Confirm that this client is invented. Real clients can't be added during the test.";
      return c.html(<RehabFormPage page={pageInfo(c)} plan={null} isStartLocked={false} state={{ values, errors: { ...(result.ok ? {} : result.errors), invented } }} />, 422);
    }
    if (!result.ok) return c.html(<RehabFormPage page={pageInfo(c)} plan={null} isStartLocked={false} state={{ values, errors: result.errors }} />, 422);
    return c.redirect(`/pt/rehab/${await createRehabPlan(c.env.DB, pt.id, result.value, now)}?saved=created#saved`, 303);
  }
  return c.html(<RehabFormPage page={pageInfo(c)} plan={null} isStartLocked={false} state={{ values: { startDate: ukDay(now), sessionsPerWeek: "2", painCap: "4", checkInEveryDays: "7", methods: ["pulse", "symptoms"] }, errors: {} }} />);
});

const overCap = (c: Ctx) => c.html(
  <MessagePage page={pageInfo(c)} title="Active plan cap reached"><p>Nothing was saved. Archive a plan to make room before starting or resuming others.</p><p><a href="/pt">See your caseload</a></p></MessagePage>, 409);
const readOnly = (c: Ctx) => c.html(
  <MessagePage page={pageInfo(c)} title="This rehab plan is archived"><p>Nothing was saved. Archived plans are read-only.</p><p><a href="/pt/rehab">All rehab plans</a></p></MessagePage>, 409);

async function openPlan(c: Ctx, id: string, now: Date) {
  const pt = await currentPt(c);
  const [detail, load] = await Promise.all([getRehabDetail(c.env.DB, id, { ptId: pt.id }), caseload(c, pt, now)]);
  const activity = load.activity.find((a) => a.id === id);
  if (!detail || !activity) return null;
  return { detail, status: load.status, edit: canEditPlan(activity, load.status, now), clients: hasAccounts(c) ? await listClientAccess(c.env.DB, pt.id, now) : null };
}
const blank: FormState = { values: {}, errors: {} };
const listOf = (value: string | string[] | undefined) => (Array.isArray(value) ? value : value ? [value] : []);
/** The check-ins a note answers: the only one waiting, or the ones the PT ticked. Any others are left waiting. */
function replyFrom(values: Form): Reply | null {
  const answered = [...(values.save === "reply" ? listOf(values.open) : []), ...listOf(values.answers)];
  return answered.length ? { answered, shown: listOf(values.shown) } : null;
}
const isUnderWay = ({ annotations, checkIns }: RehabDetail) => annotations.length + checkIns.length > 0;
const exerciseValues = (x: Pick<Exercise, "name" | "sets" | "reps" | "tempo" | "how" | "status">): Form =>
  ({ name: x.name, sets: String(x.sets), reps: x.reps, tempo: x.tempo, how: x.how, status: x.status });
const planValues = (p: Pick<RehabPlan, "clientLabel" | "title" | "goal" | "startDate" | "sessionsPerWeek" | "painCap" | "checkInEveryDays" | "methods" | "aboveCap">): Form => ({
  clientLabel: p.clientLabel, title: p.title, goal: p.goal, startDate: p.startDate, sessionsPerWeek: String(p.sessionsPerWeek),
  painCap: String(p.painCap), checkInEveryDays: String(p.checkInEveryDays), methods: [...p.methods], aboveCap: p.aboveCap,
});
/** A form remembers what it was filled in from, so an old tab cannot undo a newer change without the PT seeing it. */
const isStale = (was: Form[string], current: Form, asked: Form) =>
  typeof was === "string" && was !== JSON.stringify(current) && JSON.stringify(asked) !== JSON.stringify(current);
const STALE = "This has changed since you opened the page, so nothing was saved. This is how it is now. Make your change again.";

ptRoutes.get("/rehab/:id", async (c) => {
  const now = await currentTime(c);
  const open = await openPlan(c, c.req.param("id"), now);
  if (!open) return c.notFound();
  const saved = c.req.query("saved");
  const isHandled = saved === "reply" || saved === "looked";
  const next = isHandled ? (await rehabRows(c, await currentPt(c), now)).rows.find((row) => isWaiting(row) && row.plan.id !== open.detail.plan.id) : null;
  return c.html(<RehabPage page={pageInfo(c)} {...open} now={now} note={blank} exercise={blank} next={next} saved={saved} showAll={c.req.query("weeks") === "all"} />);
});
ptRoutes.get("/rehab/:id/preview", async (c) => {
  const now = await currentTime(c);
  const open = await openPlan(c, c.req.param("id"), now);
  return open ? c.html(<ClientPage page={pageInfo(c)} detail={open.detail} now={now} mode="pt" sent={false} />) : c.notFound();
});
/** Inviting a client, giving a returning client this plan, and signing a client out everywhere. */
ptRoutes.post("/rehab/:id/access/:action{invite|link|sign-out}", async (c) => {
  const now = await currentTime(c);
  const open = await openPlan(c, c.req.param("id"), now);
  if (!open?.clients) return c.notFound();
  if (open.edit === "archived") return readOnly(c);
  const { plan } = open.detail;
  const back = `/pt/rehab/${plan.id}#access`;
  const action = c.req.param("action");
  if (action === "link") {
    const { client } = await readForm(c);
    await linkClient(c.env.DB, plan.ptId, plan.id, typeof client === "string" ? client : "");
    return c.redirect(back, 303);
  }
  if (action === "sign-out") {
    if (plan.clientAccountId) await endAllSessions(c.env.DB, plan.clientAccountId);
    return c.redirect(back, 303);
  }
  const mine = open.clients.find((a) => a.account.id === plan.clientAccountId)?.account;
  const pt = signedIn(c);
  let email = mine?.email ?? null;
  // The address can only be set before the client first signs in. After that it is theirs.
  if (canEmailLinks(c) && !mine?.joinedAt) {
    const values = await readForm(c);
    const result = validateEmail(values, Boolean(email) || canHandLinks(c));
    const asked = result.ok ? result.value.email : null;
    const taken = asked && open.clients.find((a) => a.account.email === asked && a.account.id !== mine?.id)?.account.name;
    const error = !result.ok ? result.errors.email : asked && asked === pt.email ? "That's your own address. The link has to go to your client." : taken ? `${taken} already uses this address with you. Give them this plan instead.` : null;
    if (error) return c.html(<RehabPage page={{ ...pageInfo(c), path: `/pt/rehab/${plan.id}` }} {...open} now={now} note={blank} exercise={blank} access={{ values, errors: { email: error } }} saved={undefined} showAll={false} />, 422);
    email = asked ?? email;
  }
  const id = mine?.id ?? await addClientAccount(c.env.DB, plan.ptId, plan.id, plan.clientLabel, now);
  // Someone else has just given this plan a client. The plan page shows who.
  if (!id) return c.redirect(back, 303);
  if (email !== (mine?.email ?? null) && !(await setEmail(c.env.DB, id, email!))) return c.redirect(back, 303);
  return giveLink(c, { id, name: mine?.name ?? plan.clientLabel, email }, back, mine?.joinedAt ? null : pt.name);
});
/**
 * A file for the PT to keep off the app. It works on archived plans and over the cap, because that is when it is
 * needed. Check-ins are read in the same step as the client's consent, so one can't change without the other.
 */
ptRoutes.post("/rehab/:id/save/:what{plan|check-ins}", async (c) => {
  if (!hasAccounts(c)) return c.notFound();
  const pt = await currentPt(c);
  const detail = await getRehabDetail(c.env.DB, c.req.param("id"), { ptId: pt.id });
  if (!detail) return c.notFound();
  const { plan } = detail;
  const kind = c.req.param("what") === "plan" ? "plan" : "check_ins";
  if (kind === "check_ins" && !plan.canSaveCheckIns) {
    return c.html(<MessagePage page={pageInfo(c)} title="Check-ins can't be saved"><p>They can only be saved while your client agrees to share them.</p><p><a href={`/pt/rehab/${plan.id}#copy`}>Back to the plan</a></p></MessagePage>, 409);
  }
  const now = new Date();
  await recordCopy(c.env.DB, plan.id, kind, now);
  await watch(c, "copies", pt.id, "One PT has saved a lot of copies in the last hour.");
  c.header("Content-Disposition", `attachment; filename="${copyName(kind, plan.id, now)}"`);
  return c.html(kind === "plan" ? <PlanCopy detail={detail} ptName={pt.displayName} now={now} /> : <CheckInsCopy detail={detail} ptName={pt.displayName} now={now} />);
});
// Allowed over the cap too: it adds no activity, and a PT must always be able to deal with what a client sent.
ptRoutes.post("/rehab/:id/looked", async (c) => {
  const now = await currentTime(c);
  const open = await openPlan(c, c.req.param("id"), now);
  if (!open) return c.notFound();
  if (open.edit === "archived") return readOnly(c);
  const values = await readForm(c);
  await markLookedAt(c.env.DB, open.detail.plan.id, [...listOf(values.open), ...listOf(values.shown)], now);
  return c.redirect(`/pt/rehab/${open.detail.plan.id}?saved=looked#saved`, 303);
});
ptRoutes.post("/rehab/:id/archive", async (c) => {
  const now = await currentTime(c);
  const open = await openPlan(c, c.req.param("id"), now);
  if (!open) return c.notFound();
  if (open.edit === "archived") return readOnly(c);
  // Archiving is always allowed, including over the cap, because it is how a PT makes room.
  const values = await readForm(c);
  // Something sent while the PT had the page open must be seen before the plan closes over it.
  const unseen = openCheckIns(open.detail.checkIns).filter((x) => !listOf(values.open).includes(x.id));
  if (unseen.length) {
    return c.html(<MessagePage page={pageInfo(c)} title="Your client has sent something"><p>It arrived after you opened the plan, so nothing was archived. Read it first.</p><p><a class="button" href={`/pt/rehab/${open.detail.plan.id}`}>Open the plan</a></p></MessagePage>, 409);
  }
  if (values.confirm !== "yes") {
    return c.html(<MessagePage page={pageInfo(c)} title="Confirm the archive"><p>Tick the box to confirm. Nothing was changed.</p><p><a href={`/pt/rehab/${open.detail.plan.id}#archive`}>Back to the plan</a></p></MessagePage>, 422);
  }
  await archiveRehabPlan(c.env.DB, open.detail.plan.id, now);
  return c.redirect(`/pt/rehab/${open.detail.plan.id}`, 303);
});

ptRoutes.on(["GET", "POST"], "/rehab/:id/edit", async (c) => {
  const now = await currentTime(c);
  const open = await openPlan(c, c.req.param("id"), now);
  if (!open) return c.notFound();
  if (open.edit !== "ok") return open.edit === "archived" ? readOnly(c) : overCap(c);
  const { plan } = open.detail;
  const isStartLocked = isUnderWay(open.detail);
  const current = planValues(plan);
  const was = JSON.stringify(current);
  if (c.req.method === "POST") {
    const values = await readForm(c);
    const result = validateRehabPlan(values, now, isStartLocked ? plan.startDate : undefined);
    if (!result.ok) return c.html(<RehabFormPage page={pageInfo(c)} plan={plan} isStartLocked={isStartLocked} was={values.was} state={{ values, errors: result.errors }} />, 422);
    if (isStale(values.was, current, planValues(result.value))) {
      return c.html(<RehabFormPage page={pageInfo(c)} plan={plan} isStartLocked={isStartLocked} was={was} state={{ values: { ...current, why: values.why }, errors: { clientLabel: STALE } }} />, 409);
    }
    await updateRehabPlan(c.env.DB, plan, result.value, isStartLocked, currentWeek(plan, now), now);
    return c.redirect(`/pt/rehab/${plan.id}?saved=plan#saved`, 303);
  }
  return c.html(<RehabFormPage page={pageInfo(c)} plan={plan} isStartLocked={isStartLocked} was={was} state={{ values: current, errors: {} }} />);
});

/** Loads the plan for a page that changes it, or answers with why it cannot be changed. */
async function editable(c: Ctx, now: Date) {
  const open = await openPlan(c, c.req.param("id")!, now);
  if (!open) return { refused: c.notFound() } as const;
  if (open.edit !== "ok") return { refused: open.edit === "archived" ? readOnly(c) : overCap(c) } as const;
  return { open, detail: open.detail, back: `/pt/rehab/${open.detail.plan.id}` } as const;
}
const ids = (detail: RehabDetail) => detail.exercises.map((x) => x.id);

ptRoutes.post("/rehab/:id/annotations", async (c) => {
  const now = await currentTime(c);
  const found = await editable(c, now);
  if (found.refused) return found.refused;
  const { open, detail, back } = found;
  const values = await readForm(c);
  const result = validateAnnotation(values, ids(detail));
  if (!result.ok) {
    return c.html(<RehabPage page={{ ...pageInfo(c), path: back }} {...open} now={now} note={{ values, errors: result.errors }} exercise={blank} saved={undefined} showAll={false} />, 422);
  }
  const reply = replyFrom(values);
  const exercise = detail.exercises.find((x) => x.id === result.value.exerciseId) ?? null;
  await addNote(c.env.DB, detail.plan.id, { week: currentWeek(detail.plan, now), body: result.value.body, exercise, change: "" }, now, reply);
  return c.redirect(`${back}?saved=${reply ? "reply" : "note"}#saved`, 303);
});
ptRoutes.on(["GET", "POST"], "/rehab/:id/annotations/:entry", async (c) => {
  const now = await currentTime(c);
  const found = await editable(c, now);
  if (found.refused) return found.refused;
  const { detail, back } = found;
  const note = detail.annotations.find((a) => a.id === c.req.param("entry"));
  if (!note) return c.notFound();
  const show = (state: FormState, status: 200 | 422) => c.html(<NotePage page={pageInfo(c)} detail={detail} note={note} state={state} />, status);
  if (c.req.method !== "POST") return show({ values: { exerciseId: note.exerciseId ?? "", body: note.body }, errors: {} }, 200);
  const values = await readForm(c);
  const result = validateAnnotation(values, ids(detail), !note.change);
  if (!result.ok) return show({ values, errors: result.errors }, 422);
  const exercise = detail.exercises.find((x) => x.id === result.value.exerciseId) ?? null;
  // A note that reports a change stays with the exercise it changed, under the name it had then.
  await editNote(c.env.DB, detail.plan.id, note.id, { week: note.week, body: result.value.body, exercise: exercise && exercise.id === note.exerciseId && note.exerciseName ? { ...exercise, name: note.exerciseName } : exercise }, now);
  return c.redirect(`${back}?saved=note#saved`, 303);
});
ptRoutes.post("/rehab/:id/annotations/:entry/remove", async (c) => {
  const now = await currentTime(c);
  const found = await editable(c, now);
  if (found.refused) return found.refused;
  const { detail, back } = found;
  const note = detail.annotations.find((a) => a.id === c.req.param("entry"));
  if (!note) return c.notFound();
  await removeNote(c.env.DB, detail.plan.id, note.id, now);
  return c.redirect(`${back}?saved=removed#saved`, 303);
});

ptRoutes.post("/rehab/:id/exercises", async (c) => {
  const now = await currentTime(c);
  const found = await editable(c, now);
  if (found.refused) return found.refused;
  const { open, detail, back } = found;
  const values = await readForm(c);
  const result = validateExercise(values);
  if (!result.ok) {
    return c.html(<RehabPage page={{ ...pageInfo(c), path: back }} {...open} now={now} note={blank} exercise={{ values, errors: result.errors }} saved={undefined} showAll={false} />, 422);
  }
  await addExercise(c.env.DB, detail.plan.id, result.value, isUnderWay(detail) ? currentWeek(detail.plan, now) : null, now);
  return c.redirect(`${back}?saved=exercise-added#add-exercise`, 303);
});
ptRoutes.on(["GET", "POST"], "/rehab/:id/exercises/:entry", async (c) => {
  const now = await currentTime(c);
  const found = await editable(c, now);
  if (found.refused) return found.refused;
  const { detail, back } = found;
  const exercise = detail.exercises.find((x) => x.id === c.req.param("entry"));
  if (!exercise) return c.notFound();
  const current = exerciseValues(exercise);
  const was = JSON.stringify(current);
  const show = (state: FormState, status: 200 | 409 | 422) => c.html(<ExercisePage page={pageInfo(c)} detail={detail} exercise={exercise} now={now} was={status === 422 ? state.values.was : was} state={state} />, status);
  if (c.req.method !== "POST") {
    return show({ values: current, errors: {} }, 200);
  }
  const values = await readForm(c);
  const result = validateExercise(values);
  if (!result.ok) return show({ values, errors: result.errors }, 422);
  if (isStale(values.was, current, exerciseValues(result.value))) return show({ values: { ...current, why: values.why }, errors: { status: STALE } }, 409);
  const reply = replyFrom(values);
  await changeExercise(c.env.DB, detail.plan.id, exercise, result.value, currentWeek(detail.plan, now), now, reply);
  return c.redirect(`${back}?saved=${reply ? "reply" : "exercise"}#saved`, 303);
});
