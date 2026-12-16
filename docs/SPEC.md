# Shared inventory specification

Disposition: keep. Single shop, one administrator, explicit mappings from exact Etsy product IDs and stable variation identity to flexible physical pools. Pool quantities are never inferred from listing totals.

Sequence: authenticated admin -> read-only catalog -> proposed mapping -> explicit approval -> event-driven order ledger -> sync preview -> live sync only with environment opt-in; save queues affected listing revisions durably. Webhook receives signed paid events, looks up receipt through a fixed Etsy API path, records each transaction once, and updates all affected stock. Cancellations are review-only because fabric may already be consumed. No cron.

Post-purchase message: Etsy offers no endpoint for messaging buyers, so a delayed chat message after each order is not possible. Settings instead edits the shop's `sale_message`, which Etsy shows on the receipt page and in the confirmation email. Off by default with a saved default text asking for a phone number for the courier. Turning it on keeps the shop's own message and turning it off puts that back, replacing any edit made on Etsy meanwhile. Needs the `shops_w` scope and live writes. Considered and rejected: our own delayed email (buyer addresses need Etsy's approval, and no buyer identity is stored) and automating the Etsy website (fragile, risks the account).

Boundary: HTTP adapter -> application -> repository -> SQL driver; application -> Etsy API adapter. Normalized Prisma models for SQLite and PostgreSQL share the repository interface; changing providers requires matching migration and transaction support. Etsy callbacks use signature or OAuth state instead of administrator key because Etsy cannot send the admin secret. No unprotected dashboard or API.

Failure modes: duplicate/replayed order; bad signature; wrong shop; unknown variant; out-of-stock; API failure; stale mapping; concurrent updates; listing constraints; token expiration. All fail closed or become explicit review items. No buyer identity stored. No live writes without approval and explicit environment switch.

Release gate: tests, authenticated route check, dry-run catalog/mapping, staging Etsy credentials, verify actual payload and listing quantity constraints, then explicitly enable production integration. Cross-listing checkout remains non-atomic on Etsy; buffer may be needed.
