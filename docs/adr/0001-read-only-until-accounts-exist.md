# Public deployments are read-only until accounts exist

There are no accounts yet, so anyone with the address can open the PT and client pages, and check-ins are health information. Rather than add a shared password or a stub login, the Worker refuses every write to D1 unless `ALLOW_WRITES` is `"true"`, which only local development and tests set. Choosing a client plan still works because it only sets a cookie.

One other form is answered: an example check-in from the public client page. It is checked and shown back as what a PT would see, and nothing is stored. It takes taps only, because an anonymous visitor should have nowhere to type health details. A test counts the rows to prove that nothing is written.

Accounts now exist, but only where `ACCOUNTS` is `"on"` ([0004](0004-people-sign-in-with-an-invite.md)). The public site keeps it off and stays read-only. As a second lock, a site without accounts refuses writes at any address except this computer's own, even if `ALLOW_WRITES` is `"true"`.
