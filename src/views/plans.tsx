import { business } from "../config.ts";
import { formatPence } from "../domain/money.ts";
import { quotePlan, type Quote } from "../domain/pricing.ts";
import type { ClientPlan, Pt } from "../domain/types.ts";
import { EmailAddress, ExampleTag, Layout, Saved, type PageInfo } from "./layout.tsx";
import { ErrorSummary, Choices, Field, Submit, titled, WriteForm, type FormState } from "./forms.tsx";

const CADENCE_UNIT = { monthly: "a month", yearly: "a year", payg: "a session" } as const;
const CADENCE_NAME = { monthly: "Monthly", yearly: "Yearly", payg: "Pay as you go" } as const;
const SAVED: Record<string, string> = { created: "Plan created. Clients can see it now.", edited: "Plan saved.", archived: "Plan archived. Clients can no longer see or choose it.", restored: "Plan restored. Clients can see it again." };
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

const sessionsText = (plan: ClientPlan) =>
  plan.cadence === "payg"
    ? `${plan.minQuantity === plan.maxQuantity ? plan.minQuantity : `${plan.minQuantity} to ${plan.maxQuantity}`} × ${plan.sessionMinutes}-minute ${plan.maxQuantity === 1 ? "session" : "sessions"}`
    : `${plan.sessionsPerUnit} × ${plan.sessionMinutes}-minute ${plan.sessionsPerUnit === 1 ? "session" : "sessions"} ${CADENCE_UNIT[plan.cadence]}`;
const renewalText = (quote: Quote) =>
  quote.renewal ? `Renews every ${quote.renewal.cadence === "monthly" ? "month" : "year"} at ${formatPence(quote.renewal.amountPence)}` : "Does not renew";
const perSessionText = (quote: Quote) => `${quote.perSession.isExact ? "" : "about "}${formatPence(quote.perSession.pence)}`;

/** Price, joining fee and first payment always travel together. */
function PriceBlock({ plan, quote }: { plan: ClientPlan; quote: Quote }) {
  return (
    <dl class="price-block">
      <div class="lead"><dt>Price</dt><dd><strong>{formatPence(plan.pricePence)}</strong> {CADENCE_UNIT[plan.cadence]}</dd></div>
      {plan.joiningFeePence > 0 && <div><dt>One-off joining fee</dt><dd>{formatPence(plan.joiningFeePence)}</dd></div>}
      <div><dt>First payment{plan.cadence === "payg" && ` for ${plural(quote.totalSessions, "session")}`}</dt><dd>{formatPence(quote.firstPaymentPence)}</dd></div>
    </dl>
  );
}
function Details({ plan, quote }: { plan: ClientPlan; quote: Quote }) {
  return (
    <dl class="details">
      <div><dt>Sessions</dt><dd>{sessionsText(plan)}</dd></div>
      <div><dt>Per session</dt><dd>{perSessionText(quote)}{plan.joiningFeePence > 0 && ", before the joining fee"}</dd></div>
      <div><dt>Renewal</dt><dd>{renewalText(quote)}</dd></div>
      {quote.saving && <div><dt>Saving</dt><dd>{formatPence(quote.saving.pence)} a {quote.saving.period} compared with the same sessions on {quote.saving.comparedWith}{quote.saving.isBeforeFee && ", before the joining fee"}</dd></div>}
    </dl>
  );
}

function PlanCompare({ plans }: { plans: ClientPlan[] }) {
  return (
    <ul class="plan-cards" role="list">
      {plans.map((plan) => {
        const result = quotePlan(plan, plan.minQuantity, plans);
        if (!result.ok) return null;
        const { quote } = result;
        return (
          <li class="card">
            <h3>{plan.name}</h3>
            <p class="price"><strong>{formatPence(plan.pricePence)}</strong> {CADENCE_UNIT[plan.cadence]}</p>
            <p class="quiet">{plan.suits}</p>
            <ul class="ticks" role="list">
              <li>{sessionsText(plan)}</li>
              {plan.cadence !== "payg" && <li>{perSessionText(quote)} a session{plan.joiningFeePence > 0 && ", before the joining fee"}</li>}
              {quote.saving && <li>Saves {formatPence(quote.saving.pence)} a {quote.saving.period} on the same sessions with {quote.saving.comparedWith}{quote.saving.isBeforeFee && ", before the joining fee"}</li>}
              <li>{renewalText(quote)}</li>
            </ul>
            <p class="first"><b>First payment {formatPence(quote.firstPaymentPence)}</b>{plan.joiningFeePence > 0 && `, including a one-off ${formatPence(plan.joiningFeePence)} joining fee`}</p>
            <a class="button secondary" href={`/plans/${plan.ptSlug}/${plan.slug}`}>View plan<span class="vh">: {plan.name}</span></a>
          </li>
        );
      })}
    </ul>
  );
}

