import { Hono, type MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { currentTime, hasAccounts, pageInfo, type AppEnv, type Ctx } from "../context.ts";
import { addFeedback, createInvite, createPt, endAllSessions, endSession, findInvite, findSession, getConsent, giveConsent, listFeedback, listPtAccess, useInvite, withdrawConsent } from "../db/accounts.ts";
import { DEVICE_LINK_MINUTES, FEEDBACK_KINDS, feedbackPath, SESSION_DAYS, tokenIn, type Account, type FeedbackKind } from "../domain/accounts.ts";
import { validateFeedback, validateName, type Form } from "../domain/validation.ts";
import { AccountPage, ConsentPage, FeedbackPage, InvitePage, JoinPage, JoinProblemPage, OwnerPage, pageName, SignInPage } from "../views/access.tsx";
import type { FormState } from "../views/forms.tsx";

const readForm = async (c: Ctx) => (await c.req.parseBody({ all: true })) as Form;
const isSecure = (c: Ctx) => new URL(c.req.url).protocol === "https:";
/** The __Host- name stops any other address on the domain from setting it. Browsers only allow it over https. */
const cookieName = (c: Ctx) => (isSecure(c) ? "__Host-bridgeway" : "bridgeway_session");
const keepSession = (c: Ctx, token: string) =>
  setCookie(c, cookieName(c), token, { path: "/", httpOnly: true, sameSite: "Lax", secure: isSecure(c), maxAge: SESSION_DAYS * 86_400 });
const dropSession = (c: Ctx) => deleteCookie(c, cookieName(c), { path: "/", secure: isSecure(c) });

/** Open to anyone. A person has to be able to read these before deciding to sign in. */
const OPEN = /^\/(sign-in|join\/[^/]+|privacy|terms|contact|robots\.txt)$/;
/** Everything else a signed-in person may ask for, whatever their role. Anything not listed is not found. */
const SHARED = /^\/($|account(\/|$)|feedback$|plans(\/|$)|your-plan(\/|$))/;

/** With accounts on, nothing opens without a session, and nobody opens another role's pages. */
export const requireAccount: MiddlewareHandler<AppEnv> = async (c, next) => {
  // None of these pages exist on the public preview.
  if (!hasAccounts(c)) return /^\/(sign-in|join|account|consent|feedback|owner)(\/|$)/.test(c.req.path) ? c.notFound() : next();
  const token = getCookie(c, cookieName(c));
  const session = token ? await findSession(c.env.DB, token, new Date()) : null;
  c.set("account", session?.account ?? null);
  if (session?.isRenewed) keepSession(c, token!);
  const { path } = c.req;
  if (OPEN.test(path)) return next();
  if (!session) return c.html(<SignInPage page={pageInfo(c)} />, 401);
  const { role } = session.account;
  const isTheirs = path === `/${role}` || path.startsWith(`/${role}/`) || (role === "client" ? /^\/consent(\/|$)/ : /^\/for-pts$/).test(path);
  return isTheirs || SHARED.test(path) ? next() : c.notFound();
};
export const signedIn = (c: Ctx): Account => {
  const account = c.get("account");
  if (!account) throw new Error("This page needs a signed-in account");
  return account;
};
export const startOf = (account: Account) => `/${account.role}`;
export const inviteLink = (c: Ctx, token: string) => `${pageInfo(c).origin}/join/${token}`;

export const accountRoutes = new Hono<AppEnv>();

accountRoutes.get("/sign-in", (c) => (c.get("account") ? c.redirect("/", 303) : c.html(<SignInPage page={pageInfo(c)} />)));
accountRoutes.post("/sign-in", async (c) => {
  const { link } = await readForm(c);
  const token = typeof link === "string" ? tokenIn(link) : null;
  return token ? c.redirect(`/join/${token}`, 303) : c.html(<SignInPage page={pageInfo(c)} error="Paste the whole link. It has /join/ in the middle." />, 422);
});
accountRoutes.on(["GET", "POST"], "/join/:token", async (c) => {
  const token = c.req.param("token");
  const page = pageInfo(c);
  const account = c.get("account");
  const invited = await findInvite(c.env.DB, token, new Date());
  if (account && invited?.id === account.id) return c.redirect("/", 303);
  // Using it here would sign them out of the account they are in, with no way back.
  if (!invited || account) return c.html(<JoinProblemPage page={page} signedIn={account} invited={invited} />, invited ? 409 : 410);
  if (c.req.method === "GET") return c.html(<JoinPage page={page} account={invited} token={token} />);
  const session = await useInvite(c.env.DB, token, new Date());
  if (!session) return c.html(<JoinProblemPage page={page} signedIn={null} invited={null} />, 410);
  keepSession(c, session);
  return c.redirect("/", 303);
});

accountRoutes.get("/account", async (c) => {
  const account = signedIn(c);
  return c.html(<AccountPage page={pageInfo(c)} account={account} consent={account.role === "client" ? await getConsent(c.env.DB, account.id) : null} saved={c.req.query("saved")} now={await currentTime(c)} />);
});
accountRoutes.post("/account/device", async (c) => {
  const account = signedIn(c);
  const token = await createInvite(c.env.DB, account.id, new Date(), DEVICE_LINK_MINUTES);
  return c.html(<InvitePage page={pageInfo(c)} name={account.name} link={inviteLink(c, token)} back="/account" isDevice />);
});
accountRoutes.post("/account/sign-out", async (c) => {
  const account = signedIn(c);
  if ((await readForm(c)).where === "everywhere") await endAllSessions(c.env.DB, account.id);
  else await endSession(c.env.DB, getCookie(c, cookieName(c)) ?? "");
  dropSession(c);
  return c.redirect("/sign-in", 303);
});

accountRoutes.get("/consent", async (c) => {
  const consent = await getConsent(c.env.DB, signedIn(c).id);
  return consent.givenAt ? c.redirect("/account", 303) : c.html(<ConsentPage page={pageInfo(c)} consent={consent} now={new Date()} />);
});
accountRoutes.post("/consent", async (c) => {
  const { id } = signedIn(c);
  if ((await readForm(c)).agree !== "yes") return c.html(<ConsentPage page={pageInfo(c)} consent={await getConsent(c.env.DB, id)} now={new Date()} error="Tick the box if you agree. If you don't, choose Not now." />, 422);
  await giveConsent(c.env.DB, id, new Date());
  return c.redirect("/client", 303);
});
accountRoutes.post("/consent/withdraw", async (c) => {
  await withdrawConsent(c.env.DB, signedIn(c).id, new Date());
  return c.redirect("/account?saved=withdrawn#saved", 303);
});

const blank: FormState = { values: {}, errors: {} };
/** Saved first. An email that cannot be sent never loses what someone wrote. */
async function emailFeedback(c: Ctx, account: Account, f: { kind: FeedbackKind; body: string; path: string }) {
  if (!c.env.EMAIL || !c.env.FEEDBACK_TO) return;
  try {
    await c.env.EMAIL.send({
      to: c.env.FEEDBACK_TO, from: "hello@bridgeway.fit", subject: `App feedback: ${FEEDBACK_KINDS[f.kind].toLowerCase()}`,
      text: `${f.body}\n\n${account.name} (${account.role}), about: ${pageName(f.path)}\nAll app feedback: ${pageInfo(c).origin}/owner\n`,
    });
  } catch (error) {
    console.error("App feedback was saved but not emailed", error);
  }
}
accountRoutes.get("/feedback", (c) => c.html(<FeedbackPage page={pageInfo(c)} from={feedbackPath(c.req.query("from"))} state={blank} sent={c.req.query("sent") === "1"} />));
accountRoutes.post("/feedback", async (c) => {
  const account = signedIn(c);
  const values = await readForm(c);
  const path = feedbackPath(typeof values.from === "string" ? values.from : undefined);
  const result = validateFeedback(values);
  if (!result.ok) return c.html(<FeedbackPage page={pageInfo(c)} from={path} state={{ values, errors: result.errors }} sent={false} />, 422);
  await addFeedback(c.env.DB, account.id, { ...result.value, path }, new Date());
  await emailFeedback(c, account, { ...result.value, path });
  return c.redirect(`/feedback?sent=1&from=${encodeURIComponent(path)}`, 303);
});

const ownerPage = async (c: Ctx, state: FormState, status: 200 | 422 = 200) =>
  c.html(<OwnerPage page={pageInfo(c)} pts={await listPtAccess(c.env.DB, new Date())} feedback={await listFeedback(c.env.DB)} state={state} saved={c.req.query("saved")} now={new Date()} />, status);
accountRoutes.get("/owner", (c) => ownerPage(c, blank));
accountRoutes.post("/owner/pts", async (c) => {
  const values = await readForm(c);
  const result = validateName(values);
  if (!result.ok) return ownerPage(c, { values, errors: result.errors }, 422);
  const token = await createInvite(c.env.DB, await createPt(c.env.DB, result.value.name, new Date()), new Date());
  return c.html(<InvitePage page={pageInfo(c)} name={result.value.name} link={inviteLink(c, token)} back="/owner" />);
});
accountRoutes.post("/owner/pts/:id/:action{invite|sign-out}", async (c) => {
  const pt = (await listPtAccess(c.env.DB, new Date())).find((a) => a.account.id === c.req.param("id"))?.account;
  if (!pt) return c.notFound();
  if (c.req.param("action") === "sign-out") {
    await endAllSessions(c.env.DB, pt.id);
    return c.redirect("/owner?saved=out#saved", 303);
  }
  const token = await createInvite(c.env.DB, pt.id, new Date());
  return c.html(<InvitePage page={pageInfo(c)} name={pt.name} link={inviteLink(c, token)} back="/owner" />);
});
