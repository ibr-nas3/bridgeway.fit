import { env as rawEnv } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import app from "../src/index.tsx";
import { addCheckIn, getRehabDetail } from "../src/db/rehab.ts";
import { SELECTION_COOKIE } from "../src/domain/selection.ts";

const env = rawEnv as unknown as { DB: D1Database; INDEXING: string; ALLOW_WRITES: string };
const ORIGIN = "https://bridgeway.test";
const get = (path: string, cookie?: string, e = env) => app.request(ORIGIN + path, { headers: cookie ? { Cookie: `${SELECTION_COOKIE}=${cookie}` } : {} }, e);
const post = (path: string, form: Record<string, string>, e = env, origin = ORIGIN) =>
  app.request(ORIGIN + path, { method: "POST", body: new URLSearchParams(form), headers: { Origin: origin, "Content-Type": "application/x-www-form-urlencoded" } }, e);
const text = async (r: Response | Promise<Response>) => (await (await r).text()).replace(/<[^>]+>/g, " ").replaceAll("&#39;", "'").replace(/\s+/g, " ");
const count = async (table: string) => (await env.DB.prepare(`SELECT COUNT(*) n FROM ${table}`).first<{ n: number }>())!.n;
const newPlan = { name: "Hip block", suits: "Runners", cadence: "monthly", sessions: "4", minutes: "60", price: "200", joiningFee: "10" };

