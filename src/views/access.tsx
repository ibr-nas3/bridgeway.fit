import { CONSENT, DEVICE_LINK_MINUTES, FEEDBACK_KINDS, INVITE_DAYS, SESSION_DAYS, type Account } from "../domain/accounts.ts";
import type { Access, AppFeedback, ConsentState } from "../db/accounts.ts";
import { formatTime, shortDate } from "../domain/dates.ts";
import type { RehabPlan } from "../domain/types.ts";
import { Choices, ErrorSummary, Field, Submit, titled, WriteForm, type FormState } from "./forms.tsx";
import { Layout, Saved, type PageInfo } from "./layout.tsx";
import { Urgent } from "./rehab.tsx";

const ROLE = { owner: "the person who runs Bridgeway", pt: "a PT", client: "a client" } as const;
const areaOf = (account: Account | null) => (account?.role === "pt" ? "pt" : "client");
const whoToAsk = "Ask the person who sent it for a new one. If you're a client, that's your PT.";

export function SignInPage({ page, error }: { page: PageInfo; error?: string }) {
  return (
    <Layout page={page} title={error ? "Error: Sign in" : "Sign in"} description="Open Bridgeway with your private link." isPrivate area="client" narrow>
      <h1>Sign in with your link</h1>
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
      <p>No link, or it has stopped working? {whoToAsk}</p>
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

export function AccountPage({ page, account, consent, saved, now }: { page: PageInfo; account: Account; /** Clients only. */ consent: ConsentState | null; saved: string | undefined; now: Date }) {
  return (
    <Layout page={page} title="Account" description="Your account, devices and consent." isPrivate area={areaOf(account)} narrow>
      <h1>Account</h1>
      <Saved message={saved === "withdrawn" ? "Consent withdrawn. Your PT can no longer open your check-ins." : saved === "agreed" ? "Thank you. You can check in now." : undefined} />
      <p class="intro">You're signed in as <b>{account.name}</b>, {ROLE[account.role]}.</p>
      {consent && (
        <section class="card" aria-labelledby="consent"><h2 id="consent">Sharing check-ins with your PT</h2>
          {consent.givenAt ? <>
            <p>You agreed on {shortDate(consent.givenAt, now)}.</p>
            <details class="archive"><summary>Withdraw consent</summary>
              <p>You won't be able to send check-ins, and your PT can no longer open the ones you've sent. They'll see that you've withdrawn. Nothing is deleted: to ask for that, use the <a href="/contact">contact page</a>.</p>
              <form method="post" action="/consent/withdraw"><button class="secondary">Withdraw my consent</button></form>
            </details>
          </> : <>
            <p>{consent.withdrawnAt ? `You withdrew your consent on ${shortDate(consent.withdrawnAt, now)}. Check-ins are off.` : "You haven't agreed yet, so check-ins are off."}</p>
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
        <p>There's no password, so you'll need a new private link to get back in on this device{account.role === "client" ? ". Your PT can send you one" : account.role === "pt" ? ". The person who invited you can send you one" : ""}.</p>
        <form method="post" action="/account/sign-out" class="actions"><button class="secondary">Sign out here</button><button class="secondary" name="where" value="everywhere">Sign out on every device</button></form>
      </section>
    </Layout>
  );
}

/** Where someone's sign-in has got to, in one line. */
export const accessText = (a: Access, now: Date) =>
  a.inviteUntil ? `Private link sent, not used yet. It works until ${shortDate(a.inviteUntil, now)}.${a.lastUsedAt ? ` Last used ${shortDate(a.lastUsedAt, now)}.` : ""}`
    : a.lastUsedAt ? `Signed in. Last used ${shortDate(a.lastUsedAt, now)}.` : "Not signed in on any device.";

/** On the rehab plan page: who can open this plan as the client. */
export function ClientAccess({ plan, clients, now }: { plan: RehabPlan; clients: Access[]; now: Date }) {
  const base = `/pt/rehab/${plan.id}/access`;
  const mine = clients.find((a) => a.account.id === plan.clientAccountId);
  return (
    <section class="card plain" id="access" aria-labelledby="access-h"><h2 id="access-h">Client access</h2>
      {mine ? <>
        <p>{accessText(mine, now)}</p>
        <p>{plan.withdrawnAt ? `Withdrew consent on ${shortDate(plan.withdrawnAt, now)}.` : mine.consentedAt ? `Agreed to share check-ins on ${shortDate(mine.consentedAt, now)}.` : "Hasn't agreed to share check-ins yet, so they can only read the plan."}</p>
        <form method="post" action={`${base}/invite`}><button class="secondary">Make a new private link</button></form>
        {(mine.lastUsedAt || mine.inviteUntil) && <details class="archive"><summary>Lost phone?</summary>
          <p>This signs them out on every device and stops any unused link.</p>
          <form method="post" action={`${base}/sign-out`}><button class="secondary">Sign them out everywhere</button></form></details>}
      </> : <>
        <p>{plan.clientLabel} can't open this plan yet. Make a private link and send it to them.</p>
        <form method="post" action={`${base}/invite`}><button>Invite {plan.clientLabel}</button></form>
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

export function FeedbackPage({ page, from, state, sent }: { page: PageInfo; from: string; state: FormState; sent: boolean }) {
  return (
    <Layout page={page} title={titled(state, "Tell us what you think")} description="Tell Bridgeway what works and what doesn't." isPrivate area={areaOf(page.account)} narrow>
      <h1>Tell us what you think</h1>
      <Saved message={sent ? "Thank you, that's saved. Send another, or close this page." : undefined} />
      <p class="intro">Good, bad or half an idea. Blunt is helpful. This goes to Bridgeway, not to your {page.account?.role === "client" ? "PT" : "client"}.</p>
      <ErrorSummary errors={state.errors} />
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

export function OwnerPage({ page, pts, feedback, state, saved, now }: { page: PageInfo; pts: Access[]; feedback: AppFeedback[]; state: FormState; saved: string | undefined; now: Date }) {
  return (
    <Layout page={page} title={titled(state, "Running the test")} description="PT accounts and app feedback." isPrivate area="client">
      <h1>Running the test</h1>
      <Saved message={saved === "out" ? "Signed out on every device. Any unused link has stopped working." : undefined} />
      <p class="intro">Invite PTs and read what people think. Clients' check-ins aren't shown here.</p>
      <div class="split">
        <section class="card" aria-labelledby="feedback"><h2 id="feedback">App feedback{feedback.length > 0 && ` (${feedback.length})`}</h2>
          {feedback.length === 0 && <p>Nothing yet. Every page has a "Tell us what you think" link.</p>}
          <div class="note-list">{feedback.map((f) => <div class="entry"><p><b>{FEEDBACK_KINDS[f.kind]}</b> <time datetime={f.createdAt}>{shortDate(f.createdAt, now)}, {formatTime(f.createdAt)}</time></p><p class="words">{f.body}</p><p class="quiet">{f.name}, {f.role === "pt" ? "PT" : f.role}. {pageName(f.path)}.</p></div>)}</div>
        </section>
        <div class="stack-gap">
          <section class="card" aria-labelledby="pts"><h2 id="pts">PTs</h2>
            {pts.length === 0 && <p>No PTs yet.</p>}
            {pts.map((a) => <div class="entry"><p><b>{a.account.name}</b></p><p>{accessText(a, now)}</p>
              <div class="actions">
                <form method="post" action={`/owner/pts/${a.account.id}/invite`}><button class="secondary">New private link<span class="vh"> for {a.account.name}</span></button></form>
                <form method="post" action={`/owner/pts/${a.account.id}/sign-out`}><button class="secondary">Sign out everywhere<span class="vh">: {a.account.name}</span></button></form>
              </div></div>)}
          </section>
          <section class="card" aria-labelledby="add"><h2 id="add">Add a PT</h2>
            <ErrorSummary errors={state.errors} />
            <WriteForm action="/owner/pts" canWrite={page.canWrite}>
              <Field state={state} name="name" label="Name" hint="Their clients see it when they choose a client plan." maxlength={60} />
              <Submit>Add and make a private link</Submit>
            </WriteForm>
          </section>
        </div>
      </div>
    </Layout>
  );
}
