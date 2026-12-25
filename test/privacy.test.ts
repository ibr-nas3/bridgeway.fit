import { env as rawEnv } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import pkg from "../package.json";
import app from "../src/index.tsx";
import { createInvite, createPt, useInvite } from "../src/db/accounts.ts";
import { cleanUp } from "../src/db/retention.ts";
import { addCheckIn, getRehabDetail } from "../src/db/rehab.ts";
import { switchOff, switchOn, WARN_AT } from "../src/db/service.ts";
import { CONSENT, tokenIn } from "../src/domain/accounts.ts";
import { planDeletedAt, plusMonths } from "../src/domain/retention.ts";

interface Mail { to: string; subject: string; text: string }
type Env = { DB: D1Database; ACCOUNTS?: string; HAND_LINKS?: string; RESEND_EMAIL_TOKEN?: string; EMAIL?: { send: (m: Mail) => Promise<unknown> }; FEEDBACK_TO?: string };
const base = { ...(rawEnv as unknown as Env), ACCOUNTS: "on" };
const db = base.DB;
const byHand: Env = { ...base, HAND_LINKS: "on" };
/** What real clients would get: emailed links only. */
const byEmail: Env = { ...base, RESEND_EMAIL_TOKEN: "re_test" };
const ORIGIN = "https://bridgeway.test";
const COOKIE = "__Host-bridgeway";
const DAY = 86_400_000;
const text = async (r: Response | Promise<Response>) => (await (await r).text()).replace(/<[^>]+>/g, " ").replaceAll("&#39;", "'").replace(/\s+/g, " ");
const count = async (from: string) => (await db.prepare(`SELECT COUNT(*) n FROM ${from}`).first<{ n: number }>())!.n;
const call = (method: string, path: string, session?: string | null, form: Record<string, string> = {}, e: Env = byHand) =>
  app.request(ORIGIN + path, {
    method, headers: { Origin: ORIGIN, ...(session ? { Cookie: `${COOKIE}=${session}` } : {}), ...(method === "POST" ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) },
    ...(method === "POST" ? { body: new URLSearchParams(form) } : {}),
  }, e);
const get = (path: string, session?: string | null, e?: Env) => call("GET", path, session, {}, e);
const post = (path: string, session?: string | null, form: Record<string, string> = {}, e?: Env) => call("POST", path, session, form, e);
const join = async (token: string, e?: Env) => /__Host-bridgeway=([^;]+)/.exec((await post(`/join/${token}`, null, {}, e)).headers.get("Set-Cookie") ?? "")?.[1] ?? null;
const later = (days: number) => new Date(Date.now() + days * DAY);

/** Catches what would have gone to Resend. */
let mail: Mail[];
let resendStatus: number;
const lastLink = () => tokenIn(mail.at(-1)!.text)!;

