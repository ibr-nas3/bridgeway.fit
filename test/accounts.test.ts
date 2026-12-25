import { env as rawEnv } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import app from "../src/index.tsx";
import { createInvite, createPt, findSession, listPtAccess } from "../src/db/accounts.ts";
import { CONSENT, feedbackPath, hashToken, tokenIn } from "../src/domain/accounts.ts";

type Env = { DB: D1Database; INDEXING: string; ALLOW_WRITES: string; ACCOUNTS?: string; HAND_LINKS?: string; EMAIL?: unknown; FEEDBACK_TO?: string };
const env = { ...(rawEnv as unknown as Env), ACCOUNTS: "on", HAND_LINKS: "on" };
const db = env.DB;
const ORIGIN = "https://bridgeway.test";
const COOKIE = "__Host-bridgeway";
const text = async (r: Response | Promise<Response>) => (await (await r).text()).replace(/<[^>]+>/g, " ").replaceAll("&#39;", "'").replace(/\s+/g, " ");
const count = async (from: string) => (await db.prepare(`SELECT COUNT(*) n FROM ${from}`).first<{ n: number }>())!.n;
const call = (method: string, path: string, session?: string | null, form: Record<string, string> = {}, e: Env = env) =>
  app.request(ORIGIN + path, {
    method, headers: { Origin: ORIGIN, ...(session ? { Cookie: `${COOKIE}=${session}` } : {}), ...(method === "POST" ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) },
    ...(method === "POST" ? { body: new URLSearchParams(form) } : {}),
  }, e);
const get = (path: string, session?: string | null) => call("GET", path, session);
const post = (path: string, session?: string | null, form: Record<string, string> = {}) => call("POST", path, session, form);
const sessionIn = (r: Response) => /__Host-bridgeway=([^;]+)/.exec(r.headers.get("Set-Cookie") ?? "")?.[1] ?? null;
const join = async (token: string) => sessionIn(await post(`/join/${token}`))!;
const linkIn = async (r: Response) => tokenIn(await r.text())!;

