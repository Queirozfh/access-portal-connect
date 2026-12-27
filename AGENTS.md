<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->

- Keep month deletion reversible in the standalone financial HTML by retaining all records and tracking excluded months in state; revalidate settlement at confirmation so unpaid months cannot be excluded.
- Derive receivables summaries from the shared monthly stats helper so the summary and person cards use the same purchase and payment attribution.
- Each account's financial state is one app_state row keyed by its user id (the original owner keeps id 'main'); admin user management goes through /api/public/admin-users, which verifies the bearer and admin role before using the service client.
- Derive in-app access warnings from verified auth expiry metadata and the protected admin list, refreshing every minute and on focus; never write reminders into financial state.
- Keep portfolio balances and exchange-rate snapshots inside each account's existing state; daily reference quotes are not real-time market prices.
- Planned-purchase impact analysis runs with deterministic browser-local formulas, reconciles card bills and purchases to reduce double-counting, and never sends transaction details to generative AI or creates purchases automatically.
- Complete exports serialize only the current account's financial state, never auth credentials or other accounts; CSV neutralizes spreadsheet formulas to keep exported text safe.
- Serve the imported finance interface from public/meu-patrimonio with a Cloud bridge; do not deploy the source Node filesystem/session server because hosting is Worker-based.
- Preserve original legacy state fields and store converted edits in patrimonioApp in the same account row; analysis and admin metrics must prefer that current state so historical records remain recoverable.
- Reserve AI requests atomically in a service-only database function after caller validation; calendar months use America/Fortaleza, non-admin quotas apply even under concurrency, and permissions stay outside financial state.
- Archive changed app_state values via a database trigger with seven prior versions per account; restore under a row lock and preserve the displaced state so recovery does not depend on a browser or polling.
- Store card definitions and item card IDs in each account's current financial state; compute global commitments from unpaid dated items without adding bills a second time or projecting infinite subscriptions.

- Keep per-person WhatsApp numbers in the account settings map keyed by person name and migrate those associations on renaming; direct wa.me links require a validated Brazilian DDI/DDD number, while financial state exports retain the contacts.

- Pending payment requests never grant entitlement; ignore historical provisional metadata in server authorization and session expiry so checkout cannot elevate access before verified payment or explicit administrator approval.
- Keep role checks SECURITY INVOKER with caller-scoped RLS and deny anonymous execution so clients cannot probe other accounts while privileged internal checks still work.

- Administrative APIs require the account role plus a server-stored, session-bound second-password unlock; hashes and recovery codes never enter financial state, because UI-only gates are bypassable.
- Use financial_access_context as the authoritative subscription/grant/expiry resolver, including backup permission checks; historical grants are explicit rows, because metadata and signup dates must not confer stale paid access.
