import { platformBilling } from "../config.ts";
import { compareTiers, findTier, platformBill } from "../domain/billing.ts";
import type { CaseloadStatus } from "../domain/caseload.ts";
import { formatDate, shortDate, ukDay, ukHour, weekOf, whenLogged } from "../domain/dates.ts";
import { formatPence } from "../domain/money.ts";
import { clientStatus, needsLook, nextDue, openCheckIns, reviewReasons } from "../domain/review.ts";
import type { Form } from "../domain/validation.ts";
import type { Annotation, CheckIn, Entitlement, Exercise, Pt, RehabPlan } from "../domain/types.ts";
import type { Leaver, RehabDetail } from "../db/rehab.ts";
import { KEEP, planDeletedAt, withdrawnText } from "../domain/retention.ts";
import { ClientList, isWaiting, lateText, stage, Status, summaryLine, type ClientRow } from "./clients.tsx";
import { Choices, ErrorSummary, Field, Select, Submit, titled, WriteForm, type FormState } from "./forms.tsx";
import { ExampleTag, Layout, Saved, type PageInfo } from "./layout.tsx";
import { ProgressView } from "./progress.tsx";
import type { Access } from "../db/accounts.ts";
import { ClientAccess } from "./access.tsx";
import { Answers, Dose, METHOD_NAME, noteSubject, NoteText, PlanFacts } from "./rehab.tsx";

const WEEKS_SHOWN = 8;
const blankNote: FormState = { values: {}, errors: {} };
const SAVED: Record<string, string> = {
  created: "Rehab plan created.", note: "Note saved. Your client can see it.", reply: "Saved as a reply. Your client can see it, and that you've looked.",
  looked: "Marked as looked at. Your client can see that.", exercise: "Exercise saved.",
  plan: "Plan saved.", removed: "Note removed. Your client can no longer see it.",
};

function CaseloadNotice({ status }: { status: CaseloadStatus }) {
  if (status.state === "within") return null;
  return status.state === "grace"
    ? <p class="notice">You have {status.activeCount} active rehab plans and a cap of {status.cap}. Nothing is restricted before {formatDate(status.graceEndsAt!)}.</p>
    : <p class="notice">You have {status.activeCount} active rehab plans and a cap of {status.cap}, and the {platformBilling.graceDays}-day buffer has ended. You can keep working on active plans. To start or resume others, archive a plan first.</p>;
}

const DELETE_SAVED = "You saved their check-ins outside Bridgeway. Delete that file, unless you have a legal reason to keep it.";
/** Two files, so the check-ins can be deleted later without losing the PT's own record. */
function SaveCopy({ detail, now }: { detail: RehabDetail; now: Date }) {
  const { plan, copies } = detail;
  const last = (at: string | null) => at && <p class="quiet">Last saved {shortDate(at, now)}.</p>;
  return (
    <section class="card plain" id="copy" aria-labelledby="copy-h"><h2 id="copy-h">Save a copy</h2>
      <p>Save one when you close a plan, or straight away if there's an injury or a complaint. Delete older copies.</p>
      <form method="post" action={`/pt/rehab/${plan.id}/save/plan`}><button class="secondary">Save plan and notes</button></form>{last(copies.plan)}
      {plan.canSaveCheckIns ? <><form method="post" action={`/pt/rehab/${plan.id}/save/check-ins`}><button class="secondary">Save check-ins</button></form>{last(copies.check_ins)}
        <p class="quiet">{plan.isExample && !plan.clientAccountId ? "With a real client, you can only save check-ins while they agree to share them." : "You can't save check-ins once your client withdraws or deletes their account. They can see when you last saved."}</p></>
        : <p class="quiet">Check-ins can only be saved while your client agrees to share them.</p>}
      <p class="quiet">It's health information, so keep it where only you can open it. On an iPhone, open Bridgeway in Safari to save.</p>
    </section>
  );
}