describe("pages", () => {
  const paths = ["/", "/plans", "/plans/example-pt/example-monthly", "/your-plan", "/for-pts", "/about", "/faq", "/contact", "/terms", "/privacy", "/cancellation-and-refunds",
    "/pt", "/pt/plans", "/pt/plans/new", "/pt/rehab", "/pt/rehab/new", "/pt/rehab/example-a", "/pt/rehab/example-a/edit", "/pt/rehab?show=archived", "/pt/rehab?q=knee", "/pt/rehab/example-b", "/pt/rehab/example-c", "/pt/rehab/example-d", "/pt/rehab/example-a/preview", "/pt/rehab/example-a/annotations/example-a-a1", "/pt/rehab/example-a/exercises/example-a-x0",
    "/client/example-a", "/client/example-b", "/client/example-c", "/client/example-d", "/client/example-a/check-in/questionnaire", "/client/example-a/check-in/flare_up", "/for-clients"];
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
  it("lets forms lead only to the owner's login, and only where one is set", async () => {
    const formAction = async (e: object) => (await get("/", undefined, { ...env, ...e })).headers.get("Content-Security-Policy")!.match(/form-action ([^;]*)/)![1];
    expect(await formAction({})).toBe("'self'");
    expect(await formAction({ OWNER_LOGIN: "https://team.cloudflareaccess.com" })).toBe("'self' https://team.cloudflareaccess.com");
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
  it("gives a real address to write to, and no details that are still placeholders", async () => {
    const html = await (await get("/contact")).text();
    expect(html).toContain('href="mailto:hello@bridgeway.fit"');
    expect(html).not.toMatch(/Placeholder|020 7946|opens|Hours/);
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
    await post("/pt/plans/new", { ...newPlan, price: "220" });
    expect((await get("/plans/example-pt/hip-block-2")).status).toBe(200);
  });
  it("keeps a plan once when its form is sent twice", async () => {
    await post("/pt/plans/new", newPlan);
    await post("/pt/plans/new", newPlan);
    expect((await get("/plans/example-pt/hip-block-2")).status).toBe(404);
  });
  it("saves nothing from an invalid form and escapes what was typed", async () => {
    const before = await count("client_plans");
    const r = await post("/pt/plans/new", { ...newPlan, name: "<script>x</script>", price: "free" });
    expect(r.status).toBe(422);
    expect(await r.text()).not.toContain("<script>x");
    expect(await count("client_plans")).toBe(before);
  });
  it("shows an error for a quantity outside the plan's limits", async () => {
    const over = await get("/plans/example-pt/example-pay-as-you-go?quantity=11");
    expect(over.status).toBe(422);
    expect(await over.text()).toContain('value="11"');
    expect(await text(get("/plans/example-pt/example-monthly?quantity=2"))).toContain("no longer comes in that amount");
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
    expect(page).toContain("Sign-up is not open yet");
    expect(page).toContain("Nothing has been bought or booked");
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

const full = { pain: "2", effort: "5", completion: "100", fatigue: "3", confidence: "7" };
const first = <T,>(sql: string, ...values: unknown[]) => env.DB.prepare(sql).bind(...values).first<T>();
const todayRow = async (label: string) => (await text(get("/pt"))).split(`${label} `)[1]!.slice(0, 160);
/** The hidden ids a PT's page would send back with a reply. */
const onScreen = async (path: string) => [...(await (await get(path)).text()).matchAll(/name="open" value="([^"]+)"/g)].map((m) => m[1]!);
const reply = async (path: string, form: Record<string, string>, open: string[]) => {
  const body = new URLSearchParams({ ...form, save: "reply" });
  for (const id of new Set(open)) body.append("open", id);
  return app.request(ORIGIN + path, { method: "POST", body, headers: { Origin: ORIGIN, "Content-Type": "application/x-www-form-urlencoded" } }, env);
};
const settle = () => env.DB.prepare("UPDATE check_ins SET looked_at = '2020-01-01T00:00:00.000Z'").run();

describe("rehab work", () => {
  it("adds and edits a note without counting the edit as new activity", async () => {
    await post("/pt/rehab/example-a/annotations", { exerciseId: "", body: "Stay at 3 or below" });
    expect(await text(get("/client/example-a"))).toContain("Stay at 3 or below");
    const before = await first("SELECT logged_at FROM weekly_annotations WHERE id = 'example-a-a0'");
    await post("/pt/rehab/example-a/annotations/example-a-a0", { exerciseId: "", body: "Reworded" });
    expect(await first("SELECT logged_at FROM weekly_annotations WHERE id = 'example-a-a0'")).toEqual(before);
    expect(await text(get("/pt/rehab/example-a"))).toContain("Edited");
  });
  it("lets a PT take a note back", async () => {
    await post("/pt/rehab/example-a/annotations", { exerciseId: "", body: "Meant for someone else" });
    const { id } = (await first<{ id: string }>("SELECT id FROM weekly_annotations WHERE body = 'Meant for someone else'"))!;
    expect((await post(`/pt/rehab/example-a/annotations/${id}/remove`, {})).status).toBe(303);
    for (const path of ["/client/example-a", "/pt/rehab/example-a"]) expect(await text(get(path))).not.toContain("Meant for someone else");
  });
  it("shows the client the newest note first", async () => {
    await post("/pt/rehab/example-a/annotations", { exerciseId: "", body: "Written before" });
    await new Promise((done) => setTimeout(done, 5));
    await post("/pt/rehab/example-a/annotations", { exerciseId: "", body: "Urgent today" });
    expect(await count("weekly_annotations WHERE body = 'Urgent today' AND week_number = 5")).toBe(1);
    const page = await text(get("/client/example-a"));
    expect(page.indexOf("Urgent today")).toBeGreaterThan(-1);
    expect(page.indexOf("Urgent today")).toBeLessThan(page.indexOf("Written before"));
  });
  it("rejects a bad note, or one for another plan's exercise", async () => {
    const before = await count("weekly_annotations");
    const bad = await post("/pt/rehab/example-a/annotations", { exerciseId: "example-b-x0", body: "x" });
    expect(bad.status).toBe(422);
    expect(await bad.text()).toContain("<title>Error: ");
    expect((await post("/pt/rehab/example-a/annotations/example-b-a0", { exerciseId: "", body: "x" })).status).toBe(404);
    expect(await count("weekly_annotations")).toBe(before);
  });
  it("records check-ins, marks pain over the cap, and offers only the PT's chosen methods", async () => {
    expect((await post("/client/example-a/check-in/questionnaire", { ...full, pain: "9", completion: "25" })).status).toBe(303);
    const page = await text(get("/pt/rehab/example-a"));
    expect(page).toContain("Marked: Pain 9, above 4. Did less than half");
    expect((await post("/client/example-a/check-in/questionnaire", { pain: "12" })).status).toBe(422);
    expect((await get("/client/example-b/check-in/pulse")).status).toBe(404);
  });
  it.each([
    ["pulse", { pain: "more", effort: "right", ready: "yes" }, "More pain than last time"],
    ["pulse", { pain: "same", effort: "right", ready: "no" }, "Not ready for the next session"],
    ["symptoms", { tags: "swelling" }, "Swelling"],
    ["symptoms", { tags: "sharp_pain" }, "Sharp pain"],
    ["symptoms", { tags: "pins_needles" }, "Pins and needles"],
    ["flare_up", { pain: "2" }, "Flare-up, pain 2"],
    ["pulse", { pain: "same", effort: "right", ready: "yes", note: "Can I swim?" }, "Left a note"],
  ])("puts a %s check-in in front of the PT: %o", async (method, answers, expected) => {
    await settle();
    expect(await todayRow("Example client A")).toContain("Up to date");
    expect((await post(`/client/example-a/check-in/${method}`, answers as Record<string, string>)).status).toBe(303);
    expect(await todayRow("Example client A")).toContain(expected);
  });
  it("does not mark milder answers or symptoms", async () => {
    await settle();
    expect((await post("/client/example-a/check-in/pulse", { pain: "same", effort: "hard", ready: "unsure" })).status).toBe(303);
    for (const tags of ["none", "stiffness", "soreness", "tired"]) expect((await post("/client/example-a/check-in/symptoms", { tags })).status).toBe(303);
    expect(await todayRow("Example client A")).toContain("Up to date");
  });
  it("keeps the same answers again when they are news", async () => {
    await settle();
    const flare = () => post("/client/example-a/check-in/flare_up", { pain: "8" });
    await flare();
    await reply("/pt/rehab/example-a/looked", {}, await onScreen("/pt/rehab/example-a"));
    await flare();
    expect(await todayRow("Example client A")).toContain("Flare-up, pain 8");
    const before = await count("check_ins");
    await post("/client/example-a/check-in/pulse", { pain: "less", effort: "easy", ready: "yes" });
    await flare();
    expect(await count("check_ins")).toBe(before + 2);
    expect(await text(get("/client/example-a?sent=1"))).toMatch(/Sent to your PT Flare-up, today/);
  });
  it("counts a check-in once when it is sent twice", async () => {
    const before = await count("check_ins");
    for (const _ of [1, 2]) await post("/client/example-a/check-in/flare_up", { pain: "7" });
    expect(await count("check_ins")).toBe(before + 1);
    await post("/client/example-a/check-in/flare_up", { pain: "8" });
    expect(await count("check_ins")).toBe(before + 2);
  });
});

describe("what each person sees first", () => {
  const page = "/client/example-a";
  it("tells a client at the top whether their PT has looked, and puts anything still waiting first", async () => {
    await settle();
    await post(`${page}/check-in/flare_up`, { pain: "7" });
    const top = async () => (await text(get(page))).split("This week")[0]!;
    expect(await top()).toContain("Your PT hasn't looked at this yet");
    await reply("/pt/rehab/example-a/annotations", { exerciseId: "", body: "Rest today" }, await onScreen("/pt/rehab/example-a"));
    expect(await top()).toContain("Your PT replied on");
    expect(await top()).toContain("Reply to your flare-up");
    await post(`${page}/check-in/symptoms`, { tags: "swelling" });
    expect(await top()).toContain("Your PT hasn't looked at this yet");
  });
  it("shows the emergency wording before anything can be sent from the plan page", async () => {
    const html = await (await get(page)).text();
    const form = html.slice(html.indexOf('id="checkin"'));
    expect(form.indexOf("Call 999")).toBeGreaterThan(-1);
    expect(form.indexOf("Call 999")).toBeLessThan(form.indexOf("Send to my PT"));
  });
  it("starts a new client with scores, not a comparison with last time", async () => {
    const r = await post("/pt/rehab/new", { clientLabel: "C9", title: "Back care", goal: "Garden for an hour", startDate: new Date().toISOString().slice(0, 10), sessionsPerWeek: "2", painCap: "3", checkInEveryDays: "7", methods: "pulse" });
    const id = r.headers.get("Location")!.match(/rehab\/([^?#]+)/)![1];
    const plan = await text(get(`/client/${id}`));
    expect(plan).toContain("Your first check-in");
    expect(plan).not.toContain("Pain compared with last time");
    expect(await text(get("/pt"))).toContain("Back care, week 1, not active Needs exercises");
  });
});

describe("replies", () => {
  const note = { exerciseId: "", body: "Thanks for telling me" };
  const page = "/pt/rehab/example-a";
  it("keeps a check-in waiting when the PT saves a note but does not reply to it", async () => {
    await settle();
    await post("/client/example-a/check-in/flare_up", { pain: "7" });
    await post(`${page}/annotations`, { ...note, save: "only" });
    expect(await todayRow("Example client A")).toContain("Flare-up, pain 7");
    expect(await text(get("/client/example-a"))).toContain("Your PT hasn't looked at this yet");
  });
  it("clears it with a reply, and tells the client", async () => {
    await settle();
    await post("/client/example-a/check-in/flare_up", { pain: "7" });
    expect((await reply(`${page}/annotations`, note, await onScreen(page))).status).toBe(303);
    expect(await todayRow("Example client A")).toContain("Up to date");
    expect(await text(get("/client/example-a"))).toContain("Your PT replied to this on");
  });
  it("leaves a check-in waiting if it arrived after the PT opened the page", async () => {
    await settle();
    await post("/client/example-a/check-in/flare_up", { pain: "7" });
    const seen = await onScreen(page);
    await post("/client/example-a/check-in/symptoms", { tags: "sharp_pain" });
    await reply(`${page}/annotations`, note, seen);
    expect(await todayRow("Example client A")).toContain("Sharp pain");
  });
  it("can be marked as looked at without a note, and never touches another client's", async () => {
    await settle();
    for (const id of ["a", "b"]) await post(`/client/example-${id}/check-in/flare_up`, { pain: "7" });
    const both = [...await onScreen(page), ...await onScreen("/pt/rehab/example-b")];
    expect((await reply(`${page}/looked`, {}, both)).status).toBe(303);
    expect(await todayRow("Example client A")).toContain("Up to date");
    expect(await text(get("/client/example-a"))).toContain("Your PT looked at this on");
    expect(await todayRow("Example client B")).toContain("Flare-up, pain 7");
  });
  it("stops saying the PT replied once that note is removed", async () => {
    await settle();
    await post("/client/example-a/check-in/flare_up", { pain: "7" });
    await reply(`${page}/annotations`, note, await onScreen(page));
    const { id } = (await first<{ id: string }>("SELECT id FROM weekly_annotations WHERE body = ?", note.body))!;
    await post(`${page}/annotations/${id}/remove`, {});
    const [newest] = (await text(get("/client/example-a"))).split("What you've sent")[1]!.split("Quick check-in");
    expect(newest).toContain("Your PT looked at this on");
  });
  it("answers only what the PT ticks when several are waiting", async () => {
    await settle();
    await post("/client/example-a/check-in/flare_up", { pain: "7" });
    await post("/client/example-a/check-in/pulse", { pain: "same", effort: "right", ready: "yes", note: "Can I do Saturday?" });
    const [flare] = (await env.DB.prepare("SELECT id FROM check_ins WHERE rehab_plan_id = 'example-a' AND looked_at IS NULL AND method = 'flare_up'").all<{ id: string }>()).results;
    await post(`${page}/annotations`, { ...note, answers: flare!.id });
    expect(await todayRow("Example client A")).toContain("Left a note");
    await post(`${page}/annotations`, { ...note, body: "Unrelated" });
    expect(await todayRow("Example client A")).toContain("Left a note");
  });
  it("gives each waiting check-in its own reply, which clears that one and names the rest", async () => {
    await settle();
    await post("/client/example-a/check-in/flare_up", { pain: "7" });
    await post("/client/example-a/check-in/pulse", { pain: "same", effort: "right", ready: "yes", note: "Can I do Saturday?" });
    const html = await (await get(page)).text();
    expect(html.match(/<details class="reply"/g)).toHaveLength(2);
    expect(html.match(/<details class="reply" name="reply" open/g)).toHaveLength(1);
    const flare = (await first<{ id: string }>("SELECT id FROM check_ins WHERE rehab_plan_id = 'example-a' AND looked_at IS NULL AND method = ?", "flare_up"))!;
    const r = await post(`${page}/annotations`, { ...note, open: flare.id, save: "reply" });
    expect(await todayRow("Example client A")).toContain("Left a note");
    expect(await text(get(r.headers.get("location")!.split("#")[0]!))).toContain("1 more waiting here");
  });
  it("keeps the PT's words under the check-in they were for when a reply cannot be saved", async () => {
    await settle();
    await post("/client/example-a/check-in/flare_up", { pain: "7" });
    await post("/client/example-a/check-in/pulse", { pain: "same", effort: "right", ready: "yes", note: "Can I do Saturday?" });
    const second = (await first<{ id: string }>("SELECT id FROM check_ins WHERE rehab_plan_id = 'example-a' AND looked_at IS NULL AND method = ?", "pulse"))!;
    const r = await post(`${page}/annotations`, { exerciseId: "", body: "x".repeat(501), open: second.id, save: "reply" });
    expect(r.status).toBe(422);
    const [, opened] = (await r.text()).split('<details class="reply" name="reply" open');
    expect(opened!.split("</details>")[0]).toContain("x".repeat(501));
    expect(opened!.split("</details>")[0]).toContain(`value="${second.id}"`);
  });
  it("says who is next once a client has been dealt with", async () => {
    await settle();
    await post("/client/example-b/check-in/flare_up", { pain: "7" });
    await post("/client/example-a/check-in/flare_up", { pain: "7" });
    await reply(`${page}/annotations`, note, await onScreen(page));
    expect(await text(get(`${page}?saved=reply`))).toContain("Next: Example client B, flare-up, pain 7");
  });
  it("tells a client who refreshes their receipt what has happened since", async () => {
    await settle();
    await post("/client/example-a/check-in/flare_up", { pain: "7" });
    await reply(`${page}/annotations`, note, await onScreen(page));
    const receipt = (await text(get("/client/example-a?sent=1"))).split("Knee strength")[0]!;
    expect(receipt).toContain("Your PT has replied");
    expect(receipt).toContain(note.body);
    expect(receipt).not.toContain("when they next open Bridgeway");
  });
  it("shows everything a reply from the exercise page would clear, and clears nothing else", async () => {
    await settle();
    await post("/client/example-a/check-in/pulse", { pain: "same", effort: "right", ready: "yes" });
    await post("/client/example-a/check-in/pulse", { pain: "less", effort: "right", ready: "yes", note: "I cannot feel my foot" });
    const html = await (await get(`${page}/exercises/example-a-x0`)).text();
    expect(html).toContain("I cannot feel my foot");
    expect(html).not.toContain('name="shown"');
  });
  it("will not archive over something the PT has not seen", async () => {
    await settle();
    await post("/client/example-a/check-in/flare_up", { pain: "9" });
    const r = await post(`${page}/archive`, { confirm: "yes" });
    expect(r.status).toBe(409);
    expect(await count("rehab_plans WHERE id = 'example-a' AND archived_at IS NULL")).toBe(1);
    const [open] = await onScreen(page);
    expect((await post(`${page}/archive`, { confirm: "yes", open: open! })).status).toBe(303);
    expect(await text(get("/client/example-a"))).toContain("before this plan closed");
  });
  it("gives the client a receipt that promises nothing about when it is read", async () => {
    const r = await post("/client/example-a/check-in/flare_up", { pain: "7", note: "On the stairs" });
    expect(r.headers.get("Location")).toBe("/client/example-a?sent=1");
    const receipt = await text(get("/client/example-a?sent=1"));
    for (const s of ["Sent to your PT", "7 out of 10", "On the stairs", "when they next open Bridgeway", "Call 999"]) expect(receipt).toContain(s);
  });
  it.each(["questionnaire", "pulse", "symptoms", "flare_up"])("gives the same urgent-help words on the %s page", async (method) => {
    expect(await text(get(`/client/example-a/check-in/${method}`))).toContain("Call 999 in an emergency, or use NHS 111 for urgent medical help.");
  });
});

describe("a day's limit on check-ins", () => {
  const flare = (plan: string, note: string, e = env) => post(`/client/${plan}/check-in/flare_up`, { pain: "7", note }, e);
  const sent = (plan = "example-a") => count(`check_ins WHERE rehab_plan_id = '${plan}' AND logged_at > '${new Date(Date.now() - 3_600_000).toISOString()}'`);
  const fill = async (n: number) => { for (let i = 1; i <= n; i++) expect((await flare("example-a", `Number ${i}`)).status).toBe(303); };
  const open = async () => (await getRehabDetail(env.DB, "example-a", "preview"))!.plan;
  const send = async (note: string, at = new Date()) => addCheckIn(env.DB, await open(), "flare_up", { answers: { pain: 7 }, note }, at, false);

  it("stores the 30th, and refuses the 31st without losing what was typed", async () => {
    await fill(30);
    expect(await sent()).toBe(30);
    const r = await flare("example-a", "My knee gave way");
    expect(r.status).toBe(429);
    const html = await r.text();
    expect(html).toContain('<title>Error: ');
    expect(html).toMatch(/class="error-summary" role="alert"[^>]*><h2>Your check-in was not sent<\/h2>/);
    expect(html).toContain("sent a lot of check-ins today");
    expect(html).toContain("contact your PT directly");
    expect(html).toContain("Check-ins are not watched around the clock. Call 999 in an emergency, or use NHS 111 for urgent medical help.");
    expect(html).toContain(">My knee gave way</textarea>");
    expect(html).toMatch(/name="pain" value="7" checked/);
    expect(await sent()).toBe(30);
  });
  it("keeps ticked symptoms on a refused check-in", async () => {
    await fill(30);
    const body = new URLSearchParams([["tags", "swelling"], ["tags", "stiffness"]]);
    const r = await app.request(`${ORIGIN}/client/example-a/check-in/symptoms`, { method: "POST", body, headers: { Origin: ORIGIN, "Content-Type": "application/x-www-form-urlencoded" } }, env);
    expect(r.status).toBe(429);
    expect((await r.text()).match(/name="tags" value="\w+" checked/g)).toHaveLength(2);
  });
  it("still calls a repeat sent when the plan is at its limit", async () => {
    await fill(30);
    const r = await flare("example-a", "Number 30");
    expect(r.status).toBe(303);
    expect(r.headers.get("Location")).toBe("/client/example-a?sent=1");
    expect(await sent()).toBe(30);
  });
  it("counts each plan on its own, and takes more once 24 hours have passed", async () => {
    await fill(30);
    expect((await flare("example-b", "Other plan")).status).toBe(303);
    expect(await sent("example-b")).toBe(1);
    const tomorrow = (hours: number) => new Date(Date.now() + hours * 3_600_000);
    expect(await send("Too soon", tomorrow(23))).toBe("limit");
    expect(await send("Next day", tomorrow(25))).toBe("stored");
  });
  it("says what became of each one, even when two arrive together", async () => {
    await fill(29);
    expect((await Promise.all([send("One"), send("Two")])).sort()).toEqual(["limit", "stored"]);
    expect(await sent()).toBe(30);
    const newest = (await first<{ note: string }>("SELECT note FROM check_ins WHERE rehab_plan_id = 'example-a' ORDER BY logged_at DESC, rowid DESC LIMIT 1"))!;
    expect(await send(newest.note)).toBe("repeat");
    const plan = await open();
    await env.DB.prepare("UPDATE rehab_plans SET archived_at = '2030-01-01' WHERE id = 'example-a'").run();
    expect(await addCheckIn(env.DB, plan, "flare_up", { answers: { pain: 7 }, note: newest.note }, new Date(), false)).toBe("archived");
  });
  it("says it wasn't sent when the plan closes while it is being sent", async () => {
    let isSaving = false;
    const DB = {
      prepare: (sql: string) => { isSaving ||= sql.startsWith("INSERT INTO check_ins"); return env.DB.prepare(sql); },
      batch: async (statements: D1PreparedStatement[]) => {
        if (isSaving) await env.DB.prepare("UPDATE rehab_plans SET archived_at = '2030-01-01' WHERE id = 'example-a'").run();
        return env.DB.batch(statements);
      },
    } as unknown as D1Database;
    const r = await flare("example-a", "Just as it closed", { ...env, DB });
    expect(r.status).toBe(409);
    const page = await text(r);
    expect(page).toContain("Your check-in was not sent");
    expect(page).toContain("Just as it closed");
  });
});

describe("many check-ins waiting", () => {
  const page = "/pt/rehab/example-a";
  /** Oldest first. The 25th is a flare-up, so it comes before 24 that have waited longer. */
  const wait = (from: number, to: number) => env.DB.batch(Array.from({ length: to - from + 1 }, (_, i) => from + i).map((n) =>
    env.DB.prepare("INSERT INTO check_ins (id, rehab_plan_id, method, answers, note, logged_at, pain_cap, needs_look) VALUES (?, 'example-a', ?, ?, ?, ?, 4, 1)")
      .bind(`w${n}`, n === 25 ? "flare_up" : "pulse", n === 25 ? '{"pain":9}' : '{"pain":"same","effort":"right","ready":"yes"}', `Waiting note ${n}.`, new Date(Date.now() - (100 - n) * 60_000).toISOString())));
  /** Flare-ups first, then the longest wait: the order Today uses. */
  const urgent = ["w25", "w1", "w2", "w3", "w4", "w5", "w6", "w7", "w8", "w9"];
  const html = async (path = page) => (await get(path)).text();
  const cards = (h: string) => [...h.split('<div class="waiting">').slice(1)].map((card) => /name="open" value="([^"]+)"/.exec(card)![1]!);
  const waiting = async () => (await env.DB.prepare("SELECT id FROM check_ins WHERE rehab_plan_id = 'example-a' AND looked_at IS NULL AND needs_look = 1").all<{ id: string }>()).results.map((r) => r.id);
  const ids = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `w${from + i}`);
  /** Every value a form on the page could send under this name. */
  const values = (h: string, name: string) => [...h.matchAll(new RegExp(`name="${name}" value="([^"]+)"`, "g"))].map((m) => m[1]!);
  const section = (h: string) => h.split('aria-labelledby="open"')[1]!.split("</section>")[0]!;
  const send = (path: string, pairs: string[][]) => app.request(ORIGIN + path, { method: "POST", body: new URLSearchParams(pairs), headers: { Origin: ORIGIN, "Content-Type": "application/x-www-form-urlencoded" } }, env);
  beforeEach(async () => { await settle(); await wait(1, 25); });

  it("shows the 10 most urgent in full, lists the other 15, and keeps the full total in the heading", async () => {
    const h = await html();
    expect(h).toContain("Waiting for you (25)");
    expect(cards(h)).toEqual(urgent);
    expect(section(h)).toContain("15 more are waiting. They appear here as you deal with these.");
    const rest = section(h).split("15 more are waiting")[1]!;
    expect(rest.match(/<li>/g)).toHaveLength(15);
    expect(rest).not.toContain("<input");
    for (const name of ["answers", "open"]) expect([...new Set(values(section(h), name))].sort()).toEqual([...urgent].sort());
  });
  it("leaves everything not shown in full waiting after a reply", async () => {
    const card = section(await html()).split('<div class="waiting">')[1]!.split("</details>")[0]!;
    const pairs = ["open", "shown", "answers"].flatMap((name) => values(card, name).map((v) => [name, v]));
    expect((await send(`${page}/annotations`, [...pairs, ["body", "Thanks"], ["exerciseId", ""], ["save", "reply"]])).status).toBe(303);
    expect((await waiting()).sort()).toEqual(ids(10, 24).sort());
    expect(cards(await html())).toEqual(ids(10, 19));
  });
  it("leaves everything not shown in full waiting after marking one as looked at", async () => {
    const form = section(await html()).split(`action="${page}/looked"`)[1]!.split("</form>")[0]!;
    const pairs = ["open", "shown"].flatMap((name) => values(form, name).map((v) => [name, v]));
    await send(`${page}/looked`, pairs);
    const left = await waiting();
    expect(left).toHaveLength(24);
    expect(left).toEqual(expect.arrayContaining(ids(10, 24)));
  });
  it("shows the one being replied to in full, even when it is not among the most urgent", async () => {
    const r = await send(`${page}/annotations`, [["open", "w24"], ["answers", "w23"], ["body", "x".repeat(501)], ["exerciseId", ""], ["save", "reply"]]);
    expect(r.status).toBe(422);
    const h = await r.text();
    // What was ticked stays on the page and ticked, and the total in full is still 10.
    expect(cards(h)).toHaveLength(10);
    expect(cards(h)).toEqual(expect.arrayContaining(["w23", "w24", ...urgent.slice(0, 8)]));
    const [, opened] = h.split('<details class="reply" name="reply" open');
    expect(opened!.split("</details>")[0]).toContain('name="open" value="w24"');
    expect(opened!.split("</details>")[0]).toMatch(/name="answers" value="w23" checked/);
  });
  it("grows in a straight line, however many are waiting or routine", async () => {
    await env.DB.batch(Array.from({ length: 60 }, (_, i) => env.DB.prepare("INSERT INTO check_ins (id, rehab_plan_id, method, answers, logged_at, pain_cap, needs_look) VALUES (?, 'example-a', 'pulse', '{}', ?, 4, 0)")
      .bind(`q${i}`, new Date(Date.now() - (200 - i) * 60_000).toISOString())));
    const small = await html();
    await wait(26, 50);
    const big = await html();
    expect(big).toContain("Waiting for you (50)");
    expect(cards(big)).toHaveLength(10);
    for (const name of ["answers", "shown"]) expect(values(big, name)).toHaveLength(values(small, name).length);
    // Thirty routine ones on each card's two forms, newest first.
    expect(values(big, "shown")).toHaveLength(10 * 2 * 30);
    expect(values(big, "shown")).toContain("q59");
    expect(big.length - small.length).toBeLessThan(25 * 1000);
  });
});

describe("changing a plan", () => {
  const x = (more: Record<string, string>) => ({ name: "Step-ups", sets: "2", reps: "8", tempo: "", how: "", status: "active", why: "", ...more });
  const path = "/pt/rehab/example-a/exercises/example-a-x0";
  it("tells the client what changed and why", async () => {
    const was = (await first<{ sets: number; reps: string }>("SELECT sets, reps FROM rehab_exercises WHERE id = 'example-a-x0'"))!;
    expect((await post(path, x({ sets: "7", reps: "11", why: "To ease off" }))).status).toBe(303);
    const client = await text(get("/client/example-a"));
    expect(client).toContain("7 sets of 11");
    expect(client).toContain(`Was ${was.sets} sets of ${was.reps}, now 7 sets of 11.`);
    expect(client).toContain("To ease off");
  });
  it("shows a paused exercise as paused, and drops one taken out after a week", async () => {
    await post(path, x({ status: "paused" }));
    expect(await text(get("/client/example-a"))).toContain("Paused by your PT");
    await post(path, x({ status: "removed" }));
    expect(await text(get("/client/example-a"))).toContain("Taken out by your PT");
    await env.DB.prepare("UPDATE rehab_exercises SET changed_at = ? WHERE id = 'example-a-x0'").bind(new Date(Date.now() - 8 * 86_400_000).toISOString()).run();
    expect(await text(get("/client/example-a"))).not.toContain("Taken out by your PT");
    await post(path, x({}));
    expect(await text(get("/client/example-a"))).toContain("Back on your plan.");
  });
  it("tells the client each time when an exercise or limit goes back and forth", async () => {
    for (const status of ["paused", "active", "paused"]) await post(path, x({ status }));
    const { change } = (await first<{ change: string }>("SELECT change FROM weekly_annotations WHERE exercise_id = 'example-a-x0' ORDER BY logged_at DESC, rowid DESC LIMIT 1"))!;
    expect(change).toContain("Paused for now.");
  });
  it("will not let an old tab undo a newer change", async () => {
    const was = (await (await get(path)).text()).match(/name="was" value="([^"]+)"/)![1]!.replaceAll("&quot;", '"');
    const mine = JSON.parse(was) as Record<string, string>;
    expect((await post(path, { ...mine, status: "paused", was })).status).toBe(303);
    expect((await post(path, { ...mine, status: "paused", was })).status).toBe(303); // the same tap twice
    const late = await post(path, { ...mine, reps: "99", was });
    expect(late.status).toBe(409);
    expect(await text(late)).toContain("nothing was saved");
    expect(await first("SELECT status FROM rehab_exercises WHERE id = 'example-a-x0'")).toEqual({ status: "paused" });
  });
  it("tells the client about an added exercise, but not while the plan is being set up", async () => {
    const step = { name: "Wall sit", sets: "2", reps: "20 seconds", tempo: "", how: "" };
    for (const _ of [1, 2]) await post("/pt/rehab/example-a/exercises", step);
    expect(await count("weekly_annotations WHERE change = 'Added to your plan: 2 sets of 20 seconds.'")).toBe(1);
    const r = await post("/pt/rehab/new", { clientLabel: "New", title: "Hip", goal: "Walk", startDate: new Date().toISOString().slice(0, 10), sessionsPerWeek: "2", painCap: "3", checkInEveryDays: "7" });
    await post(`${r.headers.get("Location")!.split("?")[0]}/exercises`, step);
    expect(await count("weekly_annotations WHERE change LIKE 'Added%'")).toBe(1);
  });
  it("shows the client when a note was edited", async () => {
    await post("/pt/rehab/example-a/annotations/example-a-a0", { exerciseId: "", body: "Carry on as normal" });
    expect(await text(get("/client/example-a"))).toMatch(/Carry on as normal Edited \d/);
  });
  it("adds no note when nothing a client does has changed", async () => {
    const before = await count("weekly_annotations");
    const now = (await first<Record<string, string>>("SELECT name, CAST(sets AS TEXT) sets, reps, tempo, how, status FROM rehab_exercises WHERE id = 'example-a-x0'"))!;
    await post(path, { ...now, how: "Hold the rail", why: "" });
    expect(await count("weekly_annotations")).toBe(before);
    expect(await text(get("/client/example-a"))).toContain("Hold the rail");
  });
  it("tells the client about a new pain limit but judges old check-ins by the old one", async () => {
    await settle();
    await post("/client/example-a/check-in/questionnaire", { ...full, pain: "6" });
    const p = (await first<Record<string, string>>("SELECT client_label clientLabel, title, goal, CAST(sessions_per_week AS TEXT) sessionsPerWeek, CAST(check_in_every_days AS TEXT) checkInEveryDays FROM rehab_plans WHERE id = 'example-a'"))!;
    expect((await post("/pt/rehab/example-a/edit", { ...p, painCap: "8", why: "", aboveCap: "Stop and rest" })).status).toBe(303);
    const client = await text(get("/client/example-a"));
    expect(client).toContain("Your pain limit was 4, now 8 out of 10.");
    expect(client).toContain("Stop and rest");
    expect(await todayRow("Example client A")).toContain("Pain 6, above 4");
  });
  it("creates a rehab plan, then makes it read-only once archived", async () => {
    const r = await post("/pt/rehab/new", { clientLabel: "C9", title: "Back care", goal: "Garden for an hour", startDate: new Date().toISOString().slice(0, 10), sessionsPerWeek: "2", painCap: "3", checkInEveryDays: "7" });
    const path = r.headers.get("Location")!.split("?")[0]!;
    expect(await text(get(path))).toContain("Get this plan ready");
    expect((await post(`${path}/exercises`, { name: "Bridge", sets: "2", reps: "8", tempo: "" })).status).toBe(303);
    expect((await post(`${path}/archive`, {})).status).toBe(422);
    expect((await post(`${path}/archive`, { confirm: "yes" })).status).toBe(303);
    expect((await post(`${path}/annotations`, { body: "x" })).status).toBe(409);
    expect((await get(path)).status).toBe(200);
    expect(await text(get("/pt/rehab?show=archived"))).toContain("C9");
    const closed = await post(path.replace("/pt/rehab", "/client") + "/check-in/flare_up", { pain: "8", note: "It gave way" });
    expect(closed.status).toBe(409);
    const said = await text(closed);
    for (const s of ["was not sent", "It gave way", "Call 999"]) expect(said).toContain(s);
  });
  it("after grace, holds new plans back but still takes check-ins", async () => {
    const old = new Date(Date.now() - 20 * 86_400_000).toISOString();
    await env.DB.batch(Array.from({ length: 16 }, (_, i) => [
      env.DB.prepare("INSERT INTO rehab_plans (id, pt_id, client_label, title, goal, start_date, sessions_per_week, pain_cap, check_in_every_days, feedback_methods, created_at) VALUES (?, 'pt_example', 'C', 'T', 'G', '2026-01-01', 1, 3, 7, '[\"questionnaire\"]', ?)").bind(`cap-${i}`, old),
      env.DB.prepare("INSERT INTO check_ins (id, rehab_plan_id, method, answers, logged_at) VALUES (?, ?, 'pulse', '{}', ?)").bind(`cap-c${i}`, `cap-${i}`, old),
    ]).flat());
    expect((await get("/pt/rehab/new")).status).toBe(409);
    const note = { body: "x" };
    expect((await post("/pt/rehab/example-b/annotations", note)).status).toBe(409); // not active
    expect((await post("/pt/rehab/cap-1/annotations", note)).status).toBe(303); // already active
    expect((await post("/client/example-b/check-in/flare_up", { pain: "5" })).status).toBe(303);
  });
});

describe("write protection", () => {
  const readOnly = { ...env, ALLOW_WRITES: "false" };
  it("keeps the example clients as they were when seeded, however much later the preview is opened", async () => {
    await env.DB.batch([
      env.DB.prepare("UPDATE client_plans SET created_at = '2030-01-01T09:00:00.000Z' WHERE is_example = 1"),
      env.DB.prepare("UPDATE rehab_plans SET start_date = '2029-12-01' WHERE id = 'example-d'"),
      env.DB.prepare("UPDATE check_ins SET logged_at = '2029-12-30T09:00:00.000Z' WHERE rehab_plan_id = 'example-d'"),
    ]);
    expect(await text(get("/pt", undefined, readOnly))).toMatch(/Example client D [^.]*week 5 (Left a note|Up to date)/);
  });
  it("refuses every D1 write when read-only, but still lets a client choose a plan", async () => {
    const tables = ["client_plans", "rehab_plans", "rehab_exercises", "weekly_annotations", "check_ins"];
    const before = await Promise.all(tables.map(count));
    for (const [path, form] of [["/pt/plans/new", newPlan], ["/pt/plans/pt_example_example-monthly/archive", {}], ["/pt/rehab/example-a/archive", { confirm: "yes" }], ["/pt/rehab/example-a/looked", {}], ["/pt/rehab/example-a/annotations", { body: "x" }], ["/pt/rehab/example-a/exercises/example-a-x0", {}], ["/client/example-a/other", {}]] as const) {
      expect((await post(path, form, readOnly)).status).toBe(403);
    }
    expect(await Promise.all(tables.map(count))).toEqual(before);
    expect(await count("client_plans WHERE archived_at IS NOT NULL")).toBe(0);
    expect((await post("/your-plan", { plan: "example-pt/example-monthly", quantity: "1" }, readOnly)).status).toBe(303);
  });
  it("changes nothing when only the headers of a page are asked for", async () => {
    const preview = { ...readOnly, ACCOUNTS: "off" };
    const rows = async (table: string) => (await env.DB.prepare(`SELECT * FROM ${table} ORDER BY id`).all<{ id: string; rehab_plan_id: string }>()).results;
    const tables = ["weekly_annotations", "rehab_exercises", "check_ins"] as const;
    const [notes, exercises, checkIns] = await Promise.all(tables.map(rows));
    const paths = [
      ...notes!.map((n) => `/pt/rehab/${n.rehab_plan_id}/annotations/${n.id}`),
      ...exercises!.map((x) => `/pt/rehab/${x.rehab_plan_id}/exercises/${x.id}`),
      "/client/example-a/check-in/flare_up",
    ];
    expect(paths.length).toBeGreaterThan(10);
    for (const path of paths) expect([path, (await app.request(ORIGIN + path, { method: "HEAD" }, preview)).status]).toEqual([path, 200]);
    expect(await Promise.all(tables.map(rows))).toEqual([notes, exercises, checkIns]);
  });
  it("refuses any other way of writing when read-only", async () => {
    for (const method of ["PUT", "PATCH", "DELETE"]) {
      const r = await app.request(`${ORIGIN}/pt/rehab/example-a`, { method, headers: { Origin: ORIGIN, "Content-Type": "application/json" } }, readOnly);
      expect([method, r.status]).toEqual([method, 403]);
    }
    expect((await app.request(`${ORIGIN}/pt`, { method: "HEAD" }, readOnly)).status).toBe(200);
  });
  it("answers an example check-in without storing it, and never echoes a note", async () => {
    const before = await count("check_ins");
    const r = await post("/client/example-a/check-in/flare_up", { pain: "8", note: "my private words" }, readOnly);
    expect(r.status).toBe(200);
    const page = await text(r);
    for (const s of ["No PT has received this", "Flare-up, pain 8", "Call 999"]) expect(page).toContain(s);
    expect(page).not.toContain("my private words");
    expect((await post("/client/example-a/check-in/flare_up", { pain: "" }, readOnly)).status).toBe(422);
    expect(await count("check_ins")).toBe(before);
    expect(await text(get("/client/example-a?sent=1", undefined, readOnly))).not.toContain("Sent to your PT");
    expect(await (await get("/client/example-a", undefined, readOnly)).text()).not.toContain("<textarea");
  });
  it("refuses forms posted from another site", async () => {
    expect((await post("/pt/plans/new", newPlan, env, "https://elsewhere.test")).status).toBe(403);
  });
});

it("shows platform tiers and the estimate", async () => {
  const page = await text(get("/for-pts?seats=4&plans=105&billing=annual"));
  for (const s of ["£29", "£59", "£119", "£290", "£25 a month each", "£1,590"]) expect(page).toContain(s);
  expect(await text(get("/for-pts?seats=1&plans=10"))).toContain("Solo PT Lowest cost");
});

it.each(["https://www.bridgeway.fit", "http://www.bridgeway.fit", "http://bridgeway.fit"])("sends %s to https on the main domain", async (from) => {
  const r = await app.request(`${from}/plans?x=1`, {}, env);
  expect(r.status).toBe(301);
  expect(r.headers.get("Location")).toBe("https://bridgeway.fit/plans?x=1");
});

it("sends plain http on the test copy to https at the same address", async () => {
  const r = await app.request("http://test.bridgeway.fit/join/abc", {}, env);
  expect(r.status).toBe(301);
  expect(r.headers.get("Location")).toBe("https://test.bridgeway.fit/join/abc");
});
