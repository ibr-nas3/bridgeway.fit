import { env as rawEnv } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import app from "../src/index.tsx";
import { SELECTION_COOKIE } from "../src/domain/selection.ts";

const env = rawEnv as unknown as { DB: D1Database; INDEXING: string; ALLOW_WRITES: string };
const ORIGIN = "https://bridgeway.test";
const get = (path: string, cookie?: string, e = env) => app.request(ORIGIN + path, { headers: cookie ? { Cookie: `${SELECTION_COOKIE}=${cookie}` } : {} }, e);
const post = (path: string, form: Record<string, string>, e = env, origin = ORIGIN) =>
  app.request(ORIGIN + path, { method: "POST", body: new URLSearchParams(form), headers: { Origin: origin, "Content-Type": "application/x-www-form-urlencoded" } }, e);
const text = async (r: Response | Promise<Response>) => (await (await r).text()).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const count = async (table: string) => (await env.DB.prepare(`SELECT COUNT(*) n FROM ${table}`).first<{ n: number }>())!.n;
const newPlan = { name: "Hip block", suits: "Runners", cadence: "monthly", sessions: "4", minutes: "60", price: "200", joiningFee: "10" };

describe("pages", () => {
  const paths = ["/", "/plans", "/plans/example-pt/example-monthly", "/your-plan", "/for-pts", "/about", "/faq", "/contact", "/terms", "/privacy", "/cancellation-and-refunds",
    "/pt", "/pt/plans", "/pt/plans/new", "/pt/rehab", "/pt/rehab/new", "/pt/rehab/example-a", "/pt/rehab/example-a/edit", "/pt/rehab/example-a/annotations/example-a-a1", "/client/example-a", "/client/example-a/check-in/questionnaire"];
  it.each(paths)("%s renders safely", async (path) => {
    const r = await get(path);
    expect(r.status).toBe(200);
    expect(r.headers.get("X-Robots-Tag")).toBe("noindex");
    expect(r.headers.get("Content-Security-Policy")).toContain("default-src 'none'");
    const html = await r.text();
    expect(html).toMatch(/^<!DOCTYPE html>/);
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).not.toMatch(/\bVAT\b|style="/);
  });
  it("marks legal drafts and gives a useful 404", async () => {
    for (const p of ["/terms", "/privacy", "/cancellation-and-refunds"]) expect(await text(get(p))).toContain("Draft: needs legal review");
    const r = await get("/nope");
    expect(r.status).toBe(404);
    expect(await r.text()).toContain('href="/plans"');
  });
  it("lists only public, active pages in the sitemap", async () => {
    const xml = await (await get("/sitemap.xml")).text();
    expect(xml).toContain(`${ORIGIN}/plans/example-pt/example-yearly`);
    expect(xml).not.toMatch(/\/(pt|client|your-plan)[/<]/);
  });
  it("allows indexing only when switched on, never for the workspace", async () => {
    const on = { ...env, INDEXING: "on" };
    expect((await get("/", undefined, on)).headers.get("X-Robots-Tag")).toBeNull();
    expect((await get("/pt", undefined, on)).headers.get("X-Robots-Tag")).toBe("noindex");
  });
});

describe("client plans", () => {
  it("shows derived prices with the fee and first payment", async () => {
    const page = await text(get("/plans"));
    for (const s of ["£180", "£49", "£229", "£45", "£1,849", "£37.50", "£360 a year"]) expect(page).toContain(s);
  });
  it("lets a PT create, edit and archive a plan, and clients see each change", async () => {
    expect((await post("/pt/plans/new", newPlan)).status).toBe(303);
    expect(await text(get("/plans/example-pt/hip-block"))).toContain("£210");
    const { id } = (await env.DB.prepare("SELECT id FROM client_plans WHERE slug = 'hip-block'").first<{ id: string }>())!;
    await post(`/pt/plans/${id}/edit`, { ...newPlan, price: "240" });
    expect(await text(get("/your-plan", "example-pt.hip-block.1"))).toContain("£250");
    await post(`/pt/plans/${id}/archive`, {});
    expect((await get("/plans/example-pt/hip-block")).status).toBe(404);
    expect(await text(get("/your-plan", "example-pt.hip-block.1"))).toContain("no longer available");
    await post(`/pt/plans/${id}/restore`, {});
    expect((await get("/plans/example-pt/hip-block")).status).toBe(200);
  });
  it("gives plans with the same name separate addresses", async () => {
    await post("/pt/plans/new", newPlan);
    await post("/pt/plans/new", newPlan);
    expect((await get("/plans/example-pt/hip-block-2")).status).toBe(200);
  });
  it("saves nothing from an invalid form and escapes what was typed", async () => {
    const before = await count("client_plans");
    const r = await post("/pt/plans/new", { ...newPlan, name: "<script>x</script>", price: "free" });
    expect(r.status).toBe(422);
    expect(await r.text()).not.toContain("<script>x");
    expect(await count("client_plans")).toBe(before);
  });
  it("shows an error for a quantity outside the plan's limits", async () => {
    expect((await get("/plans/example-pt/example-pay-as-you-go?quantity=11")).status).toBe(422);
    expect(await text(get("/plans/example-pt/example-pay-as-you-go?quantity=3"))).toContain("£150");
  });
});

