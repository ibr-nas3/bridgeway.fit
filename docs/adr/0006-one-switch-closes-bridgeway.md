# One switch closes Bridgeway, and one other person can press it

If data may have leaked, the owner or one person they trust can close Bridgeway to everyone. Every sign-in and unused link ends, except the sign-in that pressed the button. Nothing is deleted and the daily clean-up stops, so there is something to investigate. Only the owner can switch it back on.

The person who covers is stored as an owner with a mark (`is_cover`), because SQLite can't widen the role check without rebuilding a table other tables depend on. Roles must therefore always be read through the account queries in `src/db/accounts.ts`, which report them as `cover`.

If the other person presses it, the owner is signed out too. They get back in with `scripts/owner-link.ts`, which needs the owner's computer. That is deliberate: a stolen sign-in can close Bridgeway but never reopen it. Warnings are simple counts, not AI, and hold no names, links or addresses.
