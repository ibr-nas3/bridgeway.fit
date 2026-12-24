import { platformBilling } from "../config.ts";
import type { CaseloadStatus } from "../domain/caseload.ts";
import { activePlanCap, compareTiers, findTier, platformBill } from "../domain/billing.ts";
import { addDays, formatDate, ukDay, weekOf } from "../domain/dates.ts";
import { formatPence } from "../domain/money.ts";
import type { Annotation, AnnotationKind, CheckIn, CheckInMethod, Entitlement, Exercise, Pt, RehabPlan } from "../domain/types.ts";
import { PULSE, SYMPTOMS } from "../domain/validation.ts";
import { newestNotes, type RehabDetail } from "../db/rehab.ts";
import { Choices, ErrorSummary, Field, numbers, Select, WriteForm, type FormState } from "./forms.tsx";
import { ExampleTag, Layout, type PageInfo } from "./layout.tsx";
import { ProgressView } from "./progress.tsx";

export const KIND_NAME: Record<AnnotationKind, string> = {
  pain_cap: "Pain cap", tempo: "Tempo", swap: "Exercise swap", schedule: "Schedule", flare_up: "Flare-up", general: "General",
};
export const METHOD_NAME: Record<CheckInMethod, string> = {
  questionnaire: "Regular check-in", pulse: "Quick pulse", symptoms: "Symptoms after a session", flare_up: "Flare-up flag",
};
const METHOD_ABOUT: Record<CheckInMethod, string> = {
  questionnaire: "Five questions on pain, effort, completion, fatigue and confidence.",
  pulse: "Three quick questions.",
  symptoms: "Tag what you noticed after a session.",
  flare_up: "Tell your PT if things have got worse.",
};
const optionPairs = (o: Record<string, string>) => Object.entries(o);

export function describeCheckIn(c: CheckIn): string {
  const a = c.answers;
  switch (c.method) {
    case "questionnaire": return `Pain ${a.pain}/10, effort ${a.effort}/10, completed ${a.completion}%, fatigue ${a.fatigue}/10, confidence ${a.confidence}/10`;
    case "pulse": return Object.entries(PULSE).map(([key, q]) => `${q.label}: ${(q.options as Record<string, string>)[String(a[key])] ?? "not given"}`).join(". ");
    case "symptoms": return (Array.isArray(a.tags) ? a.tags : []).map((t) => (SYMPTOMS as Record<string, string>)[String(t)] ?? "").join(", ");
    case "flare_up": return `Pain ${a.pain}/10`;
  }
}
/** Symptom tags that are always marked for review. */
const REVIEW_SYMPTOMS: readonly (keyof typeof SYMPTOMS)[] = ["swelling", "sharp_pain", "pins_needles"];
/** Points a PT may want to look at: the PT's own limits, plus answers that are always marked. They give no advice. */
export function reviewReasons(c: CheckIn, plan: RehabPlan): string[] {
  const reasons: string[] = [];
  if (c.method === "flare_up") reasons.push("Flare-up flagged");
  if (typeof c.answers.pain === "number" && c.answers.pain > plan.painCap) reasons.push(`Pain above the cap of ${plan.painCap}`);
  if (typeof c.answers.completion === "number" && c.answers.completion < 50) reasons.push("Less than half completed");
  if (c.method === "pulse") {
    if (c.answers.pain === "more") reasons.push("More pain than last time");
    if (c.answers.ready === "no") reasons.push("Not ready for the next session");
  }
  if (c.method === "symptoms" && Array.isArray(c.answers.tags)) {
    const { tags } = c.answers;
    reasons.push(...REVIEW_SYMPTOMS.filter((tag) => tags.includes(tag)).map((tag) => SYMPTOMS[tag]));
  }
  return reasons;
}