const newPlan = { title: "Knee strength", goal: "Climb the stairs", startDate: new Date().toISOString().slice(0, 10), sessionsPerWeek: "2", painCap: "4", checkInEveryDays: "7", methods: "pulse", invented: "yes" };
async function newPt(name: string, email: string | null = null) {
  const account = await createPt(db, name, new Date(), email);
  return { account, session: (await join(await createInvite(db, account, new Date())))! };
}
async function planFor(pt: string, clientLabel: string) {
  const made = await post("/pt/rehab/new", pt, { ...newPlan, clientLabel });
  const plan = /rehab\/([^?#]+)/.exec(made.headers.get("Location")!)![1]!;
  await post(`/pt/rehab/${plan}/annotations`, pt, { body: "Two sets on Tuesday", exerciseId: "" });
  return plan;
}
const clientOf = async (plan: string) => (await db.prepare("SELECT client_account_id AS id FROM rehab_plans WHERE id = ?").bind(plan).first<{ id: string | null }>())!.id;

let n = 0, ashas: string;
let pt: { account: string; session: string }, plan: string, client: string, clientId: string, owner: string;
beforeEach(async () => {
  mail = []; resendStatus = 200;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: { body: string; headers: Record<string, string> }) => {
    expect(url).toBe("https://api.resend.com/emails");
    expect(init.headers.Authorization).toBe("Bearer re_test");
    const { to, subject, text: words } = JSON.parse(init.body) as { to: string[]; subject: string; text: string };
    if (resendStatus === 200) mail.push({ to: to.join(), subject, text: words });
    return new Response("{}", { status: resendStatus });
  }));
  // What one test saves is still there for the next, so everyone needs their own address.
  ashas = `asha${++n}@example.test`;
  pt = await newPt("Asha", ashas);
  plan = await planFor(pt.session, "C1");
  client = (await join(tokenIn(await (await post(`/pt/rehab/${plan}/access/invite`, pt.session)).text())!))!;
  clientId = (await clientOf(plan))!;
  await post("/consent", client, { agree: "yes" });
  await post(`/client/${plan}/check-in/flare_up`, client, { pain: "8", note: "Sore on the stairs" });
  await db.prepare("INSERT OR IGNORE INTO accounts (id, role, name, created_at) VALUES ('owner', 'owner', 'Owner', '2026-01-01')").run();
  owner = (await join(await createInvite(db, "owner", new Date())))!;
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await db.batch(["UPDATE service SET closed_at = NULL, closed_by = NULL, cover_notes = ''", "DELETE FROM events"].map((s) => db.prepare(s)));
});

