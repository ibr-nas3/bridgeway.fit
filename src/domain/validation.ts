import { ANNOTATION_KINDS, CADENCES, CHECK_IN_METHODS } from "./types.ts";
import type { AnnotationKind, Cadence, CheckInMethod } from "./types.ts";
import { parsePounds } from "./money.ts";
import { isCalendarDay } from "./dates.ts";

/** Form fields as sent. Checkbox groups arrive as arrays. */
export type Form = Record<string, string | string[] | undefined>;
export type Errors = Record<string, string>;
export type Result<T> = { ok: true; value: T } | { ok: false; errors: Errors };

export const MAX_PRICE_PENCE = 10_000_000;

class Reader {
  errors: Errors = {};
  private form: Form;
  constructor(form: Form) { this.form = form; }
  raw(field: string): string {
    const value = this.form[field];
    return typeof value === "string" ? value.trim() : "";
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
  pounds(field: string, label: string, min: number, blankIsZero = false): number {
    const value = this.raw(field);
    if (!value && blankIsZero) return 0;
    const pence = parsePounds(value);
    if (pence === null || pence < min || pence > MAX_PRICE_PENCE) {
      this.errors[field] = `Enter ${label} in pounds, such as 45 or 45.50${min > 0 ? ", above £0" : ""}.`;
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
  if (name && !slugify(name)) r.errors.name = "Include at least one letter or number.";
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
  return name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
}

export interface RehabPlanInput {
  clientLabel: string; title: string; goal: string; startDate: string; sessionsPerWeek: number;
  painCap: number; checkInEveryDays: number; methods: CheckInMethod[];
}
export function validateRehabPlan(form: Form): Result<RehabPlanInput> {
  const r = new Reader(form);
  const startDate = r.raw("startDate");
  if (!isCalendarDay(startDate)) r.errors.startDate = "Enter a start date.";
  const chosen = r.list("methods");
  return r.done({
    clientLabel: r.text("clientLabel", "a client reference", 40),
    title: r.text("title", "a plan title", 80),
    goal: r.text("goal", "the client's goal", 300),
    startDate,
    sessionsPerWeek: r.int("sessionsPerWeek", "sessions a week", 1, 14),
    painCap: r.int("painCap", "the pain cap", 0, 10),
    checkInEveryDays: r.int("checkInEveryDays", "the days between check-ins", 1, 31),
    methods: CHECK_IN_METHODS.filter((m) => m === "questionnaire" || chosen.includes(m)),
  });
}

export function validateExercise(form: Form) {
  const r = new Reader(form);
  return r.done({
    name: r.text("name", "the exercise name", 80),
    sets: r.int("sets", "the sets", 1, 20),
    reps: r.text("reps", "the reps", 40),
    tempo: r.text("tempo", "the tempo", 60, false),
  });
}

export interface AnnotationInput { week: number; kind: AnnotationKind; exerciseId: string | null; body: string }
export function validateAnnotation(form: Form, exerciseIds: readonly string[]): Result<AnnotationInput> {
  const r = new Reader(form);
  const exerciseId = r.raw("exerciseId") || null;
  if (exerciseId && !exerciseIds.includes(exerciseId)) r.errors.exerciseId = "Choose an exercise from this plan.";
  return r.done({
    week: r.int("week", "the week", 1, 104),
    kind: r.choice("kind", "what changed", ANNOTATION_KINDS),
    exerciseId,
    body: r.text("body", "the note", 500),
  });
}

export const PULSE = {
  pain: { label: "Pain compared with last time", options: { less: "Less", same: "Same", more: "More" } },
  effort: { label: "How the work felt", options: { easy: "Easy", right: "About right", hard: "Too hard" } },
  ready: { label: "Ready for the next session", options: { yes: "Yes", unsure: "Not sure", no: "No" } },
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
      const completion = r.int("completion", "how much you completed", 0, 100);
      if (!r.errors.completion && completion % 25 !== 0) r.errors.completion = "Choose how much you completed.";
      answers = {
        pain: r.int("pain", "your pain", 0, 10), effort: r.int("effort", "your effort", 1, 10), completion,
        fatigue: r.int("fatigue", "your fatigue", 0, 10), confidence: r.int("confidence", "your confidence", 0, 10),
      };
      break;
    }
    case "pulse":
      answers = Object.fromEntries(Object.entries(PULSE).map(([key, q]) => [key, r.choice(key, "one answer", Object.keys(q.options))]));
      break;
    case "symptoms": {
      const tags = [...new Set(r.list("tags"))];
      if (!tags.length) r.errors.tags = "Choose at least one.";
      else if (tags.some((tag) => !Object.hasOwn(SYMPTOMS, tag))) r.errors.tags = "Choose from the list.";
      else if (tags.includes("none") && tags.length > 1) r.errors.tags = "Choose either no symptoms or the symptoms you had.";
      answers = { tags };
      break;
    }
    case "flare_up":
      answers = { pain: r.int("pain", "your pain", 0, 10) };
  }
  return r.done({ answers, note });
}
