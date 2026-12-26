import { formatTime, shortDate, ukDay, weekOf } from "../domain/dates.ts";
import { needsLook, nextDue, openCheckIns, reviewReasons } from "../domain/review.ts";
import type { Annotation, CheckIn, CheckInMethod, Exercise, RehabPlan } from "../domain/types.ts";
import { PULSE, SYMPTOMS } from "../domain/validation.ts";
import type { RehabDetail } from "../db/rehab.ts";
import { Choices, ErrorSummary, Field, numbers, Submit, titled, WriteForm, type FormState } from "./forms.tsx";
import { ExampleTag, Layout, type PageInfo } from "./layout.tsx";
import { ProgressView } from "./progress.tsx";
import { Answers, Dose, METHOD_NAME, noteSubject, NoteText, PlanFacts, Urgent } from "./rehab.tsx";

const WEEK = 7 * 86_400_000;
const LINK: Record<CheckInMethod, [string, string]> = {
  flare_up: ["Something feels worse", "Flag a flare-up to your PT."],
  symptoms: ["Symptoms after a session", "Swelling, stiffness or anything else you noticed."],
  questionnaire: ["Regular check-in", "Five short questions."],
  pulse: ["Quick check-in", "Three quick questions."],
};
const ORDER: CheckInMethod[] = ["flare_up", "questionnaire", "symptoms"];
const optionPairs = (o: Record<string, string>) => Object.entries(o);

/** Sent, looked at and replied to are different things, and the app only claims the one it knows. */
const HIDDEN = "Your PT can't open this, because you withdrew consent";
function stateOf(c: CheckIn, now: Date, isClosed: boolean, isHidden: boolean): string {
  if (c.lookedAt) return `Your PT ${c.answeredBy ? "replied to" : "looked at"} this on ${shortDate(c.lookedAt, now)}`;
  if (isHidden) return HIDDEN;
  if (isClosed) return `Sent ${shortDate(c.loggedAt, now)}, before this plan closed`;
  return needsLook(c) ? "Your PT hasn't looked at this yet" : `Sent ${shortDate(c.loggedAt, now)}`;
}