/** Client check-ins on one side, the PT's annotations on the other, joined by week. */
export function WeekLog({ detail, weeks, editable }: { detail: RehabDetail; weeks: number[]; editable?: boolean }) {
  const { plan, exercises, annotations, checkIns } = detail;
  return (
    <ol class="week-log" role="list" reversed>
      {weeks.map((week) => {
        const logged = checkIns.filter((c) => weekOf(plan.startDate, new Date(c.loggedAt)) === week);
        const changed = annotations.filter((a) => a.week === week);
        return (
          <li>
            <h3 class="week">Week {week}</h3>
            <div class="side client">
              <p class="side-name">Client logged</p>
              {logged.length === 0 && <p class="quiet">Nothing logged</p>}
              {logged.map((c) => {
                const reasons = reviewReasons(c, plan);
                return (
                  <div class="entry">
                    <p><b>{METHOD_NAME[c.method]}</b> <time datetime={c.loggedAt}>{formatDate(c.loggedAt)}</time></p>
                    <p>{describeCheckIn(c)}</p>
                    {c.note && <p>“{c.note}”</p>}
                    {reasons.length > 0 && <p class="review">Review: {reasons.join(". ")}</p>}
                  </div>
                );
              })}
            </div>
            <div class="side pt">
              <p class="side-name">PT annotated</p>
              {changed.length === 0 && <p class="quiet">No changes</p>}
              {changed.map((a) => {
                const exercise = exercises.find((x) => x.id === a.exerciseId);
                return (
                  <div class="entry">
                    <p><b>{KIND_NAME[a.kind]}</b>{exercise && ` for ${exercise.name}`} <time datetime={a.loggedAt}>{formatDate(a.loggedAt)}</time></p>
                    <p>{a.body}</p>
                    {a.editedAt && <p class="quiet">Edited {formatDate(a.editedAt)}</p>}
                    {editable && <p><a href={`/pt/rehab/${plan.id}/annotations/${a.id}`}>Edit<span class="vh"> week {week} {KIND_NAME[a.kind]} annotation</span></a></p>}
                  </div>
                );
              })}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function allWeeks(detail: RehabDetail, now: Date): number[] {
  const last = Math.max(weekOf(detail.plan.startDate, detail.plan.archivedAt ? new Date(detail.plan.archivedAt) : now), ...detail.annotations.map((a) => a.week));
  const used = new Set([...detail.annotations.map((a) => a.week), ...detail.checkIns.map((c) => weekOf(detail.plan.startDate, new Date(c.loggedAt)))]);
  return Array.from({ length: last }, (_, i) => last - i).filter((w) => w === last || used.has(w));
}

function ExerciseTable({ exercises, editBase }: { exercises: Exercise[]; editBase?: string }) {
  if (!exercises.length) return <p>No exercises yet.</p>;
  return (
    <table class="stack">
      <thead><tr><th scope="col">Exercise</th><th scope="col">Sets</th><th scope="col">Reps</th><th scope="col">Tempo</th>{editBase && <th scope="col"><span class="vh">Actions</span></th>}</tr></thead>
      <tbody>{exercises.map((x) => (
        <tr><th scope="row">{x.name}</th><td data-label="Sets">{x.sets}</td><td data-label="Reps">{x.reps}</td><td data-label="Tempo">{x.tempo || "Not set"}</td>
          {editBase && <td><a href={`${editBase}/${x.id}`}>Edit<span class="vh"> {x.name}</span></a></td>}</tr>
      ))}</tbody>
    </table>
  );
}

const PlanFacts = ({ plan }: { plan: RehabPlan }) => (
  <dl class="details">
    <div><dt>Goal</dt><dd>{plan.goal}</dd></div>
    <div><dt>Started</dt><dd>{formatDate(plan.startDate)}</dd></div>
    <div><dt>Sessions</dt><dd>{plan.sessionsPerWeek} a week</dd></div>
    <div><dt>Pain cap</dt><dd>{plan.painCap} out of 10</dd></div>
    <div><dt>Regular check-in</dt><dd>Every {plan.checkInEveryDays === 1 ? "day" : `${plan.checkInEveryDays} days`}</dd></div>
  </dl>
);

export function CaseloadNotice({ status }: { status: CaseloadStatus }) {
  if (status.state === "within") return null;
  return status.state === "grace"
    ? <p class="notice">You have {status.activeCount} active rehab plans and a cap of {status.cap}. Nothing is restricted before {formatDate(status.graceEndsAt!)}.</p>
    : <p class="notice">You have {status.activeCount} active rehab plans and a cap of {status.cap}, and the {platformBilling.graceDays}-day buffer has ended. You can keep working on active plans. To start or resume others, archive a plan or raise your cap.</p>;
}

export function CaseloadPage({ page, pt, entitlement, status, rows }: { page: PageInfo; pt: Pt; entitlement: Entitlement; status: CaseloadStatus; rows: { plan: RehabPlan; active: boolean }[] }) {
  const tier = findTier(entitlement.tierKey)!;
  const bill = platformBill(entitlement);
  const cheapest = compareTiers(entitlement.seats, status.activeCount, entitlement.billingCadence)[0];
  return (
    <Layout page={page} title="Caseload" description="Active rehab plans and platform tier for this PT." isPrivate area="pt">
      <h1>Caseload</h1>
      <p class="intro">{pt.displayName} {pt.isExample && <ExampleTag />}</p>
      <CaseloadNotice status={status} />
      <div class="split">
        <section aria-labelledby="active-h">
          <h2 id="active-h">{status.activeCount} of {status.cap} active rehab plans</h2>
          <progress max={status.cap} value={Math.min(status.activeCount, status.cap)} aria-labelledby="active-h" />
          <p>A plan is active when it is not archived and had an annotation or check-in in the last {platformBilling.activeWindowDays} days.</p>
          <ul class="plain" role="list">{rows.map(({ plan, active }) => <li><a href={`/pt/rehab/${plan.id}`}>{plan.clientLabel}: {plan.title}</a> <span class="state">{plan.archivedAt ? "Archived" : active ? "Active" : "Not active"}</span></li>)}</ul>
          <p><a href="/pt/rehab">All rehab plans</a></p>
        </section>
        <section class="panel" aria-labelledby="tier-h">
          <h2 id="tier-h">Your Bridgeway tier</h2>
          <p><strong>{tier.name}</strong>{platformBilling.arePlaceholders && <> <span class="tag">Placeholder price</span></>}</p>
          <dl class="details">
            <div><dt>PT seats</dt><dd>{entitlement.seats}</dd></div>
            <div><dt>Active plan cap</dt><dd>{activePlanCap(entitlement)}</dd></div>
            {bill && <div><dt>Platform cost</dt><dd>{formatPence(bill.recurringPence)} a {bill.cadence === "annual" ? "year" : "month"}</dd></div>}
          </dl>
          {status.state !== "within" && cheapest && <p>Lowest-cost fit for this caseload: {cheapest.tier.name}{cheapest.overageBlocks > 0 && ` with ${cheapest.overageBlocks} extra block${cheapest.overageBlocks > 1 ? "s" : ""}`}, {formatPence(cheapest.bill.recurringPence)} a {cheapest.bill.cadence === "annual" ? "year" : "month"}.</p>}
          <p><a href="/for-pts">Compare tiers</a></p>
        </section>
      </div>
    </Layout>
  );
}

export function RehabListPage({ page, rows, status, canStart }: { page: PageInfo; rows: { plan: RehabPlan; active: boolean }[]; status: CaseloadStatus; canStart: boolean }) {
  return (
    <Layout page={page} title="Rehab plans" description="Rehab plans for this PT's clients." isPrivate area="pt">
      <div class="title-row"><h1>Rehab plans</h1>{canStart && <a class="button" href="/pt/rehab/new">Create a rehab plan</a>}</div>
      <CaseloadNotice status={status} />
      {rows.length === 0 && <p>No rehab plans yet.</p>}
      <ul class="rows" role="list">
        {rows.map(({ plan, active }) => (
          <li>
            <div>
              <h2><a href={`/pt/rehab/${plan.id}`}>{plan.clientLabel}</a> {plan.isExample && <ExampleTag />}</h2>
              <p>{plan.title}. Started {formatDate(plan.startDate)}.</p>
            </div>
            <span class="state">{plan.archivedAt ? "Archived, read-only" : active ? "Active" : "Not active"}</span>
          </li>
        ))}
      </ul>
    </Layout>
  );
}

const CHANGE_OPTIONS = optionPairs(KIND_NAME);
function AnnotationFields({ state, exercises }: { state: FormState; exercises: Exercise[] }) {
  return (
    <>
      <div class="field-row">
        <Field state={state} name="week" prefix="a-" label="Week" type="number" min={1} max={104} width="short" />
        <Select state={state} name="kind" prefix="a-" label="What changed" options={CHANGE_OPTIONS} />
        <Select state={state} name="exerciseId" prefix="a-" label="Exercise" blank="Whole plan" options={exercises.map((x) => [x.id, x.name] as const)} />
      </div>
      <Field state={state} name="body" prefix="a-" label="Note" hint="The client sees this." maxlength={500} multiline />
    </>
  );
}
function ExerciseFields({ state }: { state: FormState }) {
  return (
    <>
      <Field state={state} name="name" prefix="x-" label="Exercise name" maxlength={80} />
      <div class="field-row">
        <Field state={state} name="sets" prefix="x-" label="Sets" type="number" min={1} max={20} width="short" />
        <Field state={state} name="reps" prefix="x-" label="Reps" maxlength={40} width="short" />
        <Field state={state} name="tempo" prefix="x-" label="Tempo" maxlength={60} required={false} width="short" />
      </div>
    </>
  );
}

export function RehabPage({ page, detail, now, edit, status, annotation, exercise }: {
  page: PageInfo; detail: RehabDetail; now: Date; edit: "ok" | "archived" | "over_cap"; status: CaseloadStatus;
  annotation: FormState; exercise: FormState;
}) {
  const { plan } = detail;
  const base = `/pt/rehab/${plan.id}`;
  const lastRegular = detail.checkIns.find((c) => c.method === "questionnaire");
  const due = addDays(lastRegular?.loggedAt ?? plan.startDate, plan.checkInEveryDays);
  return (
    <Layout page={page} title={`${plan.clientLabel}: ${plan.title}`} description="A client's rehab plan, annotations and check-ins." isPrivate area="pt">
      <p class="crumb"><a href="/pt/rehab">Rehab plans</a></p>
      <h1>{plan.title}</h1>
      <p class="intro">{plan.clientLabel} {plan.isExample && <ExampleTag />}</p>
      {edit === "archived" && <p class="notice">Archived on {formatDate(plan.archivedAt!)}. This plan is read-only and does not count towards your cap.</p>}
      {edit === "over_cap" && <CaseloadNotice status={status} />}
      <div class="split">
        <PlanFacts plan={plan} />
        <div class="panel">
          <h2>Check-ins</h2>
          <p>{edit === "archived" ? "Closed." : ukDay(new Date(due)) < ukDay(now) ? `Regular check-in overdue since ${formatDate(due)}.` : `Next regular check-in: ${formatDate(due)}.`}</p>
          <ul>{plan.methods.map((m) => <li>{METHOD_NAME[m]}</li>)}</ul>
          <p><a href={`/client/${plan.id}`}>Open the client's view</a></p>
          {edit === "ok" && <p><a href={`${base}/edit`}>Edit plan and check-in methods</a></p>}
        </div>
      </div>
      <section class="card pt-progress" aria-labelledby="progress"><h2 id="progress">Progress</h2><ProgressView detail={detail} now={now} /></section>
      <section aria-labelledby="exercises"><h2 id="exercises">Exercises</h2>
        <ExerciseTable exercises={detail.exercises} editBase={edit === "ok" ? `${base}/exercises` : undefined} />
        {edit === "ok" && (
          <details open={Object.keys(exercise.errors).length > 0}><summary>Add an exercise</summary>
            <ErrorSummary errors={exercise.errors} prefix="x-" />
            <WriteForm action={`${base}/exercises`} canWrite={page.canWrite} label="Add an exercise"><ExerciseFields state={exercise} /><button>Add exercise</button></WriteForm>
          </details>
        )}
      </section>
      {edit === "ok" && (
        <section class="annotate" aria-labelledby="annotate"><h2 id="annotate">Add an annotation</h2>
          <ErrorSummary errors={annotation.errors} prefix="a-" />
          <WriteForm action={`${base}/annotations`} canWrite={page.canWrite} label="Add an annotation"><AnnotationFields state={annotation} exercises={detail.exercises} /><button>Save annotation</button></WriteForm>
        </section>
      )}
      <section aria-labelledby="weeks"><h2 id="weeks">Week by week</h2>
        <WeekLog detail={detail} weeks={allWeeks(detail, now)} editable={edit === "ok"} />
      </section>
      {edit !== "archived" && (
        <section aria-labelledby="archive"><h2 id="archive">Archive this plan</h2>
          <p>It becomes read-only and stops counting towards your cap. This cannot be undone.</p>
          <WriteForm action={`${base}/archive`} canWrite={page.canWrite}>
            <label class="check"><input type="checkbox" name="confirm" value="yes" required /> <span>I understand this plan cannot be reopened</span></label>
            <button class="secondary">Archive plan</button>
          </WriteForm>
        </section>
      )}
    </Layout>
  );
}

export function RehabFormPage({ page, state, planId }: { page: PageInfo; state: FormState; planId: string | null }) {
  const title = planId ? "Edit rehab plan" : "Create a rehab plan";
  return (
    <Layout page={page} title={title} description="Set a client's goal, limits and check-in methods." isPrivate area="pt">
      <p class="crumb"><a href={planId ? `/pt/rehab/${planId}` : "/pt/rehab"}>{planId ? "Back to the plan" : "Rehab plans"}</a></p>
      <h1>{title}</h1>
      <ErrorSummary errors={state.errors} />
      <WriteForm action={planId ? `/pt/rehab/${planId}/edit` : "/pt/rehab/new"} canWrite={page.canWrite}>
        <Field state={state} name="clientLabel" label="Client reference" hint="Use a reference you will recognise, not a full name." maxlength={40} />
        <Field state={state} name="title" label="Plan title" maxlength={80} />
        <Field state={state} name="goal" label="Goal" hint="What the client wants to be able to do." maxlength={300} multiline />
        <div class="field-row">
          <Field state={state} name="startDate" label="Start date" type="date" width="short" />
          <Field state={state} name="sessionsPerWeek" label="Sessions a week" type="number" min={1} max={14} width="short" />
          <Field state={state} name="painCap" label="Pain cap" hint="From 0 to 10." type="number" min={0} max={10} width="short" />
          <Field state={state} name="checkInEveryDays" label="Days between check-ins" type="number" min={1} max={31} width="short" />
        </div>
        <Choices state={state} name="methods" legend="Other ways to check in" hint="The regular check-in is always on." type="checkbox" options={[["pulse", "Quick pulse"], ["symptoms", "Symptoms after a session"], ["flare_up", "Flare-up flag"]]} />
        <button>{planId ? "Save changes" : "Create rehab plan"}</button>
      </WriteForm>
    </Layout>
  );
}

export function EditEntryPage({ page, plan, exercises, state, action, kind }: { page: PageInfo; plan: RehabPlan; exercises: Exercise[]; state: FormState; action: string; kind: "annotation" | "exercise" }) {
  return (
    <Layout page={page} title={`Edit ${kind}`} description={`Edit an ${kind} on a rehab plan.`} isPrivate area="pt">
      <p class="crumb"><a href={`/pt/rehab/${plan.id}`}>Back to the plan</a></p>
      <h1>Edit {kind}</h1>
      <ErrorSummary errors={state.errors} prefix={kind === "annotation" ? "a-" : "x-"} />
      <WriteForm action={action} canWrite={page.canWrite}>
        {kind === "annotation" ? <AnnotationFields state={state} exercises={exercises} /> : <ExerciseFields state={state} />}
        <button>Save changes</button>
      </WriteForm>
    </Layout>
  );
}

const Urgent = () => (
  <p class="notice">Check-ins are not monitored around the clock. Call 999 in an emergency, or use NHS 111 for urgent medical help.</p>
);

const NoteEntry = ({ note }: { note: Annotation }) => <div class="entry"><p><b>Week {note.week}. {KIND_NAME[note.kind]}</b></p><p>{note.body}</p></div>;

export function ClientPage({ page, detail, now, saved }: { page: PageInfo; detail: RehabDetail; now: Date; saved: boolean }) {
  const { plan } = detail;
  const [latest, ...earlier] = newestNotes(detail.annotations);
  const notStarted = plan.startDate > ukDay(now);
  const checkIn = (m: CheckInMethod) => `/client/${plan.id}/check-in/${m}`;
  const quick = plan.methods.filter((m) => m !== "questionnaire");
  return (
    <Layout page={page} title="Your rehab plan" description="Your progress, exercises, notes from your PT and check-ins." isPrivate>
      {saved && <p class="notice" role="status">Saved. Your PT can see your check-in.</p>}
      <h1>{plan.title}</h1>
      <p class="intro">{notStarted ? `Starts ${formatDate(plan.startDate)}` : `Week ${weekOf(plan.startDate, plan.archivedAt ? new Date(plan.archivedAt) : now)}`} {plan.isExample && <ExampleTag />}</p>
      {plan.archivedAt && <p class="notice">This plan has been archived. You can still read it.</p>}
      <div class="client-top">
        <section class="card" aria-labelledby="progress"><h2 id="progress">Your progress</h2><ProgressView detail={detail} now={now} /></section>
        {!plan.archivedAt && (
          <section class="card check-in" aria-labelledby="checkin"><h2 id="checkin">How is it going?</h2>
            <p>{METHOD_ABOUT.questionnaire}</p>
            <a class="button big" href={checkIn("questionnaire")}>Check in</a>
            {quick.length > 0 && <ul class="quick" role="list">{quick.map((m) => <li><a href={checkIn(m)}>{METHOD_NAME[m]}</a><span>{METHOD_ABOUT[m]}</span></li>)}</ul>}
            <Urgent />
          </section>
        )}
      </div>
      <section class="notes" aria-labelledby="notes"><h2 id="notes">Latest note from your PT</h2>
        {latest ? <NoteEntry note={latest} /> : <p>No notes yet.</p>}
        {earlier.length > 0 && <details><summary>Earlier notes</summary>{earlier.map((a) => <NoteEntry note={a} />)}</details>}
      </section>
      <section aria-labelledby="ex"><h2 id="ex">Your exercises</h2>
        {detail.exercises.length === 0 && <p>No exercises yet.</p>}
        <ul class="exercises" role="list">{detail.exercises.map((x) => <li><h3>{x.name}</h3><p class="dose">{x.sets} {x.sets === 1 ? "set" : "sets"} of {x.reps}</p>{x.tempo && <p class="quiet">Tempo: {x.tempo}</p>}</li>)}</ul>
      </section>
      <section aria-labelledby="about-plan"><h2 id="about-plan">About your plan</h2><PlanFacts plan={plan} /></section>
    </Layout>
  );
}

export function CheckInPage({ page, plan, method, state }: { page: PageInfo; plan: RehabPlan; method: CheckInMethod; state: FormState }) {
  const pain = <Choices state={state} name="pain" legend="Pain" hint="0 is no pain. 10 is the worst you can imagine." options={numbers(0, 10)} scale />;
  return (
    <Layout page={page} title={METHOD_NAME[method]} description="Log how your rehab is going." isPrivate>
      <p class="crumb"><a href={`/client/${plan.id}`}>Your rehab plan</a></p>
      <h1>{METHOD_NAME[method]}</h1>
      {method === "flare_up" && <Urgent />}
      <ErrorSummary errors={state.errors} />
      <WriteForm action={`/client/${plan.id}/check-in/${method}`} canWrite={page.canWrite}>
        {method === "questionnaire" && <>
          {pain}
          <Choices state={state} name="effort" legend="Effort" hint="1 is very easy. 10 is the most you could do." options={numbers(1, 10)} scale />
          <Choices state={state} name="completion" legend="How much of your plan did you do?" options={[["0", "None"], ["25", "A quarter"], ["50", "Half"], ["75", "Most"], ["100", "All"]]} />
          <Choices state={state} name="fatigue" legend="Fatigue" hint="0 is fresh. 10 is exhausted." options={numbers(0, 10)} scale />
          <Choices state={state} name="confidence" legend="Confidence with the exercises" hint="0 is not confident. 10 is fully confident." options={numbers(0, 10)} scale />
        </>}
        {method === "pulse" && Object.entries(PULSE).map(([key, q]) => <Choices state={state} name={key} legend={q.label} options={optionPairs(q.options)} />)}
        {method === "symptoms" && <Choices state={state} name="tags" legend="What you noticed" hint="Choose all that apply." type="checkbox" options={optionPairs(SYMPTOMS)} />}
        {method === "flare_up" && pain}
        <Field state={state} name="note" label="Anything to add" maxlength={500} required={false} multiline />
        <button>{method === "flare_up" ? "Flag a flare-up" : "Send check-in"}</button>
      </WriteForm>
    </Layout>
  );
}
