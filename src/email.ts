import type { Ctx } from "./context.ts";
import { getCover } from "./db/accounts.ts";
import { INVITE_DAYS, REQUESTED_LINK_MINUTES } from "./domain/accounts.ts";
import { business } from "./config.ts";

/** Links are emailed only once a Resend key is set, which waits until the domain is verified there. */
export const canEmailLinks = (c: Ctx) => Boolean(c.env.RESEND_EMAIL_TOKEN);
/** The test copy only: a link can be shown to pass on by hand, because invented clients have no email. */
export const canHandLinks = (c: Ctx) => c.env.HAND_LINKS === "on";

const from = `${business.name} <${business.email.address}>`;

/** Resend keeps every email for 30 days in the United States, so nothing about anyone's health may go in one. */
async function sendWithResend(c: Ctx, to: string, subject: string, text: string): Promise<boolean> {
  if (!c.env.RESEND_EMAIL_TOKEN) return false;
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST", signal: AbortSignal.timeout(10_000),
      headers: { Authorization: `Bearer ${c.env.RESEND_EMAIL_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [to], subject, text }),
    });
    // The status only: a reply can repeat the address.
    if (!r.ok) console.error("Resend refused an email", r.status);
    return r.ok;
  } catch {
    console.error("Resend could not be reached");
    return false;
  }
}

export const emailInvite = (c: Ctx, to: string, link: string, invitedBy: string) =>
  sendWithResend(c, to, `Your ${business.name} link`,
    `Hello,\n\n${invitedBy} has invited you to ${business.name}. Open this link on the phone or computer you want to use:\n\n${link}\n\nIt works once, within ${INVITE_DAYS} days, and it's only for you. Don't forward it.\n\nIf you weren't expecting this, you can ignore it.\n`);
export const emailNewLink = (c: Ctx, to: string, link: string, minutes: number = REQUESTED_LINK_MINUTES) =>
  sendWithResend(c, to, `Your new ${business.name} link`,
    `Hello,\n\nHere is your new ${business.name} link:\n\n${link}\n\nIt works once, within ${minutes >= 1440 ? `${minutes / 1440} days` : `${minutes} minutes`}, and it's only for you. Don't forward it.\n\nIf you didn't ask for this, you can ignore it. Nobody can get in without the link.\n`);
/** Tells a PT to look, without saying who or why. */
export const emailPtToLook = (c: Ctx, to: string, origin: string) =>
  sendWithResend(c, to, `Something needs you in ${business.name}`, `Hello,\n\nA client has changed what they share with you. Open Today to see what to do:\n\n${origin}/pt\n`);

/** To the owner, whose address Cloudflare has checked. Never throws. */
export async function emailOwner(c: Ctx, subject: string, text: string) {
  if (!c.env.EMAIL || !c.env.FEEDBACK_TO) return;
  try {
    await c.env.EMAIL.send({ to: c.env.FEEDBACK_TO, from: business.email.address, subject, text });
  } catch (error) {
    console.error("An email to the owner was not sent", error);
  }
}
/** To both people who can switch Bridgeway off. Never throws. */
export async function emailBoth(c: Ctx, subject: string, text: string) {
  const cover = await getCover(c.env.DB, new Date());
  await Promise.all([emailOwner(c, subject, text), cover?.account.email ? sendWithResend(c, cover.account.email, subject, text) : null]);
}

/** Lets the page answer before the email has gone. Without it, how long a page took would show whether an address has an account. */
export async function afterwards(c: Ctx, work: Promise<unknown>) {
  let later: ((p: Promise<unknown>) => void) | null = null;
  // Tests have no execution context, and asking for one throws.
  try { const ctx = c.executionCtx; later = (p) => ctx.waitUntil(p); } catch { /* wait for it below */ }
  if (later) later(work);
  else await work;
}
