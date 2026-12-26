import { env as rawEnv } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import pkg from "../package.json";
import app from "../src/index.tsx";
import { addClientAccount, createInvite, createPt, endAllSessions, findInvite, listClientAccess, setEmail, useInvite } from "../src/db/accounts.ts";
import { cleanUp } from "../src/db/retention.ts";
import { addCheckIn, getRehabDetail } from "../src/db/rehab.ts";
import { LIMITS, mayEmailLink, mayTellOfWithdrawal, switchOff, switchOn, uncountLink, WARN_AT } from "../src/db/service.ts";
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
/** A database where `other` runs, once, just before the batch holding `sql`, as a second request could. */
function between(sql: string, other: () => Promise<unknown>): D1Database {
  let isNext = false, isDone = false;
  return new Proxy(db, {
    get(target, key) {
      if (key === "prepare") return (s: string) => { if (s.includes(sql)) isNext = true; return target.prepare(s); };
      if (key === "batch") return async (statements: D1PreparedStatement[]) => {
        if (isNext && !isDone) { isDone = true; await other(); }
        return target.batch(statements);
      };
      const value = Reflect.get(target, key) as unknown;
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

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

describe("asking only for a page's headers", () => {
  it("shows the delete and off pages, and changes nothing", async () => {
    const dump = async () => JSON.stringify(await Promise.all(["accounts", "sessions", "consents", "rehab_plans", "check_ins", "service"]
      .map(async (t) => (await db.prepare(`SELECT * FROM ${t}`).all()).results)));
    const before = await dump();
    for (const [path, session] of [["/account/delete", client], [`/owner/pts/${pt.account}/delete`, owner], [`/owner/pts/${pt.account}/clients/${clientId}/delete`, owner], ["/off", owner]] as const) {
      const r = await call("HEAD", path, session);
      expect([path, r.status]).toEqual([path, 200]);
      expect(r.headers.get("Set-Cookie")).toBeNull();
    }
    expect(await dump()).toBe(before);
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
  const ask = (email: string, e = byEmail) => post("/sign-in/email", null, { email }, e);
  const addressOf = async (id: string) => (await clientOf(id))!;
  const soon = (minutes: number) => new Date(Date.now() + minutes * 60_000);
  /** A client with an address who hasn't signed in, and the link their PT sent. */
  async function invited(email: string) {
    const id = await planFor(pt.session, "C2");
    await invite(email, id);
    return { id, account: await addressOf(id), link: lastLink() };
  }
  describe("from a PT", () => {
    /** Not an address the other tests use: asking for a link by one finds every account that has it. */
    const theirs = () => `limit${n}@example.test`;
    const sentBy = (account: string) => count(`events WHERE kind = 'sends:${account}'`);
    /** As if this PT had already emailed this many links, to other clients. */
    async function sent(times: number, by = pt.account, at = new Date()) {
      for (let i = 0; i < times; i++) expect(await mayEmailLink(db, `other-${i}`, at, false, by)).toBe(true);
    }
    it("stop at 20 in a day across all their clients, and start again after 24 hours", async () => {
      expect(LIMITS.ptLinksADay).toBe(20);
      await sent(20);
      expect(await mayEmailLink(db, "one-more", new Date(), false, pt.account)).toBe(false);
      expect(await count("events WHERE kind = 'link:one-more'")).toBe(0);
      expect(await sentBy(pt.account)).toBe(20);
      expect(await mayEmailLink(db, "one-more", new Date(), false, "another-pt")).toBe(true);
      expect(await mayEmailLink(db, "owners", new Date())).toBe(true);
      expect(await mayEmailLink(db, "one-more-again", later(0.99), false, pt.account)).toBe(false);
      expect(await mayEmailLink(db, "one-more-again", later(1.01), false, pt.account)).toBe(true);
    });
    it("can't get past the limit by sending two at once", async () => {
      await sent(19);
      const both = await Promise.all(["x", "y"].map((to) => mayEmailLink(db, to, new Date(), false, pt.account)));
      expect(both.filter(Boolean)).toHaveLength(1);
      expect(await sentBy(pt.account)).toBe(20);
      expect(await count("events WHERE kind IN ('link:x', 'link:y')")).toBe(1);
    });
    it("say so when the day's limit is reached, keep the address and send nothing", async () => {
      await sent(19);
      const last = await planFor(pt.session, "C2"), over = await planFor(pt.session, "C3");
      expect((await invite(theirs(), last)).status).toBe(200);
      const r = await invite(`over${n}@example.test`, over);
      expect(r.status).toBe(429);
      expect(await text(r)).toMatch(/Nothing was sent.*today's limit for sending links.*address you entered is saved.*try again tomorrow/);
      expect(mail).toHaveLength(1);
      expect(await count(`accounts WHERE email = 'over${n}@example.test'`)).toBe(1);
      expect(await count(`events WHERE kind = 'link:${await addressOf(over)}'`)).toBe(0);
      expect(await count(`invites WHERE account_id = '${await addressOf(over)}'`)).toBe(0);
      // A resend counts too, and by then the client's own allowance has not been touched by the refusal.
      await db.prepare("DELETE FROM events WHERE kind LIKE 'link:%'").run();
      expect((await invite("", last)).status).toBe(429);
      expect(await count(`events WHERE kind = 'link:${await addressOf(last)}'`)).toBe(0);
    });
    it("don't stop another PT, or the owner", async () => {
      await sent(20);
      const ben = await newPt("Ben");
      expect((await invite(theirs(), await planFor(ben.session, "B1"), ben.session)).status).toBe(200);
      expect((await post(`/owner/pts/${pt.account}/invite`, owner, { email: ashas }, byEmail)).status).toBe(200);
      expect(await sentBy(pt.account)).toBe(20);
      expect(await count("events WHERE kind = 'sends:owner'")).toBe(0);
    });
    it("aren't used up by a client's own two-minute wait", async () => {
      const { id } = await invited(theirs());
      expect(await sentBy(pt.account)).toBe(1);
      const again = await invite("", id);
      expect(again.status).toBe(429);
      expect(await text(again)).toContain("A link was sent a moment ago");
      expect(await sentBy(pt.account)).toBe(1);
    });
    it("aren't used up by a client's own six a day", async () => {
      const { id, account } = await invited(theirs());
      for (let i = 1; i < 6; i++) expect(await mayEmailLink(db, account, soon(i * 3), false, pt.account)).toBe(true);
      expect(await mayEmailLink(db, account, soon(30), false, pt.account)).toBe(false);
      expect((await invite("", id)).status).toBe(429);
      expect(await sentBy(pt.account)).toBe(6);
    });
    it("count a resend to a client who has already joined", async () => {
      const { id } = await invited(theirs());
      await join(lastLink());
      await db.prepare("DELETE FROM events WHERE kind LIKE 'link:%'").run();
      expect((await invite("", id)).status).toBe(200);
      expect(await sentBy(pt.account)).toBe(2);
    });
    it("are given back when the link was counted and then not made", async () => {
      const id = await planFor(pt.session, "C2");
      const racing = between("INSERT INTO invites", async () => setEmail(db, await addressOf(id), `right${n}@example.test`));
      expect((await invite(`wrong${n}@example.test`, id, pt.session, { ...byEmail, DB: racing })).status).toBe(409);
      expect(await sentBy(pt.account)).toBe(0);
      expect(await count(`events WHERE kind = 'link:${await addressOf(id)}'`)).toBe(0);
    });
    it("give back only the one link, when two were counted in the same instant", async () => {
      const now = new Date();
      for (const to of ["x", "y"]) await mayEmailLink(db, to, now, false, pt.account);
      await uncountLink(db, "x", now, false, pt.account);
      expect(await sentBy(pt.account)).toBe(1);
      expect(await count("events WHERE kind = 'link:y'")).toBe(1);
    });
    it("aren't limited when shown to pass on by hand", async () => {
      await sent(20);
      const r = await post(`/pt/rehab/${await planFor(pt.session, "C2")}/access/invite`, pt.session);
      expect(r.status).toBe(200);
      expect(await r.text()).toContain("/join/");
      expect(await sentBy(pt.account)).toBe(20);
    });
    it("leave no count behind when the PT is deleted", async () => {
      const { account } = await invited(theirs());
      await post("/consent/withdraw", client, {}, byEmail);
      expect(await sentBy(pt.account)).toBe(1);
      await post(`/owner/pts/${pt.account}/delete`, owner, { confirm: "yes" });
      for (const id of [pt.account, account, clientId]) expect(await count(`events WHERE kind LIKE '%${id}'`)).toBe(0);
    });
  });
  it("tell a PT about a withdrawal at most once an hour for each client, and always save it", async () => {
    const withdraw = async (who = client) => {
      await post("/consent", who, { agree: "yes" });
      expect((await post("/consent/withdraw", who, {}, byEmail)).status).toBe(303);
    };
    const ago = (minutes: number) => db.prepare("UPDATE events SET at = ? WHERE kind = ?").bind(soon(-minutes).toISOString(), `told:${clientId}`).run();
    await withdraw();
    await withdraw();
    expect(mail).toHaveLength(1);
    expect(await count(`consents WHERE account_id = '${clientId}' AND withdrawn_at IS NULL`)).toBe(0);
    expect(await text(get("/account", client))).toContain("will be deleted on");
    await ago(59);
    await withdraw();
    expect(mail).toHaveLength(1);
    await ago(61);
    await withdraw();
    expect(mail).toHaveLength(2);
    const other = await planFor(pt.session, "C2");
    await withdraw((await join(tokenIn(await (await post(`/pt/rehab/${other}/access/invite`, pt.session)).text())!))!);
    expect(mail).toHaveLength(3);
    // Deleting happens once, so it is always sent.
    await post("/account/delete", client, { confirm: "yes" }, byEmail);
    expect(mail).toHaveLength(4);
    expect(await count(`events WHERE kind = 'told:${clientId}'`)).toBe(0);
  });
  it("count one withdrawal email when two arrive at once", async () => {
    const both = await Promise.all([1, 2].map(() => mayTellOfWithdrawal(db, clientId, new Date())));
    expect(both.filter(Boolean)).toHaveLength(1);
  });
  it("asked for by a stranger don't use up what a PT or the owner can send, or the other way round", async () => {
    const { id, account } = await invited("cara@example.test");
    for (let i = 0; i < 6; i++) expect(await mayEmailLink(db, account, soon(i * 3), true)).toBe(true);
    expect(await mayEmailLink(db, account, soon(30), true)).toBe(false);
    expect(await mayEmailLink(db, account, soon(30))).toBe(true);
    await db.prepare("DELETE FROM events").run();
    await ask("cara@example.test");
    expect((await invite("cara@example.test", id)).status).toBe(200);
    expect(mail).toHaveLength(3);
    for (let i = 1; i < 6; i++) await mayEmailLink(db, account, soon(i * 3));
    expect(await mayEmailLink(db, account, soon(30))).toBe(false);
    expect(await mayEmailLink(db, account, soon(30), true)).toBe(true);
  });
  it("leave no count behind when the account is deleted", async () => {
    const { account } = await invited("cara@example.test");
    await ask("cara@example.test");
    const own = (await join(lastLink(), byEmail))!;
    expect(await count(`events WHERE kind LIKE '%${account}'`)).toBe(2);
    await post("/account/delete", own, { confirm: "yes" });
    expect(await count(`events WHERE kind LIKE '%${account}'`)).toBe(0);
  });
  it("asked for leave the PT's invite working, and replace only earlier ones asked for", async () => {
    const { account, link } = await invited("cara@example.test");
    await ask("cara@example.test");
    const first = lastLink();
    await db.prepare("DELETE FROM events").run();
    await ask("cara@example.test");
    const second = lastLink();
    expect(await findInvite(db, first, new Date())).toBeNull();
    for (const token of [link, second]) expect((await findInvite(db, token, new Date()))?.id).toBe(account);
  });
  it("from a PT, the owner or a person's own device replace every unused one", async () => {
    const { account } = await invited("cara@example.test");
    await ask("cara@example.test");
    const asked = lastLink();
    await createInvite(db, account, new Date(), 15);
    expect(await findInvite(db, asked, new Date())).toBeNull();
    expect(await count(`invites WHERE account_id = '${account}' AND used_at IS NULL`)).toBe(1);
  });
  it("stop working once the person has signed in with another", async () => {
    for (const which of ["theirs", "asked"] as const) {
      await db.prepare("DELETE FROM events").run();
      const email = `${which}@example.test`;
      const { link } = await invited(email);
      await ask(email);
      const asked = lastLink();
      const [used, other] = which === "theirs" ? [link, asked] : [asked, link];
      expect(await join(used, byEmail)).not.toBeNull();
      expect((await post(`/join/${other}`)).status).toBe(410);
    }
  });
  it("are all stopped by a correction, signing out everywhere or switching off", async () => {
    const stops = [
      (account: string) => setEmail(db, account, "right@example.test"),
      (account: string) => endAllSessions(db, account),
      () => switchOff(db, "owner", "", new Date()),
    ];
    for (const stop of stops) {
      await db.prepare("DELETE FROM events").run();
      const { account } = await invited("cara@example.test");
      await ask("cara@example.test");
      expect(await count(`invites WHERE account_id = '${account}' AND used_at IS NULL`)).toBe(2);
      await stop(account);
      expect(await count(`invites WHERE account_id = '${account}' AND used_at IS NULL`)).toBe(0);
      await switchOn(db, new Date());
    }
  });
  it("still show as not joined yet, until the PT's invite runs out, when there are two", async () => {
    const { account } = await invited("cara@example.test");
    await ask("cara@example.test");
    const mine = async () => {
      const ptId = (await db.prepare("SELECT pt_id AS id FROM accounts WHERE id = ?").bind(account).first<{ id: string }>())!.id;
      return (await listClientAccess(db, ptId, new Date())).find((a) => a.account.id === account)!;
    };
    expect(Date.parse((await mine()).inviteUntil!)).toBeGreaterThan(later(6).getTime());
    expect((await mine()).account.joinedAt).toBeNull();
    await join(lastLink(), byEmail);
    expect((await mine()).inviteUntil).toBeNull();
  });
  it("are only made for the address the account has now", async () => {
    const { account, link } = await invited("right@example.test");
    for (const isRequested of [true, false]) expect(await createInvite(db, account, new Date(), 60, { email: "wrong@example.test", isRequested })).toBeNull();
    expect((await findInvite(db, link, new Date()))?.id).toBe(account);
    expect(await count(`invites WHERE account_id = '${account}'`)).toBe(1);
  });
  it("aren't sent to an address corrected while someone was asking, even inside the two-minute wait", async () => {
    const { id, account } = await invited("wrong@example.test");
    let corrected = 0;
    const racing = between("INSERT INTO invites", async () => { corrected = (await invite("right@example.test", id)).status; });
    mail = [];
    await ask("wrong@example.test", { ...byEmail, DB: racing });
    expect(corrected).toBe(429);
    expect(mail).toHaveLength(0);
    expect(await count(`invites WHERE account_id = '${account}'`)).toBe(0);
  });
  it("aren't sent by a PT to an address corrected at the same moment, and can be sent again at once", async () => {
    const id = await planFor(pt.session, "C2");
    const racing = between("INSERT INTO invites", async () => setEmail(db, await addressOf(id), "right@example.test"));
    const r = await invite("wrong@example.test", id, pt.session, { ...byEmail, DB: racing });
    expect(r.status).toBe(409);
    expect(await text(r)).toContain("address has just changed");
    expect(mail).toHaveLength(0);
    expect(await count(`invites WHERE account_id = '${await addressOf(id)}'`)).toBe(0);
    expect((await invite("", id)).status).toBe(200);
    expect(mail.map((m) => m.to)).toEqual(["right@example.test"]);
  });
  it("miss nobody signing in as they are signed out everywhere", async () => {
    const link = await createInvite(db, pt.account, new Date());
    const session = await useInvite(between("INSERT INTO sessions", () => endAllSessions(db, pt.account)), link, new Date());
    expect(session).toBeNull();
    expect(await count(`sessions WHERE account_id = '${pt.account}'`)).toBe(0);
  });
  it("make one sign-in when the button is pressed twice at once", async () => {
    const link = await createInvite(db, pt.account, new Date());
    const before = await count(`sessions WHERE account_id = '${pt.account}'`);
    let first: string | null = null;
    const second = await useInvite(between("INSERT INTO sessions", async () => { first = await useInvite(db, link, new Date()); }), link, new Date());
    expect([first === null, second === null].sort()).toEqual([false, true]);
    expect(await count(`sessions WHERE account_id = '${pt.account}'`)).toBe(before + 1);
  });
  it("aren't shown for a client someone else invited at the same moment", async () => {
    const id = await planFor(pt.session, "C2");
    const ptId = (await db.prepare("SELECT pt_id AS id FROM rehab_plans WHERE id = ?").bind(id).first<{ id: string }>())!.id;
    const racing = between("INSERT INTO accounts (id, role, pt_id", async () => {
      const other = (await addClientAccount(db, ptId, id, "C2", new Date()))!;
      await setEmail(db, other, "cara@example.test");
    });
    const r = await post(`/pt/rehab/${id}/access/invite`, pt.session, {}, { ...byHand, RESEND_EMAIL_TOKEN: "re_test", DB: racing });
    expect(r.status).toBe(303);
    expect(r.headers.get("Location")).toBe(`/pt/rehab/${id}#access`);
    expect(await count(`invites WHERE account_id = '${await addressOf(id)}'`)).toBe(0);
    expect(mail).toHaveLength(0);
  });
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
  it("leaves no counts behind when the person who covers is removed, so the next one starts afresh", async () => {
    await addCover();
    await post("/sign-in/email", null, { email: "sam@example.test" }, e);
    expect(await count("events WHERE kind IN ('link:cover', 'asked:cover')")).toBe(2);
    await post("/owner/cover/remove", owner);
    expect(await count("events WHERE kind LIKE '%:cover'")).toBe(0);
    mail = [];
    await post("/owner/cover", owner, { name: "Jo", email: "jo@example.test" }, e);
    expect(mail.map((m) => m.to)).toEqual(["jo@example.test"]);
    await post("/owner/cover/remove", owner);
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