describe("your plan", () => {
  it("ignores a price from the browser and stores only plan and quantity", async () => {
    const r = await post("/your-plan", { plan: "example-pt/example-pay-as-you-go", quantity: "3", price: "1", pricePence: "1" });
    expect(r.status).toBe(303);
    const cookie = r.headers.get("Set-Cookie")!;
    expect(cookie).toMatch(/^bridgeway_plan=example-pt\.example-pay-as-you-go\.3;/);
    for (const flag of ["HttpOnly", "Secure", "SameSite=Lax"]) expect(cookie).toContain(flag);
    const page = await text(get("/your-plan", "example-pt.example-pay-as-you-go.3"));
    expect(page).toContain("£150");
    expect(page).toContain("Online sign-up is opening soon");
  });
  it.each(["example-pt.example-monthly.2", "example-pt.example-pay-as-you-go.11", "example-pt.unknown.1", "other.example-monthly.1", "garbage", "example-pt.example-monthly.1.99"])(
    "clears a tampered cookie: %s", async (cookie) => {
      const r = await get("/your-plan", cookie);
      expect(r.status).toBe(200);
      expect(r.headers.get("Set-Cookie")).toContain("Max-Age=0");
      expect(await text(r)).not.toContain("First payment");
    });
  it("refuses unknown plans and bad quantities", async () => {
    expect((await post("/your-plan", { plan: "example-pt/unknown", quantity: "1" })).status).toBe(404);
    const r = await post("/your-plan", { plan: "example-pt/example-monthly", quantity: "2" });
    expect(r.headers.get("Set-Cookie")).toBeNull();
    expect(r.headers.get("Location")).toBe("/plans/example-pt/example-monthly?quantity=2");
  });
});

