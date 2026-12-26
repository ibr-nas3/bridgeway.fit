import { CONSENT, DEVICE_LINK_MINUTES, FEEDBACK_KINDS, INVITE_DAYS, REQUESTED_LINK_MINUTES, SESSION_DAYS, type Account } from "../domain/accounts.ts";
import type { Access, ConsentState } from "../db/accounts.ts";
import { shortDate } from "../domain/dates.ts";
import { KEEP, plusDays, withdrawnText } from "../domain/retention.ts";
import type { Copies, RehabPlan } from "../domain/types.ts";
import { Choices, ErrorSummary, Field, Submit, titled, WriteForm, type FormState } from "./forms.tsx";
import type { Child } from "hono/jsx";
import { Layout, Saved, type PageInfo } from "./layout.tsx";
import { Urgent } from "./rehab.tsx";

const ROLE = { owner: "the person who runs Bridgeway", cover: "the person who covers for the owner", pt: "a PT", client: "a client" } as const;
export const areaOf = (account: Account | null) => (account?.role === "pt" ? "pt" : "client");
const whoToAsk = "Ask the person who sent it for a new one. If you're a client, that's your PT.";

const NO_STATE: FormState = { values: {}, errors: {} };
export function SignInPage({ page, error, emailState = NO_STATE, isAsked }: { page: PageInfo; error?: string; emailState?: FormState; /** They have just asked for a new link. */ isAsked?: boolean }) {
  return (
    <Layout page={page} title={error || emailState.errors.email ? "Error: Sign in" : "Sign in"} description="Open Bridgeway with your private link." isPrivate area="client" narrow>
      <h1>Sign in with your link</h1>
      <Saved message={isAsked ? `If that address has an account, a new link is on its way. It works for ${REQUESTED_LINK_MINUTES} minutes. Check your spam folder too.` : undefined} />
      <p class="intro">Bridgeway has no passwords. Open the private link you were sent, on the device you want to use.</p>
      <form method="post" action="/sign-in" class="card" novalidate>
        <div class="field">
          <label for="link">Or paste it here</label>
          <p class="hint" id="link-hint">Useful if you opened Bridgeway from your home screen.</p>
          {error && <p class="error" id="link-error">{error}</p>}
          <input id="link" name="link" type="text" autocomplete="off" autocapitalize="none" spellcheck={false} aria-describedby={error ? "link-hint link-error" : "link-hint"} aria-invalid={error ? "true" : undefined} />
        </div>
        <button>Continue</button>
      </form>
      {page.links.email && <section class="card" aria-labelledby="new-link"><h2 id="new-link">Get a new link</h2>
        <form method="post" action="/sign-in/email" novalidate>
          <Field state={emailState} name="email" label="Your email address" hint="The one your invite was sent to." maxlength={254} />
          <button class="secondary">Email me a new link</button>
        </form>
      </section>}
      <p>{page.links.email ? "Still stuck?" : "No link, or it has stopped working?"} {whoToAsk}</p>
    </Layout>
  );
}

/** Opening a link never uses it, because chat apps open links to build previews. Only the button does. */
export const JoinPage = ({ page, account, token }: { page: PageInfo; account: Account; token: string }) => (
  <Layout page={page} title="Welcome to Bridgeway" description="Sign in to Bridgeway." isPrivate area="client" narrow>
    <h1>Welcome to Bridgeway</h1>
    <p class="intro">This link signs you in as <b>{account.name}</b>, {ROLE[account.role]}. It works once, on this device.</p>
    <form method="post" action={`/join/${token}`}><button class="big">Sign in</button></form>
    <p class="quiet">You'll stay signed in for {SESSION_DAYS} days after you last use it. Not you? Close this page and tell the person who sent it.</p>
  </Layout>
);
export const JoinProblemPage = ({ page, signedIn, invited }: { page: PageInfo; signedIn: Account | null; /** Set when the link still works but is for somebody else. */ invited: Account | null }) => (
  <Layout page={page} title={invited ? "You're already signed in" : "This link has stopped working"} description="This link cannot be used here." isPrivate area="client" narrow>
    {invited && signedIn ? <>
      <h1>You're already signed in</h1>
      <p class="intro">You're signed in here as <b>{signedIn.name}</b>. This link is for <b>{invited.name}</b>, and it hasn't been used.</p>
      <p>To use it, open it in a private window or on another phone. That keeps you signed in here.</p>
    </> : <>
      <h1>This link has stopped working</h1>
      <p class="intro">Each link works once, and only for a while. A newer link also replaces an older one.</p>
      <p>{whoToAsk}</p>
    </>}
    {signedIn && <p><a class="button" href="/">Carry on as {signedIn.name}</a></p>}
  </Layout>
);