describe("a client deleting their account", () => {
  it("needs a second step, then removes their sign-in and check-ins at once and keeps only proof of consent", async () => {
    await post("/feedback", client, { kind: "idea", body: "More pictures", from: "/client" });
    expect(await text(get("/account/delete", client))).toContain("This can't be undone");
    expect((await post("/account/delete", client)).status).toBe(422);
    expect(await count(`accounts WHERE id = '${clientId}'`)).toBe(1);
    const r = await post("/account/delete", client, { confirm: "yes" });
    expect(r.headers.get("Set-Cookie")).toMatch(/Max-Age=0/);
    expect(await text(r)).toContain("Your account is deleted");
    expect((await get("/client", client)).status).toBe(401);
    for (const table of [`accounts WHERE id = '${clientId}'`, `check_ins WHERE rehab_plan_id = '${plan}'`, `sessions WHERE account_id = '${clientId}'`, `invites WHERE account_id = '${clientId}'`, `consents WHERE account_id = '${clientId}'`, `app_feedback WHERE account_id = '${clientId}'`, `events WHERE kind LIKE '%${clientId}%'`]) expect([table, await count(table)]).toEqual([table, 0]);
    const proof = await db.prepare("SELECT * FROM past_consents WHERE name = 'C1' ORDER BY ended_at DESC").first<Record<string, string>>();
    expect(proof).toMatchObject({ pt_name: "Asha", version: CONSENT.version });
    expect(JSON.stringify(proof)).not.toMatch(/Knee|stairs|Sore/);
  });
  it("leaves the PT their own plan and notes for 30 days, closed, and tells them on Today", async () => {
    await post("/account/delete", client, { confirm: "yes" });
    const today = await text(get("/pt", pt.session));
    expect(today).toContain("C1 deleted their account");
    expect(today).not.toMatch(/Sore on the stairs|You saved their check-ins/);
    const page = await text(get(`/pt/rehab/${plan}`, pt.session));
    expect(page).toContain("Two sets on Tuesday");
    expect(page).not.toMatch(/Sore on the stairs|pain 8/);
    // Nobody can be invited to a plan that belonged to someone else.
    expect((await post(`/pt/rehab/${plan}/access/invite`, pt.session)).status).toBe(409);
    expect((await post(`/pt/rehab/${plan}/annotations`, pt.session, { body: "x" })).status).toBe(409);
    expect(await clientOf(plan)).toBeNull();
    await post(`/pt/rehab/${plan}/save/plan`, pt.session);
    expect(await text(get("/pt", pt.session))).not.toContain("C1 deleted their account");
    await cleanUp(db, later(29));
    expect((await get(`/pt/rehab/${plan}`, pt.session)).status).toBe(200);
    await cleanUp(db, later(30.1));
    for (const table of ["rehab_plans WHERE id", "weekly_annotations WHERE rehab_plan_id", "rehab_exercises WHERE rehab_plan_id", "saved_copies WHERE rehab_plan_id"]) expect(await count(`${table} = '${plan}'`)).toBe(0);
  });
  it("doesn't add a check-in sent just as the plan closed", async () => {
    const { plan: open } = (await getRehabDetail(db, plan, { ptId: (await db.prepare("SELECT pt_id AS id FROM rehab_plans WHERE id = ?").bind(plan).first<{ id: string }>())!.id }))!;
    await db.prepare("UPDATE rehab_plans SET archived_at = ? WHERE id = ?").bind(new Date().toISOString(), plan).run();
    const before = await count("check_ins");
    await addCheckIn(db, open, "flare_up", { answers: { pain: 9 }, note: "Late" }, new Date(), true);
    expect(await count("check_ins")).toBe(before);
  });
  it("touches nobody else, and cannot be done for someone else", async () => {
    const other = await planFor(pt.session, "C2");
    const their = (await join(tokenIn(await (await post(`/pt/rehab/${other}/access/invite`, pt.session)).text())!))!;
    await post("/consent", their, { agree: "yes" });
    await post(`/client/${other}/check-in/flare_up`, their, { pain: "3" });
    for (const session of [pt.session, owner]) expect((await post("/account/delete", session, { confirm: "yes" })).status).toBe(404);
    await post("/account/delete", client, { confirm: "yes" });
    expect((await get(`/client/${other}`, their)).status).toBe(200);
    expect(await count(`check_ins WHERE rehab_plan_id = '${other}'`)).toBe(1);
    expect((await get("/pt", pt.session)).status).toBe(200);
  });
  it("can be done by the owner for a client who asks, who sees names and nothing about their health", async () => {
    const list = `/owner/pts/${pt.account}/clients`;
    const page = await text(get(list, owner));
    expect(page).toContain("C1");
    expect(page).not.toMatch(/Knee|Sore/);
    const stranger = await newPt("Ben");
    expect((await post(`/owner/pts/${stranger.account}/clients/${clientId}/delete`, owner, { confirm: "yes" })).status).toBe(404);
    expect((await post(`${list}/${clientId}/delete`, pt.session, { confirm: "yes" })).status).toBe(404);
    expect((await post(`${list}/${clientId}/delete`, owner)).status).toBe(422);
    expect((await post(`${list}/${clientId}/delete`, owner, { confirm: "yes" })).status).toBe(303);
    expect((await get("/client", client)).status).toBe(401);
  });
  it("removes a whole PT when the owner says so, and nobody else's", async () => {
    const ben = await newPt("Ben");
    const bens = await planFor(ben.session, "B1");
    await post(`/pt/rehab/${plan}/save/plan`, pt.session);
    expect((await post(`/owner/pts/${pt.account}/delete`, owner, { confirm: "yes" })).status).toBe(303);
    expect((await get("/pt", pt.session)).status).toBe(401);
    expect(await count(`rehab_plans WHERE id = '${plan}'`)).toBe(0);
    expect((await get(`/pt/rehab/${bens}`, ben.session)).status).toBe(200);
    expect(await count(`weekly_annotations WHERE rehab_plan_id = '${bens}'`)).toBe(1);
  });
});

