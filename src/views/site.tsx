import type { Child } from "hono/jsx";
import { business, platformBilling, team } from "../config.ts";
import { compareTiers } from "../domain/billing.ts";
import { formatPence } from "../domain/money.ts";
import type { ClientPlan } from "../domain/types.ts";
import type { RehabDetail } from "../db/rehab.ts";
import { ExampleTag, Hours, Layout, Phone, Placeholder, type PageInfo } from "./layout.tsx";
import { PlanCompare } from "./plans.tsx";
import { WeekLog } from "./rehab.tsx";

const { overageBlock, tiers, annualMonthsCharged, activeWindowDays, graceDays, onboardingFeePence } = platformBilling;

const organisation = (origin: string) => ({
  "@context": "https://schema.org", "@type": "Organization", name: business.name, description: business.description, url: origin,
  contactPoint: {
    "@type": "ContactPoint", contactType: "customer support", email: business.email,
    hoursAvailable: business.hours.filter((h) => h.opens).map((h) => ({ "@type": "OpeningHoursSpecification", dayOfWeek: h.days, opens: h.opens, closes: h.closes })),
  },
});

export function HomePage({ page, plans, example }: { page: PageInfo; plans: ClientPlan[]; example: RehabDetail | null }) {
  const weeks = example ? [...new Set(example.annotations.map((a) => a.week))].slice(0, 2) : [];
  return (
    <Layout page={page} title={business.name} description="Rehab plans from personal trainers, with weekly annotations and simple check-ins." structuredData={organisation(page.origin)}>
      <div class="hero">
        <div>
          <h1>Rehab plans, adjusted week by week</h1>
          <p class="intro">Your PT sets the plan. You log how it goes. They change it when something changes.</p>
          <div class="actions"><a class="button" href="/plans">Compare client plans</a><a class="button secondary" href="/for-pts">I'm a PT</a></div>
        </div>
        {example && (
          <section class="hero-log" aria-labelledby="hero-log">
            <h2 id="hero-log">{example.plan.title} <ExampleTag /></h2>
            <WeekLog detail={example} weeks={weeks} />
          </section>
        )}
      </div>
      <section aria-labelledby="how"><h2 id="how">How it works</h2>
        <ol class="steps">
          <li><h3>Choose a client plan</h3><p>Compare sessions, the price per session and the first payment.</p></li>
          <li><h3>Follow your rehab plan</h3><p>Your PT sets exercises, a goal and a pain cap.</p></li>
          <li><h3>Check in</h3><p>Answer five short questions, tap a quick pulse, tag symptoms or flag a flare-up.</p></li>
          <li><h3>See what changes</h3><p>Your PT annotates the week with a new tempo, an exercise swap or a lighter schedule.</p></li>
        </ol>
      </section>
      <section aria-labelledby="for-pts"><h2 id="for-pts">For PTs</h2>
        <div class="two">
          <div><h3>Annotate the plan</h3><p>Write notes against a week or a single exercise. Check-ins sit beside them, and anything above your pain cap is marked for review.</p><p><a href="/pt/rehab">See the rehab workspace</a></p></div>
          <div><h3>Set your own prices</h3><p>Create monthly, yearly or pay-as-you-go plans. Bridgeway charges a flat fee and takes no percentage.</p><p><a href="/for-pts">See platform pricing</a></p></div>
        </div>
      </section>
      {plans.length > 0 && (
        <section aria-labelledby="sample"><h2 id="sample">Sample client plans <ExampleTag /></h2>
          <PlanCompare plans={plans} />
          <p><a class="button" href="/plans">Compare client plans</a></p>
        </section>
      )}
    </Layout>
  );
}