/** Shown once, straight after the link is made. It is never put in an address or kept in the database. */
export const InvitePage = ({ page, name, link, back, isDevice }: { page: PageInfo; name: string; link: string; back: string; isDevice?: boolean }) => (
  <Layout page={page} title="Private link" description="A private sign-in link." isPrivate area={areaOf(page.account)} narrow>
    <h1>{isDevice ? "Link for another device" : `Private link for ${name}`}</h1>
    <p class="intro">{isDevice ? "Open it on the other device, or paste it into the sign-in page there." : `Send this to ${name}, and nobody else. Whoever opens it first is signed in as them.`}</p>
    <div class="card">
      <div class="field"><label for="invite">Private link</label><input id="invite" type="text" readonly value={link} autofocus /></div>
      <p>It works once, within {isDevice ? `${DEVICE_LINK_MINUTES} minutes` : `${INVITE_DAYS} days`}. Copy it now, because it won't be shown again. Any earlier unused link has stopped working.</p>
    </div>
    <p><a href={back}>Done</a></p>
  </Layout>
);

export const LinkSentPage = ({ page, name, email, back }: { page: PageInfo; name: string; email: string; back: string }) => (
  <Layout page={page} title="Link sent" description="A private link was emailed." isPrivate area={areaOf(page.account)} narrow>
    <h1>Link sent to {name}</h1>
    <p class="intro">It went to <b>{email}</b>. Only they can see it.</p>
    <p>It works once, within {INVITE_DAYS} days. Any earlier unused link has stopped working. If it doesn't arrive, ask them to check their spam folder.</p>
    <p><a class="button" href={back}>Done</a></p>
  </Layout>
);