export function PlansPage({ page, groups }: { page: PageInfo; groups: { pt: Pt; plans: ClientPlan[] }[] }) {
  return (
    <Layout page={page} title="Client plans" description="Compare client plans, with sessions, price per session, joining fee and renewal shown for each.">
      <h1>Client plans</h1>
      <p class="intro">What a personal trainer (PT) charges for sessions. Each PT sets their own plans and prices.</p>
      {groups.length === 0 && <p>No plans are available yet. <a href="/contact">Contact us</a> for help.</p>}
      {groups.map(({ pt, plans }) => (
        <section aria-labelledby={`pt-${pt.slug}`}>
          <h2 id={`pt-${pt.slug}`}>{pt.displayName} {pt.isExample && <ExampleTag />}</h2>
          <PlanCompare plans={plans} />
        </section>
      ))}
    </Layout>
  );
}

export function PlanPage({ page, plan, quote, asked }: { page: PageInfo; plan: ClientPlan; quote: Quote; /** A quantity the plan does not allow, as it was typed. */ asked: string | null }) {
  const action = `/plans/${plan.ptSlug}/${plan.slug}`;
  const variable = plan.maxQuantity > plan.minQuantity;
  const error = asked === null ? null : variable ? `Choose from ${plan.minQuantity} to ${plan.maxQuantity} sessions.` : "This plan has changed and no longer comes in that amount. Here is how it works now.";
  return (
    <Layout page={page} title={plan.name} description={`${plan.name}: ${sessionsText(plan)}. See the price, first payment and renewal.`}>
      <p class="crumb"><a href="/plans">All client plans</a></p>
      <h1>{plan.name}</h1>
      <p class="intro">{plan.suits} {plan.isExample && <ExampleTag />}</p>
      {error && !variable && <p class="notice" role="alert">{error}</p>}
      <div class="split">
        <div class="card plain"><Details plan={plan} quote={quote} /></div>
        <div class="panel">
          <PriceBlock plan={plan} quote={quote} />
          {variable && (
            <form method="get" action={action} class="quantity">
              <div class="field short">
                <label for="quantity">Number of sessions</label>
                <p class="hint" id="quantity-hint">From {plan.minQuantity} to {plan.maxQuantity}</p>
                {error && <p class="error" id="quantity-error" role="alert">{error}</p>}
                <input id="quantity" name="quantity" type="number" min={plan.minQuantity} max={plan.maxQuantity} value={asked ?? quote.quantity} aria-describedby={`quantity-hint${error ? " quantity-error" : ""}`} aria-invalid={error ? "true" : undefined} />
              </div>
              <div class="actions"><button class="secondary">Update total</button>
              <button formmethod="post" formaction="/your-plan" name="plan" value={`${plan.ptSlug}/${plan.slug}`}>See what I'd pay</button></div>
            </form>
          )}
          {!variable && (
            <form method="post" action="/your-plan">
              <input type="hidden" name="quantity" value={plan.minQuantity} />
              <button name="plan" value={`${plan.ptSlug}/${plan.slug}`}>See what I'd pay</button>
            </form>
          )}
        </div>
      </div>
    </Layout>
  );
}

