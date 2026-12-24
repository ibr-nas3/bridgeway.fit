import { describe, expect, it } from "vitest";
import { decodeSelection, encodeSelection } from "../src/domain/selection.ts";
import { weekOf } from "../src/domain/dates.ts";
import { validateAnnotation, validateCheckIn, validatePlan, validateRehabPlan, type Form } from "../src/domain/validation.ts";

const errors = (r: { ok: boolean; errors?: object }) => Object.keys(r.errors ?? {}).sort();
const plan: Form = { name: "Weekly rehab", suits: "Anyone", cadence: "monthly", sessions: "4", minutes: "45", price: "160.50", joiningFee: "" };

describe("plan form", () => {
  it("accepts a recurring plan and fixes its quantity at 1", () => {
    expect(validatePlan({ ...plan, minQuantity: "3", maxQuantity: "9" })).toMatchObject({ ok: true, value: { pricePence: 16050, joiningFeePence: 0, minQuantity: 1, maxQuantity: 1 } });
  });
  it("accepts pay as you go limits and one session per unit", () => {
    expect(validatePlan({ ...plan, cadence: "payg", sessions: "4", minQuantity: "2", maxQuantity: "6" })).toMatchObject({ ok: true, value: { sessionsPerUnit: 1, minQuantity: 2, maxQuantity: 6 } });
  });
  it("rejects bad values", () => {
    expect(errors(validatePlan({}))).toEqual(["cadence", "minutes", "name", "price", "sessions", "suits"]);
    for (const price of ["0", "-1", "1e5", "100000.01", "ten"]) expect(errors(validatePlan({ ...plan, price }))).toEqual(["price"]);
    expect(errors(validatePlan({ ...plan, joiningFee: "-49" }))).toEqual(["joiningFee"]);
    expect(errors(validatePlan({ ...plan, cadence: "weekly" }))).toEqual(["cadence"]);
    expect(errors(validatePlan({ ...plan, sessions: "0" }))).toEqual(["sessions"]);
    expect(errors(validatePlan({ ...plan, name: " " }))).toEqual(["name"]);
    expect(validatePlan({ ...plan, name: "Ćwiczenia" }).ok).toBe(true);
    expect(errors(validatePlan({ ...plan, cadence: "payg", minQuantity: "5", maxQuantity: "2" }))).toEqual(["maxQuantity"]);
  });
});

describe("rehab forms", () => {
  const now = new Date("2026-06-10T12:00:00Z");
  const rehab: Form = { clientLabel: "C1", title: "Ankle", goal: "Walk to work", startDate: "2026-06-01", sessionsPerWeek: "3", painCap: "0", checkInEveryDays: "7" };
  it("always keeps the regular check-in and flare-up flag, and drops unknown methods", () => {
    expect(validateRehabPlan({ ...rehab, methods: ["pulse", "email"] }, now)).toMatchObject({ ok: true, value: { methods: ["questionnaire", "pulse", "flare_up"], painCap: 0 } });
    expect(errors(validateRehabPlan({ ...rehab, startDate: "2026-02-30", painCap: "11" }, now))).toEqual(["painCap", "startDate"]);
  });
  it("checks annotations", () => {
    const good: Form = { exerciseId: "x1", body: "Use a band" };
    expect(validateAnnotation(good, ["x1"]).ok).toBe(true);
    expect(validateAnnotation({ ...good, exerciseId: "" }, [])).toMatchObject({ ok: true, value: { exerciseId: null } });
    expect(errors(validateAnnotation({ exerciseId: "x9", body: " " }, ["x1"]))).toEqual(["body", "exerciseId"]);
    expect(errors(validateAnnotation({ ...good, body: "a".repeat(501) }, ["x1"]))).toEqual(["body"]);
    expect(validateAnnotation({ ...good, body: "" }, ["x1"], false).ok).toBe(true);
  });
  it("counts a line break as one character, as the browser does", () => {
    const body = "a\r\n".repeat(250);
    expect(validateAnnotation({ exerciseId: "", body }, [])).toMatchObject({ ok: true });
  });
  it("checks each kind of check-in", () => {
    const full: Form = { pain: "0", effort: "1", completion: "75", fatigue: "10", confidence: "5" };
    expect(validateCheckIn("questionnaire", full)).toMatchObject({ ok: true, value: { answers: { pain: 0, completion: 75 } } });
    expect(errors(validateCheckIn("questionnaire", { ...full, pain: "11", effort: "0", completion: "60", fatigue: "" }))).toEqual(["completion", "effort", "fatigue", "pain"]);
    expect(validateCheckIn("pulse", { pain: "less", effort: "right", ready: "yes" }).ok).toBe(true);
    expect(errors(validateCheckIn("pulse", { pain: "less", effort: "wrong" }))).toEqual(["effort", "ready"]);
    expect(validateCheckIn("symptoms", { tags: ["stiffness", "tired"] }).ok).toBe(true);
    for (const tags of [[], ["none", "tired"], ["toString"]]) expect(errors(validateCheckIn("symptoms", { tags }))).toEqual(["tags"]);
    expect(errors(validateCheckIn("flare_up", { pain: "-1" }))).toEqual(["pain"]);
  });
});

describe("selection cookie shape", () => {
  it("round-trips and rejects anything else", () => {
    const s = { ptSlug: "a-b", planSlug: "c", quantity: 10 };
    expect(decodeSelection(encodeSelection(s))).toEqual(s);
    for (const bad of [undefined, "", "a.b", "a.b.0", "a.b.-1", "a.b.1.5", "a.b.1e2", "A.b.1", "a.b' OR 1=1.1", "a.b.1000"]) expect(decodeSelection(bad)).toBeNull();
  });
});

it("numbers weeks by the UK calendar day", () => {
  expect(weekOf("2026-06-01", new Date("2026-06-07T12:00:00Z"))).toBe(1);
  expect(weekOf("2026-06-01", new Date("2026-06-07T23:30:00Z"))).toBe(2); // 00:30 BST on the 8th
  expect(weekOf("2026-06-01", new Date("2026-05-01T12:00:00Z"))).toBe(1);
});
