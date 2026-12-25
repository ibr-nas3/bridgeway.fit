import type { Access, AppFeedback } from "../db/accounts.ts";
import type { Service } from "../db/service.ts";
import { FEEDBACK_KINDS, type Account } from "../domain/accounts.ts";
import { formatTime, shortDate } from "../domain/dates.ts";
import { accessText, InviteFields, pageName } from "./access.tsx";
import { ErrorSummary, Field, Submit, titled, WriteForm, type FormState } from "./forms.tsx";
import { EmailAddress, Layout, Saved, type PageInfo } from "./layout.tsx";
import { Urgent } from "./rehab.tsx";

const SAVED: Record<string, string> = {
  out: "Signed out on every device. Any unused link has stopped working.", deleted: "Deleted.", notes: "Notes saved.",
  "cover-removed": "They can no longer sign in or switch Bridgeway off.", on: "Bridgeway is back on. Everyone needs a new link to sign in.",
};
const NONE: FormState = { values: {}, errors: {} };
const PersonFields = ({ page, state, prefix, nameHint }: { page: PageInfo; state: FormState; prefix: string; nameHint?: string }) => <>
  <Field state={state} name="name" prefix={prefix} label="Name" hint={nameHint} maxlength={60} />
  {page.links.email && <Field state={state} name="email" prefix={prefix} label="Email address" hint={page.links.hand ? "Bridgeway emails their link. Leave it empty to get a link to pass on." : "Bridgeway emails their link to them."} maxlength={254} required={!page.links.hand} />}
</>;
const closedText = (s: Service, now: Date) => `Bridgeway has been off since ${shortDate(s.closedAt!, now)} at ${formatTime(s.closedAt!)}. ${s.closedBy === "cover" ? "The person who covers for you" : "The owner"} switched it off.`;

