import type { Child } from "hono/jsx";
import { business, platformBilling, team } from "../config.ts";
import { compareTiers } from "../domain/billing.ts";
import { formatPence } from "../domain/money.ts";
import type { RehabDetail } from "../db/rehab.ts";
import { EmailAddress, ExampleTag, Hours, Layout, PhoneNumber, Placeholder, type PageInfo } from "./layout.tsx";
import { ProgressView } from "./progress.tsx";
import { ClientList, summaryLine, type ClientRow } from "./clients.tsx";
import { shortDate } from "../domain/dates.ts";
import { noteSubject, NoteText, Urgent } from "./rehab.tsx";
import { PULSE } from "../domain/validation.ts";

const { overageBlock, tiers, annualMonthsCharged, activeWindowDays, graceDays } = platformBilling;

const organisation = (origin: string) => ({
  "@context": "https://schema.org", "@type": "Organization", name: business.name, description: business.description, url: origin,
  // Search engines are told how to get in touch only once there is somebody to answer.
  ...(business.email.isPlaceholder ? {} : { contactPoint: {
    "@type": "ContactPoint", contactType: "customer support", email: business.email.address,
    ...(business.hoursArePlaceholders ? {} : { hoursAvailable: business.hours.filter((h) => h.opens).map((h) => ({ "@type": "OpeningHoursSpecification", dayOfWeek: h.days, opens: h.opens, closes: h.closes })) }),
  } }),
});

const WEEKS = [
  ["Week 1", "A clear start", "Three exercises and one goal: the stairs."],
  ["Week 2", "A flare-up", "Pain rises after step-ups. They tell their PT that day."],
  ["Week 3", "A lighter week", "The PT pauses step-ups. The rest stays."],
  ["Week 5", "Building back up", "Step-ups are back, and pain is at 2 out of 10."],
] as const;

/** A picture of the quick check-in, for the home page. The real one is on the client's plan. */
const Phone = () => (
  <div class="phone" role="img" aria-label="The quick check-in on a phone, with three answers chosen: less pain, about right, and ready for the next session">
    <div class="screen" aria-hidden="true">
      <p class="quiet">Week 5</p>
      <p class="phone-title">How did today feel?</p>
      {Object.values(PULSE).map((q, i) => <><p class="phone-q">{q.label}</p><p class="phone-row">{Object.values(q.options).map((o, n) => <span class={n === (i === 1 ? 1 : 0) ? "on" : ""}>{o}</span>)}</p></>)}
      <p class="phone-send">Send to my PT</p>
    </div>
  </div>
);

const FOR_PTS = [
  ["Nothing drops off by itself", "Flare-ups, sharp pain and unanswered notes stay on your list until you reply or mark them as looked at."],
  ["Every change is written down", "Change, pause or take out an exercise and your client sees what changed and when, with your reason if you give one."],
] as const;
/** Things a visitor can check for themselves, including what Bridgeway does not do. */
const LIMITS = [
  ["No medical advice", "The advice a client sees comes from their PT, in the PT's own words."],
  ["Not an emergency service", "Check-ins are not watched around the clock. Every check-in page says when to call 999 or NHS 111."],
  ["No cut of your fees", "PTs pay a flat fee. We never take a percentage of what they charge."],
  ["Not open for sign-up yet", "What you can try today is a preview with example clients. Example check-ins are not stored."],
] as const;
const Points = ({ of, class: className }: { of: readonly (readonly [string, string])[]; class?: string }) => (
  <ul class={["points", className].filter(Boolean).join(" ")} role="list">{of.map(([title, text]) => <li><b>{title}</b><span>{text}</span></li>)}</ul>
);
/** The PT's real list, filled with the example clients. */
const TodayPanel = ({ rows, now }: { rows: ClientRow[]; now: Date }) => (
  <div class="window today-panel"><p class="window-title">Today <ExampleTag /></p><p class="quiet">{summaryLine(rows)}</p><ClientList rows={rows} now={now} /></div>
);
const cheapest = Math.min(...tiers.map((t) => t.monthlyPence));