export interface Estimate { seats: number; activePlans: number; cadence: "monthly" | "annual"; error: string | null }
export function ForPtsPage({ page, estimate }: { page: PageInfo; estimate: Estimate }) {
  const options = compareTiers(estimate.seats, estimate.activePlans, estimate.cadence);
  const per = estimate.cadence === "annual" ? "a year" : "a month";
  return (
    <Layout page={page} title="For PTs" description="Flat platform pricing for rehab PTs, based on seats and active rehab plans.">
      <h1>Platform pricing for PTs</h1>
      <p class="intro">A flat fee based on PT seats and active rehab plans. No percentage of what you charge clients.</p>
      {platformBilling.arePlaceholders && <p><Placeholder>All prices on this page are examples and may change before launch.</Placeholder></p>}
      <table class="stack tiers">
        <caption>Tiers</caption>
        <thead><tr><th scope="col">Tier</th><th scope="col">Monthly</th><th scope="col">Annual</th><th scope="col">PT seats</th><th scope="col">Active rehab plans</th></tr></thead>
        <tbody>{tiers.map((t) => (
          <tr><th scope="row">{t.name}<small>{t.suits}</small></th>
            <td data-label="Monthly">{formatPence(t.monthlyPence)}</td>
            <td data-label="Annual">{formatPence(t.monthlyPence * annualMonthsCharged)}</td>
            <td data-label="PT seats">{t.includedSeats === 1 ? "1" : `Up to ${t.includedSeats}`}{t.extraSeatMonthlyPence !== null && `, then ${formatPence(t.extraSeatMonthlyPence)} a month each`}</td>
            <td data-label="Active rehab plans">Up to {t.activePlanCap}</td></tr>
        ))}</tbody>
      </table>
      <ul>
        <li>Optional extra block of {overageBlock.plans} active rehab plans: {formatPence(overageBlock.monthlyPence)} a month. Never added automatically.</li>
        <li>Annual billing charges {annualMonthsCharged} months for 12.</li>
        <li>One-off onboarding and data migration: {formatPence(onboardingFeePence)}.</li>
      </ul>

      <section aria-labelledby="estimate"><h2 id="estimate">Estimate your cost</h2>
        <form method="get" action="/for-pts#estimate" class="estimate">
          <div class="field short"><label for="seats">PT seats</label><input id="seats" name="seats" type="number" min={1} max={100} value={estimate.seats} /></div>
          <div class="field short"><label for="plans">Active rehab plans</label><input id="plans" name="plans" type="number" min={0} max={1000} value={estimate.activePlans} /></div>
          <div class="field short"><label for="billing">Billing</label><select id="billing" name="billing"><option value="monthly" selected={estimate.cadence === "monthly"}>Monthly</option><option value="annual" selected={estimate.cadence === "annual"}>Annual</option></select></div>
          <button class="secondary">Update estimate</button>
        </form>
        {estimate.error && <p class="error" role="alert">{estimate.error}</p>}
        <table class="stack">
          <caption>Tiers that fit, lowest cost first</caption>
          <thead><tr><th scope="col">Tier</th><th scope="col">Made up of</th><th scope="col">Total {per}</th><th scope="col">First payment</th></tr></thead>
          <tbody>{options.map(({ tier, bill }) => (
            <tr><th scope="row">{tier.name}</th>
              <td data-label="Made up of">{bill.lineItems.map((l) => <span class="line">{l.quantity > 1 && `${l.quantity} × `}{l.label}: {formatPence(l.totalPence)}</span>)}</td>
              <td data-label={`Total ${per}`}><strong>{formatPence(bill.recurringPence)}</strong></td>
              <td data-label="First payment">{formatPence(bill.firstPaymentPence)}</td></tr>
          ))}</tbody>
        </table>
      </section>

      <section aria-labelledby="counts"><h2 id="counts">What counts as active</h2>
        <p>A rehab plan is active when it is not archived and had a weekly annotation or client check-in logged in the last {activeWindowDays} days. Archived plans stay readable and never count.</p>
        <h3>If you go over your cap</h3>
        <p>Nothing changes for {graceDays} days. After that you can keep working on plans that are already active, and clients can still check in. Starting or resuming other plans waits until you archive one, add a block or change tier.</p>
      </section>
      <p>Platform sign-up is not open yet. <a href="/contact">Contact us</a> with questions.</p>
    </Layout>
  );
}

