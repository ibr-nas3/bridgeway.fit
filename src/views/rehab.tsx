import { dose } from "../domain/changes.ts";
import { formatDate, shortDate } from "../domain/dates.ts";
import type { Annotation, CheckIn, CheckInMethod, Exercise, RehabPlan } from "../domain/types.ts";
import { PULSE, SYMPTOMS } from "../domain/validation.ts";

/** What both the PT's and the client's pages show about a rehab plan. */
export const METHOD_NAME: Record<CheckInMethod, string> = {
  questionnaire: "Regular check-in", pulse: "Quick check-in", symptoms: "Symptoms after a session", flare_up: "Flare-up",
};

function answersOf(c: Pick<CheckIn, "method" | "answers">): [string, string][] {
  const a = c.answers;
  switch (c.method) {
    case "questionnaire": return [["Pain", `${a.pain}`], ["Effort", `${a.effort}`], ["Done", `${a.completion}%`], ["Tiredness", `${a.fatigue}`], ["Confidence", `${a.confidence}`]];
    case "pulse": {
      const said = (key: keyof typeof PULSE) => (PULSE[key].options as Record<string, string>)[String(a[key])] ?? "Not given";
      return [["Pain", said("pain")], ["The work felt", said("effort")], ["Ready", said("ready")]];
    }
    case "symptoms": return (Array.isArray(a.tags) ? a.tags : []).map((t) => ["", (SYMPTOMS as Record<string, string>)[String(t)] ?? ""]);
    case "flare_up": return [["Pain", `${a.pain} out of 10`]];
  }
}
export const Answers = ({ of }: { of: Pick<CheckIn, "method" | "answers"> }) => (
  <ul class="answers" role="list">{answersOf(of).map(([name, value]) => <li>{name && `${name} `}<b>{value}</b></li>)}</ul>
);

/** The same words wherever a client reports something. Showing them only sometimes would suggest the rest is fine. */
export const Urgent = () => (
  <p class="notice urgent">Check-ins are not watched around the clock. Call 999 in an emergency, or use NHS 111 for urgent medical help.</p>
);

export const noteSubject = (note: Annotation, forPt = false) => note.exerciseName ?? (forPt ? "The whole plan" : "Your plan");
export const NoteText = ({ note, now }: { note: Annotation; now: Date }) => <>
  {note.change && <p class="change">{note.change}</p>}
  {note.body && <p class="words">{note.body}</p>}
  {note.editedAt && <p class="quiet">Edited {shortDate(note.editedAt, now)}</p>}
</>;

export const Dose = ({ x }: { x: Exercise }) => <>
  <p>{dose(x)}</p>
  {x.tempo && <p class="quiet">Speed: {x.tempo}</p>}
</>;

export const PlanFacts = ({ plan, now, forPt = false }: { plan: RehabPlan; now: Date; forPt?: boolean }) => (
  <dl class="details">
    <div><dt>Goal</dt><dd class="words">{plan.goal}</dd></div>
    <div><dt>{Date.parse(plan.startDate) > now.getTime() ? "Starts" : "Started"}</dt><dd>{formatDate(plan.startDate)}</dd></div>
    <div><dt>Sessions</dt><dd>{plan.sessionsPerWeek} a week</dd></div>
    <div><dt>{forPt ? "Pain cap" : "Pain limit"}</dt><dd>{plan.painCap} out of 10</dd></div>
    <div><dt>Regular check-in</dt><dd>Every {plan.checkInEveryDays === 1 ? "day" : `${plan.checkInEveryDays} days`}</dd></div>
  </dl>
);
