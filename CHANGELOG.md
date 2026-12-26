# Versions

The version is set in `package.json`, shown at the bottom of every page of the test copy, and kept with each piece of app feedback. Each one is tagged in Git, such as `v0.1.0`.

- **0.x** is for testing with invented clients. The middle number goes up for new features, the last for fixes.
- **1.0.0** is the first version real clients use.

## 0.1.2 (26 December 2026)

Safety fixes after a security check. The database needs migration 0005 before this version goes online.

- Asking for a sign-in link no longer cancels an invite from a PT or the owner, and has its own daily limit.
- A link is only made for the address on the account at that moment. Once one link is used, any other unused link for that account stops working.
- "Sign out everywhere" also stops a sign-in that is under way.
- Only pressing a button can save, delete or sign in. Forms over 64 KB are refused.
- Daily limits: 30 check-ins on each rehab plan, 20 emailed links from each PT, and 20 pieces of app feedback from each person. Anyone who reaches one is told that nothing was sent or saved.
- A client who sends a check-in just as their plan closes or their consent ends is told it wasn't sent.
- A rehab plan shows up to 10 waiting check-ins in full, marked ones first, and lists the rest.
- When a client withdraws consent again and again, their PT gets at most one email an hour. The app still shows every change.

## 0.1.1 (25 December 2026)

- The owner's pages are behind a second login, from Cloudflare. The Sign in button now goes through it smoothly.

## 0.1.0 (25 December 2026): the PT prototype

The first version for a PT to try, at test.bridgeway.fit.

- PTs write rehab plans, change exercises, reply to check-ins and see who needs them on Today.
- Clients read their plan, agree to share check-ins, send them, and see when their PT has looked.
- People sign in with a private one-time link. Bridgeway can email it, once email is set up.
- Clients can withdraw consent or delete their account. Old data is deleted automatically.
- PTs can save their plan and notes, and a client's check-ins, as two files.
- The owner and one other person can switch Bridgeway off.
- Anyone signed in can say what they think of the app.
