# People sign in with an invite, not a password

Nobody can sign themselves up. The owner invites a PT, a PT invites their own clients, and each invite is a private link that works once and leaves that device signed in. We chose this over passwords, passkeys and a hosted sign-in service because there is nothing to forget or leak, it needs no JavaScript, and it works the same in a browser, on a home screen and inside a later store app. Emailed codes were put off because the free Cloudflare plan only emails the account's own verified addresses.

The cost is that a new device needs a new invite from whoever sent the first one. Opening the link must show a button, and only pressing it uses the invite, because chat apps open links to build previews.

A hidden web address was considered and rejected: addresses end up in browser history, forwarded messages and screenshots.

Someone who is signed in can make a 15-minute link for another device of their own, because an iPhone may not share Safari's sign-in with the home screen icon.

**Known limit:** whoever makes a link can also use it. A PT could sign in as their own client, and the owner could sign in as a PT. We accept that while every client is invented. Before any real client joins, a client must prove that they control their own email address or phone.
