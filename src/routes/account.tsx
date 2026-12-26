import { Hono, type MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { currentTime, hasAccounts, pageInfo, type AppEnv, type Ctx } from "../context.ts";
import { addCover, addFeedback, createInvite, createPt, endAllSessions, endSession, findByEmail, findInvite, findSession, getConsent, getCover, giveConsent, listClientAccess, listFeedback, listPtAccess, removeCover, setEmail, useInvite, withdrawConsent } from "../db/accounts.ts";
import { listCopiesOf } from "../db/rehab.ts";
import { deleteClient, deletePt } from "../db/retention.ts";
import { count, getService, hasSentAllLinks, mayEmailLink, mayTellOfWithdrawal, setCoverNotes, switchOff, switchOn, uncountLink, type Watched } from "../db/service.ts";
import { canSwitchOff, DEVICE_LINK_MINUTES, FEEDBACK_KINDS, feedbackPath, hashToken, INVITE_DAYS, REQUESTED_LINK_MINUTES, SESSION_DAYS, tokenIn, type Account, type FeedbackKind } from "../domain/accounts.ts";
import { formatDate, formatTime } from "../domain/dates.ts";
import { validateEmail, validateFeedback, validatePerson, type Form } from "../domain/validation.ts";
import { afterwards, canEmailLinks, canHandLinks, emailBoth, emailInvite, emailNewLink, emailOwner, emailPtToLook } from "../email.ts";
import { AccountPage, ConsentPage, DeletePage, DeletedPage, FeedbackPage, InvitePage, JoinPage, JoinProblemPage, LinkSentPage, pageName, SignInPage } from "../views/access.tsx";
import { SwitchedOffPage, CoverPage, OffPage, OwnerClientsPage, OwnerPage } from "../views/owner.tsx";
import { MessagePage } from "../views/site.tsx";
import type { FormState } from "../views/forms.tsx";
import { VERSION } from "../version.ts";

const readForm = async (c: Ctx) => (await c.req.parseBody({ all: true })) as Form;
const isSecure = (c: Ctx) => new URL(c.req.url).protocol === "https:";
/** The __Host- name stops any other address on the domain from setting it. Browsers only allow it over https. */
const cookieName = (c: Ctx) => (isSecure(c) ? "__Host-bridgeway" : "bridgeway_session");
const keepSession = (c: Ctx, token: string) =>
  setCookie(c, cookieName(c), token, { path: "/", httpOnly: true, sameSite: "Lax", secure: isSecure(c), maxAge: SESSION_DAYS * 86_400 });
const dropSession = (c: Ctx) => deleteCookie(c, cookieName(c), { path: "/", secure: isSecure(c) });

/** Open to anyone. A person has to be able to read these before deciding to sign in. */
const OPEN = /^\/(sign-in(\/email)?|join\/[^/]+|privacy|terms|contact|robots\.txt)$/;
/** Everything else a signed-in person may ask for, whatever their role. Anything not listed is not found. */
const SHARED = /^\/($|account(\/|$)|feedback$|plans(\/|$)|your-plan(\/|$))/;

/** Still readable while Bridgeway is switched off. */
const ALWAYS = /^\/(privacy|terms|contact|robots\.txt)$/;
const GATED = /^\/(sign-in|join|account|consent|feedback|owner|cover|off|on)(\/|$)/;

/** With accounts on, nothing opens without a session, and nobody opens another role's pages. */
export const requireAccount: MiddlewareHandler<AppEnv> = async (c, next) => {
  // None of these pages exist on the public preview.
  if (!hasAccounts(c)) return GATED.test(c.req.path) ? c.notFound() : next();
  const token = getCookie(c, cookieName(c));
  const session = token ? await findSession(c.env.DB, token, new Date()) : null;
  c.set("account", session?.account ?? null);
  if (session?.isRenewed) keepSession(c, token!);
  const { path } = c.req;
  if (!(session && canSwitchOff(session.account.role)) && !ALWAYS.test(path) && (await getService(c.env.DB)).closedAt) {
    // The owner and the person covering can still use a link, so one of them can always get back in.
    const token = /^\/join\/([^/]+)$/.exec(path)?.[1];
    const invited = token ? await findInvite(c.env.DB, token, new Date()) : null;
    if (!invited || !canSwitchOff(invited.role)) return c.html(<SwitchedOffPage page={pageInfo(c)} />, 503);
  }
  if (OPEN.test(path)) return next();
  if (!session) return c.html(<SignInPage page={pageInfo(c)} />, 401);
  const { role } = session.account;
  const extra = { client: /^\/consent(\/|$)/, pt: /^\/for-pts$/, owner: /^\/(for-pts|off|on)$/, cover: /^\/off$/ }[role];
  const isTheirs = path === `/${role}` || path.startsWith(`/${role}/`) || extra.test(path);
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
const blank: FormState = { values: {}, errors: {} };

/** Counts something worth knowing about, and warns both people when there is a lot of it in an hour. */
export async function watch(c: Ctx, watched: Watched, about: string, warning: string) {
  if (!(await count(c.env.DB, watched, about, new Date()))) return;
  await afterwards(c, emailBoth(c, "Something unusual in Bridgeway",
    `${warning}\n\nIt may be nothing. If you think someone has got in, switch Bridgeway off: ${pageInfo(c).origin}/off\n`));
}

/**
 * Gives someone a private link. If Bridgeway knows their email address, the link goes there and nobody else sees
 * it. Otherwise it is shown to pass on, which only the test copy allows.
 */
export async function giveLink(c: Ctx, to: Pick<Account, "id" | "name" | "email">, back: string, invitedBy: string | null) {
  const page = pageInfo(c);
  if (!to.email && canHandLinks(c)) return c.html(<InvitePage page={page} name={to.name} link={inviteLink(c, await createInvite(c.env.DB, to.id, new Date()))} back={back} />);
  if (!to.email) return c.html(<MessagePage page={page} title="Add an email address first"><p>Bridgeway emails {to.name} their link, so it needs their address.</p><p><a href={back}>Back</a></p></MessagePage>, 422);
  if (!canEmailLinks(c)) return c.html(<MessagePage page={page} title="Email isn't working yet"><p>No link was sent. Tell the person who runs Bridgeway.</p><p><a href={back}>Back</a></p></MessagePage>, 503);
  const now = new Date();
  // Not `invitedBy`, which is empty for a client who has already joined.
  const sender = signedIn(c);
  const sentBy = sender.role === "pt" ? sender.id : undefined;
  if (!(await mayEmailLink(c.env.DB, to.id, now, false, sentBy))) {
    if (sentBy && (await hasSentAllLinks(c.env.DB, sentBy, now))) return c.html(<MessagePage page={page} title="No link was sent"><p>Nothing was sent. You've reached today's limit for sending links. Any address you entered is saved, and if it's a new one, the old link has stopped working.</p><p>You can try again tomorrow.</p><p><a href={back}>Back</a></p></MessagePage>, 429);
    return c.html(<MessagePage page={page} title="A link was sent a moment ago"><p>Nothing new was sent. If you've just changed their address, the old link has stopped working.</p><p>You can send another in two minutes, up to six a day.</p><p><a href={back}>Back</a></p></MessagePage>, 429);
  }
  const token = await createInvite(c.env.DB, to.id, now, INVITE_DAYS * 1440, { email: to.email });
  if (!token) {
    await uncountLink(c.env.DB, to.id, now, false, sentBy);
    return c.html(<MessagePage page={page} title="Their address has just changed"><p>No link was sent. Go back and try again.</p><p><a href={back}>Back</a></p></MessagePage>, 409);
  }
  const link = inviteLink(c, token);
  const isSent = await (invitedBy ? emailInvite(c, to.email, link, invitedBy) : emailNewLink(c, to.email, link, INVITE_DAYS * 1440));
  return isSent ? c.html(<LinkSentPage page={page} name={to.name} email={to.email} back={back} />)
    : c.html(<MessagePage page={page} title="The email didn't go"><p>Nothing was sent to {to.email}. Check the address, then try again in two minutes.</p><p><a href={back}>Back</a></p></MessagePage>, 502);
}
/**
 * A PT with an email address is told to look. What happened is only shown in the app. `withdrawnBy` is the client who
 * withdrew consent: they can do that again and again, so it is not emailed every time.
 */
async function tellPt(c: Ctx, ptId: string | null, withdrawnBy?: string) {
  const pt = (await listPtAccess(c.env.DB, new Date())).find((a) => a.account.ptId === ptId)?.account;
  if (!pt?.email || !canEmailLinks(c)) return;
  if (withdrawnBy && !(await mayTellOfWithdrawal(c.env.DB, withdrawnBy, new Date()))) return;
  await afterwards(c, emailPtToLook(c, pt.email, pageInfo(c).origin));
}

accountRoutes.get("/sign-in", (c) => (c.get("account") ? c.redirect("/", 303) : c.html(<SignInPage page={pageInfo(c)} />)));
accountRoutes.post("/sign-in", async (c) => {
  const { link } = await readForm(c);
  const token = typeof link === "string" ? tokenIn(link) : null;
  return token ? c.redirect(`/join/${token}`, 303) : c.html(<SignInPage page={pageInfo(c)} error="Paste the whole link. It has /join/ in the middle." />, 422);
});
/** The answer is always the same, so it never shows whether an address has an account. */
accountRoutes.post("/sign-in/email", async (c) => {
  if (!canEmailLinks(c)) return c.notFound();
  const values = await readForm(c);
  const result = validateEmail(values);
  if (!result.ok) return c.html(<SignInPage page={pageInfo(c)} emailState={{ values, errors: result.errors }} />, 422);
  const email = result.value.email!;
  await watch(c, "link-request", "", "People have asked for a lot of sign-in links in the last hour.");
  await afterwards(c, (async () => {
    for (const account of await findByEmail(c.env.DB, email)) {
      const now = new Date();
      if (!(await mayEmailLink(c.env.DB, account.id, now, true))) continue;
      const token = await createInvite(c.env.DB, account.id, now, REQUESTED_LINK_MINUTES, { email, isRequested: true });
      if (token) await emailNewLink(c, email, inviteLink(c, token));
      else await uncountLink(c.env.DB, account.id, now, true);
    }
  })());
  return c.html(<SignInPage page={pageInfo(c)} isAsked />);
});
accountRoutes.on(["GET", "POST"], "/join/:token", async (c) => {
  const token = c.req.param("token");
  const page = pageInfo(c);
  const account = c.get("account");
  const invited = await findInvite(c.env.DB, token, new Date());
  if (account && invited?.id === account.id) return c.redirect("/", 303);
  if (!invited && !account) await watch(c, "bad-link", "", "A lot of sign-in links that don't work have been tried in the last hour.");
  // Using it here would sign them out of the account they are in, with no way back.
  if (!invited || account) return c.html(<JoinProblemPage page={page} signedIn={account} invited={invited} />, invited ? 409 : 410);
  if (c.req.method !== "POST") return c.html(<JoinPage page={page} account={invited} token={token} />);
  const session = await useInvite(c.env.DB, token, new Date());
  if (!session) return c.html(<JoinProblemPage page={page} signedIn={null} invited={null} />, 410);
  keepSession(c, session);
  if (canSwitchOff(invited.role)) await afterwards(c, emailBoth(c, "New Bridgeway sign-in", `Someone has just signed in to Bridgeway as ${invited.role === "owner" ? "the owner" : "the person who covers for the owner"}.\n\nIf that wasn't one of you, switch Bridgeway off: ${pageInfo(c).origin}/off\n`));
  return c.redirect("/", 303);
});

accountRoutes.get("/account", async (c) => {
  const account = signedIn(c);
  const client = account.role === "client" ? { consent: await getConsent(c.env.DB, account.id), copies: await listCopiesOf(c.env.DB, account.id) } : null;
  return c.html(<AccountPage page={pageInfo(c)} account={account} client={client} saved={c.req.query("saved")} now={await currentTime(c)} />);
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

/** A client deleting their own account. It works at any time, and nobody has to approve it. */
accountRoutes.on(["GET", "POST"], "/account/delete", async (c) => {
  const account = signedIn(c);
  if (account.role !== "client") return c.notFound();
  const show = (error?: string) => c.html(<DeletePage page={pageInfo(c)} what="own" name={account.name} action="/account/delete" back="/account" error={error} />, error ? 422 : 200);
  if (c.req.method !== "POST") return show();
  if ((await readForm(c)).confirm !== "yes") return show("Tick the box to confirm. Nothing was deleted.");
  await deleteClient(c.env.DB, account.id, new Date());
  await tellPt(c, account.ptId);
  dropSession(c);
  c.set("account", null);
  return c.html(<DeletedPage page={pageInfo(c)} />);
});

accountRoutes.get("/consent", async (c) => {
  const consent = await getConsent(c.env.DB, signedIn(c).id);
  return consent.givenAt && !consent.isOutdated ? c.redirect("/account", 303) : c.html(<ConsentPage page={pageInfo(c)} consent={consent} now={new Date()} />);
});
accountRoutes.post("/consent", async (c) => {
  const { id } = signedIn(c);
  if ((await readForm(c)).agree !== "yes") return c.html(<ConsentPage page={pageInfo(c)} consent={await getConsent(c.env.DB, id)} now={new Date()} error="Tick the box if you agree. If you don't, choose Not now." />, 422);
  await giveConsent(c.env.DB, id, new Date());
  return c.redirect("/client", 303);
});
accountRoutes.post("/consent/withdraw", async (c) => {
  const account = signedIn(c);
  if ((await getConsent(c.env.DB, account.id)).givenAt) {
    await withdrawConsent(c.env.DB, account.id, new Date());
    await tellPt(c, account.ptId, account.id);
  }
  return c.redirect("/account?saved=withdrawn#saved", 303);
});

/** Saved first. An email that cannot be sent never loses what someone wrote. */
async function emailFeedback(c: Ctx, account: Account, f: { kind: FeedbackKind; body: string; path: string }) {
  await emailOwner(c, `App feedback: ${FEEDBACK_KINDS[f.kind].toLowerCase()}`,
    `${f.body}\n\n${account.name} (${account.role}), about: ${pageName(f.path)}, version ${VERSION}\nAll app feedback: ${pageInfo(c).origin}/owner\n`);
}
accountRoutes.get("/feedback", (c) => c.html(<FeedbackPage page={pageInfo(c)} from={feedbackPath(c.req.query("from"))} state={blank} sent={c.req.query("sent") === "1"} />));
accountRoutes.post("/feedback", async (c) => {
  const account = signedIn(c);
  const values = await readForm(c);
  const path = feedbackPath(typeof values.from === "string" ? values.from : undefined);
  const result = validateFeedback(values);
  if (!result.ok) return c.html(<FeedbackPage page={pageInfo(c)} from={path} state={{ values, errors: result.errors }} sent={false} />, 422);
  const outcome = await addFeedback(c.env.DB, account.id, { ...result.value, path }, new Date());
  if (outcome === "refused") return c.html(<FeedbackPage page={pageInfo(c)} from={path} state={{ values, errors: { body: "This wasn't saved, because you've sent a lot today. Try again tomorrow." } }} sent={false} isRefused />, 429);
  if (outcome === "stored") await emailFeedback(c, account, { ...result.value, path });
  return c.redirect(`/feedback?sent=1&from=${encodeURIComponent(path)}`, 303);
});

/** `which` says whose form the errors belong to: "pt", "cover" or a PT's account id. */
async function ownerPage(c: Ctx, state: FormState = blank, which = "pt", status: 200 | 422 = 200) {
  const now = new Date(), db = c.env.DB;
  const [pts, feedback, cover, service] = await Promise.all([listPtAccess(db, now), listFeedback(db), getCover(db, now), getService(db)]);
  return c.html(<OwnerPage page={pageInfo(c)} pts={pts} feedback={feedback} cover={cover} service={service} state={state} which={which} saved={c.req.query("saved")} now={now} />, status);
}
const findPt = async (c: Ctx) => (await listPtAccess(c.env.DB, new Date())).find((a) => a.account.id === c.req.param("id"))?.account;
const INVITER = "The person who runs Bridgeway";

accountRoutes.get("/owner", (c) => ownerPage(c));
accountRoutes.post("/owner/pts", async (c) => {
  const values = await readForm(c);
  const result = validatePerson(values, canHandLinks(c));
  if (!result.ok) return ownerPage(c, { values, errors: result.errors }, "pt", 422);
  const { name, email } = result.value;
  if (email && (await findByEmail(c.env.DB, email)).some((a) => a.role === "pt")) return ownerPage(c, { values, errors: { email: "Another PT already uses this address." } }, "pt", 422);
  const id = await createPt(c.env.DB, name, new Date(), email);
  return giveLink(c, { id, name, email }, "/owner", INVITER);
});
accountRoutes.post("/owner/pts/:id/:action{invite|sign-out}", async (c) => {
  const pt = await findPt(c);
  if (!pt) return c.notFound();
  if (c.req.param("action") === "sign-out") {
    await endAllSessions(c.env.DB, pt.id);
    return c.redirect("/owner?saved=out#saved", 303);
  }
  const values = await readForm(c);
  const result = validateEmail(values, true);
  if (!result.ok) return ownerPage(c, { values, errors: result.errors }, pt.id, 422);
  const { email } = result.value;
  if (email && email !== pt.email && (await findByEmail(c.env.DB, email)).some((a) => a.role === "pt")) return ownerPage(c, { values, errors: { email: "Another PT already uses this address." } }, pt.id, 422);
  const isChanged = email !== null && email !== pt.email && (await setEmail(c.env.DB, pt.id, email));
  return giveLink(c, isChanged ? { ...pt, email } : pt, "/owner", pt.joinedAt ? null : INVITER);
});
/** Names and addresses only, so the owner can act when someone asks for their account to go. */
accountRoutes.get("/owner/pts/:id/clients", async (c) => {
  const pt = await findPt(c);
  return pt ? c.html(<OwnerClientsPage page={pageInfo(c)} pt={pt} clients={await listClientAccess(c.env.DB, pt.ptId!, new Date())} saved={c.req.query("saved")} />) : c.notFound();
});
accountRoutes.on(["GET", "POST"], "/owner/pts/:id/delete", async (c) => {
  const pt = await findPt(c);
  if (!pt) return c.notFound();
  const show = (error?: string) => c.html(<DeletePage page={pageInfo(c)} what="pt" name={pt.name} action={`/owner/pts/${pt.id}/delete`} back="/owner" error={error} />, error ? 422 : 200);
  if (c.req.method !== "POST") return show();
  if ((await readForm(c)).confirm !== "yes") return show("Tick the box to confirm. Nothing was deleted.");
  await deletePt(c.env.DB, pt.ptId!, new Date());
  return c.redirect("/owner?saved=deleted#saved", 303);
});
accountRoutes.on(["GET", "POST"], "/owner/pts/:id/clients/:client/delete", async (c) => {
  const pt = await findPt(c);
  const client = pt && (await listClientAccess(c.env.DB, pt.ptId!, new Date())).find((a) => a.account.id === c.req.param("client"))?.account;
  if (!client) return c.notFound();
  const back = `/owner/pts/${pt.id}/clients`;
  const show = (error?: string) => c.html(<DeletePage page={pageInfo(c)} what="client" name={client.name} action={`${back}/${client.id}/delete`} back={back} error={error} />, error ? 422 : 200);
  if (c.req.method !== "POST") return show();
  if ((await readForm(c)).confirm !== "yes") return show("Tick the box to confirm. Nothing was deleted.");
  await deleteClient(c.env.DB, client.id, new Date());
  await tellPt(c, client.ptId);
  return c.redirect(`${back}?saved=deleted#saved`, 303);
});

accountRoutes.post("/owner/cover", async (c) => {
  if (await getCover(c.env.DB, new Date())) return c.redirect("/owner#cover", 303);
  const values = await readForm(c);
  const result = validatePerson(values, canHandLinks(c));
  if (!result.ok) return ownerPage(c, { values, errors: result.errors }, "cover", 422);
  await addCover(c.env.DB, result.value.name, result.value.email, new Date());
  const cover = await getCover(c.env.DB, new Date());
  return giveLink(c, cover!.account, "/owner#cover", INVITER);
});
accountRoutes.post("/owner/cover/:action{invite|remove}", async (c) => {
  const cover = await getCover(c.env.DB, new Date());
  if (!cover) return c.notFound();
  if (c.req.param("action") === "invite") return giveLink(c, cover.account, "/owner#cover", cover.account.joinedAt ? null : INVITER);
  await removeCover(c.env.DB);
  return c.redirect("/owner?saved=cover-removed#saved", 303);
});
accountRoutes.post("/owner/notes", async (c) => {
  const { notes } = await readForm(c);
  await setCoverNotes(c.env.DB, (typeof notes === "string" ? notes : "").trim().slice(0, 2000));
  return c.redirect("/owner?saved=notes#saved", 303);
});

accountRoutes.get("/cover", async (c) => c.html(<CoverPage page={pageInfo(c)} service={await getService(c.env.DB)} now={new Date()} />));
accountRoutes.on(["GET", "POST"], "/off", async (c) => {
  const account = signedIn(c);
  const back = startOf(account);
  if ((await getService(c.env.DB)).closedAt) return c.redirect(back, 303);
  const show = (error?: string) => c.html(<OffPage page={pageInfo(c)} back={back} error={error} />, error ? 422 : 200);
  if (c.req.method !== "POST") return show();
  if ((await readForm(c)).confirm !== "yes") return show("Tick the box to confirm. Bridgeway is still on.");
  const now = new Date();
  const who = account.role === "owner" ? "the owner" : "the person who covers for the owner";
  if (await switchOff(c.env.DB, account.role, await hashToken(getCookie(c, cookieName(c)) ?? ""), now)) {
    const at = now.toISOString();
    await afterwards(c, emailBoth(c, "Bridgeway is switched off", `Bridgeway was switched off by ${who} on ${formatDate(at)} at ${formatTime(at)}.\n\nNobody can use it and nothing has been deleted. If data may have leaked, there may be only 72 hours to report it, starting when you found out.\n\nOnly the owner can switch it back on. If you've been signed out, make a new owner link from your computer first.\n`));
  }
  return c.redirect(back, 303);
});
accountRoutes.post("/on", async (c) => {
  if (await switchOn(c.env.DB, new Date())) await afterwards(c, emailBoth(c, "Bridgeway is back on", "The owner has switched Bridgeway back on. Everyone needs a new link to sign in.\n"));
  return c.redirect("/owner?saved=on#saved", 303);
});