export function YourPlanPage({ page, chosen, problem }: { page: PageInfo; chosen: { plan: ClientPlan; quote: Quote } | null; problem: string | null }) {
  return (
    <Layout page={page} title="Your chosen plan" description="The client plan you have chosen, with what is due first and what renews." isPrivate={false} narrow>
      <h1>Your chosen plan</h1>
      {chosen && <p class="intro">Nothing has been bought or booked. We've only remembered your choice on this device.</p>}
      {problem && <p class="notice" role="status">{problem}</p>}
      {!chosen && <><p class="intro">You haven't chosen a plan yet.</p><p><a class="button" href="/plans">Compare client plans</a></p></>}
      {chosen && (
        <>
          <section class="card" aria-labelledby="chosen">
          <h2 id="chosen">{chosen.plan.name} {chosen.plan.isExample && <ExampleTag />}</h2>
          <p>{sessionsText({ ...chosen.plan, minQuantity: chosen.quote.quantity, maxQuantity: chosen.quote.quantity })}</p>
          <table class="bill">
            <caption>What you would pay</caption>
            <thead><tr><th scope="col">Item</th><th scope="col">Amount</th></tr></thead>
            <tbody>
              {chosen.quote.lineItems.map((item) => <tr><th scope="row">{item.label}{item.quantity > 1 && ` (${item.quantity} × ${formatPence(item.unitPence)})`}</th><td>{formatPence(item.totalPence)}</td></tr>)}
            </tbody>
            <tfoot><tr><th scope="row">First payment</th><td>{formatPence(chosen.quote.firstPaymentPence)}</td></tr></tfoot>
          </table>
          <p class="quiet">{renewalText(chosen.quote)}.</p>
          <div class="actions">
            <a class="button secondary" href="/plans">Change plan</a>
            {chosen.plan.maxQuantity > chosen.plan.minQuantity && <a class="button secondary" href={`/plans/${chosen.plan.ptSlug}/${chosen.plan.slug}?quantity=${chosen.quote.quantity}`}>Change number of sessions</a>}
            <form method="post" action="/your-plan/clear"><button class="link">Remove plan</button></form>
          </div>
          </section>
          <section class="card plain opening" aria-labelledby="opening">
            <h2 id="opening">Sign-up is not open yet</h2>
            {page.hasAccounts ? <p>Nothing can be bought during the test.</p> : <><p>You can't buy a plan here yet. You can see what being on one is like.</p>
            <a class="button" href="/client/example-a">Try an example plan</a></>}
            {!business.email.isPlaceholder && <><p>Questions about this one can go to:</p><EmailAddress /></>}
          </section>
        </>
      )}
    </Layout>
  );
}

export function PlanBuilderPage({ page, plans, saved }: { page: PageInfo; plans: ClientPlan[]; saved: string | undefined }) {
  const active = plans.filter((p) => !p.archivedAt);
  const archived = plans.filter((p) => p.archivedAt);
  const Row = ({ plan }: { plan: ClientPlan }) => {
    const result = quotePlan(plan, plan.minQuantity, active);
    return (
      <li>
        <div>
          <h3>{plan.name} {plan.isExample && <ExampleTag />}</h3>
          <p>{CADENCE_NAME[plan.cadence]}. {sessionsText(plan)}.</p>
          {result.ok && <PriceBlock plan={plan} quote={result.quote} />}
        </div>
        <div class="actions">
          {!plan.archivedAt && <a class="button secondary" href={`/pt/plans/${plan.id}/edit`}>Edit<span class="vh"> {plan.name}</span></a>}
          <WriteForm action={`/pt/plans/${plan.id}/${plan.archivedAt ? "restore" : "archive"}`} canWrite={page.canWrite}>
            <Submit class="link">{plan.archivedAt ? "Restore" : "Archive"}<span class="vh"> {plan.name}</span></Submit>
          </WriteForm>
        </div>
      </li>
    );
  };
  return (
    <Layout page={page} title="Client plans" description="Create, edit and archive the plans you offer clients." isPrivate area="pt">
      <div class="title-row"><h1>Client plans</h1><a class="button" href="/pt/plans/new">Create a client plan</a></div>
      <Saved message={saved && SAVED[saved]} />
      <p class="intro">You set your own prices. Bridgeway takes no percentage of them.</p>
      <h2>Active</h2>
      {active.length ? <ul class="rows" role="list">{active.map((plan) => <Row plan={plan} />)}</ul> : <p>No active plans. Clients see a plan as soon as you create it.</p>}
      {archived.length > 0 && <><h2>Archived</h2><p>Clients cannot see or choose these.</p><ul class="rows" role="list">{archived.map((plan) => <Row plan={plan} />)}</ul></>}
    </Layout>
  );
}

export function PlanFormPage({ page, state, planId }: { page: PageInfo; state: FormState; planId: string | null }) {
  const title = planId ? "Edit a client plan" : "Create a client plan";
  return (
    <Layout page={page} title={titled(state, title)} description="Set the sessions, price and joining fee for a client plan." isPrivate area="pt" narrow>
      <p class="crumb"><a href="/pt/plans">Client plans</a></p>
      <h1>{title}</h1>
      <ErrorSummary errors={state.errors} />
      <WriteForm action={planId ? `/pt/plans/${planId}/edit` : "/pt/plans/new"} canWrite={page.canWrite}>
        <Field state={state} name="name" label="Plan name" maxlength={60} />
        <Field state={state} name="suits" label="Who it suits" hint="Clients see this when comparing plans." maxlength={200} multiline />
        <Choices state={state} name="cadence" legend="How it is billed" options={[["monthly", "Monthly"], ["yearly", "Yearly"], ["payg", "Pay as you go"]]} even />
        <div class="field-row">
          <div class="recurring-only"><Field state={state} name="sessions" label="Sessions in each period" hint="For each month or year billed." type="number" min={1} max={400} width="short" /></div>
          <Field state={state} name="minutes" label="Session length in minutes" type="number" min={10} max={240} width="short" />
        </div>
        <div class="field-row">
          <Field state={state} name="price" label="Price in pounds" hint="For one month, one year or, for pay as you go, one session." width="short" />
          <Field state={state} name="joiningFee" label="One-off joining fee in pounds" hint="Leave blank for none." required={false} width="short" />
        </div>
        <div class="payg-only">
          <p>Sessions a client can buy at once</p>
          <div class="field-row">
            <Field state={state} name="minQuantity" label="Fewest" type="number" min={1} max={100} width="short" />
            <Field state={state} name="maxQuantity" label="Most" type="number" min={1} max={100} width="short" />
          </div>
        </div>
        <Submit>{planId ? "Save changes" : "Create plan"}</Submit>
      </WriteForm>
    </Layout>
  );
}