/** Tells the client how far this one has got, so refreshing the page they are on is enough. */
const Receipt = ({ c, reply, now }: { c: CheckIn; reply: Annotation | undefined; now: Date }) => (
  <section class="card receipt" aria-labelledby="receipt">
    {/* Only a quiet check-in gets the picture. Nobody in pain should be congratulated. */}
    {!needsLook(c) && !c.lookedAt && <div class="scene"><img src="/art/bridge.svg" alt="" width="2880" height="1000" /></div>}
    <h2 id="receipt" tabindex={-1} autofocus>{c.answeredBy ? "Your PT has replied" : c.lookedAt ? "Your PT has looked at this" : "Sent to your PT"}</h2>
    <p>{METHOD_NAME[c.method]}, {ukDay(new Date(c.loggedAt)) === ukDay(now) ? "today" : shortDate(c.loggedAt, now)} at {formatTime(c.loggedAt)}</p>
    <Answers of={c} />
    {c.note && <p class="words quote">“{c.note}”</p>}
    {reply && <div class="entry note"><p><b>{noteSubject(reply)}</b> <time datetime={reply.loggedAt}>{shortDate(reply.loggedAt, now)}</time></p><NoteText note={reply} now={now} /></div>}
    {!c.lookedAt && <p>Your PT sees this when they next open Bridgeway. This page will show when they've looked. Made a mistake? Send it again and say so in the note.</p>}
    <Urgent />
  </section>
);

const SENT: Record<CheckInMethod, string> = { questionnaire: "regular check-in", pulse: "quick check-in", symptoms: "symptoms", flare_up: "flare-up" };
/** Answers "has my PT seen it?" without scrolling. What is still waiting always comes before what has been seen. */
function SeenLine({ waiting, seen, isHidden, now }: { waiting: CheckIn[]; seen: CheckIn | undefined; isHidden: boolean; now: Date }) {
  const first = waiting[0] ?? seen;
  if (!first) return null;
  return (
    <a class="seen" href="#sent">Your {SENT[first.method]}, {shortDate(first.loggedAt, now)}. <b>{first.lookedAt ? `Your PT ${first.answeredBy ? "replied" : "looked at this"} on ${shortDate(first.lookedAt, now)}` : isHidden ? HIDDEN : "Your PT hasn't looked at this yet"}</b>{waiting.length > 1 && `, and ${waiting.length - 1} more`}.</a>
  );
}

const NoteEntry = ({ note, now }: { note: Annotation; now: Date }) => (
  <div class="entry note"><p><b>{noteSubject(note)}</b> <time datetime={note.loggedAt}>{shortDate(note.loggedAt, now)}</time></p><NoteText note={note} now={now} /></div>
);
const SentList = ({ checkIns, notes, isClosed, isHidden, now }: { checkIns: CheckIn[]; /** Replies to show in full. */ notes: Annotation[]; isClosed: boolean; isHidden: boolean; now: Date }) => (
  <ul role="list">{checkIns.map((c) => { const reply = notes.find((n) => n.id === c.answeredBy); return (
    <li><p><b>{METHOD_NAME[c.method]}</b> <time datetime={c.loggedAt}>{shortDate(c.loggedAt, now)}</time></p><Answers of={c} />{c.note && <p class="words quote">“{c.note}”</p>}<p class="quiet">{stateOf(c, now, isClosed, isHidden)}</p>{reply && <div class="from-pt"><NoteText note={reply} now={now} /></div>}</li>
  ); })}</ul>
);
const PulseFields = ({ state }: { state: FormState }) => <>{Object.entries(PULSE).map(([key, q]) => <Choices state={state} name={key} legend={q.label} options={optionPairs(q.options)} even />)}</>;
const painLimit = (cap: number) => (cap === 0 ? "Your PT wants these to stay free of pain." : `Your PT wants pain to stay at ${cap} out of 10 or below while you do them.`);

function ExerciseCard({ x, place, notes, top, now }: { x: Exercise; /** Such as 1 of 3, for the ones to do. */ place: string | null; notes: Annotation[]; /** Already shown in full at the top of the page. */ top: Annotation | undefined; now: Date }) {
  const latest = notes.find((n) => n.exerciseId === x.id);
  return (
    <li class={x.status}>
      {place && <p class="place">{place}</p>}
      <h3>{x.name}</h3>
      {x.status === "active" ? <><Dose x={x} />{x.how && <p class="words">{x.how}</p>}</>
        : <p class="stand">{x.status === "paused" ? "Paused by your PT. Leave this one out for now." : `Taken out by your PT, ${shortDate(x.changedAt!, now)}. You don't need to do this one.`}</p>}
      {latest && (latest === top ? <p class="quiet">{latest.change ? "Changed" : "Note"} {shortDate(latest.loggedAt, now)}, at the top of this page</p>
        : <div class="from-pt"><p class="quiet">{latest.change ? "Changed" : "Note"} {shortDate(latest.loggedAt, now)}</p><NoteText note={latest} now={now} /></div>)}
    </li>
  );
}

export function ClientPage({ page, detail, now, mode, sent }: { page: PageInfo; detail: RehabDetail; now: Date; /** A PT looking at the page cannot send from it. */ mode: "client" | "pt" | /** The client, before they agree to share check-ins or after they change their mind. */ "read"; sent: boolean }) {
  const { plan, annotations, checkIns } = detail;
  const isPt = mode === "pt";
  const canSend = mode === "client";
  const isClosed = plan.archivedAt !== null;
  const notStarted = plan.startDate > ukDay(now);
  const at = now.getTime();
  const isRecent = (iso: string | null) => iso !== null && at - Date.parse(iso) < WEEK;
  const exercises = detail.exercises.filter((x) => x.status !== "removed" || isRecent(x.changedAt));
  const checkIn = (m: CheckInMethod) => `/client/${plan.id}/check-in/${m}`;
  const toDo = exercises.filter((x) => x.status === "active");
  // "Compared with last time" means nothing the first time, so the first check-in is the one with scores in it.
  const isFirst = checkIns.length === 0;
  const hasPulse = plan.methods.includes("pulse") && !notStarted && !isFirst;
  const due = nextDue(plan, checkIns);
  const isDue = ukDay(new Date(due)) <= ukDay(now);
  const ways = ORDER.filter((m) => plan.methods.includes(m) && (hasPulse || notStarted || m !== "questionnaire"));
  const about = (m: CheckInMethod) => (m === "questionnaire" ? (isDue ? "Due now. Five short questions." : `Five short questions. Next due ${shortDate(due, now)}.`) : LINK[m][1]);
  // Anything still waiting for the PT stays in view, however old it is.
  const isShown = (c: CheckIn, i: number) => i < 2 || (!isClosed && !c.lookedAt && needsLook(c));
  const newest = checkIns.filter(isShown);
  const earlier = checkIns.filter((c, i) => !isShown(c, i)).slice(0, 5);
  const receipt = sent ? checkIns[0] : undefined;
  // The newest note is shown once, in the receipt if it answers that and otherwise under "From your PT".
  const reply = annotations.find((a) => a.id === receipt?.answeredBy);
  const recent = isClosed ? undefined : annotations.find((a) => isRecent(a.loggedAt));
  const lead = recent === reply ? undefined : recent;
  const top = lead ?? reply;
  const answered = lead && checkIns.find((c) => c.answeredBy === lead.id);
  const others = isClosed ? [] : openCheckIns(checkIns).filter((c) => c !== receipt);
  const seen = isClosed || receipt ? undefined : checkIns.find((c) => needsLook(c) && isRecent(c.lookedAt));
  const notes = annotations.filter((a) => a !== top);
  const isHidden = plan.withdrawnAt !== null;
  const list = { notes, isClosed, isHidden, now };
  const quick = hasPulse
    ? <WriteForm action={checkIn("pulse")} canWrite={!isPt} off="Only your client can send this." label="Quick check-in">
        <PulseFields state={{ values: {}, errors: {} }} />
        {page.canWrite && <details><summary>Add a note</summary><Field state={{ values: {}, errors: {} }} name="note" label="Anything to add" maxlength={500} required={false} multiline /></details>}
        <Submit class="big">Send to my PT</Submit>
      </WriteForm>
    : !notStarted && <><p>{LINK.questionnaire[1]}</p>{isPt ? null : <a class="button big" href={checkIn("questionnaire")}>Check in</a>}</>;
  return (
    <Layout page={page} title="Your rehab plan" description="Your progress, exercises, notes from your PT and check-ins." isPrivate area={isPt ? "pt" : "client"}
      preview={isPt ? <>This is what your client sees. <a href={`/pt/rehab/${plan.id}`}>Back to {plan.clientLabel}</a></> : "An example plan. Try a check-in: nothing you tap is kept."}>
      {receipt && <Receipt c={receipt} reply={reply} now={now} />}
      <h1>{plan.title}</h1>
      <p class="intro">{notStarted ? `Starts ${shortDate(plan.startDate, now)}` : `Week ${weekOf(plan.startDate, isClosed ? new Date(plan.archivedAt!) : now)}`}. Your goal: {plan.goal} {plan.isExample && <ExampleTag />}</p>
      {isClosed && <><p class="notice">This plan is closed, so check-ins are off. You can still read it.</p><Urgent /></>}
      {!isClosed && (
        <section class={lead && lead.body.length > 200 ? "card this-week long" : "card this-week"} aria-labelledby="week">
          <SeenLine waiting={others} seen={seen} isHidden={isHidden} now={now} />
          {lead && <div class="lead-note"><h2 id="week">From your PT, {shortDate(lead.loggedAt, now)}</h2><p class="quiet">{answered ? `Reply to your ${SENT[answered.method]}` : noteSubject(lead)}</p><NoteText note={lead} now={now} /></div>}
          <div class="jobs">{lead ? <h3>This week</h3> : <h2 id="week">This week</h2>}
            <p><b>{plan.sessionsPerWeek} {plan.sessionsPerWeek === 1 ? "session" : "sessions"}.</b> {painLimit(plan.painCap)}</p>
            <div class="actions">
              {toDo.length > 0 && <a class="button" href="#ex">See my {toDo.length === 1 ? "exercise" : `${toDo.length} exercises`}</a>}
              {canSend && !notStarted && !receipt && <a class="button secondary" href="#checkin">Say how it went</a>}
              {canSend && <a class="button secondary" href={checkIn("flare_up")}>Something feels worse</a>}
            </div>
          </div>
        </section>
      )}
      <section aria-labelledby="ex"><h2 id="ex">Your exercises</h2>
        {plan.aboveCap && !isClosed && <div class="above-cap"><h3>If pain goes above {plan.painCap}</h3><p class="words">{plan.aboveCap}</p><p class="quiet">Written by your PT on {shortDate(plan.aboveCapAt!, now)}.</p></div>}
        {exercises.length ? <ul class="exercises" role="list">{exercises.map((x) => <ExerciseCard x={x} place={x.status === "active" && toDo.length > 1 ? `${toDo.indexOf(x) + 1} of ${toDo.length}` : null} notes={annotations} top={top} now={now} />)}</ul> : <p>Your PT hasn't added any exercises yet.</p>}
      </section>
      <div class="split client-top">
        {!isClosed && mode === "read" && (
          <section class="card check-in" aria-labelledby="checkin"><h2 id="checkin">Check-ins are off</h2>
            <Urgent />
            <p>To tell your PT how it's going here, you first need to agree to share your check-ins with them. You can read your plan either way.</p>
            <a class="button" href="/consent">Read and decide</a>
          </section>
        )}
        {!isClosed && mode !== "read" && (
          <section class="card check-in" aria-labelledby="checkin">
            <h2 id="checkin">{notStarted ? "Tell your PT something" : isFirst ? "Your first check-in" : "How did today feel?"}</h2>
            <Urgent />
            {receipt && quick ? <details><summary>Check in again</summary>{quick}</details> : quick}
            <ul class="ways" role="list">{ways.map((m) => { const text = <><b>{LINK[m][0]}</b><small>{about(m)}</small></>; return <li>{isPt ? <span>{text}</span> : <a href={checkIn(m)}>{text}</a>}</li>; })}</ul>
          </section>
        )}
        <div class="stack-gap">
          <section class="card plain sent" aria-labelledby="sent"><h2 id="sent">What you've sent</h2>
            {isFirst ? <p>Nothing yet. Your check-ins will be listed here.</p> : (
              <>
                <SentList checkIns={newest} {...list} />
                {earlier.length > 0 && <details><summary>Earlier check-ins</summary><SentList checkIns={earlier} {...list} /></details>}
              </>
            )}
          </section>
          {!isFirst && <section class="card plain" aria-labelledby="progress"><h2 id="progress" class="vh">Your progress</h2><ProgressView detail={detail} now={now} isClient /></section>}
        </div>
      </div>
      {(notes.length > 0 || !top) && <section aria-labelledby="notes"><h2 id="notes">{top ? "Earlier notes from your PT" : "Notes from your PT"}</h2>
        {notes.length === 0 && <p>No notes yet.</p>}
        <div class="note-list">{notes.slice(0, 3).map((a) => <NoteEntry note={a} now={now} />)}</div>
        {notes.length > 3 && <details><summary>Older notes</summary><div class="note-list">{notes.slice(3).map((a) => <NoteEntry note={a} now={now} />)}</div></details>}
      </section>}
      <details class="about-plan"><summary>About your plan</summary><PlanFacts plan={plan} now={now} /></details>
    </Layout>
  );
}

export function CheckInPage({ page, plan, method, state, notSent }: { page: PageInfo; plan: RehabPlan; method: CheckInMethod; state: FormState; /** Why a complete check-in was turned away. */ notSent?: string }) {
  const pain = <Choices state={state} name="pain" legend="Pain" ends={["0 is no pain", "10 is the worst you can imagine"]} options={numbers(0, 10)} scale />;
  const [title] = LINK[method];
  return (
    <Layout page={page} title={notSent ? `Error: ${title}` : titled(state, title)} description="Log how your rehab is going." isPrivate area="client" narrow preview="An example check-in. Nothing you tap is kept, and no PT receives it.">
      <p class="crumb"><a href={`/client/${plan.id}`}>Your rehab plan</a></p>
      <h1>{title}</h1>
      <Urgent />
      <ErrorSummary errors={state.errors} />
      {notSent && <div class="error-summary" role="alert" tabindex={-1} autofocus><h2>Your check-in was not sent</h2><p>{notSent}</p></div>}
      <WriteForm action={`/client/${plan.id}/check-in/${method}`} canWrite>
        {method === "questionnaire" && <>
          {pain}
          <Choices state={state} name="effort" legend="Effort" ends={["1 is very easy", "10 is the most you could do"]} options={numbers(1, 10)} scale />
          <Choices state={state} name="completion" legend="How much of your plan did you do?" options={[["0", "None"], ["25", "A quarter"], ["50", "Half"], ["75", "Most"], ["100", "All"]]} />
          <Choices state={state} name="fatigue" legend="Tiredness" ends={["0 is fresh", "10 is exhausted"]} options={numbers(0, 10)} scale />
          <Choices state={state} name="confidence" legend="Confidence with the exercises" ends={["0 is not confident", "10 is fully confident"]} options={numbers(0, 10)} scale />
        </>}
        {method === "pulse" && <PulseFields state={state} />}
        {method === "symptoms" && <Choices state={state} name="tags" legend="What you noticed" hint="Choose all that apply." type="checkbox" options={optionPairs(SYMPTOMS)} />}
        {method === "flare_up" && pain}
        {page.canWrite && <Field state={state} name="note" label="Anything to add" maxlength={500} required={false} multiline />}
        <Submit class="big">Send to my PT</Submit>
      </WriteForm>
    </Layout>
  );
}

/** Shown on the public preview in place of a receipt. Nothing here was stored. */
export function ExampleSentPage({ page, plan, method, answers }: { page: PageInfo; plan: RehabPlan; method: CheckInMethod; answers: Record<string, unknown> }) {
  const reasons = reviewReasons({ method, answers, painCap: plan.painCap });
  return (
    <Layout page={page} title="Example check-in" description="What a PT would see from an example check-in." isPrivate area="client" preview="An example. Nothing you tapped was kept.">
      <h1>No PT has received this</h1>
      <p class="intro">It was an example, and nothing was kept. On a real plan, this is what would happen next.</p>
      <Urgent />
      <div class="two">
        <section class="card"><h2>What you tapped</h2><p><b>{METHOD_NAME[method]}</b></p><Answers of={{ method, answers }} /></section>
        <section class="card"><h2>What your PT would see</h2>
          {reasons.length > 0
            ? <><p><span class="pill review">{reasons[0]}</span></p>{reasons.length > 1 && <p>Also marked: {reasons.slice(1).join(". ")}</p>}<p>You'd stay near the top of their list until they looked or replied, and your page would show when they had.</p></>
            : <><p><span class="pill ok">Up to date</span></p><p>It would join this week's log. Nothing you tapped is marked for a closer look, and your PT could still read it at any time.</p></>}
        </section>
      </div>
      <div class="actions"><a class="button" href={`/pt/rehab/${plan.id}`}>See this client from the PT's side</a><a class="button secondary" href={`/client/${plan.id}`}>Back to the example plan</a></div>
    </Layout>
  );
}

export const ClosedPage = ({ page, plan, note }: { page: PageInfo; plan: RehabPlan; note: string }) => (
  <Layout page={page} title="This plan is closed" description="Check-ins are off for this plan." isPrivate area="client" narrow>
    <h1>Your check-in was not sent</h1>
    <p class="intro">Your PT has closed this plan, so it no longer takes check-ins. Please contact them directly.</p>
    <Urgent />
    {note && <section class="card"><h2>What you wrote</h2><p class="words">{note}</p></section>}
    <p><a href={`/client/${plan.id}`}>Read your plan</a></p>
  </Layout>
);