export const ClientStartPage = ({ page, plans }: { page: PageInfo; plans: RehabPlan[] }) => (
  <Layout page={page} title="Your rehab plans" description="Your rehab plans." isPrivate area="client" narrow>
    <h1>Your rehab plans</h1>
    {plans.length ? <div class="card"><ul class="ways" role="list">{plans.map((p) => <li><a href={`/client/${p.id}`}><b>{p.title}</b><small>{p.archivedAt ? "Closed. You can still read it." : p.goal}</small></a></li>)}</ul></div>
      : <p>Your PT hasn't set up a plan for you yet.</p>}
  </Layout>
);

export const ConsentPage = ({ page, consent, error, now }: { page: PageInfo; consent: ConsentState; error?: string; now: Date }) => (
  <Layout page={page} title={error ? "Error: Before you check in" : "Before you check in"} description="Choose whether to share check-ins with your PT." isPrivate area="client" narrow>
    <h1>Before you check in</h1>
    <p class="notice"><strong>Draft wording.</strong> For the test with invented clients only.</p>
    {consent.isOutdated && <p>The wording has changed since you agreed. Please read it again and choose.</p>}
    {consent.withdrawnAt && <p>You withdrew your consent on {shortDate(consent.withdrawnAt, now)}.</p>}
    <dl class="consent">{CONSENT.points.map(([title, text]) => <div><dt>{title}</dt><dd>{text}</dd></div>)}</dl>
    <p><a href="/privacy">Read the draft privacy notice</a></p>
    <Urgent />
    <form method="post" action="/consent" class="card" novalidate>
      {error && <p class="error" id="agree-error">{error}</p>}
      <label class="check"><input type="checkbox" name="agree" value="yes" aria-describedby={error ? "agree-error" : undefined} aria-invalid={error ? "true" : undefined} /> <span>{CONSENT.agree}</span></label>
      <div class="actions"><button>Agree and continue</button><a class="button secondary" href="/client">Not now</a></div>
    </form>
  </Layout>
);

const copiesText = ({ plan, check_ins }: Copies, now: Date) =>
  check_ins ? `Your PT last saved a copy of your check-ins on ${shortDate(check_ins, now)}${plan ? `, and of your plan and notes on ${shortDate(plan, now)}` : ""}.`
    : plan ? `Your PT last saved a copy of your plan and notes on ${shortDate(plan, now)}. They haven't saved your check-ins.` : "Your PT hasn't saved a copy of anything.";

export function AccountPage({ page, account, client, saved, now }: { page: PageInfo; account: Account; client: { consent: ConsentState; copies: Copies } | null; saved: string | undefined; now: Date }) {
  const consent = client?.consent;
  return (
    <Layout page={page} title="Account" description="Your account, devices and consent." isPrivate area={areaOf(account)} narrow>
      <h1>Account</h1>
      <Saved message={saved === "withdrawn" ? `Consent withdrawn. Your PT can no longer open your check-ins. We'll delete them on ${shortDate(plusDays(now.toISOString(), KEEP.withdrawnDays), now)} unless you agree again.` : saved === "agreed" ? "Thank you. You can check in now." : undefined} />
      <p class="intro">You're signed in as <b>{account.name}</b>, {ROLE[account.role]}.</p>
      {client && consent && (
        <section class="card" aria-labelledby="consent"><h2 id="consent">Sharing check-ins with your PT</h2>
          <p>{copiesText(client.copies, now)}</p>
          {consent.givenAt ? <>
            <p>You agreed on {shortDate(consent.givenAt, now)}.</p>
            {consent.isOutdated && <p>The wording has changed since. <a href="/consent">Read it and choose again</a> before you next check in.</p>}
            <details class="archive"><summary>Withdraw consent</summary>
              <p>You won't be able to send check-ins, and your PT can no longer open the ones you've sent. They'll see that you've withdrawn. We delete your check-ins after {KEEP.withdrawnDays} days unless you agree again.</p>
              {client.copies.check_ins && <p>We can't take back the copy your PT saved. We'll tell them to delete it, unless the law lets them keep it.</p>}
              <form method="post" action="/consent/withdraw"><button class="secondary">Withdraw my consent</button></form>
            </details>
          </> : <>
            <p>{consent.withdrawnAt ? `You withdrew your consent on ${shortDate(consent.withdrawnAt, now)}. Check-ins are off. ${withdrawnText("yours", consent.withdrawnAt, now)}` : "You haven't agreed yet, so check-ins are off."}</p>
            <p><a class="button" href="/consent">Read and decide</a></p>
          </>}
        </section>
      )}
      <section class="card" aria-labelledby="phone"><h2 id="phone">Add Bridgeway to your phone</h2>
        <p>It gets its own icon and opens like an app.</p>
        <details class="archive"><summary>iPhone</summary><ol>
          <li>Open this page in Safari.</li>
          <li>Tap Share. If you can't see it, tap the page menu beside the address first.</li>
          <li>Scroll down and tap <b>Add to Home Screen</b>.</li>
          <li>Keep <b>Open as Web App</b> on, if you see it, and tap <b>Add</b>.</li>
        </ol></details>
        <details class="archive"><summary>Android</summary><ol>
          <li>Open this page in Chrome.</li>
          <li>Tap the three dots beside the address.</li>
          <li>Tap <b>Install and create shortcut</b>, then <b>Install</b>. Some phones say <b>Add to Home screen</b> instead.</li>
        </ol></details>
      </section>
      <section class="card" aria-labelledby="devices"><h2 id="devices">Your devices</h2>
        <p>Does the new icon ask you to sign in? Make a link here, copy it, and paste it there.</p>
        <form method="post" action="/account/device"><button class="secondary">Make a link for another device</button></form>
      </section>
      <section class="card" aria-labelledby="out"><h2 id="out">Sign out</h2>
        <p>There's no password, so you'll need a new private link to get back in on this device{account.email && page.links.email ? `. You can ask for one on the sign-in page, and we'll email it to ${account.email}` : account.role === "client" ? ". Your PT can send you one" : account.role === "pt" ? ". The person who invited you can send you one" : ""}.</p>
        <form method="post" action="/account/sign-out" class="actions"><button class="secondary">Sign out here</button><button class="secondary" name="where" value="everywhere">Sign out on every device</button></form>
      </section>
      {account.role === "client" && <section class="card" aria-labelledby="delete"><h2 id="delete">Delete your account</h2>
        <p>You can do this at any time. You don't need to ask anyone.</p>
        <p><a href="/account/delete">Delete my account</a></p>
      </section>}
    </Layout>
  );
}

const GOES = {
  own: ["You're signed out everywhere, and your account and check-ins are deleted now.", "Your PT can read their own plan and notes for another 30 days. Then those are deleted too.", "If your PT has saved a copy outside Bridgeway, we can't take it back. We'll tell them to delete your check-ins from it, unless the law lets them keep them.", "If you agreed to share check-ins, we keep proof of that for 6 years: your name, the wording and the dates. It says nothing about your health."],
  client: ["They're signed out everywhere, and their account and check-ins are deleted now.", "Their PT can read their own plan and notes for another 30 days. Then those are deleted too.", "If they agreed to share check-ins, proof of that is kept for 6 years: their name, the wording and the dates."],
  pt: ["The PT and all of their clients are signed out, and their accounts are deleted now.", "Every rehab plan, note, check-in and client plan of theirs is deleted now. Nobody gets 30 days to save a copy.", "Proof that clients agreed is kept for 6 years: names, the wording and the dates."],
} as const;
/** The same second step for everyone, so nothing is ever deleted by one tap. */
export function DeletePage({ page, what, name, action, back, error }: { page: PageInfo; what: keyof typeof GOES; name: string; action: string; back: string; error?: string }) {
  const title = what === "own" ? "Delete your account" : `Delete ${name}`;
  return (
    <Layout page={page} title={error ? `Error: ${title}` : title} description="Delete an account." isPrivate area={areaOf(page.account)} narrow>
      <h1>{title}</h1>
      <p class="intro">This can't be undone.</p>
      <ul class="plain-list">{GOES[what].map((line) => <li>{line}</li>)}</ul>
      <form method="post" action={action} class="card" novalidate>
        {error && <p class="error" id="confirm-error">{error}</p>}
        <label class="check"><input type="checkbox" name="confirm" value="yes" aria-describedby={error ? "confirm-error" : undefined} aria-invalid={error ? "true" : undefined} /> <span>{what === "own" ? "I want to delete my account" : "I want to delete this"}</span></label>
        <div class="actions"><button class="danger">{what === "own" ? "Delete my account" : "Delete"}</button><a class="button secondary" href={back}>Keep it</a></div>
      </form>
    </Layout>
  );
}
export const DeletedPage = ({ page }: { page: PageInfo }) => (
  <Layout page={page} title="Your account is deleted" description="Your account is deleted." isPrivate area="client" narrow>
    <h1>Your account is deleted</h1>
    <p class="intro">You're signed out, and your check-ins are gone. Your PT's own notes will be deleted in 30 days.</p>
    <p>To carry on with your rehab, contact your PT directly. You can close this page.</p>
  </Layout>
);

/** Where someone's sign-in has got to, in one line. */
export const accessText = (a: Access, now: Date) =>
  a.inviteUntil ? `Private link ${a.account.email ? `sent to ${a.account.email}` : "made"}, not used yet. It works until ${shortDate(a.inviteUntil, now)}.${a.lastUsedAt ? ` Last used ${shortDate(a.lastUsedAt, now)}.` : ""}`
    : a.lastUsedAt ? `Signed in. Last used ${shortDate(a.lastUsedAt, now)}.` : "Not signed in on any device.";

/** The address can be corrected until they first sign in. From then on only they get their links. */
export function InviteFields({ page, account, state, prefix, isAgain, children }: { page: PageInfo; account: Account | null; state: FormState; prefix: string; /** They have been invited before. */ isAgain?: boolean; children?: Child }) {
  const { email, hand } = page.links;
  const canSet = email && !account?.joinedAt;
  const isByHand = hand && !account?.email;
  const shown = state.errors.email ? state : { values: { email: account?.email ?? "" }, errors: {} };
  return <>
    {canSet && <Field state={shown} name="email" prefix={prefix} label="Their email address" hint={isByHand ? "Leave it empty for an invented client, and you'll get a link to pass on." : "Their own, so that only they get the link."} maxlength={254} required={!hand} />}
    <button class={isAgain ? "secondary" : undefined}>{children ?? (isByHand ? "Make a new private link" : "Email a new link")}{isAgain && account && <span class="vh"> for {account.name}</span>}</button>
  </>;
}

/** On the rehab plan page: who can open this plan as the client. */
export function ClientAccess({ page, plan, clients, state, now }: { page: PageInfo; plan: RehabPlan; clients: Access[]; state: FormState; now: Date }) {
  const base = `/pt/rehab/${plan.id}/access`;
  const mine = clients.find((a) => a.account.id === plan.clientAccountId);
  return (
    <section class="card plain" id="access" aria-labelledby="access-h"><h2 id="access-h">Client access</h2>
      {mine ? <>
        <p>{accessText(mine, now)}</p>
        <p>{plan.withdrawnAt ? `Withdrew consent on ${shortDate(plan.withdrawnAt, now)}.` : mine.consentedAt ? `Agreed to share check-ins on ${shortDate(mine.consentedAt, now)}.` : "Hasn't agreed to share check-ins yet, so they can only read the plan."}</p>
        <form method="post" action={`${base}/invite#access`} novalidate><InviteFields page={page} account={mine.account} state={state} prefix="i-" isAgain /></form>
        {(mine.lastUsedAt || mine.inviteUntil) && <details class="archive"><summary>Lost phone?</summary>
          <p>This signs them out on every device and stops any unused link.</p>
          <form method="post" action={`${base}/sign-out`}><button class="secondary">Sign them out everywhere</button></form></details>}
      </> : <>
        <p>{plan.clientLabel} can't open this plan yet.{page.links.email ? " Bridgeway emails their private link straight to them, so you won't see it." : " Make a private link and send it to them."}</p>
        <form method="post" action={`${base}/invite#access`} novalidate><InviteFields page={page} account={null} state={state} prefix="i-">Invite {plan.clientLabel}</InviteFields></form>
        {clients.length > 0 && <details class="archive"><summary>They already use Bridgeway with you</summary>
          <form method="post" action={`${base}/link`}>
            <div class="field"><label for="client">Which client?</label><select id="client" name="client">{clients.map(({ account }) => <option value={account.id}>{account.name}</option>)}</select></div>
            <p>This can't be changed later.</p>
            <button class="secondary">Give them this plan</button>
          </form></details>}
      </>}
    </section>
  );
}

const PAGE_NAMES: readonly (readonly [RegExp, string])[] = [
  [/^\/pt$/, "Today"], [/^\/pt\/rehab$/, "Rehab plans"], [/^\/pt\/rehab\/new$/, "New rehab plan"], [/^\/pt\/rehab\/[^/]+$/, "A rehab plan"], [/\/preview$/, "What your client sees"],
  [/^\/pt\/rehab\/[^/]+\/edit$/, "Editing a rehab plan"], [/\/exercises\//, "Changing an exercise"], [/\/annotations\//, "Editing a note"], [/^\/pt\/plans/, "Client plans"],
  [/\/check-in\//, "A check-in"], [/^\/client\/[^/]+$/, "The client's rehab plan"], [/^\/consent/, "Consent"], [/^\/account/, "Account"], [/^\/$/, "Bridgeway in general"],
];
export const pageName = (path: string) => PAGE_NAMES.find(([p]) => p.test(path))?.[1] ?? path;

export function FeedbackPage({ page, from, state, sent, isRefused }: { page: PageInfo; from: string; state: FormState; sent: boolean; /** Nothing is wrong with the form: they have reached the day's limit. */ isRefused?: boolean }) {
  return (
    <Layout page={page} title={titled(state, "Tell us what you think")} description="Tell Bridgeway what works and what doesn't." isPrivate area={areaOf(page.account)} narrow>
      <h1>Tell us what you think</h1>
      <Saved message={sent ? "Thank you, that's saved. Send another, or close this page." : undefined} />
      <p class="intro">Good, bad or half an idea. Blunt is helpful. This goes to Bridgeway, not to your {page.account?.role === "client" ? "PT" : "client"}.</p>
      <ErrorSummary errors={state.errors} title={isRefused ? "Your feedback wasn't saved" : undefined} />
      <WriteForm action="/feedback" canWrite={page.canWrite}>
        <input type="hidden" name="from" value={from} />
        <p class="quiet">About: {pageName(from)}</p>
        <Choices state={state} name="kind" legend="What is it?" options={Object.entries(FEEDBACK_KINDS)} even />
        <Field state={state} name="body" label="What happened, or what would you change?" hint="Leave out anything about a client's health." maxlength={2000} multiline />
        <Submit>Send to Bridgeway</Submit>
      </WriteForm>
    </Layout>
  );
}
