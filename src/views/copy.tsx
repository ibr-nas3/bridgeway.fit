import type { Child } from "hono/jsx";
import { raw } from "hono/html";
import type { RehabDetail } from "../db/rehab.ts";
import { formatDate, formatTime, ukDay, weekOf } from "../domain/dates.ts";
import { reviewReasons } from "../domain/review.ts";
import type { CopyKind } from "../domain/types.ts";
import { Answers, Dose, METHOD_NAME, noteSubject, PlanFacts } from "./rehab.tsx";

/** Tells files apart without saying whose they are. Both files for one plan share it. */
const code = (planId: string) => planId.replace(/[^a-z0-9]/gi, "").slice(0, 6);
/** Never the client's reference or the plan's title, which can say what is wrong with someone. */
export const copyName = (kind: CopyKind, planId: string, now: Date) => `${kind === "plan" ? "plan-and-notes" : "check-ins"}-${ukDay(now)}-${code(planId)}.html`;

const CSS = `body{font:1rem/1.5 system-ui,sans-serif;color:#1d3238;max-width:44rem;margin:2rem auto;padding:0 1rem}h1{font-size:1.6rem;margin:0}h2{font-size:1.2rem;margin:2rem 0 .5rem}h3{font-size:1rem;margin:0}p{margin:.25rem 0}
.keep{border:1px solid #1d3238;padding:.75rem 1rem;margin:1rem 0}.item{border-top:1px solid #b9c7c5;padding:.75rem 0;break-inside:avoid}.words{white-space:pre-line;overflow-wrap:anywhere}.quiet,.change{color:#4a5e62}
dl{margin:0}dl>div{display:flex;gap:1rem;border-top:1px solid #b9c7c5;padding:.35rem 0}dt{flex:0 0 9rem;color:#4a5e62}dd{margin:0;overflow-wrap:anywhere}ul{margin:.25rem 0;padding:0;list-style:none}@media print{body{margin:0}}`;

/** A whole page in one file: no scripts, and nothing loaded from anywhere. */
function File({ title, detail, ptName, now, about, children }: { title: string; detail: RehabDetail; ptName: string; now: Date; about: Child; children?: Child }) {
  const at = now.toISOString();
  return (
    <>
      {raw("<!DOCTYPE html>")}
      <html lang="en-GB">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'" />
          <title>{title}, {formatDate(at)}</title>
          <style>{raw(CSS)}</style>
        </head>
        <body>
          <h1>{title}</h1>
          <p class="words"><b>{detail.plan.clientLabel}</b>, {detail.plan.title}</p>
          <p class="quiet">Saved from Bridgeway by {ptName} on {formatDate(at)} at {formatTime(at)}. File code {code(detail.plan.id)}.</p>
          <div class="keep"><p><b>This is health information.</b> Keep it where only you can open it, and don't share it without the client's agreement. Delete it when you no longer need it.</p>{about}</div>
          {children}
        </body>
      </html>
    </>
  );
}
const when = (iso: string) => `${formatDate(iso)}, ${formatTime(iso)}`;

export function PlanCopy({ detail, ptName, now }: { detail: RehabDetail; ptName: string; now: Date }) {
  const { plan, exercises, annotations } = detail;
  return (
    // The same words every time, so the file never hints that a client has withdrawn.
    <File title="Plan and notes" detail={detail} ptName={ptName} now={now} about={<p>Check-ins aren't in this file, so some notes may answer one that isn't here. Notes you removed are left out.</p>}>
      <h2>Plan</h2>
      <PlanFacts plan={plan} now={now} forPt />
      {plan.aboveCap && <p class="words"><b>If pain goes above {plan.painCap}:</b> {plan.aboveCap}</p>}
      {plan.archivedAt && <p>Archived on {formatDate(plan.archivedAt)}.</p>}
      <h2>Exercises</h2>
      {exercises.length === 0 && <p>None.</p>}
      {exercises.map((x) => <div class="item"><h3>{x.name}{x.status === "paused" ? " (paused)" : x.status === "removed" ? " (taken out)" : ""}</h3><Dose x={x} />{x.how && <p class="words">{x.how}</p>}</div>)}
      <h2>Notes and changes, newest first</h2>
      {annotations.length === 0 && <p>None.</p>}
      {annotations.map((a) => <div class="item"><h3>Week {a.week}: {noteSubject(a, true)}</h3><p class="quiet">{when(a.loggedAt)}{a.editedAt && `. Edited ${when(a.editedAt)}`}</p>{a.change && <p class="change">{a.change}</p>}{a.body && <p class="words">{a.body}</p>}</div>)}
    </File>
  );
}

export function CheckInsCopy({ detail, ptName, now }: { detail: RehabDetail; ptName: string; now: Date }) {
  const { plan, checkIns, annotations } = detail;
  return (
    <File title="Check-ins" detail={detail} ptName={ptName} now={now} about={<p>If this client withdraws their consent or deletes their account, delete this file unless you have a legal reason to keep it.</p>}>
      <h2>Check-ins, newest first</h2>
      {checkIns.length === 0 && <p>None yet.</p>}
      {checkIns.map((c) => {
        const reasons = reviewReasons(c);
        const reply = annotations.find((a) => a.id === c.answeredBy);
        return (
          <div class="item"><h3>Week {weekOf(plan.startDate, new Date(c.loggedAt))}: {METHOD_NAME[c.method]}</h3><p class="quiet">{when(c.loggedAt)}. Pain cap then: {c.painCap}.</p>
            <Answers of={c} />
            {c.note && <p class="words">“{c.note}”</p>}
            {reasons.length > 0 && <p>Marked: {reasons.join(". ")}</p>}
            {c.lookedAt && <p class="quiet">{reply ? `Replied to on ${when(reply.loggedAt)}` : `Looked at on ${when(c.lookedAt)}`}</p>}
          </div>
        );
      })}
    </File>
  );
}
