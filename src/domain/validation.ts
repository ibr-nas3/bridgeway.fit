import { CADENCES, CHECK_IN_METHODS, EXERCISE_STATUSES } from "./types.ts";
import type { Cadence, CheckInMethod, Exercise, ExerciseStatus } from "./types.ts";
import { FEEDBACK_KINDS, type FeedbackKind } from "./accounts.ts";
import { parsePounds } from "./money.ts";
import { addDays, isCalendarDay, ukDay } from "./dates.ts";

/** Form fields as sent. Checkbox groups arrive as arrays. */
export type Form = Record<string, string | string[] | undefined>;
export type Errors = Record<string, string>;
export type Result<T> = { ok: true; value: T } | { ok: false; errors: Errors };

const MAX_PRICE_PENCE = 10_000_000;

class Reader {
  errors: Errors = {};
  private form: Form;
  constructor(form: Form) { this.form = form; }
  raw(field: string): string {
    const value = this.form[field];
    // Browsers send a line break as two characters but count it as one.
    return typeof value === "string" ? value.replaceAll("\r\n", "\n").trim() : "";
  }
  list(field: string): string[] {
    const value = this.form[field];
    return Array.isArray(value) ? value : value ? [value] : [];
  }
  text(field: string, label: string, max: number, required = true): string {
    const value = this.raw(field);
    if (required && !value) this.errors[field] = `Enter ${label}.`;
    else if (value.length > max) this.errors[field] = `Use ${max} characters or fewer.`;
    return value;
  }
  int(field: string, label: string, min: number, max: number): number {
    const value = this.raw(field);
    const n = /^\d{1,6}$/.test(value) ? Number(value) : NaN;
    if (!(n >= min && n <= max)) this.errors[field] = `Enter ${label} as a whole number from ${min} to ${max}.`;
    return n;
  }
  /** A tapped answer, so the message asks for a choice and not for typing. */
  scale(field: string, label: string, min: number, max: number): number {
    const n = this.int(field, label, min, max);
    if (this.errors[field]) this.errors[field] = `Choose ${label}.`;
    return n;
  }
  pounds(field: string, label: string, min: number, blankIsZero = false): number {
    const value = this.raw(field);
    if (!value && blankIsZero) return 0;
    const pence = parsePounds(value);
    if (pence === null || pence < min || pence > MAX_PRICE_PENCE) {
      this.errors[field] = `Enter ${label} in pounds, such as 45 or 45.50${min > 0 ? ", above £0" : ""}, up to £${(MAX_PRICE_PENCE / 100).toLocaleString("en-GB")}.`;
      return 0;
    }
    return pence;
  }
  choice<T extends string>(field: string, label: string, options: readonly T[]): T {
    const value = this.raw(field) as T;
    if (!options.includes(value)) this.errors[field] = `Choose ${label}.`;
    return value;
  }
  done<T>(value: T): Result<T> {
    return Object.keys(this.errors).length ? { ok: false, errors: this.errors } : { ok: true, value };
  }
}

export interface PlanInput {
  name: string; suits: string; cadence: Cadence; sessionsPerUnit: number; sessionMinutes: number;
  pricePence: number; joiningFeePence: number; minQuantity: number; maxQuantity: number;
}
export function validatePlan(form: Form): Result<PlanInput> {
  const r = new Reader(form);
  const name = r.text("name", "a plan name", 60);
  const suits = r.text("suits", "who the plan suits", 200);
  const cadence = r.choice("cadence", "how the plan is billed", CADENCES);
  const payg = cadence === "payg";
  const sessionsPerUnit = payg ? 1 : r.int("sessions", "the number of sessions", 1, 400);
  const sessionMinutes = r.int("minutes", "the session length", 10, 240);
  const pricePence = r.pounds("price", "the price", 1);
  const joiningFeePence = r.pounds("joiningFee", "the joining fee", 0, true);
  const minQuantity = payg ? r.int("minQuantity", "the fewest sessions", 1, 100) : 1;
  const maxQuantity = payg ? r.int("maxQuantity", "the most sessions", 1, 100) : 1;
  if (payg && maxQuantity < minQuantity) r.errors.maxQuantity = "The most sessions must be the same as or more than the fewest.";
  return r.done({ name, suits, cadence, sessionsPerUnit, sessionMinutes, pricePence, joiningFeePence, minQuantity, maxQuantity });
}
export function slugify(name: string): string {
  return name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
}

export interface RehabPlanInput {
  clientLabel: string; title: string; goal: string; startDate: string; sessionsPerWeek: number;
  painCap: number; checkInEveryDays: number; methods: CheckInMethod[]; aboveCap: string; /** Why the pain cap changed. */ why: string;
}
/** `lockedStart` is the start date once anything has been logged, as moving it would renumber every week. */
export function validateRehabPlan(form: Form, now: Date, lockedStart?: string): Result<RehabPlanInput> {
  const r = new Reader(form);
  const chosen = r.list("methods");
  const clientLabel = r.text("clientLabel", "a client reference", 40);
  const title = r.text("title", "a plan title", 80);
  const goal = r.text("goal", "the client's goal", 300);
  const startDate = lockedStart ?? r.raw("startDate");
  if (!lockedStart) {
    if (!isCalendarDay(startDate)) r.errors.startDate = "Enter a start date.";
    else if (startDate < ukDay(new Date(addDays(now.toISOString(), -5 * 365))) || startDate > ukDay(new Date(addDays(now.toISOString(), 365)))) r.errors.startDate = "Enter a start date within the last five years or the next year.";
  }
  return r.done({
    clientLabel, title, goal, startDate,
    sessionsPerWeek: r.int("sessionsPerWeek", "sessions a week", 1, 14),
    painCap: r.int("painCap", "the pain cap", 0, 10),
    checkInEveryDays: r.int("checkInEveryDays", "the days between check-ins", 1, 31),
    methods: CHECK_IN_METHODS.filter((m) => m === "questionnaire" || m === "flare_up" || chosen.includes(m)),
    aboveCap: r.text("aboveCap", "what to do", 300, false),
    why: r.text("why", "the reason", 500, false),
  });
}