interface Person { pt: string; client: string; ptAccount: string; plan: string; example: string }
/** A PT with one client who has an account, made the way people would make them. */
async function setUp(name: string): Promise<Person> {
  const ptAccount = await createPt(db, name, new Date());
  const pt = await join(await createInvite(db, ptAccount, new Date()));
  const made = await post("/pt/rehab/new", pt, { ...newPlan, clientLabel: `${name} client` });
  const plan = /rehab\/([^?#]+)/.exec(made.headers.get("Location")!)![1]!;
  await post(`/pt/rehab/${plan}/exercises`, pt, { name: "Sit to stand", sets: "3", reps: "8" });
  const client = await join(await linkIn(await post(`/pt/rehab/${plan}/access/invite`, pt)));
  const example = (await db.prepare("SELECT r.id FROM rehab_plans r JOIN accounts a ON a.pt_id = r.pt_id WHERE a.id = ? AND r.is_example = 1").bind(ptAccount).first<{ id: string }>())!.id;
  return { pt, client, ptAccount, plan, example };
}
const newPlan = { title: "Knee strength", goal: "Climb the stairs", startDate: new Date().toISOString().slice(0, 10), sessionsPerWeek: "2", painCap: "4", checkInEveryDays: "7", methods: "pulse", invented: "yes" };
const agree = (p: Person) => post("/consent", p.client, { agree: "yes" });
const flare = (p: Person, note = "") => post(`/client/${p.plan}/check-in/flare_up`, p.client, { pain: "8", note });

let a: Person, b: Person, owner: string;
beforeEach(async () => {
  a = await setUp("Asha");
  b = await setUp("Ben");
  await db.prepare("INSERT OR IGNORE INTO accounts (id, role, name, created_at) VALUES ('owner', 'owner', 'Owner', '2026-01-01')").run();
  owner = await join(await createInvite(db, "owner", new Date()));
});

/** Every page and action in the app, so a new one without a rule here fails. */
const routes = [...new Set(app.routes.filter((r) => r.path !== "/*" && r.path !== "*").map((r) => `${r.method} ${r.path}`))].map((r) => r.split(" ") as [string, string]);
const fill = (path: string, p: Person, entry: string) => path.replace("/pt/rehab/:id", `/pt/rehab/${p.plan}`).replace("/client/:id", `/client/${p.plan}`).replace("/owner/pts/:id", `/owner/pts/${p.ptAccount}`)
  .replace(":method", "flare_up").replace(/:action\{(\w+)[^}]*\}/, "$1").replace(":entry", entry).replace(":pt/:plan", "example-pt/example-monthly").replace(/:\w+/g, "x");

describe("who can open what", () => {
  it("opens nothing without signing in, apart from the pages that have to be public", async () => {
    const open = ["/sign-in", "/sign-in/email", "/join/:token", "/privacy", "/terms", "/contact", "/robots.txt"];
    expect(routes.length).toBeGreaterThan(40);
    for (const [method, path] of routes) {
      if (open.includes(path)) continue;
      expect([method, path, (await call(method, fill(path, a, "x"))).status]).toEqual([method, path, 401]);
    }
    for (const path of ["/sign-in", "/privacy", "/terms", "/contact"]) expect((await get(path)).status).toBe(200);
  });
  it("hides one PT's clients from another PT, and one client's plans from another client, on every route", async () => {
    await agree(a); await agree(b); await flare(a);
    const x = (await db.prepare("SELECT id FROM rehab_exercises WHERE rehab_plan_id = ?").bind(a.plan).first<{ id: string }>())!.id;
    const tables = ["rehab_plans", "rehab_exercises", "weekly_annotations", "check_ins", "accounts", "invites", "check_ins WHERE looked_at IS NOT NULL", "rehab_plans WHERE archived_at IS NOT NULL"];
    const before = await Promise.all(tables.map(count));
    const about = routes.filter(([, p]) => /^\/(pt\/rehab|client)\/:id/.test(p));
    expect(about.length).toBeGreaterThan(14);
    for (const [method, path] of about) {
      const other = path.startsWith("/pt") ? b.pt : b.client;
      expect([method, path, (await call(method, fill(path, a, x), other, { ...newPlan, clientLabel: "x", body: "x", confirm: "yes", pain: "3" })).status]).toEqual([method, path, 404]);
    }
    expect(await Promise.all(tables.map(count))).toEqual(before);
    for (const path of ["/pt", "/pt/rehab"]) expect(await text(get(path, b.pt))).not.toContain("Asha");
  });
  it("keeps each role to its own area", async () => {
    for (const [method, path] of routes) {
      const area = /^\/(pt|client|owner|cover|consent)(\/|$)/.exec(path)?.[1];
      if (!area) continue;
      for (const [role, session] of [["pt", a.pt], ["client", a.client], ["owner", owner]] as const) {
        if (role === area || (area === "consent" && role === "client")) continue;
        expect([role, method, path, (await call(method, fill(path, a, "x"), session)).status]).toEqual([role, method, path, 404]);
      }
    }
  });
  it("never shows the owner a client's check-ins", async () => {
    await agree(a); await flare(a, "my private words");
    const page = await text(get("/owner", owner));
    expect(page).toContain("Asha");
    expect(page).not.toMatch(/my private words|Asha client|Knee strength/);
  });
  it("shows people only their own PT's client plans", async () => {
    await post("/pt/plans/new", a.pt, { name: "Hip block", suits: "Runners", cadence: "monthly", sessions: "4", minutes: "60", price: "200" });
    const slug = (await db.prepare("SELECT t.slug FROM pts t JOIN accounts a ON a.pt_id = t.id WHERE a.id = ?").bind(a.ptAccount).first<{ slug: string }>())!.slug;
    expect(await text(get("/plans", a.client))).toContain("Hip block");
    expect(await text(get("/plans", b.client))).not.toContain("Hip block");
    expect((await get(`/plans/${slug}/hip-block`, a.client)).status).toBe(200);
    expect((await get(`/plans/${slug}/hip-block`, b.client)).status).toBe(404);
    expect((await post("/your-plan", b.client, { plan: `${slug}/hip-block`, quantity: "1" })).status).toBe(404);
    expect((await get("/sitemap.xml", a.pt)).status).toBe(404);
  });
  it("sends each person to their own start page", async () => {
    for (const [session, start] of [[a.pt, "/pt"], [a.client, "/client"], [owner, "/owner"]]) expect((await get("/", session)).headers.get("Location")).toBe(start);
    expect((await get("/client", a.client)).headers.get("Location")).toBe(`/client/${a.plan}`);
  });
});

describe("signing in", () => {
  it("uses an invite once, and not when it is only opened", async () => {
    const token = await createInvite(db, a.ptAccount, new Date());
    for (let i = 0; i < 3; i++) expect((await get(`/join/${token}`)).status).toBe(200);
    const both = await Promise.all([post(`/join/${token}`), post(`/join/${token}`)]);
    expect(both.map((r) => r.status).sort()).toEqual([303, 410]);
    const cookie = both.find((r) => r.status === 303)!.headers.get("Set-Cookie")!;
    for (const part of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/"]) expect(cookie).toContain(part);
    expect(await text(get(`/join/${token}`))).toContain("Each link works once");
  });
  it("refuses links that are old, replaced or made up", async () => {
    const old = await createInvite(db, a.ptAccount, new Date(Date.now() - 8 * 86_400_000));
    expect((await post(`/join/${old}`)).status).toBe(410);
    const first = await createInvite(db, a.ptAccount, new Date());
    await createInvite(db, a.ptAccount, new Date());
    expect((await post(`/join/${first}`)).status).toBe(410);
    for (const bad of ["x", "A".repeat(43), "%27%20OR%201=1"]) expect((await post(`/join/${bad}`)).status).toBe(410);
  });
  it("does not sign a PT out when they open their client's link", async () => {
    const token = await linkIn(await post(`/pt/rehab/${a.plan}/access/invite`, a.pt));
    for (const method of ["GET", "POST"]) {
      const r = await call(method, `/join/${token}`, a.pt);
      expect(r.status).toBe(409);
      expect(r.headers.get("Set-Cookie")).toBeNull();
    }
    expect(await text(get(`/join/${token}`, a.pt))).toContain("open it in a private window or on another phone");
    expect((await post(`/join/${token}`)).status).toBe(303);
  });
  it("keeps only hashes of links and sessions", async () => {
    const token = await createInvite(db, a.ptAccount, new Date());
    expect(await count(`invites WHERE token_hash = '${token}'`)).toBe(0);
    expect(await count(`invites WHERE token_hash = '${await hashToken(token)}'`)).toBe(1);
    expect(await count(`sessions WHERE token_hash = '${a.pt}'`)).toBe(0);
  });
  it("explains how to add Bridgeway to an iPhone and an Android phone", async () => {
    for (const session of [a.pt, a.client]) {
      const html = await (await get("/account", session)).text();
      expect(html).toContain("<summary>iPhone</summary>");
      expect(html).toContain("<summary>Android</summary>");
    }
  });
  it("takes a pasted link, for an app opened from the home screen", async () => {
    const device = await linkIn(await post("/account/device", a.pt));
    const r = await post("/sign-in", null, { link: `Here you go: ${ORIGIN}/join/${device} see you Monday` });
    expect(r.headers.get("Location")).toBe(`/join/${device}`);
    expect((await get("/pt", await join(device))).status).toBe(200);
    expect((await get("/pt", a.pt)).status).toBe(200);
    expect((await post("/sign-in", null, { link: "hello" })).status).toBe(422);
  });
  it("makes a device link last minutes, not days", async () => {
    await post("/account/device", a.pt);
    const { expires_at } = (await db.prepare("SELECT expires_at FROM invites WHERE account_id = ? AND used_at IS NULL").bind(a.ptAccount).first<{ expires_at: string }>())!;
    expect(Date.parse(expires_at) - Date.now()).toBeLessThan(16 * 60_000);
  });
  it("lasts 30 days from the last use, and renews at most daily", async () => {
    const at = (days: number) => new Date(Date.now() + days * 86_400_000);
    expect((await findSession(db, a.pt, at(0.5)))!.isRenewed).toBe(false);
    expect((await findSession(db, a.pt, at(20)))!.isRenewed).toBe(true);
    expect(await findSession(db, a.pt, at(45))).not.toBeNull();
    expect(await findSession(db, a.pt, at(80))).toBeNull();
  });
  it("signs out here, or everywhere along with any unused link", async () => {
    const second = await join(await createInvite(db, a.ptAccount, new Date()));
    await post("/account/sign-out", second);
    expect((await get("/pt", second)).status).toBe(401);
    expect((await get("/pt", a.pt)).status).toBe(200);
    const unused = await createInvite(db, a.ptAccount, new Date());
    await post(`/owner/pts/${a.ptAccount}/sign-out`, owner);
    expect((await get("/pt", a.pt)).status).toBe(401);
    expect((await post(`/join/${unused}`)).status).toBe(410);
    expect((await get("/pt", b.pt)).status).toBe(200);
  });
  it("lets a PT sign out their own client", async () => {
    await post(`/pt/rehab/${a.plan}/access/sign-out`, a.pt);
    expect((await get("/client", a.client)).status).toBe(401);
    expect((await get("/client", b.client)).status).not.toBe(401);
  });
});

describe("consent", () => {
  it("lets a client read the plan but not check in until they agree", async () => {
    const plan = await text(get(`/client/${a.plan}`, a.client));
    for (const s of ["Knee strength", "Sit to stand", "Check-ins are off", "Call 999"]) expect(plan).toContain(s);
    expect(plan).not.toContain("Something feels worse");
    const before = await count("check_ins");
    expect((await flare(a)).headers.get("Location")).toBe("/consent");
    expect((await get(`/client/${a.plan}/check-in/flare_up`, a.client)).headers.get("Location")).toBe("/consent");
    expect((await post("/consent", a.client)).status).toBe(422);
    expect(await count("check_ins")).toBe(before);
    expect(await (await get("/consent", a.client)).text()).not.toContain("checked");
    await agree(a); await agree(a);
    expect(await count(`consents WHERE wording LIKE '%pain scores%' AND version = '${CONSENT.version}' AND account_id = (SELECT client_account_id FROM rehab_plans WHERE id = '${a.plan}')`)).toBe(1);
    expect((await flare(a)).headers.get("Location")).toContain("sent=1");
    expect(await count("check_ins")).toBe(before + 1);
  });
  it("hides every check-in from the PT once withdrawn, keeps them for the client, and shows them again if they agree again", async () => {
    await agree(a); await flare(a, "Sore on the stairs");
    const pages = ["/pt", "/pt/rehab", `/pt/rehab/${a.plan}`, `/pt/rehab/${a.plan}/preview`];
    for (const p of pages) expect(await text(get(p, a.pt))).toMatch(/Sore on the stairs/);
    await post("/consent/withdraw", a.client);
    for (const p of pages) expect([p, await text(get(p, a.pt))]).toEqual([p, expect.not.stringMatching(/Sore on the stairs|pain 8|Flare-up, pain/)]);
    expect(await text(get("/pt", a.pt))).toContain("Consent withdrawn");
    expect(await text(get(`/pt/rehab/${a.plan}`, a.pt))).toContain("Contact them directly");
    expect(await text(get(`/client/${a.plan}`, a.client))).toContain("Sore on the stairs");
    expect((await flare(a)).headers.get("Location")).toBe("/consent");
    expect(await count(`check_ins WHERE rehab_plan_id = '${a.plan}'`)).toBe(1);
    await agree(a);
    expect(await text(get("/pt", a.pt))).toContain("Sore on the stairs");
  });
});

describe("a PT setting up a client", () => {
  it("starts with one example client who has something waiting", async () => {
    const today = await text(get("/pt", a.pt));
    expect(today).toContain("Example client");
    expect(today).toContain("Sharp pain");
    expect((await get(`/pt/rehab/${a.example}`, b.pt)).status).toBe(404);
  });
  it("only adds clients they say are invented", async () => {
    const { invented: _, ...unsaid } = newPlan;
    const before = await count("rehab_plans");
    const r = await post("/pt/rehab/new", a.pt, { ...unsaid, clientLabel: "C2" });
    expect(r.status).toBe(422);
    expect(await text(r)).toContain("Confirm that this client is invented");
    expect(await count("rehab_plans")).toBe(before);
  });
  it("gives a returning client a second plan, never someone else's client, and never moves a plan", async () => {
    const id = async (plan: string) => (await db.prepare("SELECT client_account_id AS id FROM rehab_plans WHERE id = ?").bind(plan).first<{ id: string | null }>())!.id;
    const [mine, theirs] = [await id(a.plan), await id(b.plan)];
    await post(`/pt/rehab/${a.example}/access/link`, a.pt, { client: theirs! });
    expect(await id(a.example)).toBeNull();
    await post(`/pt/rehab/${a.example}/access/link`, a.pt, { client: mine! });
    expect(await id(a.example)).toBe(mine);
    expect(await text(get("/client", a.client))).toMatch(/Knee strength.*Lower back|Lower back.*Knee strength/);
    const other = await post("/pt/rehab/new", a.pt, { ...newPlan, clientLabel: "C3" });
    const third = /rehab\/([^?#]+)/.exec(other.headers.get("Location")!)![1]!;
    await post(`/pt/rehab/${third}/access/invite`, a.pt);
    const own = await id(third);
    await post(`/pt/rehab/${third}/access/link`, a.pt, { client: mine! });
    expect(await id(third)).toBe(own);
  });
  it("adds a PT with a private link that works", async () => {
    const r = await post("/owner/pts", owner, { name: "Cara O'Neil" });
    expect(r.headers.get("Location")).toBeNull();
    expect(await text(get("/pt", await join(await linkIn(r))))).toContain("Example client");
    expect((await listPtAccess(db, new Date())).some((x) => x.account.name === "Cara O'Neil")).toBe(true);
    expect((await post("/owner/pts", owner, { name: "" })).status).toBe(422);
  });
});

describe("app feedback", () => {
  const words = { kind: "bad", body: "I couldn't find the reply button", from: "/pt/rehab" };
  it("is saved with the page it was about, and the owner can read it", async () => {
    expect((await post("/feedback", a.pt, words)).status).toBe(303);
    const page = await text(get("/owner", owner));
    for (const s of ["Something bad", "I couldn't find the reply button", "Asha, PT. Rehab plans."]) expect(page).toContain(s);
    expect((await post("/feedback", a.pt, { ...words, body: "" })).status).toBe(422);
  });
  it("never keeps the address of an invite", () => {
    expect(feedbackPath(`/join/${"a".repeat(43)}`)).toBe("/");
    expect(feedbackPath("https://elsewhere.test/")).toBe("/");
    expect(feedbackPath("/pt/rehab/x")).toBe("/pt/rehab/x");
  });
  it("is emailed as well when that is set up, and kept if the email fails", async () => {
    const sent: { to: string; text: string }[] = [];
    const mail = (send: (m: { to: string; text: string }) => Promise<unknown>) => ({ ...env, EMAIL: { send }, FEEDBACK_TO: "owner@bridgeway.test" });
    await call("POST", "/feedback", a.pt, { ...words, body: "First" }, mail(async (m) => sent.push(m)));
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe("owner@bridgeway.test");
    expect(sent[0]!.text).toContain("First");
    expect((await call("POST", "/feedback", a.pt, { ...words, body: "Second" }, mail(async () => { throw new Error("no"); }))).status).toBe(303);
    expect(await count("app_feedback WHERE body IN ('First', 'Second')")).toBe(2);
  });
});

describe("the test copy", () => {
  it("says so on every page, and links to app feedback once signed in", async () => {
    for (const [path, session] of [["/pt", a.pt], [`/pt/rehab/${a.plan}`, a.pt], ["/pt/rehab/new", a.pt], [`/client/${a.plan}`, a.client], ["/consent", a.client], ["/account", a.client], ["/owner", owner], ["/feedback", a.pt], ["/nope", a.pt], ["/sign-in", null]] as const) {
      const html = await (await get(path, session)).text();
      expect(html).toContain("Invented clients only");
      expect(html.match(/<h1/g)).toHaveLength(1);
      expect(html).not.toMatch(/style="|once accounts are added|Leave workspace|Try the workspace/);
      if (session && path !== "/feedback") expect(html).toContain("/feedback?from=");
    }
  });
  it("tells the truth about what it keeps", async () => {
    expect(await text(get("/privacy"))).toContain("your check-ins and when you agreed to share them");
    expect(await text(get("/privacy"))).not.toContain("not stored");
  });
  it("stays read-only online when the accounts setting is missing or mistyped", async () => {
    for (const ACCOUNTS of [undefined, "On", "true", "off"]) {
      const e = { ...env, ACCOUNTS };
      const r = await app.request("https://test.bridgeway.example/pt/plans/new", { method: "POST", body: new URLSearchParams({ name: "x" }), headers: { Origin: "https://test.bridgeway.example", "Content-Type": "application/x-www-form-urlencoded" } }, e);
      expect(r.status).toBe(403);
    }
  });
  it("adds nothing to the public preview", async () => {
    const off = { ...env, ACCOUNTS: "off" };
    for (const path of ["/sign-in", "/account", "/owner", "/cover", "/off", "/feedback", "/consent", "/client", `/client/${a.plan}`, `/join/${"a".repeat(43)}`]) expect((await call("GET", path, a.pt, {}, off)).status).toBe(404);
    expect(await (await call("GET", "/", null, {}, off)).text()).not.toMatch(/manifest|Test copy|\/feedback/);
  });
});