export function HomePage({ page, rows, example, now }: { page: PageInfo; rows: ClientRow[]; example: RehabDetail | null; now: Date }) {
  const note = example?.annotations[0];
  return (
    <Layout page={page} title={business.name} description="Bridgeway keeps rehab clients and their PT in touch between sessions, with quick check-ins and plans that change week by week." structuredData={organisation(page.origin)} area="home">
      <div class="hero">
        <img src="/art/bridge.svg" alt="" width="2880" height="1000" />
        <div class="wrap">
          <h1>Nobody should have to recover alone</h1>
          <p class="lead">Bridgeway keeps people coming back from injury in touch with their personal trainer (PT) between sessions. Clients check in. PTs see who needs them first.</p>
          <div class="actions"><a class="button" href="/pt">Try the example workspace</a><a class="button glass" href="/for-clients">I'm recovering</a></div>
        </div>
      </div>
      <section class="wrap for-pts" aria-labelledby="for-pts">
        {rows.length > 0 && <TodayPanel rows={rows} now={now} />}
        <div class="copy"><h2 id="for-pts">For PTs: see who needs you, and why</h2><Points of={FOR_PTS} /><p><a href="/for-pts">See pricing for PTs</a></p></div>
      </section>
      <section class="story" aria-labelledby="story">
        <div class="wrap">
          <h2 id="story">A good plan changes as you do</h2>
          <p class="lead">Your PT knows your goal, notices how each week goes and adjusts the plan when you need it.</p>
          <div class="way">
            <svg viewBox="0 0 1160 130" preserveAspectRatio="none" aria-hidden="true"><path d="M13 13H215C285 13 235 103 310 103S480 63 606 63S770 13 903 13H1160" /></svg>
            <ol role="list">{WEEKS.map(([week, title, text]) => <li><b>{week}</b><h3>{title}</h3><p>{text}</p></li>)}</ol>
          </div>
          {example ? (
            <div class="window proof">
              <div><ProgressView detail={example} now={now} showWeeks={false} /></div>
              <div><p class="window-title">What the PT changed</p>{note && <div class="entry note"><p><b>{noteSubject(note, true)}</b> <time datetime={note.loggedAt}>{shortDate(note.loggedAt, now)}</time></p><NoteText note={note} now={now} /></div>}<p class="quiet">{example.plan.clientLabel}, not a real person.</p></div>
            </div>
          ) : <p class="quiet">An example, not a real client.</p>}
        </div>
      </section>
      <section class="wrap client-side" aria-labelledby="clients">
        <div>
          <h2 id="clients">For clients: a minute after each session</h2>
          <p class="lead">Three quick taps tell your PT how it went, and you can see when they've looked. If something feels worse, there is a button for that too.</p>
          <div class="actions">{example && <a class="button" href={`/client/${example.plan.id}`}>Try a client's plan</a>}<a class="button secondary" href="/for-clients">How it works for clients</a></div>
        </div>
        <Phone />
      </section>
      <section class="wrap limits" aria-labelledby="limits"><h2 id="limits">What to know before you rely on it</h2><Points of={LIMITS} class="across" /></section>
      <section class="wrap closing" aria-labelledby="price">
        <div><h2 id="price">One flat fee. Your prices stay yours.</h2>
          <p class="lead">From {formatPence(cheapest)} a month for one PT.{platformBilling.arePlaceholders && " Example prices, which may change before launch."}</p></div>
        <a class="button" href="/for-pts">See pricing for PTs</a>
      </section>
    </Layout>
  );
}

const CLIENT_STEPS = [
  ["Your PT sets up your plan", "They choose the exercises, a goal that matters to you and how much pain is all right."],
  ["You say how it went", "Three taps after a session. If something feels worse, there is a button for that too."],
  ["Your plan changes with you", "Your PT can ease off, pause an exercise or build up. You see what changed."],
] as const;
export const ForClientsPage = ({ page }: { page: PageInfo }) => (
  <Layout page={page} title="For clients" description="How Bridgeway keeps you and your personal trainer in touch while you recover from an injury.">
    <div class="beside">
      <div>
        <h1>You're not doing this on your own</h1>
        <p class="intro">Bridgeway is where you and your personal trainer (PT) keep in touch between sessions while you come back from an injury.</p>
        <div class="actions"><a class="button" href="/client/example-a">Try an example plan</a><a class="button secondary" href="/plans">Compare client plans</a></div>
        <p class="quiet">Sign-up isn't open yet, and we can't find you a PT yet either. The example shows you what it's like.</p>
        <h2>How it works</h2>
        <ol class="path" role="list">{CLIENT_STEPS.map(([title, text]) => <li><h3>{title}</h3><p>{text}</p></li>)}</ol>
      </div>
      <Phone />
    </div>
    <section aria-labelledby="not"><h2 id="not">What it doesn't do</h2>
      <p>Bridgeway never gives medical advice. The advice you see comes from your PT.</p>
      <Urgent />
    </section>
  </Layout>
);

export interface Estimate { seats: number; activePlans: number; cadence: "monthly" | "annual"; error: string | null }
export function ForPtsPage({ page, estimate, rows, now }: { page: PageInfo; estimate: Estimate; rows: ClientRow[]; now: Date }) {
  const options = compareTiers(estimate.seats, estimate.activePlans, estimate.cadence);
  const hasOtherFirst = options.some(({ bill }) => bill.firstPaymentPence !== bill.recurringPence);
  const per = estimate.cadence === "annual" ? "a year" : "a month";
  return (
    <Layout page={page} title="For PTs" description="Flat platform pricing for rehab PTs, based on seats and active rehab plans.">
      <h1>One flat fee, whatever you charge</h1>
      <p class="intro">Pay for PT seats and active rehab plans. We never take a percentage of what your clients pay you.</p>
      <ul class="plan-cards" role="list">{tiers.map((t) => (
        <li class="card">
          <h2>{t.name}</h2>
          <p class="price"><strong>{formatPence(t.monthlyPence)}</strong> a month</p>
          <p class="quiet">{t.suits}</p>
          <ul class="ticks" role="list">
            <li>Up to {t.activePlanCap} active rehab plans</li>
            <li>{t.includedSeats === 1 ? "1 PT seat" : `Up to ${t.includedSeats} PT seats`}{t.extraSeatMonthlyPence !== null && `, then ${formatPence(t.extraSeatMonthlyPence)} a month each`}</li>
            <li>Or {formatPence(t.monthlyPence * annualMonthsCharged)} a year: pay for {annualMonthsCharged} months, get 12</li>
          </ul>
        </li>
      ))}</ul>
      <p class="quiet">{platformBilling.arePlaceholders && "These are example prices and may change before launch. "}Need more room? Add {overageBlock.plans} active rehab plans for {formatPence(overageBlock.monthlyPence)} a month. Never added automatically.</p>

      {rows.length > 0 && (
        <section class="for-pts plain" aria-labelledby="get"><TodayPanel rows={rows} now={now} />
          <div class="copy"><h2 id="get">What you get on every tier</h2><Points of={FOR_PTS} />{!page.hasAccounts && <a class="button" href="/pt">Try the example workspace</a>}</div>
        </section>
      )}

      <section class="card estimator" aria-labelledby="estimate"><h2 id="estimate">Estimate your cost</h2>
        <form method="get" action="/for-pts#estimate" class="estimate">
          <div class="field short"><label for="seats">PT seats</label><input id="seats" name="seats" type="number" min={1} max={100} value={estimate.seats} /></div>
          <div class="field short"><label for="plans">Active rehab plans</label><input id="plans" name="plans" type="number" min={0} max={1000} value={estimate.activePlans} /></div>
          <div class="field short"><label for="billing">Billing</label><select id="billing" name="billing"><option value="monthly" selected={estimate.cadence === "monthly"}>Monthly</option><option value="annual" selected={estimate.cadence === "annual"}>Annual</option></select></div>
          <button>Update estimate</button>
        </form>
        {estimate.error && <p class="error" role="alert">{estimate.error}</p>}
        <table class="stack">
          <caption>Tiers that fit, lowest cost first</caption>
          <thead><tr><th scope="col">Tier</th><th scope="col">Made up of</th><th scope="col">Total {per}</th>{hasOtherFirst && <th scope="col">First payment</th>}</tr></thead>
          <tbody>{options.map(({ tier, bill }, i) => (
            <tr class={i === 0 ? "best" : undefined}><th scope="row">{tier.name} {i === 0 && options.length > 1 && <span class="pill">Lowest cost</span>}</th>
              <td data-label="Made up of">{bill.lineItems.map((l) => <span class="line">{l.quantity > 1 && `${l.quantity} × `}{l.label}: {formatPence(l.totalPence)}</span>)}</td>
              <td data-label={`Total ${per}`}><strong>{formatPence(bill.recurringPence)}</strong></td>
              {hasOtherFirst && <td data-label="First payment">{formatPence(bill.firstPaymentPence)}</td>}</tr>
          ))}</tbody>
        </table>
      </section>

      <section aria-labelledby="counts"><h2 id="counts">What counts as active</h2>
        <p>A rehab plan is active when it is not archived and had a weekly annotation or client check-in logged in the last {activeWindowDays} days. Archived plans stay readable and never count.</p>
        <h3>If you go over your cap</h3>
        <p>Nothing changes for {graceDays} days. After that you can keep working on plans that are already active, and clients can still check in. Starting or resuming other plans waits until you archive one, add a block or change tier.</p>
      </section>
      <div class="after"><p>Platform sign-up is not open yet.{!business.email.isPlaceholder && <> <a href="/contact">Contact us</a> with questions.</>}</p>{!page.hasAccounts && <a class="button" href="/pt">Try the example workspace</a>}</div>
    </Layout>
  );
}

const people = team.filter((p) => !p.isPlaceholder);

export const AboutPage = ({ page }: { page: PageInfo }) => (
  <Layout page={page} title="About" description="What Bridgeway does for rehab clients and personal trainers.">
    <h1>{business.mission.lead}</h1>
    <p class="intro">{business.mission.rest}</p>
    <div class="scene banner"><img src="/art/bridge.svg" alt="" width="2880" height="1000" /></div>
    <div class="two">
      <section class="card"><h2>For clients</h2><p>You get one place for your exercises, your PT's notes and your check-ins. It suits people returning from injury, people with busy weeks and people new to exercise.</p><p><a href="/for-clients">How it works for clients</a></p></section>
      <section class="card"><h2>For PTs</h2><p>You set your own client plans and prices, and pay a flat fee by seat and active rehab plans.</p><p><a href="/for-pts">See pricing for PTs</a></p></section>
    </div>
    {people.length > 0 && <>
      <h2>Trainers and clinicians</h2>
      <ul class="plan-cards" role="list">{people.map((p) => <li class="card"><h3>{p.name}</h3><p>{p.role}</p><p class="quiet">{p.qualifications}</p></li>)}</ul>
    </>}
  </Layout>
);

export function FaqPage({ page }: { page: PageInfo }) {
  const groups: [string, [string, Child][]][] = [
    ["For clients", [
      ["What if I have a flare-up?", "Choose \"Something feels worse\" on your plan. It stays on your PT's list until they look at it or reply, and your page shows when they have. Check-ins are not watched around the clock. Call 999 in an emergency, or use NHS 111 for urgent medical help."],
      ["Can I join if I am new to exercise?", "Yes. Your PT sets the starting point and adjusts it from your check-ins."],
      ["Can I sign up online?", "Not yet. You can look at the plans and try an example, but nothing can be bought or booked here."],
      ["Who sets the price of a client plan?", "The PT. Each PT sets their own prices, session lengths and joining fee."],
      ["What do I pay first?", "The plan price plus any one-off joining fee. Both are shown together on every plan, with the total."],
      ["Can I choose more than one plan?", "No, one at a time. You can change your choice whenever you like."],
    ]],
    ["For PTs", [
      ["How does Bridgeway charge PTs?", <>A flat fee by PT seat and active rehab plans, with no percentage of client prices. <a href="/for-pts">See platform pricing</a>.</>],
      ["What happens if a PT goes over their cap?", `Nothing is restricted for ${graceDays} days. After that, plans already active keep working, but starting others waits until there is room.`],
    ]],
  ];
  return (
    <Layout page={page} title="FAQ" description="Answers about client plans, check-ins and platform pricing for PTs." narrow>
      <h1>Questions and answers</h1>
      {groups.map(([who, items], g) => <section class="faq"><h2>{who}</h2>{items.map(([q, a], i) => <details open={g + i === 0}><summary><h3>{q}</h3></summary><p>{a}</p></details>)}</section>)}
    </Layout>
  );
}

export const ContactPage = ({ page }: { page: PageInfo }) => (
  <Layout page={page} title="Contact" description="How to get in touch with Bridgeway." structuredData={organisation(page.origin)} narrow={business.email.isPlaceholder || business.hoursArePlaceholders}>
    <h1>Contact</h1>
    {business.email.isPlaceholder ? <>
      <p class="intro">We're not taking messages yet. Sign-up isn't open, so for now the best way to see whether Bridgeway suits you is to try it.</p>
      <div class="card"><ul class="ways" role="list">{([["/pt", "Try the example workspace", "See it as a PT, with example clients."], ["/client/example-a", "Try an example plan", "See it as a client, and send an example check-in."], ["/faq", "Questions and answers", "Prices, flare-ups and how check-ins work."]] as const)
        .map(([href, name, about]) => <li><a href={href}><b>{name}</b><small>{about}</small></a></li>)}</ul></div>
    </> : <>
      <p class="intro">{page.hasAccounts ? "Questions about the test, or want something deleted? Send an email." : <>Questions about a client plan or using Bridgeway as a PT? You may find a quick answer in the <a href="/faq">FAQ</a>.</>}</p>
      <div class={business.hoursArePlaceholders ? undefined : "two"}>
        <div class="card">
          <h2>Email</h2><EmailAddress />
          {!business.phone.isPlaceholder && <><h2>Phone</h2><PhoneNumber /></>}
        </div>
        {!business.hoursArePlaceholders && <div class="card"><h2>Hours</h2><Hours /></div>}
      </div>
    </>}
  </Layout>
);

const LEGAL: Record<string, { title: string; description: string; sections: [string, Child][] }> = {
  "/terms": {
    title: "Terms", description: "Draft terms for using Bridgeway.",
    sections: [
      ["Who we are", <Placeholder>{business.legalEntity}. {business.address}.</Placeholder>],
      ["What this site does", "It shows client plans set by PTs and a preview of the rehab workspace. You cannot buy a plan or open an account here yet."],
      ["Prices", "Each PT sets their own client plan prices. Bridgeway's charges to PTs are separate."],
      ["Health information", "Content on this site is general and does not replace advice from a qualified health professional."],
      ["Full terms", <Placeholder>Liability, governing law and responsibilities between PTs, clients and Bridgeway to be written by a solicitor.</Placeholder>],
    ],
  },
  "/privacy": {
    title: "Privacy", description: "Draft privacy information for Bridgeway.",
    sections: [
      ["Who is responsible for your data", <Placeholder>{business.legalEntity} and data protection contact.</Placeholder>],
      ["Cookies", "One cookie, bridgeway_plan, remembers the client plan and number of sessions you chose for 30 days. It is set only when you choose a plan. There are no analytics or tracking cookies."],
      ["Rehab plans and check-ins", "These are health information. This preview holds example data only. You can try an example check-in, but your answers are not stored and no PT receives them."],
      ["Full notice", <Placeholder>Lawful bases, retention periods, processors and your rights to be written and reviewed.</Placeholder>],
    ],
  },
  "/cancellation-and-refunds": {
    title: "Cancellation and refunds", description: "Draft cancellation and refund information for Bridgeway.",
    sections: [
      ["Current position", "Nothing can be bought on this site yet, so there is nothing to cancel or refund."],
      ["Client plans", <Placeholder>Notice periods, cooling-off rights, missed sessions, joining fee and refund rules for each billing type.</Placeholder>],
      ["Platform tiers for PTs", <Placeholder>Notice, annual billing and refund rules.</Placeholder>],
    ],
  },
};
/** What is true of the test copy, where people sign in and check-ins are kept. DRAFT, for invented clients only. */
const TEST_LEGAL: typeof LEGAL = {
  "/terms": {
    title: "Terms", description: "Draft terms for the Bridgeway test.",
    sections: [
      ["Who we are", <Placeholder>{business.legalEntity}. {business.address}.</Placeholder>],
      ["What this is", "A private test of Bridgeway, by invitation. It may change, lose data or stop at any time. Nothing can be bought here."],
      ["Invented clients only", "Don't add a real person, even under another name."],
      ["Health information", "Bridgeway doesn't give medical advice. What a client reads about their plan comes from their PT."],
      ["Full terms", <Placeholder>To be written and checked by a solicitor before anyone real uses Bridgeway.</Placeholder>],
    ],
  },
  "/privacy": {
    title: "Privacy", description: "Draft privacy information for the Bridgeway test.",
    sections: [
      ["Who is responsible for your data", <Placeholder>{business.legalEntity} and data protection contact.</Placeholder>],
      ["What is kept", "The name on your account, when you last used Bridgeway, and what you tell us about the app. Your email address, if you were invited by email. For PTs, also the rehab plans, notes and client plans you write. For clients, also your check-ins and when you agreed to share them."],
      ["Who can see it", "A PT sees their own clients. A client sees their own plans. The person who runs Bridgeway sees PT accounts and app feedback. The app doesn't show them check-ins, but they could reach the database to fix a problem. Cloudflare stores it all for us, in the European Union. Resend sends our emails and keeps them in the United States for 30 days. We never put anything about your health in an email."],
      ["Copies a PT saves", "A PT can save their plan and notes, and a client's check-ins while the client agrees, to keep outside Bridgeway. We can't take those files back. Clients can see on their Account page when a copy was last saved."],
      ["How long it's kept", "Check-ins: 30 days after a client withdraws consent. A closed rehab plan: 12 months. What you tell us about the app: 12 months. Old sign-ins and links: 30 days after they stop working. Proof that a client agreed: 6 years after it ends. Cloudflare's own recovery history can hold deleted data for up to 30 days more."],
      ["Cookies", "One cookie keeps you signed in for 30 days after you last use Bridgeway. A second, bridgeway_plan, remembers a client plan if you choose one. There are no analytics or tracking cookies."],
      ["Changing your mind", "Clients can withdraw consent on their Account page at any time. Their PT can then no longer open their check-ins. Clients can also delete their account there. Their check-ins go at once, and their PT's own plan and notes 30 days later. For anything else, use the contact page."],
      ["Full notice", <Placeholder>Lawful bases, retention periods, processors and your rights to be written and checked before anyone real uses Bridgeway.</Placeholder>],
    ],
  },
};
export const LEGAL_PATHS = Object.keys(LEGAL);
export function LegalPage({ page, path }: { page: PageInfo; path: string }) {
  const doc = (page.hasAccounts && TEST_LEGAL[path]) || LEGAL[path]!;
  return (
    <Layout page={page} title={doc.title} description={doc.description} narrow>
      <h1>{doc.title}</h1>
      <p class="notice"><strong>Draft: needs legal review</strong></p>
      {doc.sections.map(([heading, body]) => <section><h2>{heading}</h2><p>{body}</p></section>)}
    </Layout>
  );
}

export const MessagePage = ({ page, title, children }: { page: PageInfo; title: string; children?: Child }) => (
  <Layout page={page} title={title} description={title} isPrivate={false} narrow><h1>{title}</h1>{children}</Layout>
);
export const NotFoundPage = ({ page }: { page: PageInfo }) => page.hasAccounts ? (
  <MessagePage page={page} title="Page not found"><p class="intro">The address may be mistyped, or it may belong to someone else.</p><p><a class="button" href="/">Go to your start page</a></p></MessagePage>
) : (
  <MessagePage page={page} title="Page not found">
    <p class="intro">The address may be mistyped, or a PT may have archived the plan.</p>
    <div class="card"><ul class="ways" role="list">{([["/", "Home", "Start again from the beginning."], ["/plans", "Client plans", "Compare plans and prices."], ["/for-pts", "Pricing for PTs", "What Bridgeway costs."], ["/pt", "The example workspace", "See how it works for a PT."]] as const)
      .map(([href, name, about]) => <li><a href={href}><b>{name}</b><small>{about}</small></a></li>)}</ul></div>
  </MessagePage>
);