describe("what goes without anyone asking", () => {
  it("deletes check-ins 30 days after consent is withdrawn, unless they agree again", async () => {
    await post("/consent/withdraw", client);
    expect(await text(get("/account", client))).toContain("will be deleted on");
    await cleanUp(db, later(29));
    expect(await count(`check_ins WHERE rehab_plan_id = '${plan}'`)).toBe(1);
    await post("/consent", client, { agree: "yes" });
    await cleanUp(db, later(40));
    expect(await count(`check_ins WHERE rehab_plan_id = '${plan}'`)).toBe(1);
    await post("/consent/withdraw", client);
    await cleanUp(db, later(30.1));
    expect(await count(`check_ins WHERE rehab_plan_id = '${plan}'`)).toBe(0);
    expect((await get(`/pt/rehab/${plan}`, pt.session)).status).toBe(200);
  });
  it("deletes a closed plan after 12 months and never an open one", async () => {
    const open = await planFor(pt.session, "C2");
    await db.prepare("UPDATE rehab_plans SET archived_at = ? WHERE id = ?").bind(new Date().toISOString(), plan).run();
    expect(await text(get(`/pt/rehab/${plan}`, pt.session))).toContain("It will be deleted on");
    await cleanUp(db, later(363));
    expect(await count(`rehab_plans WHERE id = '${plan}'`)).toBe(1);
    await cleanUp(db, later(367));
    expect(await count(`rehab_plans WHERE id = '${plan}'`)).toBe(0);
    expect(await count(`rehab_plans WHERE id = '${open}'`)).toBe(1);
  });
  it("deletes old app feedback, dead sign-ins and links, and proof of consent after 6 years", async () => {
    await post("/feedback", pt.session, { kind: "idea", body: "Old idea", from: "/pt" });
    const unused = await createInvite(db, pt.account, new Date());
    await post("/account/delete", client, { confirm: "yes" });
    await cleanUp(db, later(59));
    expect(await count(`sessions WHERE account_id = '${pt.account}'`)).toBe(1);
    expect(await count("invites")).toBe(0);
    expect((await post(`/join/${unused}`)).status).toBe(410);
    await cleanUp(db, later(61));
    expect(await count(`sessions WHERE account_id = '${pt.account}'`)).toBe(0);
    expect(await count("app_feedback WHERE body = 'Old idea'")).toBe(1);
    await cleanUp(db, later(367));
    expect(await count("app_feedback WHERE body = 'Old idea'")).toBe(0);
    await cleanUp(db, later(5.9 * 365));
    expect(await count("past_consents WHERE name = 'C1'")).toBeGreaterThan(0);
    await cleanUp(db, later(6.1 * 365.25));
    expect(await count("past_consents")).toBe(0);
  });
  it("leaves everything alone while Bridgeway is off, and never runs on the public preview", async () => {
    await post("/account/delete", client, { confirm: "yes" });
    await db.prepare("UPDATE service SET closed_at = ?").bind(new Date().toISOString()).run();
    await cleanUp(db, later(400));
    expect(await count(`rehab_plans WHERE id = '${plan}'`)).toBe(1);
    await db.prepare("UPDATE service SET closed_at = NULL").run();
    await db.prepare("UPDATE rehab_plans SET client_left_at = '2020-01-01', kept_until = '2020-01-31' WHERE id = ?").bind(plan).run();
    const run = (ACCOUNTS: string) => app.scheduled({} as ScheduledController, { ...base, ACCOUNTS } as never, {} as ExecutionContext);
    await run("off");
    expect(await count(`rehab_plans WHERE id = '${plan}'`)).toBe(1);
    await run("on");
    expect(await count(`rehab_plans WHERE id = '${plan}'`)).toBe(0);
  });
  it("counts months by the calendar, and uses whichever date comes first", () => {
    expect(plusMonths("2027-01-31T10:00:00.000Z", 1)).toBe("2027-02-28T10:00:00.000Z");
    expect(plusMonths("2028-02-29T10:00:00.000Z", 12)).toBe("2029-02-28T10:00:00.000Z");
    expect(planDeletedAt({ archivedAt: null, keptUntil: null })).toBeNull();
    expect(planDeletedAt({ archivedAt: "2026-01-10T00:00:00.000Z", keptUntil: "2027-01-19T00:00:00.000Z" })).toBe("2027-01-10T00:00:00.000Z");
  });
});