export const AboutPage = ({ page }: { page: PageInfo }) => (
  <Layout page={page} title="About" description="What Bridgeway does for rehab clients and personal trainers.">
    <h1>About {business.name}</h1>
    <p class="intro">{business.name} is a platform for rehab personal trainers and their clients.</p>
    <h2>For clients</h2>
    <p>You get one place for your exercises, your PT's notes and your check-ins. It suits people returning from injury, people with busy weeks and people new to exercise.</p>
    <h2>For PTs</h2>
    <p>You set your own client plans and prices, and pay a flat fee by seat and active rehab plans. <a href="/for-pts">See platform pricing</a>.</p>
    <h2>Trainers and clinicians</h2>
    <ul class="team">{team.map((p) => (
      <li><div class="photo" role="img" aria-label="Photo placeholder">Photo to be added</div><p><Placeholder>{p.name}</Placeholder></p><p>{p.role}</p><p>{p.qualifications}</p></li>
    ))}</ul>
  </Layout>
);

export function FaqPage({ page }: { page: PageInfo }) {
  const items: [string, Child][] = [
    ["Who sets the price of a client plan?", "The PT. Each PT sets their own prices, session lengths and joining fee."],
    ["What do I pay first?", "The plan price plus any one-off joining fee. Both are shown together on every plan, with the total."],
    ["Can I choose more than one plan?", "No, one at a time. You can change your choice whenever you like."],
    ["Can I sign up online?", <>Not yet. Online sign-up is opening soon. <a href="/contact">Contact us</a> in the meantime.</>],
    ["What if I have a flare-up?", "Use the flare-up flag if your PT has switched it on. Check-ins are not monitored around the clock. Call 999 in an emergency, or use NHS 111 for urgent medical help."],
    ["Can I join if I am new to exercise?", "Yes. Your PT sets the starting point and adjusts it from your check-ins."],
    ["How does Bridgeway charge PTs?", <>A flat fee by PT seat and active rehab plans, with no percentage of client prices. <a href="/for-pts">See platform pricing</a>.</>],
    ["What happens if a PT goes over their cap?", `Nothing is restricted for ${graceDays} days. After that, plans already active keep working, but starting others waits until there is room.`],
  ];
  return (
    <Layout page={page} title="FAQ" description="Answers about client plans, check-ins and platform pricing for PTs.">
      <h1>Questions and answers</h1>
      <div class="faq">{items.map(([q, a]) => <section><h2>{q}</h2><p>{a}</p></section>)}</div>
    </Layout>
  );
}

export const ContactPage = ({ page }: { page: PageInfo }) => (
  <Layout page={page} title="Contact" description="Email, phone and contact hours for Bridgeway." structuredData={organisation(page.origin)}>
    <h1>Contact</h1>
    <div class="two">
      <div>
        <h2>Email</h2><p><a href={`mailto:${business.email}`}>{business.email}</a></p>
        <h2>Phone</h2><Phone />
        <h2>Address</h2><p><Placeholder>{business.address}</Placeholder></p>
      </div>
      <div><h2>Hours</h2><Hours /></div>
    </div>
    <h2>PTs asking about billing</h2>
    <p>Bridgeway charges PTs a flat fee by seat and active rehab plans, and takes no percentage of client prices. <a href="/for-pts">See platform pricing</a>.</p>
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
      ["Rehab plans and check-ins", "These are health information. This preview holds example data only and does not accept entries on its public address."],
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
export const LEGAL_PATHS = Object.keys(LEGAL);
export function LegalPage({ page, path }: { page: PageInfo; path: string }) {
  const doc = LEGAL[path]!;
  return (
    <Layout page={page} title={doc.title} description={doc.description}>
      <h1>{doc.title}</h1>
      <p class="notice"><strong>Draft: needs legal review</strong></p>
      {doc.sections.map(([heading, body]) => <section><h2>{heading}</h2><p>{body}</p></section>)}
    </Layout>
  );
}

export const MessagePage = ({ page, title, children }: { page: PageInfo; title: string; children?: Child }) => (
  <Layout page={page} title={title} description={title} isPrivate={false}><h1>{title}</h1>{children}</Layout>
);
export const NotFoundPage = ({ page }: { page: PageInfo }) => (
  <MessagePage page={page} title="Page not found">
    <p>The address may be mistyped, or a PT may have archived the plan.</p>
    <ul><li><a href="/plans">Compare client plans</a></li><li><a href="/your-plan">See your plan</a></li><li><a href="/for-pts">Platform pricing for PTs</a></li><li><a href="/contact">Contact us</a></li></ul>
  </MessagePage>
);