describe("rehab work", () => {
  it("adds and edits an annotation without counting the edit as new activity", async () => {
    await post("/pt/rehab/example-a/annotations", { week: "5", kind: "pain_cap", exerciseId: "", body: "Stay at 3 or below" });
    expect(await text(get("/client/example-a"))).toContain("Stay at 3 or below");
    const before = await env.DB.prepare("SELECT logged_at FROM weekly_annotations WHERE id = 'example-a-a0'").first();
    await post("/pt/rehab/example-a/annotations/example-a-a0", { week: "1", kind: "general", exerciseId: "", body: "Changed" });
    expect(await env.DB.prepare("SELECT logged_at FROM weekly_annotations WHERE id = 'example-a-a0'").first()).toEqual(before);
    expect(await text(get("/pt/rehab/example-a"))).toContain("Edited");
  });
  it("shows the client the newest note first, even when a later week already has one", async () => {
    await post("/pt/rehab/example-a/annotations", { week: "8", kind: "general", exerciseId: "", body: "Written ahead" });
    await new Promise((done) => setTimeout(done, 5));
    await post("/pt/rehab/example-a/annotations", { week: "5", kind: "general", exerciseId: "", body: "Urgent today" });
    const page = await text(get("/client/example-a"));
    expect(page.indexOf("Urgent today")).toBeGreaterThan(-1);
    expect(page.indexOf("Urgent today")).toBeLessThan(page.indexOf("Written ahead"));
  });
  it("rejects a bad annotation, or one for another plan's exercise", async () => {
    const before = await count("weekly_annotations");
    expect((await post("/pt/rehab/example-a/annotations", { week: "1", kind: "swap", exerciseId: "example-b-x0", body: "x" })).status).toBe(422);
    expect((await post("/pt/rehab/example-a/annotations/example-b-a0", { week: "1", kind: "swap", exerciseId: "", body: "x" })).status).toBe(404);
    expect(await count("weekly_annotations")).toBe(before);
  });
  it("records check-ins, flags pain over the cap, and offers only the PT's chosen methods", async () => {
    expect((await post("/client/example-a/check-in/questionnaire", { pain: "9", effort: "5", completion: "25", fatigue: "5", confidence: "5" })).status).toBe(303);
    const page = await text(get("/pt/rehab/example-a"));
    expect(page).toContain("Pain above the cap of 4");
    expect(page).toContain("Less than half completed");
    expect((await post("/client/example-a/check-in/questionnaire", { pain: "12" })).status).toBe(422);
    expect((await get("/client/example-b/check-in/pulse")).status).toBe(404);
  });
  it.each([
    ["pulse", { pain: "more", effort: "right", ready: "yes" }, "Review: More pain than last time"],
    ["pulse", { pain: "same", effort: "right", ready: "no" }, "Review: Not ready for the next session"],
    ["symptoms", { tags: "swelling" }, "Review: Swelling"],
    ["symptoms", { tags: "sharp_pain" }, "Review: Sharp pain"],
    ["symptoms", { tags: "pins_needles" }, "Review: Pins and needles"],
  ])("marks a %s check-in for review: %o", async (method, answers, expected) => {
    expect(await text(get("/pt/rehab/example-a"))).not.toContain(expected);
    expect((await post(`/client/example-a/check-in/${method}`, answers as Record<string, string>)).status).toBe(303);
    expect(await text(get("/pt/rehab/example-a"))).toContain(expected);
  });
  it("does not mark milder pulse answers or symptoms for review", async () => {
    const reviews = async () => (await text(get("/pt/rehab/example-a"))).split("Review:").length;
    const before = await reviews();
    expect((await post("/client/example-a/check-in/pulse", { pain: "same", effort: "hard", ready: "unsure" })).status).toBe(303);
    for (const tags of ["none", "stiffness", "soreness", "tired"]) {
      expect((await post("/client/example-a/check-in/symptoms", { tags })).status).toBe(303);
    }
    expect(await reviews()).toBe(before);
  });
  it("creates a rehab plan, then makes it read-only once archived", async () => {
    const r = await post("/pt/rehab/new", { clientLabel: "C9", title: "Back care", goal: "Garden for an hour", startDate: "2026-06-01", sessionsPerWeek: "2", painCap: "3", checkInEveryDays: "7" });
    const path = r.headers.get("Location")!;
    expect((await post(`${path}/exercises`, { name: "Bridge", sets: "2", reps: "8", tempo: "" })).status).toBe(303);
    expect((await post(`${path}/archive`, {})).status).toBe(422);
    expect((await post(`${path}/archive`, { confirm: "yes" })).status).toBe(303);
    expect((await post(`${path}/annotations`, { week: "1", kind: "general", body: "x" })).status).toBe(409);
    expect((await get(path)).status).toBe(200);
  });
  it("after grace, holds new plans back but still takes check-ins", async () => {
    const old = new Date(Date.now() - 20 * 86_400_000).toISOString();
    await env.DB.batch(Array.from({ length: 16 }, (_, i) => [
      env.DB.prepare("INSERT INTO rehab_plans (id, pt_id, client_label, title, goal, start_date, sessions_per_week, pain_cap, check_in_every_days, feedback_methods, created_at) VALUES (?, 'pt_example', 'C', 'T', 'G', '2026-01-01', 1, 3, 7, '[\"questionnaire\"]', ?)").bind(`cap-${i}`, old),
      env.DB.prepare("INSERT INTO check_ins (id, rehab_plan_id, method, answers, logged_at) VALUES (?, ?, 'pulse', '{}', ?)").bind(`cap-c${i}`, `cap-${i}`, old),
    ]).flat());
    expect((await get("/pt/rehab/new")).status).toBe(409);
    const note = { week: "1", kind: "general", body: "x" };
    expect((await post("/pt/rehab/example-b/annotations", note)).status).toBe(409); // not active
    expect((await post("/pt/rehab/cap-1/annotations", note)).status).toBe(303); // already active
    expect((await post("/client/example-b/check-in/flare_up", { pain: "5" })).status).toBe(303);
  });
});

describe("write protection", () => {
  const readOnly = { ...env, ALLOW_WRITES: "false" };
  it("refuses every D1 write when read-only, but still lets a client choose a plan", async () => {
    const tables = ["client_plans", "rehab_plans", "rehab_exercises", "weekly_annotations", "check_ins"];
    const before = await Promise.all(tables.map(count));
    for (const [path, form] of [["/pt/plans/new", newPlan], ["/pt/plans/pt_example_example-monthly/archive", {}], ["/pt/rehab/example-a/archive", { confirm: "yes" }], ["/client/example-a/check-in/flare_up", { pain: "5" }]] as const) {
      expect((await post(path, form, readOnly)).status).toBe(403);
    }
    expect(await Promise.all(tables.map(count))).toEqual(before);
    expect(await count("client_plans WHERE archived_at IS NOT NULL")).toBe(0);
    expect((await post("/your-plan", { plan: "example-pt/example-monthly", quantity: "1" }, readOnly)).status).toBe(303);
  });
  it("refuses forms posted from another site", async () => {
    expect((await post("/pt/plans/new", newPlan, env, "https://elsewhere.test")).status).toBe(403);
  });
});

it("shows platform tiers and the estimate", async () => {
  const page = await text(get("/for-pts?seats=4&plans=105&billing=annual"));
  for (const s of ["£29", "£59", "£119", "£290", "£25 a month each", "£1,590"]) expect(page).toContain(s);
});

it.each(["https://www.bridgeway.fit", "http://www.bridgeway.fit", "http://bridgeway.fit"])("sends %s to https on the main domain", async (from) => {
  const r = await app.request(`${from}/plans?x=1`, {}, env);
  expect(r.status).toBe(301);
  expect(r.headers.get("Location")).toBe("https://bridgeway.fit/plans?x=1");
});