export function OwnerPage({ page, pts, feedback, cover, service, state, which, saved, now }: {
  page: PageInfo; pts: Access[]; feedback: AppFeedback[]; cover: Access | null; service: Service; state: FormState; /** Whose form `state` belongs to. */ which: string; saved: string | undefined; now: Date;
}) {
  const of = (form: string) => (which === form ? state : NONE);
  return (
    <Layout page={page} title={titled(state, "Running Bridgeway")} description="PT accounts, app feedback and the off switch." isPrivate area="client">
      <h1>Running Bridgeway</h1>
      <Saved message={saved && SAVED[saved]} />
      {service.closedAt && <div class="notice"><p><b>{closedText(service, now)}</b> Nobody else can use it. Nothing has been deleted, and the daily clean-up is paused.</p>
        <form method="post" action="/on"><button>Switch Bridgeway back on</button></form></div>}
      <p class="intro">Invite PTs and read what people think. Clients' check-ins aren't shown here.</p>
      <div class="split">
        <section class="card" aria-labelledby="feedback"><h2 id="feedback">App feedback{feedback.length > 0 && ` (${feedback.length})`}</h2>
          {feedback.length === 0 && <p>Nothing yet. Every page has a "Tell us what you think" link.</p>}
          <div class="note-list">{feedback.map((f) => <div class="entry"><p><b>{FEEDBACK_KINDS[f.kind]}</b> <time datetime={f.createdAt}>{shortDate(f.createdAt, now)}, {formatTime(f.createdAt)}</time></p><p class="words">{f.body}</p><p class="quiet">{f.name}, {f.role === "pt" ? "PT" : f.role}. {pageName(f.path)}.{f.version && ` Version ${f.version}.`}</p></div>)}</div>
        </section>
        <div class="stack-gap">
          <section class="card" aria-labelledby="pts"><h2 id="pts">PTs</h2>
            {pts.length === 0 && <p>No PTs yet.</p>}
            {pts.map((a) => <div class="entry"><p><b>{a.account.name}</b></p><p>{accessText(a, now)}</p>
              <ErrorSummary errors={of(a.account.id).errors} prefix={`${a.account.id}-`} />
              <form method="post" action={`/owner/pts/${a.account.id}/invite`} novalidate><InviteFields page={page} account={a.account} state={of(a.account.id)} prefix={`${a.account.id}-`} isAgain /></form>
              <div class="actions"><form method="post" action={`/owner/pts/${a.account.id}/sign-out`}><button class="secondary">Sign out everywhere<span class="vh">: {a.account.name}</span></button></form></div>
              <p class="links"><a href={`/owner/pts/${a.account.id}/clients`}>Client accounts<span class="vh"> of {a.account.name}</span></a> <a href={`/owner/pts/${a.account.id}/delete`}>Delete<span class="vh"> {a.account.name}</span></a></p>
            </div>)}
          </section>
          <section class="card" aria-labelledby="add"><h2 id="add">Add a PT</h2>
            <ErrorSummary errors={of("pt").errors} prefix="p-" />
            <WriteForm action="/owner/pts" canWrite={page.canWrite}>
              <PersonFields page={page} state={of("pt")} prefix="p-" nameHint="Their clients see it when they choose a client plan." />
              <Submit>Add and {page.links.email ? "invite" : "make a private link"}</Submit>
            </WriteForm>
          </section>
          <section class="card" id="cover" aria-labelledby="cover-h"><h2 id="cover-h">If you're away</h2>
            {cover ? <>
              <p><b>{cover.account.name}</b> can switch Bridgeway off. They can't see PTs, clients or feedback. {accessText(cover, now)}</p>
              {!cover.account.email && <p>Bridgeway has no email address for them, so it can't warn them.</p>}
              <div class="actions">
                <form method="post" action="/owner/cover/invite"><button class="secondary">{cover.account.email ? "Email a new link" : "Make a new private link"}<span class="vh"> for {cover.account.name}</span></button></form>
                <form method="post" action="/owner/cover/remove"><button class="secondary">Remove<span class="vh"> {cover.account.name}</span></button></form>
              </div>
            </> : <>
              <p>Choose one person you trust. They get a sign-in with a one-page guide and a button to switch Bridgeway off, and nothing else.</p>
              <ErrorSummary errors={of("cover").errors} prefix="c-" />
              <WriteForm action="/owner/cover" canWrite={page.canWrite} label="Add someone to cover">
                <PersonFields page={page} state={of("cover")} prefix="c-" />
                <Submit class="secondary">Add them</Submit>
              </WriteForm>
            </>}
            <details class="archive"><summary>Notes for their guide</summary>
              <form method="post" action="/owner/notes">
                <div class="field"><label for="notes">Your phone number, who else to call, and how to reach your PTs</label><p class="hint" id="notes-hint">Only you and the person who covers can read this.</p><textarea id="notes" name="notes" rows={5} maxlength={2000} aria-describedby="notes-hint">{service.coverNotes}</textarea></div>
                <button class="secondary">Save notes</button>
              </form>
            </details>
            {!service.closedAt && <p><a href="/off">Switch Bridgeway off</a></p>}
          </section>
        </div>
      </div>
    </Layout>
  );
}

export const OwnerClientsPage = ({ page, pt, clients, saved }: { page: PageInfo; pt: Account; clients: Access[]; saved: string | undefined }) => (
  <Layout page={page} title={`${pt.name}'s client accounts`} description="Client accounts." isPrivate area="client" narrow>
    <p class="crumb"><a href="/owner">Running Bridgeway</a></p>
    <h1>{pt.name}'s client accounts</h1>
    <Saved message={saved && SAVED[saved]} />
    <p class="intro">Names and email addresses only. Use this when someone asks you to delete their account and can't do it themselves. Check who is asking first.</p>
    {clients.length === 0 ? <p>No client accounts.</p> : <section class="card" aria-label="Client accounts">{clients.map((a) => <div class="entry"><p><b>{a.account.name}</b>{a.account.email && `, ${a.account.email}`}</p><p><a href={`/owner/pts/${pt.id}/clients/${a.account.id}/delete`}>Delete<span class="vh"> {a.account.name}</span></a></p></div>)}</section>}
  </Layout>
);

/** All that the person covering ever sees. It has to work for someone who has never used Bridgeway, on a bad day. */
export const CoverPage = ({ page, service, now }: { page: PageInfo; service: Service; now: Date }) => (
  <Layout page={page} title="If something goes wrong" description="What to do if data may have leaked." isPrivate area="client" narrow>
    <h1>If something goes wrong</h1>
    {service.closedAt ? <p class="notice"><b>Bridgeway has been off since {shortDate(service.closedAt, now)} at {formatTime(service.closedAt)}.</b> Nobody can use it and nothing has been deleted. Only the owner can switch it back on.</p>
      : <p class="intro">You're covering for the person who runs Bridgeway. If people's information may have got out and you can't reach them, switch it off first and ask questions later.</p>}
    <ol class="guide">
      <li><b>Write down the time you found out.</b> There may be only 72 hours to report it, counted from then.</li>
      {!service.closedAt && <li><b>Switch Bridgeway off.</b> Nothing is deleted. <p><a class="button danger" href="/off">Switch Bridgeway off</a></p></li>}
      <li><b>Call the owner.</b> Keep trying, and use the notes below.</li>
      <li><b>Write down what you know.</b> What happened, when, and who may be affected. Don't delete anything, and don't reply to anyone claiming to have the data.</li>
      <li><b>Still can't reach the owner after 48 hours?</b> Report it to the UK data regulator, the Information Commission: <a href="https://ico.org.uk/for-organisations/report-a-breach/">ico.org.uk/for-organisations/report-a-breach</a> or 0303 123 1113. Say what you know. The rest can follow later.</li>
    </ol>
    <section class="card" aria-labelledby="notes"><h2 id="notes">From the owner</h2>{service.coverNotes ? <p class="words">{service.coverNotes}</p> : <p>No notes yet. Ask the owner to add their phone number here.</p>}</section>
    <p class="quiet">Print this page or keep a copy, in case Bridgeway won't open when you need it.</p>
  </Layout>
);

export const OffPage = ({ page, back, error }: { page: PageInfo; back: string; error?: string }) => (
  <Layout page={page} title={error ? "Error: Switch Bridgeway off" : "Switch Bridgeway off"} description="Close Bridgeway to everyone." isPrivate area="client" narrow>
    <h1>Switch Bridgeway off</h1>
    <p class="intro">Do this if someone may have got in, or if people's information may have got out.</p>
    <ul class="plain-list">
      <li>PTs and clients are locked out at once, and told to contact each other directly.</li>
      <li>Everyone is signed out, except you on this device. Every unused link stops working.</li>
      <li>Nothing is deleted.</li>
      <li>Only the owner can switch it back on.</li>
    </ul>
    <form method="post" action="/off" class="card" novalidate>
      {error && <p class="error" id="confirm-error">{error}</p>}
      <label class="check"><input type="checkbox" name="confirm" value="yes" aria-describedby={error ? "confirm-error" : undefined} aria-invalid={error ? "true" : undefined} /> <span>I want to close Bridgeway to everyone</span></label>
      <div class="actions"><button class="danger">Switch it off</button><a class="button secondary" href={back}>Leave it on</a></div>
    </form>
  </Layout>
);

export const SwitchedOffPage = ({ page }: { page: PageInfo }) => (
  <Layout page={page} title="Bridgeway is closed for now" description="Bridgeway is closed for now." isPrivate area="client" narrow>
    <h1>Bridgeway is closed for now</h1>
    <p class="intro">Please contact your PT or your client directly until it's back. Your plans haven't been deleted.</p>
    <Urgent />
    <p>When it reopens, you'll need a new link to sign in.</p>
    <EmailAddress />
  </Layout>
);