describe("a PT saving a copy", () => {
  const save = (what: string, session = pt.session) => post(`/pt/rehab/${plan}/save/${what}`, session);
  it("gives two separate files that never name the client in the file name", async () => {
    const plans = await save("plan"), sent = await save("check-ins");
    for (const r of [plans, sent]) {
      expect(r.status).toBe(200);
      expect(r.headers.get("Content-Disposition")).toMatch(/^attachment; filename="(plan-and-notes|check-ins)-\d{4}-\d\d-\d\d-[a-z0-9]{6}\.html"$/);
      expect(r.headers.get("Cache-Control")).toBe("no-store");
    }
    const [a, b] = [await plans.text(), await sent.text()];
    expect(a).toContain("Two sets on Tuesday");
    expect(a).not.toMatch(/Sore on the stairs|Flare-up|<script|https?:\/\//);
    expect(b).toContain("Sore on the stairs");
    expect(b).toContain("Marked: Flare-up, pain 8");
    expect(b).not.toMatch(/Two sets on Tuesday|<script|https?:\/\//);
  });
  it("keeps what people type from becoming part of the page", async () => {
    await post(`/client/${plan}/check-in/flare_up`, client, { pain: "2", note: "<img src=x onerror=alert(1)>" });
    expect(await (await save("check-ins")).text()).not.toContain("<img");
  });
  it("leaves check-ins out as soon as consent goes, even though the plan can still be saved", async () => {
    await save("check-ins");
    expect(await text(get("/account", client))).toContain("Your PT last saved a copy of your check-ins");
    await post("/consent/withdraw", client);
    expect((await save("check-ins")).status).toBe(409);
    expect((await save("plan")).status).toBe(200);
    expect(await text(get(`/pt/rehab/${plan}`, pt.session))).toContain("Delete that file, unless you have a legal reason");
    expect(await count(`saved_copies WHERE rehab_plan_id = '${plan}' AND kind = 'check_ins'`)).toBe(1);
    await post("/account/delete", client, { confirm: "yes" });
    expect((await save("check-ins")).status).toBe(409);
    expect(await text(get("/pt", pt.session))).toContain("You saved their check-ins outside Bridgeway");
  });
  it("tells the PT to delete saved check-ins when the client withdraws after the plan was archived", async () => {
    await save("check-ins");
    await db.prepare("UPDATE rehab_plans SET archived_at = ? WHERE id = ?").bind(new Date().toISOString(), plan).run();
    expect(await text(get("/pt", pt.session))).not.toContain("withdrew consent");
    await post("/consent/withdraw", client);
    expect(await text(get("/pt", pt.session))).toMatch(/C1 withdrew consent\. You saved their check-ins outside Bridgeway/);
    expect(await text(get(`/pt/rehab/${plan}`, pt.session))).toMatch(/Consent withdrawn on .*Delete that file/);
  });
  it("still shows the client what was saved after they withdraw, and that their PT can't open check-ins", async () => {
    await save("check-ins");
    expect(await text(get(`/client/${plan}`, client))).toContain("Your PT hasn't looked at this yet");
    await post("/consent/withdraw", client);
    expect(await text(get("/account", client))).toMatch(/last saved a copy of your check-ins.*will be deleted on .* unless you agree again/);
    const page = await text(get(`/client/${plan}`, client));
    expect(page).toContain("Your PT can't open this, because you withdrew consent");
    expect(page).not.toContain("hasn't looked at this yet");
  });
  it("needs agreement to today's wording, and asks a client who agreed to older wording again", async () => {
    await db.prepare("UPDATE consents SET version = 'draft-1' WHERE account_id = ?").bind(clientId).run();
    expect((await save("check-ins")).status).toBe(409);
    expect((await post(`/client/${plan}/check-in/flare_up`, client, { pain: "1" })).headers.get("Location")).toBe("/consent");
    expect(await text(get(`/pt/rehab/${plan}`, pt.session))).toContain("Sore on the stairs");
    expect(await text(get("/consent", client))).toContain("The wording has changed");
    await post("/consent", client, { agree: "yes" });
    expect((await save("check-ins")).status).toBe(200);
    expect(await count(`consents WHERE account_id = '${clientId}' AND withdrawn_at IS NULL`)).toBe(1);
  });
  it("works on a closed plan, and only for the PT whose plan it is", async () => {
    await db.prepare("UPDATE rehab_plans SET archived_at = ? WHERE id = ?").bind(new Date().toISOString(), plan).run();
    expect((await save("plan")).status).toBe(200);
    const ben = await newPt("Ben");
    for (const session of [ben.session, client, owner]) for (const what of ["plan", "check-ins"]) expect((await save(what, session)).status).toBe(404);
  });
});

describe("emailed links", () => {
  const invite = (email: string, id = plan, session = pt.session, e = byEmail) => post(`/pt/rehab/${id}/access/invite`, session, email ? { email } : {}, e);
  it("go straight to the client, and the PT never sees them", async () => {
    const id = await planFor(pt.session, "C2");
    const r = await invite("Cara@Example.test ", id);
    const page = await r.text();
    expect(page).toContain("cara@example.test");
    expect(page).not.toContain("/join/");
    expect(mail).toHaveLength(1);
    expect(mail[0]!.to).toBe("cara@example.test");
    expect(mail[0]!.text).not.toMatch(/C2|Knee|rehab|pain/i);
    expect((await get("/client", await join(lastLink(), byEmail), byEmail)).status).toBe(303);
  });
  it("cannot be shown instead, even on the test copy, once an address is set", async () => {
    const id = await planFor(pt.session, "C2");
    await invite("cara@example.test", id);
    expect(await (await post(`/pt/rehab/${id}/access/invite`, pt.session)).text()).not.toContain("/join/");
    expect((await invite("", await planFor(pt.session, "C3"))).status).toBe(422);
    expect((await post(`/pt/rehab/${await planFor(pt.session, "C4")}/access/invite`, pt.session, {}, base)).status).toBe(422);
  });
  it("cannot be sent to the PT's own address or another client's, or changed once the client has signed in", async () => {
    const id = await planFor(pt.session, "C2");
    expect(await text(invite(ashas.toUpperCase(), id))).toContain("That's your own address");
    await invite("cara@example.test", id);
    await join(lastLink(), byEmail);
    expect((await invite("cara@example.test", await planFor(pt.session, "C3"))).status).toBe(422);
    await db.prepare("DELETE FROM events").run();
    await invite("someone-else@example.test", id);
    expect(mail.at(-1)!.to).toBe("cara@example.test");
    expect(await count("accounts WHERE email = 'someone-else@example.test'")).toBe(0);
  });
  it("can be corrected before the client first signs in, which stops the first link", async () => {
    const id = await planFor(pt.session, "C2");
    await invite("wrong@example.test", id);
    const first = lastLink();
    await db.prepare("DELETE FROM events").run();
    await invite("right@example.test", id);
    expect(mail.at(-1)!.to).toBe("right@example.test");
    expect((await post(`/join/${first}`)).status).toBe(410);
  });
  it("stop at once when the address is corrected, even inside the two-minute wait", async () => {
    const id = await planFor(pt.session, "C2");
    await invite("wrong@example.test", id);
    const first = lastLink();
    const again = await invite("right@example.test", id);
    expect(again.status).toBe(429);
    expect(await text(again)).toContain("the old link has stopped working");
    expect((await post(`/join/${first}`)).status).toBe(410);
    // Pressing it at the same moment as someone corrects the address leaves the address alone.
    await db.prepare("DELETE FROM events").run();
    await invite("right@example.test", id);
    await db.prepare("UPDATE invites SET used_at = ? WHERE account_id = ?").bind(new Date().toISOString(), await clientOf(id)).run();
    await invite("third@example.test", id);
    expect(await count("accounts WHERE email = 'third@example.test'")).toBe(0);
  });
  it("can be asked for by anyone with an account, with the same answer for everyone else", async () => {
    const ask = (email: string) => post("/sign-in/email", null, { email }, byEmail);
    const [known, unknown] = [await (await ask(ashas)).text(), await (await ask("nobody@example.test")).text()];
    expect(known).toBe(unknown);
    expect(mail.map((m) => m.to)).toEqual([ashas]);
    expect((await get("/pt", await join(lastLink(), byEmail), byEmail)).status).toBe(200);
    // Asking again straight away sends nothing and leaves the last link alone.
    await ask(ashas);
    expect(mail).toHaveLength(1);
    expect((await ask("not an address")).status).toBe(422);
    expect((await post("/sign-in/email", null, { email: ashas })).status).toBe(404);
  });
  it("say so when the email did not go", async () => {
    resendStatus = 403;
    const id = await planFor(pt.session, "C2");
    const r = await invite("cara@example.test", id);
    expect(r.status).toBe(502);
    expect(await text(r)).toContain("Nothing was sent");
  });
  it("tell a PT to look when a client withdraws or leaves, without saying who", async () => {
    await post("/consent/withdraw", client, {}, byEmail);
    await post("/account/delete", client, { confirm: "yes" }, byEmail);
    expect(mail.map((m) => m.to)).toEqual([ashas, ashas]);
    for (const m of mail) expect(m.text).not.toMatch(/C1|deleted|consent|Knee/i);
  });
});

describe("switching Bridgeway off", () => {
  const toOwner: Mail[] = [];
  const e: Env = { ...byEmail, HAND_LINKS: "on", EMAIL: { send: async (m) => { toOwner.push(m); } }, FEEDBACK_TO: "owner@example.test" };
  beforeEach(() => { toOwner.length = 0; });
  const addCover = async () => {
    await post("/owner/cover/remove", owner);
    await post("/owner/cover", owner, { name: "Sam", email: "sam@example.test" }, e);
    return (await join(lastLink(), e))!;
  };
  it("gives the person who covers a guide and the switch, and nothing else", async () => {
    const cover = await addCover();
    await post("/owner/notes", owner, { notes: "Call me on the usual number" });
    expect((await get("/", cover)).headers.get("Location")).toBe("/cover");
    expect(await text(get("/cover", cover))).toMatch(/72 hours.*Call me on the usual number/);
    for (const path of ["/owner", `/owner/pts/${pt.account}/clients`, "/pt", "/pt/rehab", "/client", `/client/${plan}`, "/consent"]) expect([path, (await get(path, cover)).status]).toEqual([path, 404]);
    for (const path of ["/on", "/owner/notes", "/owner/pts", `/owner/pts/${pt.account}/delete`]) expect([path, (await post(path, cover, { confirm: "yes", name: "x" })).status]).toEqual([path, 404]);
    for (const session of [pt.session, client]) for (const path of ["/off", "/cover"]) expect((await get(path, session)).status).toBe(404);
    expect(await text(get("/plans", cover))).not.toContain("Hip");
    await post("/owner/cover/remove", owner);
    expect((await get("/cover", cover)).status).toBe(401);
  });
  it("locks everyone out, ends every sign-in and unused link, deletes nothing, and tells both people", async () => {
    const cover = await addCover();
    const unused = await createInvite(db, pt.account, new Date());
    const before = await Promise.all(["accounts", "rehab_plans", "check_ins", "weekly_annotations", "consents"].map(count));
    mail = []; toOwner.length = 0;
    expect((await post("/off", cover, {}, e)).status).toBe(422);
    expect((await get("/pt", pt.session)).status).toBe(200);
    expect((await post("/off", cover, { confirm: "yes" }, e)).status).toBe(303);
    expect(toOwner.map((m) => m.subject)).toEqual(["Bridgeway is switched off"]);
    expect(mail.map((m) => [m.to, m.subject])).toEqual([["sam@example.test", "Bridgeway is switched off"]]);
    for (const [path, session] of [["/pt", pt.session], ["/client", client], ["/", null], ["/sign-in", null], [`/join/${unused}`, null], ["/owner", owner]] as const) {
      const r = await get(path, session);
      expect([path, r.status]).toEqual([path, 503]);
      expect(await text(r)).toMatch(/closed for now.*Call 999/);
    }
    expect((await post(`/client/${plan}/check-in/flare_up`, client, { pain: "9" })).status).toBe(503);
    expect((await get("/privacy")).status).toBe(200);
    expect(await Promise.all(["accounts", "rehab_plans", "check_ins", "weekly_annotations", "consents"].map(count))).toEqual(before);
    expect(await text(get("/cover", cover))).toContain("Only the owner can switch it back on");
    // A new PT link made while it is off still opens nothing. A new owner link does.
    expect((await post(`/join/${await createInvite(db, pt.account, new Date())}`)).status).toBe(503);
    const back = (await join(await createInvite(db, "owner", new Date())))!;
    expect((await post("/on", cover)).status).toBe(404);
    expect((await post("/on", back, {}, e)).status).toBe(303);
    expect((await get("/pt", pt.session)).status).toBe(401);
    expect((await get("/pt", await join(await createInvite(db, pt.account, new Date())))).status).toBe(200);
  });
  it("gives a PT back the days it was off, before a plan whose client left is deleted", async () => {
    await post("/account/delete", client, { confirm: "yes" });
    await switchOff(db, "owner", "", later(5));
    await cleanUp(db, later(40));
    await switchOn(db, later(40));
    await cleanUp(db, later(64));
    expect(await count(`rehab_plans WHERE id = '${plan}'`)).toBe(1);
    await cleanUp(db, later(65.1));
    expect(await count(`rehab_plans WHERE id = '${plan}'`)).toBe(0);
  });
  it("doesn't sign in someone who used their link as it was switched off", async () => {
    const link = await createInvite(db, pt.account, new Date());
    await db.prepare("UPDATE service SET closed_at = ?").bind(new Date().toISOString()).run();
    const session = await useInvite(db, link, new Date());
    await switchOn(db, new Date());
    expect((await get("/pt", session)).status).toBe(401);
  });
  it("keeps the owner signed in on the device they pressed it on", async () => {
    await post("/off", owner, { confirm: "yes" });
    expect(await text(get("/owner", owner))).toContain("Bridgeway has been off since");
    await post("/on", owner);
    expect((await get("/owner", owner)).status).toBe(200);
  });
  it("warns both people once when a lot of bad links are tried, and when the owner signs in", async () => {
    await addCover();
    mail = []; toOwner.length = 0;
    for (let i = 0; i < WARN_AT["bad-link"] + 5; i++) await get(`/join/${"b".repeat(43)}`, null, e);
    expect(toOwner.map((m) => m.subject)).toEqual(["Something unusual in Bridgeway"]);
    expect(mail.map((m) => m.to)).toEqual(["sam@example.test"]);
    expect(toOwner[0]!.text).not.toContain("bbbb");
    expect(await count("events WHERE kind = 'bad-link'")).toBe(WARN_AT["bad-link"]);
    await join(await createInvite(db, "owner", new Date()), e);
    expect(toOwner.at(-1)!.subject).toBe("New Bridgeway sign-in");
  });
});

describe("versions", () => {
  it("shows the version in the app and keeps it with what people say about it", async () => {
    expect(await text(get("/account", client))).toContain(`Version ${pkg.version}`);
    await post("/feedback", pt.session, { kind: "good", body: "Quick to use", from: "/pt" });
    expect(await text(get("/owner", owner))).toMatch(new RegExp(`Today\\. Version ${pkg.version.replaceAll(".", "\\.")}\\.`));
    expect(await text(get("/", null, { ...base, ACCOUNTS: "off" }))).not.toContain("Version ");
  });
});