export type ExerciseInput = Pick<Exercise, "name" | "sets" | "reps" | "tempo" | "how" | "status"> & { why: string };
export function validateExercise(form: Form): Result<ExerciseInput> {
  const r = new Reader(form);
  return r.done({
    name: r.text("name", "the exercise name", 80),
    sets: r.int("sets", "the sets", 1, 20),
    reps: r.text("reps", "the reps", 40),
    tempo: r.text("tempo", "the speed", 60, false),
    how: r.text("how", "how to do it", 600, false),
    status: form.status === undefined ? "active" as ExerciseStatus : r.choice("status", "where it stands", EXERCISE_STATUSES),
    why: r.text("why", "the reason", 500, false),
  });
}

interface AnnotationInput { exerciseId: string | null; body: string }
export function validateAnnotation(form: Form, exerciseIds: readonly string[], needsBody = true): Result<AnnotationInput> {
  const r = new Reader(form);
  const body = r.text("body", "the note", 500, needsBody);
  const exerciseId = r.raw("exerciseId") || null;
  if (exerciseId && !exerciseIds.includes(exerciseId)) r.errors.exerciseId = "Choose an exercise from this plan.";
  return r.done({ exerciseId, body });
}

export const PULSE = {
  pain: { label: "Pain compared with last time", ask: "how your pain compares", options: { less: "Less", same: "Same", more: "More" } },
  effort: { label: "How the work felt", ask: "how the work felt", options: { easy: "Easy", right: "About right", hard: "Too hard" } },
  ready: { label: "Ready for the next session", ask: "whether you feel ready", options: { yes: "Yes", unsure: "Not sure", no: "No" } },
} as const;
export const SYMPTOMS = {
  none: "No symptoms", stiffness: "Stiffness", soreness: "Muscle soreness", swelling: "Swelling",
  sharp_pain: "Sharp pain", pins_needles: "Pins and needles", tired: "Unusual tiredness",
} as const;

export interface CheckInInput { answers: Record<string, unknown>; note: string }
export function validateCheckIn(method: CheckInMethod, form: Form): Result<CheckInInput> {
  const r = new Reader(form);
  const note = r.text("note", "a note", 500, false);
  let answers: Record<string, unknown>;
  switch (method) {
    case "questionnaire": {
      const pain = r.scale("pain", "a number for pain", 0, 10);
      const effort = r.scale("effort", "a number for effort", 1, 10);
      const completion = r.scale("completion", "how much of your plan you did", 0, 100);
      if (!r.errors.completion && completion % 25 !== 0) r.errors.completion = "Choose how much of your plan you did.";
      answers = {
        pain, effort, completion, fatigue: r.scale("fatigue", "a number for tiredness", 0, 10), confidence: r.scale("confidence", "a number for confidence", 0, 10),
      };
      break;
    }
    case "pulse":
      answers = Object.fromEntries(Object.entries(PULSE).map(([key, q]) => [key, r.choice(key, q.ask, Object.keys(q.options))]));
      break;
    case "symptoms": {
      const tags = [...new Set(r.list("tags"))];
      if (!tags.length) r.errors.tags = "Choose what you noticed, or No symptoms.";
      else if (tags.some((tag) => !Object.hasOwn(SYMPTOMS, tag))) r.errors.tags = "Choose from the list.";
      else if (tags.includes("none") && tags.length > 1) r.errors.tags = "Choose either no symptoms or the symptoms you had.";
      answers = { tags };
      break;
    }
    case "flare_up":
      answers = { pain: r.scale("pain", "a number for pain", 0, 10) };
  }
  return r.done({ answers, note });
}

export function validateFeedback(form: Form): Result<{ kind: FeedbackKind; body: string }> {
  const r = new Reader(form);
  return r.done({ kind: r.choice("kind", "good, bad or an idea", Object.keys(FEEDBACK_KINDS) as FeedbackKind[]), body: r.text("body", "a few words", 2000) });
}
/** `isOptional` where a link can be passed on by hand instead. */
export function validateEmail(form: Form, isOptional = false): Result<{ email: string | null }> {
  const r = new Reader(form);
  const email = r.text("email", "an email address", 254, !isOptional).toLowerCase();
  if (email && !/^[^\s@<>,;:"()[\]\\]+@[^\s@<>,;:"()[\]\\]+\.[a-z0-9-]{2,}$/.test(email)) r.errors.email = "Enter an email address, such as name@example.com.";
  return r.done({ email: email || null });
}
export function validatePerson(form: Form, isEmailOptional: boolean): Result<{ name: string; email: string | null }> {
  const r = new Reader(form);
  const name = r.text("name", "a name", 60);
  const email = validateEmail(form, isEmailOptional);
  return email.ok && !r.errors.name ? { ok: true, value: { name, email: email.value.email } } : { ok: false, errors: { ...r.errors, ...(email.ok ? {} : email.errors) } };
}
