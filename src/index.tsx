import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { csrf } from "hono/csrf";
import { secureHeaders } from "hono/secure-headers";
import { trimTrailingSlash } from "hono/trailing-slash";
import { business } from "./config.ts";
import { LEGAL_PATHS, AboutPage, ContactPage, FaqPage, ForClientsPage, ForPtsPage, HomePage, LegalPage, MessagePage, NotFoundPage } from "./views/site.tsx";
import { currentTime, hasAccounts, pageInfo, type AppEnv, type Ctx } from "./context.ts";
import { PlanPage, PlansPage, YourPlanPage } from "./views/plans.tsx";
import { findActivePlan, listPlans, listPts } from "./db/plans.ts";
import { getRehabDetail, listClients } from "./db/rehab.ts";
import { clientRows } from "./views/clients.tsx";
import { cleanUp } from "./db/retention.ts";
import { quotePlan } from "./domain/pricing.ts";
import { decodeSelection, encodeSelection, SELECTION_COOKIE } from "./domain/selection.ts";
import { accountRoutes, requireAccount, startOf } from "./routes/account.tsx";
import { ptRoutes } from "./routes/pt.tsx";
import { clientRoutes } from "./routes/client.tsx";

const app = new Hono<AppEnv>();

app.use(secureHeaders({
  contentSecurityPolicy: {
    defaultSrc: ["'none'"], styleSrc: ["'self'"], fontSrc: ["'self'"], imgSrc: ["'self'"], scriptSrc: ["'none'"], manifestSrc: ["'self'"],
    // Pressing Sign in takes the owner through Cloudflare's login, and a browser checks every step against this.
    formAction: [(c) => (c.env.OWNER_LOGIN ? `'self' ${c.env.OWNER_LOGIN}` : "'self'")], baseUri: ["'none'"], frameAncestors: ["'none'"],
  },
  referrerPolicy: "strict-origin-when-cross-origin",
  xFrameOptions: "DENY",
  permissionsPolicy: { camera: [], microphone: [], geolocation: [], payment: [] },
}));
app.use(async (c, next) => {
  await next();
  if (c.env.INDEXING !== "on" || /^\/(pt|client|your-plan|owner|cover|off|on|account|join|sign-in|consent|feedback)(\/|$)/.test(c.req.path)) c.header("X-Robots-Tag", "noindex");
  if (c.res.headers.get("Content-Type")?.startsWith("text/html")) c.header("Cache-Control", "no-store");
});
// One public address: www goes to the main domain. Plain http always goes to https, on the test copy too.
app.use(async (c, next) => {
  const url = new URL(c.req.url);
  const isWww = url.hostname === `www.${business.domain}`;
  const isOurs = url.hostname === business.domain || url.hostname.endsWith(`.${business.domain}`);
  if (!isWww && !(isOurs && url.protocol === "http:")) return next();
  if (isWww) url.hostname = business.domain;
  url.protocol = "https:";
  return c.redirect(url.toString(), 301);
});
app.use(trimTrailingSlash());
app.use(csrf());
// Choosing a plan only sets a cookie, and an example check-in is answered without being stored.
// Every other POST writes to D1, and nothing else may. See docs/adr/0001.
app.use(async (c, next) => {
  if (!/^(GET|HEAD|OPTIONS)$/.test(c.req.method) && !c.req.path.startsWith("/your-plan") && !/^\/client\/[^/]+\/check-in\/[^/]+$/.test(c.req.path) && !pageInfo(c).canWrite) {
    return c.html(<MessagePage page={pageInfo(c)} title="This preview is read-only"><p>Nothing was saved. Changes are switched off until accounts are added.</p></MessagePage>, 403);
  }
  return next();
});