const greeting = (hour: number) => (hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening");

export function TodayPage({ page, pt, entitlement, status, rows, leavers, toDelete, now }: { page: PageInfo; pt: Pt; entitlement: Entitlement; status: CaseloadStatus; rows: ClientRow[]; leavers: Leaver[]; /** Saved check-ins the PT has to delete, on plans that aren't in the list below. */ toDelete: { id: string; clientLabel: string }[]; now: Date }) {
  // Billing stays off a page about people until it matters.
  const isNearCap = status.activeCount >= status.cap * 0.8;
  const tier = findTier(entitlement.tierKey)!;
  const bill = platformBill(entitlement);
  const cheapest = compareTiers(entitlement.seats, status.activeCount, entitlement.billingCadence)[0];
  const current = rows.filter((r) => !r.plan.archivedAt);
  const waiting = current.filter(isWaiting);
  const settled = current.filter((r) => !isWaiting(r));
  return (
    <Layout page={page} title="Today" description="Clients waiting for you, and how much room is left on your tier." isPrivate area="pt" narrow={!isNearCap}>
      <h1>{greeting(ukHour(new Date()))}</h1>
      <p class="intro">{summaryLine(current)} {pt.isExample && <ExampleTag />}</p>
      {leavers.map((l) => <p class="notice"><b>{l.clientLabel} deleted their account.</b> Your plan and notes will be deleted on {formatDate(planDeletedAt(l)!)}. <a href={`/pt/rehab/${l.id}#copy`}>Save a copy</a> before then if you need one.{l.hasSavedCheckIns && ` ${DELETE_SAVED}`}</p>)}
      {toDelete.map((p) => <p class="notice"><b><a href={`/pt/rehab/${p.id}`}>{p.clientLabel}</a> withdrew consent.</b> {DELETE_SAVED}</p>)}
      <CaseloadNotice status={status} />
      <div class={isNearCap ? "split" : undefined}>
        <section class="card flush" aria-labelledby="clients-h">
          <div class="title-row"><h2 id="clients-h">{waiting.length ? "Waiting for you" : "Your clients"}</h2><a href="/pt/rehab">All rehab plans</a></div>
          {current.length === 0 && <p>No clients yet. <a href="/pt/rehab/new">Create a rehab plan</a> to start.</p>}
          {waiting.length > 0 && <ClientList rows={waiting} now={now} />}
          {/* A long list of people who are fine would bury the ones who are not. */}
          {settled.length > 5
            ? <details><summary>{settled.length} up to date</summary><ClientList rows={settled} now={now} /></details>
            : settled.length > 0 && <>{waiting.length > 0 && <h3 class="list-break">Up to date</h3>}<ClientList rows={settled} now={now} /></>}
          {page.hasAccounts && <p class="quiet">Bridgeway doesn't send alerts yet. Open this page to see who needs you.</p>}
        </section>
        {!isNearCap && <p class="quiet caseload">{status.activeCount} of {status.cap} active rehab plans on your {tier.name} tier. <a href="/for-pts">Compare tiers</a></p>}
        {isNearCap && <section class="card plain" aria-labelledby="active-h">
          <h2 id="active-h">{status.activeCount} of {status.cap} active rehab plans</h2>
          <progress max={status.cap} value={Math.min(status.activeCount, status.cap)} aria-labelledby="active-h" />
          <p class="quiet">A plan is active when it is not archived and had an annotation or check-in in the last {platformBilling.activeWindowDays} days.</p>
          <dl class="details">
            <div><dt>Tier</dt><dd>{tier.name}</dd></div>
            <div><dt>PT seats</dt><dd>{entitlement.seats}</dd></div>
            {bill && <div><dt>Platform cost</dt><dd>{formatPence(bill.recurringPence)} a {bill.cadence === "annual" ? "year" : "month"}{platformBilling.arePlaceholders && ", example price"}</dd></div>}
          </dl>
          {status.state !== "within" && cheapest && <p>Lowest-cost fit for this caseload: {cheapest.tier.name}{cheapest.overageBlocks > 0 && ` with ${cheapest.overageBlocks} extra block${cheapest.overageBlocks > 1 ? "s" : ""}`}, {formatPence(cheapest.bill.recurringPence)} a {cheapest.bill.cadence === "annual" ? "year" : "month"}.</p>}
          <p><a href="/for-pts">Compare tiers</a></p>
        </section>}
      </div>
    </Layout>
  );
}

export function RehabListPage({ page, rows, search, isArchive, status, canStart, now }: { page: PageInfo; rows: ClientRow[]; search: string; isArchive: boolean; status: CaseloadStatus; canStart: boolean; now: Date }) {
  return (
    <Layout page={page} title="Rehab plans" description="Rehab plans for this PT's clients." isPrivate area="pt">
      <div class="title-row"><h1>Rehab plans</h1>{canStart && <a class="button" href="/pt/rehab/new">Create a rehab plan</a>}</div>
      <CaseloadNotice status={status} />
      <form method="get" action="/pt/rehab" class="search" role="search">
        <label for="q">Find a client or plan</label>
        <div><input id="q" name="q" type="search" value={search} maxlength={80} />{isArchive && <input type="hidden" name="show" value="archived" />}<button class="secondary">Search</button></div>
      </form>
      <p class="tabs"><a href="/pt/rehab" aria-current={isArchive ? undefined : "true"}>Current</a> <a href="/pt/rehab?show=archived" aria-current={isArchive ? "true" : undefined}>Archived</a></p>
      {rows.length > 0 ? <div class="card flush"><ClientList rows={rows} now={now} /></div>
        : <p>{search ? <>Nothing matches “{search}”. <a href={isArchive ? "/pt/rehab?show=archived" : "/pt/rehab"}>Clear the search</a></> : isArchive ? "No archived plans." : "No rehab plans yet."}</p>}
    </Layout>
  );
}

const subject = (c: CheckIn, now: Date) => `${reviewReasons(c)[0] ?? "Note"}, ${shortDate(c.loggedAt, now)}`;

/** Carries only the check-ins on this page. One that arrives while the PT is typing stays waiting. */
const Ids = ({ name, of }: { name: "open" | "shown"; of: CheckIn[] }) => <>{of.map((c) => <input type="hidden" name={name} value={c.id} />)}</>;
/** Clearing a check-in is always something the PT chooses, never a side effect of saving. */
function SaveButtons({ open, now, label, state, prefix }: { open: CheckIn[]; now: Date; label: string; state: FormState; prefix: string }) {
  if (!open.length) return <Submit>{label}</Submit>;
  if (open.length > 1) return (
    <>
      <Choices state={state} name="answers" prefix={prefix} type="checkbox" legend="Does this answer any of these?" hint="Anything you leave unticked stays waiting." options={open.map((c) => [c.id, subject(c, now)] as const)} />
      <Submit>{label}</Submit>
    </>
  );
  return (
    <>
      <Ids name="open" of={open} />
      <div class="actions"><Submit name="save" value="reply">Save as a reply</Submit><Submit class="secondary" name="save" value="only">{label} only</Submit></div>
    </>
  );
}

const LINKED = 4;
/** Each waiting check-in shown in full lists others, so a cap on both keeps the page from growing with their square. */
const FULL = 10;
const ROUTINE = 30;
/** The one being replied to and any ticked for it stay on the page, then the most urgent, which Today points to. */
function inFull(open: CheckIn[], note: FormState): CheckIn[] {
  const chosen = [note.values.open, note.values.answers].flat();
  const kept = new Set([...open.filter((c) => chosen.includes(c.id)), ...open.filter((c) => !chosen.includes(c.id))].slice(0, FULL));
  return open.filter((c) => kept.has(c));
}
/** One waiting check-in with everything a PT can do about it, so a reply always belongs to what it answers. */
function Waiting({ c, others, shown, exercises, base, now, note, isOpen, canEdit, canWrite }: {
  c: CheckIn; others: CheckIn[]; /** Routine check-ins the PT can also see here. */ shown: CheckIn[]; exercises: Exercise[];
  base: string; now: Date; note: FormState | null; isOpen: boolean; canEdit: boolean; canWrite: boolean;
}) {
  const prefix = `r-${c.id}-`;
  const state = note ?? { values: {}, errors: {} };
  return (
    <div class="waiting">
      <CheckInEntry c={c} now={now} isOpen />
      {canEdit && (
        <details class="reply" name="reply" open={isOpen}><summary>Reply<span class="vh">: {subject(c, now)}</span></summary>
          <ErrorSummary errors={state.errors} prefix={prefix} />
          <WriteForm action={`${base}/annotations#open`} canWrite={canWrite} label={`Reply: ${subject(c, now)}`}>
            <input type="hidden" name="open" value={c.id} /><Ids name="shown" of={shown} />
            <NoteFields state={state} exercises={exercises} prefix={prefix} />
            {others.length > 0 && <Choices state={state} name="answers" prefix={prefix} type="checkbox" legend="Does it answer anything else?" hint="Anything you leave unticked stays waiting." options={others.map((o) => [o.id, subject(o, now)] as const)} />}
            <Submit name="save" value="reply">Send reply</Submit>
          </WriteForm>
        </details>
      )}
      {canEdit && exercises.length > 0 && <p class="jump"><span>Change an exercise:</span> {exercises.slice(0, LINKED).map((x) => <a href={`${base}/exercises/${x.id}`}>{x.name}</a>)}{exercises.length > LINKED && <a href="#exercises">All exercises</a>}</p>}
      <WriteForm action={`${base}/looked`} canWrite={canWrite}>
        <Ids name="open" of={[c]} /><Ids name="shown" of={shown} />
        <Submit class="secondary">Mark as looked at<span class="vh">: {subject(c, now)}</span></Submit>
      </WriteForm>
    </div>
  );
}

function NoteFields({ state, exercises, prefix = "a-" }: { state: FormState; exercises: Exercise[]; prefix?: string }) {
  return (
    <>
      <Field state={state} name="body" prefix={prefix} label="Note" hint="Your client sees this. Say what you're changing and why, with only the health details you need. It stays in your notes if they stop sharing check-ins." maxlength={500} multiline />
      {exercises.length > 0 && <Select state={state} name="exerciseId" prefix={prefix} label="About" blank="The whole plan" options={exercises.map((x) => [x.id, x.name] as const)} />}
    </>
  );
}
const DoseFields = ({ state }: { state: FormState }) => (
  <>
    <div class="field-row pair">
      <Field state={state} name="sets" prefix="x-" label="Sets" type="number" min={1} max={20} width="short" />
      <Field state={state} name="reps" prefix="x-" label="Reps" maxlength={40} width="short" />
    </div>
    <Field state={state} name="tempo" prefix="x-" label="Speed" hint="Such as 4 seconds down." maxlength={60} required={false} />
  </>
);
const NameField = ({ state }: { state: FormState }) => <Field state={state} name="name" prefix="x-" label="Exercise name" maxlength={80} />;
const HowField = ({ state }: { state: FormState }) => <Field state={state} name="how" prefix="x-" label="How to do it" hint="A few plain words help someone who is nervous on their own." maxlength={600} required={false} multiline />;

const STATUS_TAG = { active: null, paused: "Paused", removed: "Taken out" } as const;
const ExerciseList = ({ exercises, base }: { exercises: Exercise[]; base: string | null }) => (
  <ul class="exercises" role="list">{exercises.map((x) => (
    <li>
      <h3>{x.name} {STATUS_TAG[x.status] && <span class="tag">{STATUS_TAG[x.status]}</span>}</h3>
      <Dose x={x} />
      {x.how && <p class="quiet words">{x.how}</p>}
      {base && <a href={`${base}/exercises/${x.id}`}>Change<span class="vh"> {x.name}</span></a>}
    </li>
  ))}</ul>
);

const LoggedState = ({ c, now }: { c: CheckIn; now: Date }) =>
  c.lookedAt ? <p class="quiet">{c.answeredBy ? "Replied to" : "Looked at"} {shortDate(c.lookedAt, now)}</p> : needsLook(c) ? <p class="review">Waiting for you</p> : null;
const CheckInEntry = ({ c, now, isOpen }: { c: CheckIn; now: Date; isOpen?: boolean }) => {
  const reasons = reviewReasons(c);
  return (
    <div class={!isOpen && reasons.length > 0 ? "entry marked" : "entry"}>
      <p><b>{METHOD_NAME[c.method]}</b> <time datetime={c.loggedAt}>{isOpen ? whenLogged(c.loggedAt, now) : shortDate(c.loggedAt, now)}</time></p>
      <Answers of={c} />
      {c.note && <p class="words quote">“{c.note}”</p>}
      {reasons.length > 0 && <p class="review">Marked: {reasons.join(". ")}</p>}
      {!isOpen && <LoggedState c={c} now={now} />}
    </div>
  );
};

/** One line for a routine week, so the weeks that were different stand out. What is waiting is shown in full above. */
function WeekLog({ detail, weeks, now, editable }: { detail: RehabDetail; weeks: number[]; now: Date; editable: boolean }) {
  const { plan } = detail;
  const logged = Map.groupBy(detail.checkIns, (c) => weekOf(plan.startDate, new Date(c.loggedAt)));
  const written = Map.groupBy(detail.annotations, (a) => a.week);
  return (
    <ol class="week-log card flush" role="list" reversed>
      {weeks.map((week) => (
        <li>
          <h3>Week {week}</h3>
          <div class="side">
            {logged.get(week)?.map((c) => needsLook(c) && !c.lookedAt && !plan.archivedAt
              ? <p class="entry"><b>{METHOD_NAME[c.method]}</b> <time datetime={c.loggedAt}>{shortDate(c.loggedAt, now)}</time> <a class="review" href="#open">Waiting for you</a></p>
              : <CheckInEntry c={c} now={now} />) ?? <p class="quiet">Nothing logged</p>}
          </div>
          {written.has(week) && <div class="side">
            {written.get(week)?.map((a) => (
              <div class="entry note">
                <p><b>{noteSubject(a, true)}</b> <time datetime={a.loggedAt}>{shortDate(a.loggedAt, now)}</time></p>
                <NoteText note={a} now={now} />
                {editable && <p><a href={`/pt/rehab/${plan.id}/annotations/${a.id}`}>Edit<span class="vh"> the week {week} note about {noteSubject(a, true)}</span></a></p>}
              </div>
            ))}
          </div>}
        </li>
      ))}
    </ol>
  );
}
/** Every week so far, newest first, so a gap shows as a gap. */
function allWeeks({ plan, annotations, checkIns }: RehabDetail, now: Date): number[] {
  const current = weekOf(plan.startDate, plan.archivedAt ? new Date(plan.archivedAt) : now);
  const last = Math.max(1, current, ...annotations.map((a) => a.week), ...checkIns.map((c) => weekOf(plan.startDate, new Date(c.loggedAt))));
  return Array.from({ length: last }, (_, i) => last - i);
}

const JUST_NOW = 5 * 60_000;
/** What the PT just did, in words, and what to do next. */
function Done({ saved, detail, open, next, now }: { saved: string | undefined; detail: RehabDetail; open: CheckIn[]; next: ClientRow | null; now: Date }) {
  const message = saved && SAVED[saved];
  if (!message) return null;
  const { plan, checkIns } = detail;
  const note = detail.annotations[0];
  const change = (saved === "reply" || saved === "exercise") && note?.change && now.getTime() - Date.parse(note.loggedAt) < JUST_NOW ? `${noteSubject(note, true)}: ${note.change}` : null;
  const isHandled = saved === "reply" || saved === "looked";
  return (
    <div class="notice good done" id="saved" role="status">
      <p>{change && <><b>{change}</b> </>}{message}{isHandled && open.length > 0 && ` ${open.length} more waiting here.`}</p>
      {isHandled && open.length === 0 && (next
        ? <p><a class="button small" href={`/pt/rehab/${next.plan.id}`}>Next: {next.plan.clientLabel}, {next.status.label.toLocaleLowerCase("en-GB")}</a></p>
        : <p>Nobody else is waiting. <a href="/pt">Back to Today</a></p>)}
      {saved === "note" && checkIns.length === 0 && <p><a href={`/pt/rehab/${plan.id}/preview`}>See what your client sees</a></p>}
    </div>
  );
}

export function RehabPage({ page, detail, now, edit, status, note, exercise, access = { values: {}, errors: {} }, saved, showAll, next = null, clients = null }: {
  page: PageInfo; detail: RehabDetail; now: Date; edit: "ok" | "archived" | "over_cap"; status: CaseloadStatus;
  note: FormState; exercise: FormState; /** For the email address a client is invited at. */ access?: FormState; saved: string | undefined; showAll: boolean; /** The next client waiting, if this one no longer is. */ next?: ClientRow | null; /** This PT's client accounts, when accounts are on. */ clients?: Access[] | null;
}) {
  const { plan, checkIns } = detail;
  const base = `/pt/rehab/${plan.id}`;
  const due = nextDue(plan, checkIns);
  const onPlan = detail.exercises.filter((x) => x.status !== "removed");
  const takenOut = detail.exercises.filter((x) => x.status === "removed");
  const today = clientStatus(plan, checkIns, now, undefined, onPlan.length > 0);
  const open = edit === "archived" ? [] : openCheckIns(checkIns);
  const canEdit = edit === "ok";
  const weeks = allWeeks(detail, now);
  const shownWeeks = showAll ? weeks : weeks.slice(0, WEEKS_SHOWN);
  // Newest first. Replying or marking clears these too, and the rest wait for a later one.
  const shown = checkIns.filter((c) => !c.lookedAt && !needsLook(c) && shownWeeks.includes(weekOf(plan.startDate, new Date(c.loggedAt)))).slice(0, ROUTINE);
  const isNew = canEdit && !plan.withdrawnAt && (onPlan.length === 0 || detail.annotations.length === 0) && checkIns.length === 0;
  const isAdding = saved === "exercise-added";
  // A reply that could not be saved opens again under the check-in it was for.
  const hasNoteErrors = Object.keys(note.errors).length > 0;
  const replyingTo = hasNoteErrors ? open.find((c) => c.id === note.values.open) : undefined;
  const full = inFull(open, hasNoteErrors ? note : blankNote);
  const more = open.filter((c) => !full.includes(c));
  const isLate = today.kind === "late";
  const progress = <section class="card" aria-labelledby="progress"><h2 id="progress" class="vh">Progress</h2><ProgressView detail={detail} now={now} /></section>;
  const writeNote = canEdit && (
    <section class="card note-form" id="annotate" aria-label="Write a note">
      <details open={isNew || isLate || (hasNoteErrors && !replyingTo)}><summary>{isNew ? "Write a first note" : "Write a note"}</summary>
        {!replyingTo && <ErrorSummary errors={note.errors} prefix="a-" />}
        <WriteForm action={`${base}/annotations#annotate`} canWrite={page.canWrite} label="Write a note">
          <NoteFields state={replyingTo ? { values: {}, errors: {} } : note} exercises={onPlan} />
          <Submit>Save note</Submit>
        </WriteForm>
        {onPlan.length > 0 && <p class="quiet">A note doesn't change the exercises{open.length > 0 && ", and it leaves anything waiting where it is"}.</p>}
      </details>
    </section>
  );
  const facts = (
    <section class="card plain plan-facts" aria-labelledby="plan"><h2 id="plan">Plan</h2>
        <PlanFacts plan={plan} now={now} forPt />
        {plan.aboveCap && <p class="words"><b>If pain goes above {plan.painCap}:</b> {plan.aboveCap}</p>}
        <p>{edit === "archived" ? "Check-ins are closed." : ukDay(new Date(due)) < ukDay(now) ? `Regular check-in due since ${shortDate(due, now)}.` : `Next regular check-in: ${shortDate(due, now)}.`}</p>
        {canEdit && <p><a href={`${base}/edit`}>Edit the plan</a></p>}
      </section>
  );
  const exercises = (
    <section class="card plain" aria-labelledby="exercises"><h2 id="exercises">Exercises</h2>
      {onPlan.length ? <ExerciseList exercises={onPlan} base={canEdit ? base : null} /> : <p>No exercises yet.</p>}
      {takenOut.length > 0 && <details><summary>Taken out ({takenOut.length})</summary><ExerciseList exercises={takenOut} base={canEdit ? base : null} /></details>}
      {canEdit && (
        <details id="add-exercise" open={isAdding || onPlan.length === 0 || Object.keys(exercise.errors).length > 0}><summary>Add an exercise</summary>
          {isAdding && <Saved message={`${onPlan.at(-1)?.name ?? "Exercise"} added. ${onPlan.length} on the plan.`} />}
          <ErrorSummary errors={exercise.errors} prefix="x-" />
          <WriteForm action={`${base}/exercises#add-exercise`} canWrite={page.canWrite} label="Add an exercise"><NameField state={exercise} /><DoseFields state={exercise} /><HowField state={exercise} /><Submit>Add exercise</Submit></WriteForm>
        </details>
      )}
    </section>
  );
  return (
    <Layout page={page} title={titled({ values: {}, errors: { ...note.errors, ...exercise.errors, ...access.errors } }, `${plan.clientLabel}: ${plan.title}`)} description="A client's rehab plan, annotations and check-ins." isPrivate area="pt">
      <p class="crumb"><a href="/pt/rehab">Rehab plans</a></p>
      {!isAdding && <Done saved={saved} detail={detail} open={open} next={next} now={now} />}
      <div class="title-row">
        <div><h1>{plan.clientLabel}</h1><p class="intro">{plan.title}, {stage(plan, now)} <Status status={today} /> {plan.isExample && <ExampleTag />}</p></div>
        {!plan.clientLeftAt && <div class="actions"><a class="button secondary" href={`${base}/preview`}>See what your client sees</a></div>}
      </div>
      {edit === "archived" && <p class="notice">Archived on {formatDate(plan.archivedAt!)}. This plan is read-only and does not count towards your cap.{clients && ` It will be deleted on ${formatDate(planDeletedAt(plan)!)}.`}</p>}
      {plan.clientLeftAt && <p class="notice"><b>Your client deleted their account on {formatDate(plan.clientLeftAt)}.</b> Their check-ins are gone. <a href="#copy">Save a copy</a> of your plan and notes before they're deleted.{detail.copies.check_ins && ` ${DELETE_SAVED}`}</p>}
      {edit === "over_cap" && <CaseloadNotice status={status} />}
      {plan.withdrawnAt && <p class="notice"><b>Consent withdrawn on {shortDate(plan.withdrawnAt, now)}.</b> You can't see their check-ins, including any that were waiting for you. {edit !== "archived" && "Contact them directly. When you've finished, archive the plan. "}{withdrawnText("theirs", plan.withdrawnAt, now)}{detail.copies.check_ins && ` ${DELETE_SAVED}`}</p>}
      <div class="split plan-page">
        <div class="stack-gap">
          {isNew && (
            <section class="card setup" aria-labelledby="setup"><h2 id="setup">Get this plan ready</h2>
              <ol>
                <li><a href="#add-exercise">Add the exercises</a>{onPlan.length > 0 && ` (${onPlan.length} so far)`}</li>
                <li><a href="#annotate">Write a first note</a> to say what this week is for{detail.annotations.length > 0 && " (done)"}</li>
                <li>Check it with <a href={`${base}/preview`}>your client's view</a>{clients ? <>, then <a href="#access">invite them</a></> : ". Clients will be able to open their own plan once accounts are added"}.</li>
              </ol>
            </section>
          )}
          {open.length > 0 && (
            <section class="card attention" aria-labelledby="open"><h2 id="open">Waiting for you{open.length > 1 && ` (${open.length})`}</h2>
              {full.map((c, i) => <Waiting c={c} others={full.filter((o) => o !== c)} shown={shown} exercises={onPlan} base={base} now={now} canEdit={canEdit} canWrite={page.canWrite}
                note={replyingTo === c ? note : null} isOpen={replyingTo ? replyingTo === c : i === 0} />)}
              {more.length > 0 && <>
                <p><b>{more.length === 1 ? "1 more is waiting. It appears" : `${more.length} more are waiting. They appear`} here as you deal with these.</b></p>
                <ul>{more.map((c) => <li>{subject(c, now)}</li>)}</ul>
              </>}
              <p class="quiet">Mark it as looked at if you've spoken to them another way. Either way, they can see that you've looked.</p>
            </section>
          )}
          {isLate && edit !== "archived" && <p class="notice late">{lateText(today, now)}</p>}
          {isNew ? <>{exercises}{writeNote}</> : <>{!plan.withdrawnAt && progress}{writeNote}</>}
          {/* Beside the exercises when there is room, so neither column is left half empty. */}
          {open.length === 0 && !isNew && facts}
        </div>
        <div class="stack-gap plan-side">
          {!isNew && exercises}
          {clients && edit !== "archived" && <ClientAccess page={page} plan={plan} clients={clients} state={access} now={now} />}
          {clients && <SaveCopy detail={detail} now={now} />}
          {(open.length > 0 || isNew) && facts}
        </div>
      </div>
      {!isNew && <section class="plan-weeks" id="weeks" aria-labelledby="weeks-h"><h2 id="weeks-h">Week by week</h2>
        <WeekLog detail={detail} weeks={shownWeeks} now={now} editable={canEdit} />
        {!showAll && weeks.length > WEEKS_SHOWN && <p><a href={`${base}?weeks=all#weeks`}>Show all {weeks.length} weeks</a></p>}
      </section>}
      {edit !== "archived" && (
        <details class="archive" id="archive"><summary>Archive this plan</summary>
          {open.length > 0 && <p class="review">Still waiting for you: {open.map((c) => subject(c, now)).join("; ")}.</p>}
          <p>It becomes read-only, your client can no longer check in, and it stops counting towards your cap. This cannot be undone.{clients && ` It's deleted after ${KEEP.archivedMonths} months, so save a copy if you may need it for longer.`}</p>
          <WriteForm action={`${base}/archive`} canWrite={page.canWrite}>
            <Ids name="open" of={open} />
            <label class="check"><input type="checkbox" name="confirm" value="yes" required /> <span>I understand this plan cannot be reopened</span></label>
            <Submit class="secondary">Archive plan</Submit>
          </WriteForm>
        </details>
      )}
    </Layout>
  );
}

export function RehabFormPage({ page, state, plan, isStartLocked, was }: { page: PageInfo; state: FormState; plan: RehabPlan | null; isStartLocked: boolean; was?: Form[string] }) {
  const title = plan ? "Edit the plan" : "Create a rehab plan";
  return (
    <Layout page={page} title={titled(state, title)} description="Set a client's goal, limits and check-in methods." isPrivate area="pt" narrow>
      <p class="crumb"><a href={plan ? `/pt/rehab/${plan.id}` : "/pt/rehab"}>{plan ? `Back to ${plan.clientLabel}` : "Rehab plans"}</a></p>
      <h1>{title}</h1>
      <ErrorSummary errors={state.errors} />
      <WriteForm action={plan ? `/pt/rehab/${plan.id}/edit` : "/pt/rehab/new"} canWrite={page.canWrite}>
        {typeof was === "string" && <input type="hidden" name="was" value={was} />}
        <Field state={state} name="clientLabel" label="Client reference" hint="Use a reference you will recognise, not a full name." maxlength={40} />
        <Field state={state} name="title" label="Plan title" hint="Such as Knee strength and stairs." maxlength={80} />
        <Field state={state} name="goal" label="Goal" hint="What the client wants to be able to do." maxlength={300} multiline />
        <div class="field-row">
          {isStartLocked
            ? <div class="field"><p class="label">Start date</p><p class="fixed">{formatDate(plan!.startDate)}. Fixed now that check-ins or notes are logged.</p></div>
            : <Field state={state} name="startDate" label="Start date" type="date" width="short" />}
          <Field state={state} name="sessionsPerWeek" label="Sessions a week" type="number" min={1} max={14} width="short" />
          <Field state={state} name="checkInEveryDays" label="Days between check-ins" type="number" min={1} max={31} width="short" />
        </div>
        <Field state={state} name="painCap" label="Pain cap" hint="The highest pain you're happy for them to work at, from 0 to 10. Anything above it is marked for you." type="number" min={0} max={10} />
        {plan && <Field state={state} name="why" label="If you've changed the pain cap, tell your client why" maxlength={500} required={false} multiline />}
        <Field state={state} name="aboveCap" label="What should they do if pain goes above it?" hint="Your words, shown beside their exercises. Bridgeway never adds advice of its own." maxlength={300} required={false} multiline />
        <Choices state={state} name="methods" legend="Other ways to check in" hint="A regular check-in and the flare-up flag are always on." type="checkbox" options={[["pulse", "Quick check-in"], ["symptoms", "Symptoms after a session"]]} />
        {!plan && page.hasAccounts && <div class="field">
          {state.errors.invented && <p class="error" id="invented-error">{state.errors.invented}</p>}
          <label class="check"><input id="invented" type="checkbox" name="invented" value="yes" checked={state.values.invented === "yes"} aria-describedby={state.errors.invented ? "invented-error" : undefined} aria-invalid={state.errors.invented ? "true" : undefined} /> <span>This client is invented. Changing a real person's name doesn't count.</span></label>
        </div>}
        <Submit>{plan ? "Save changes" : "Create rehab plan"}</Submit>
      </WriteForm>
    </Layout>
  );
}

export function NotePage({ page, detail, note, state }: { page: PageInfo; detail: RehabDetail; note: Annotation; state: FormState }) {
  const { plan } = detail;
  const base = `/pt/rehab/${plan.id}`;
  return (
    <Layout page={page} title={titled(state, "Edit a note")} description="Edit a note on a rehab plan." isPrivate area="pt" narrow>
      <p class="crumb"><a href={base}>Back to {plan.clientLabel}</a></p>
      <h1>Edit a note</h1>
      <p class="intro">For {plan.clientLabel}, {plan.title}. Written {formatDate(note.loggedAt)}.</p>
      <ErrorSummary errors={state.errors} prefix="a-" />
      <WriteForm action={`${base}/annotations/${note.id}`} canWrite={page.canWrite}>
        {note.change && <p class="change">{note.change}</p>}
        <NoteFields state={state} exercises={detail.exercises} />
        <Submit>Save changes</Submit>
      </WriteForm>
      <details class="archive"><summary>Remove this note</summary>
        <p>Your client will no longer see it. Any change to the exercises stays as it is.</p>
        <WriteForm action={`${base}/annotations/${note.id}/remove`} canWrite={page.canWrite}><Submit class="secondary">Remove note</Submit></WriteForm>
      </details>
    </Layout>
  );
}

export function ExercisePage({ page, detail, exercise, state, now, was }: { page: PageInfo; detail: RehabDetail; exercise: Exercise; state: FormState; now: Date; was: Form[string] }) {
  const { plan } = detail;
  const open = openCheckIns(detail.checkIns);
  const base = `/pt/rehab/${plan.id}`;
  return (
    <Layout page={page} title={titled(state, `Change ${exercise.name}`)} description="Change, pause or take out an exercise." isPrivate area="pt" narrow>
      <p class="crumb"><a href={base}>Back to {plan.clientLabel}</a></p>
      <h1>Change {exercise.name}</h1>
      <p class="intro">For {plan.clientLabel}, {plan.title}. Your client is told what changed.</p>
      {/* In full, because a reply from this page clears them. */}
      {open.length > 0 && <section class="card attention" aria-labelledby="open"><h2 id="open">Waiting for you</h2>{open.map((c) => <CheckInEntry c={c} now={now} isOpen />)}</section>}
      <ErrorSummary errors={state.errors} prefix="x-" />
      <WriteForm action={`${base}/exercises/${exercise.id}`} canWrite={page.canWrite}>
        {typeof was === "string" && <input type="hidden" name="was" value={was} />}
        <Choices state={state} name="status" prefix="x-" legend="For now, this exercise is" options={[["active", "On the plan"], ["paused", "Paused"], ["removed", "Taken out"]]} even />
        <DoseFields state={state} />
        <Field state={state} name="why" prefix="x-" label="Tell your client why" maxlength={500} required={false} multiline />
        <details class="more" open={Boolean(state.errors.name || state.errors.how)}><summary>Name and instructions</summary><NameField state={state} /><HowField state={state} /></details>
        <SaveButtons open={open} now={now} label="Save changes" state={state} prefix="x-" />
      </WriteForm>
    </Layout>
  );
}
