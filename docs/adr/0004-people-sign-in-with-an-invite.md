# People sign in with an invite, not a password

Nobody can sign themselves up. The owner invites a PT, a PT invites their own clients, and each invite is a private link that works once and leaves that device signed in. We chose this over passwords, passkeys and a hosted sign-in service because there is nothing to forget or leak, it needs no JavaScript, and it works the same in a browser, on a home screen and inside a later store app. Emailed codes were put off because they need a second step and a code to type.

The cost is that a new device needs a new invite from whoever sent the first one. Opening the link must show a button, and only pressing it uses the invite, because chat apps open links to build previews.

A hidden web address was considered and rejected: addresses end up in browser history, forwarded messages and screenshots.

Someone who is signed in can make a 15-minute link for another device of their own, because an iPhone may not share Safari's sign-in with the home screen icon.

**Who sees a link:** Bridgeway emails it, so the person who invited them never does. The address can be corrected until they first sign in, and nobody else can change it after that. People can ask for a new link themselves, and the answer never shows whether an address has an account. We use Resend because the free Cloudflare plan only emails addresses it has checked. Resend keeps emails for 30 days in the United States, so no email says anything about anyone's health.

**Two kinds of link, counted apart:** a link someone asks for on the sign-in page has its own daily allowance and replaces only other links asked for that way. Anyone who knows an address can ask, so asking must never cancel or use up what a PT or the owner sends. Once either link is used, the other stops working. A PT also has a daily limit across all their clients, because everyone's links share one email allowance. The numbers are in `LIMITS` in `src/db/service.ts`.

**Known limits:** someone could use up another person's own requests for the day, but their PT or the owner can still send them a link. A PT could still type in an address of their own. The test copy (`HAND_LINKS`) also shows links to pass on by hand, because invented clients have no email, so there a PT can sign in as their client. That setting must be off before any real client joins, and real clients start on a fresh database: someone who first signed in with a hand-passed link has no address, and nobody can add one for them.