app.use(requireAccount);
// The longest fields come to under 20 KB once encoded, in any language. The rest is room for a form's lists of check-ins.
app.use(bodyLimit({
  maxSize: 64 * 1024,
  onError: (c: Ctx) => c.html(<MessagePage page={pageInfo(c)} title="That form was too long"><p>Nothing was saved. Go back and shorten it, then send it again.</p></MessagePage>, 413),
}));
/** With accounts on, a person sees only the client plans of the PT they work with. */
const canSeePt = (c: Ctx, ptId: string) => !hasAccounts(c) || c.get("account")?.ptId === ptId;

/** The example clients, for the pictures of the workspace on public pages. Never anyone real. */
async function exampleRows(c: Ctx, now: Date) {
  const pt = (await listPts(c.env.DB)).find((p) => p.isExample);
  return pt ? clientRows((await listClients(c.env.DB, pt.id, now)).filter((r) => r.plan.isExample && !r.plan.archivedAt), now) : [];
}
app.get("/", async (c) => {
  const account = c.get("account");
  if (account) return c.redirect(startOf(account), 303);
  const now = await currentTime(c);
  const rows = await exampleRows(c, now);
  // Prefer a client with a settled story to tell over one that needs a look.
  const first = rows.find((r) => r.status.kind === "ok" && r.scores.length > 1) ?? rows[0];
  const example = first ? await getRehabDetail(c.env.DB, first.plan.id, "preview") : null;
  return c.html(<HomePage page={pageInfo(c)} rows={rows} example={example} now={now} />);
});

app.get("/plans", async (c) => {
  const pts = (await listPts(c.env.DB)).filter((pt) => canSeePt(c, pt.id));
  const groups = await Promise.all(pts.map(async (pt) => ({ pt, plans: (await listPlans(c.env.DB, pt.id)).filter((p) => !p.archivedAt) })));
  return c.html(<PlansPage page={pageInfo(c)} groups={groups.filter((g) => g.plans.length)} />);
});

app.get("/plans/:pt/:plan", async (c) => {
  const found = await findActivePlan(c.env.DB, c.req.param("pt"), c.req.param("plan"));
  if (!found || !canSeePt(c, found.plan.ptId)) return c.notFound();
  const asked = c.req.query("quantity");
  const wanted = asked === undefined ? found.plan.minQuantity : /^\d{1,3}$/.test(asked) ? Number(asked) : NaN;
  const result = quotePlan(found.plan, wanted, found.siblings);
  const shown = result.ok ? result : quotePlan(found.plan, found.plan.minQuantity, found.siblings);
  if (!shown.ok) throw new Error("A plan's own minimum quantity must be valid");
  return c.html(<PlanPage page={pageInfo(c)} plan={found.plan} quote={shown.quote} asked={result.ok ? null : (asked ?? "")} />, result.ok ? 200 : 422);
});

app.get("/your-plan", async (c) => {
  const cookie = getCookie(c, SELECTION_COOKIE);
  const page = pageInfo(c);
  if (cookie === undefined) return c.html(<YourPlanPage page={page} chosen={null} problem={null} />);
  const selection = decodeSelection(cookie);
  const found = selection && (await findActivePlan(c.env.DB, selection.ptSlug, selection.planSlug));
  const result = found && canSeePt(c, found.plan.ptId) && quotePlan(found.plan, selection.quantity, found.siblings);
  if (!result || !result.ok) {
    deleteCookie(c, SELECTION_COOKIE, { path: "/" });
    return c.html(<YourPlanPage page={page} chosen={null} problem="The plan you chose is no longer available as saved. Please choose again." />);
  }
  return c.html(<YourPlanPage page={page} chosen={{ plan: found!.plan, quote: result.quote }} problem={null} />);
});
app.post("/your-plan", async (c) => {
  // Only the plan and quantity are read. Any price sent by the browser is ignored.
  const form = await c.req.parseBody();
  const [ptSlug = "", planSlug = ""] = String(form.plan ?? "").split("/");
  const selection = decodeSelection(`${ptSlug}.${planSlug}.${String(form.quantity ?? "")}`);
  const found = await findActivePlan(c.env.DB, ptSlug, planSlug);
  if (!found || !canSeePt(c, found.plan.ptId)) return c.notFound();
  if (!selection || !quotePlan(found.plan, selection.quantity).ok) {
    return c.redirect(`/plans/${ptSlug}/${planSlug}?quantity=${encodeURIComponent(String(form.quantity ?? ""))}`, 303);
  }
  setCookie(c, SELECTION_COOKIE, encodeSelection(selection), {
    path: "/", httpOnly: true, sameSite: "Lax", secure: new URL(c.req.url).protocol === "https:", maxAge: 30 * 86_400,
  });
  return c.redirect("/your-plan", 303);
});
app.post("/your-plan/clear", (c) => {
  deleteCookie(c, SELECTION_COOKIE, { path: "/" });
  return c.redirect("/your-plan", 303);
});

app.get("/for-pts", async (c) => {
  const read = (name: string, fallback: number, min: number, max: number) => {
    const value = c.req.query(name);
    if (value === undefined) return { n: fallback, ok: true };
    const n = /^\d{1,4}$/.test(value) ? Number(value) : NaN;
    return n >= min && n <= max ? { n, ok: true } : { n: fallback, ok: false };
  };
  const seats = read("seats", 1, 1, 100);
  const plans = read("plans", 10, 0, 1000);
  const error = seats.ok && plans.ok ? null : "Enter 1 to 100 seats and 0 to 1,000 active rehab plans.";
  const now = await currentTime(c);
  return c.html(<ForPtsPage page={pageInfo(c)} rows={await exampleRows(c, now)} now={now} estimate={{ seats: seats.n, activePlans: plans.n, cadence: c.req.query("billing") === "annual" ? "annual" : "monthly", error }} />);
});
app.get("/for-clients", (c) => c.html(<ForClientsPage page={pageInfo(c)} />));
app.get("/about", (c) => c.html(<AboutPage page={pageInfo(c)} />));
app.get("/faq", (c) => c.html(<FaqPage page={pageInfo(c)} />));
app.get("/contact", (c) => c.html(<ContactPage page={pageInfo(c)} />));
for (const path of LEGAL_PATHS) app.get(path, (c) => c.html(<LegalPage page={pageInfo(c)} path={path} />));

// Crawlers must be able to fetch pages to see `noindex`, so nothing is disallowed here.
app.get("/robots.txt", (c) => c.text(`User-agent: *\nAllow: /\nSitemap: ${pageInfo(c).origin}/sitemap.xml\n`));
app.get("/sitemap.xml", async (c) => {
  const pts = await listPts(c.env.DB);
  const plans = (await Promise.all(pts.map((pt) => listPlans(c.env.DB, pt.id)))).flat().filter((p) => !p.archivedAt);
  const paths = ["/", "/plans", ...plans.map((p) => `/plans/${p.ptSlug}/${p.slug}`), "/for-clients", "/for-pts", "/about", "/faq", "/contact", ...LEGAL_PATHS];
  const { origin } = pageInfo(c);
  return c.body(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${paths.map((p) => `<url><loc>${origin}${p}</loc></url>`).join("\n")}\n</urlset>\n`, 200, { "Content-Type": "application/xml; charset=utf-8" });
});

app.route("/", accountRoutes);
app.route("/pt", ptRoutes);
app.route("/client", clientRoutes);

app.notFound((c) => c.html(<NotFoundPage page={pageInfo(c)} />, 404));
app.onError((error, c) => {
  if ("getResponse" in error) return error.getResponse();
  console.error(error);
  return c.html(<MessagePage page={pageInfo(c)} title="Something went wrong"><p>Nothing was saved. Try again, or <a href="/contact">contact us</a>.</p></MessagePage>, 500);
});

/** Only an address with accounts on has anything to clean up, or a timer (wrangler.test.jsonc). */
const scheduled: ExportedHandlerScheduledHandler<AppEnv["Bindings"]> = async (_, env) => {
  if (env.ACCOUNTS === "on") await cleanUp(env.DB, new Date());
};
export default Object.assign(app, { scheduled });
