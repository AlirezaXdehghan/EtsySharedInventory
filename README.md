# Etsy Shared Inventory

Manage stock for made-to-order Etsy clothing from one physical inventory. The same color can supply multiple listings, sizes and designs. Map each Etsy product variant to a counted pool and choose consumption units explicitly.

## Status

Local implementation only. No real stock, credentials, shop data or Etsy writes are included. Production deployment requires a verified Etsy application and API credentials. The recommended host is Vercel with managed PostgreSQL (Prisma Postgres, Neon, or compatible PostgreSQL); use Vercel Pro or another commercial-use-eligible host for a business shop. Prisma ORM 6.19 provides the same normalized relational models and client interface for local SQLite and hosted PostgreSQL. No cron. Node.js 22.13+ is required.

## Local setup

1. Copy `.env.example` to `.env`. Generate strong independent secrets with `openssl rand -hex 32`.
2. Set `APP_ORIGIN=http://localhost:3000`, `DB_DRIVER=sqlite`, `DATABASE_URL=file:./inventory.db`, `APP_PRESHARED_KEY` and `ETSY_TOKEN_ENCRYPTION_KEY`. Configure Etsy credentials only when ready.
3. Run `npm ci`, `npm run db:generate`, and `npm run db:deploy:sqlite` (SQLite file is relative to the Prisma SQLite schema). Run `npm test` then `npm start`.
4. Open http://localhost:3000. Use username `admin` and the pre-shared key as password. API requests may use `Authorization: Bearer <same key>`. Browser credentials are never embedded in the page or application storage.

## Production setup

- Provision managed PostgreSQL. Set `DB_DRIVER=postgres` and `DATABASE_URL` to the provider’s serverless-friendly pooled PostgreSQL connection URL. Apply checked-in migrations before deployment with `DATABASE_URL=<direct migration URL> npm run db:deploy:postgres` from a secure environment. The application creates only the singleton metadata row at first access; it never runs schema migrations in a request.
- Import this GitHub project into Vercel. Choose Node 22 or higher and set environment variables in Vercel, not the repository. Configure the custom domain `inventory.dehghan.it` and verify DNS and HTTPS.
- Register the Etsy OAuth callback `https://inventory.dehghan.it/api/oauth/callback`. Set the approved application's keystring and shared secret, shop ID and token encryption key. Use the dashboard's Authorize Etsy link. OAuth uses PKCE and a one-use server-stored state.
- Subscribe to `order.paid` and `order.canceled` at `https://inventory.dehghan.it/api/webhooks/etsy`. If Etsy supplies a separate signing secret per subscription, set `ETSY_PAID_WEBHOOK_SECRET` and `ETSY_CANCELED_WEBHOOK_SECRET`; otherwise set `ETSY_WEBHOOK_SECRET`. Etsy signs its callbacks and cannot send the administrator pre-shared key. All application/admin routes use the key; the OAuth callback uses state verification and webhooks use HMAC/timestamp validation.
- Keep `ETSY_LIVE_WRITES=false` while verifying the shop and previewing mapping. Do not deploy to a shared development database.

## Mapping approval

Read the catalog via the dashboard. Use actual Etsy IDs and manually counted physical stock. Each mapping consumes an integer number of units when an order is paid. The API accepts:

```json
{
  "pools": [{"key": "illustrative-color", "label": "Illustrative pool", "quantity": 0}],
  "mappings": [{"listingId": "123", "productId": "456", "pool": "illustrative-color", "units": 1}],
  "confirm": true
}
```

The example is fictitious and must not be imported. Approval validates IDs against the current active and sold-out Etsy catalog. A zero count is valid. Existing groups can be edited with a fresh revision and explicit removal confirmation. The consumption ledger is retained.

## Synchronization

- A signed paid-order event fetches the receipt using the configured shop and receipt IDs, not the supplied URL directly, and deducts physical stock once per receipt. A transaction with missing mappings or insufficient stock creates a review item without partial deduction. Re-delivery can retry after resolving the issue.
- Cancellations create review items; stock is never automatically returned because custom garments may have already been cut or made.
- Preview constructs complete listing inventory updates preserving SKU, prices, readiness and variation property constraints. It preserves unmapped products and rejects incompatible per-variation quantity settings. It does not change Etsy.
- Only after reviewing preview, staging integration, and accepting oversell risk should the operator set `ETSY_LIVE_WRITES=true`. The dashboard has a further confirmation for full manual reconciliation. Paid webhooks then reconcile mapped listings automatically; failed sync creates a review item and returns an error for Etsy retry.
- Each pool is authoritative locally. Etsy quantities are replicas, not separate stock. Etsy checkouts across different listings are not atomic; two customers can buy the last unit concurrently. A practical buffer or manual reconciliation may be needed.
- There is no periodic retry or Cron job. Recover failed processing by Etsy redelivery or manual dashboard sync and review. API update failures can leave some listings synchronized and others not; do not assume a multi-listing Etsy update is atomic.
- Stock adjustments queue affected listings and automatically attempt synchronization when live writes are enabled. Review items have no automatic clearing workflow except successful order redelivery or auto-sync success.

## Verification and release gate

Run `npm run check`. Tests cover authentication, cross-origin mutation rejection, signature/tamper/replay, duplicate event allocation, insufficient stock and inventory field preservation. Provider integration, hosted PostgreSQL, Vercel route behavior and Etsy actual inventory round-trip require a staging deployment and are not validated locally. Do not activate live writes before the tests in [the specification](docs/SPEC.md) and a staging smoke test pass.

## References

- https://developers.etsy.com/documentation/essentials/webhooks/
- https://developers.etsy.com/documentation/tutorials/listings/
- https://developers.etsy.com/documentation/reference/
- https://www.prisma.io/docs/orm/v6/overview/databases/cloudflare-d1
- https://www.prisma.io/docs/orm/v6/prisma-client/deployment/serverless/deploy-to-vercel

## Using it

- **Stock:** one card per garment, colors down and sizes across. Tap a count to change it, set its low-stock warning and see its history. "Receive delivery" adds a whole shipment at once; "Record sale" takes off what you sold outside Etsy.
- **Listings:** load from Etsy, select the listings printed on the same blank, and the color × size groups are built from their variations. Single variations can be reassigned. After loading, variations that match an existing pile exactly are filled in for review.
- **Activity:** orders that need you, the sync queue with a preview of what would change, and stock history.
- A group is not an Etsy SKU and does not modify SKUs. Edits carry a revision; an outdated screen must refresh before saving.

## Synchronization details

- Save a count or an approved mapping to persist the change and queue all affected listings in one compare-and-swap operation. If live writes are enabled, the request starts synchronization immediately. Pending or failed listings remain visible; retry pending work without replaying successful jobs. Reconcile all is an explicit full refresh. No background cron.
- The sync lease prevents a second server instance from writing concurrently during normal function execution. Jobs carry a revision, and a newer stock change supersedes an older job. Provider timeouts or server termination leave pending work. Etsy updates across listings cannot be atomic; a short inconsistency window and manual retry remain possible. A provider request that times out may still have been processed.
- Preserve each member's exact SKU, variation signature and historical Etsy product IDs. Product-ID changes with unchanged variation identity and SKU are recognized. SKU/property changes require a fresh review; disabled offerings and unmapped products retain their actual values. An Etsy quantity-dependency conflict or missing member blocks the affected listing, not all other jobs.
- After an update, compare the returned inventory (or fetch inventory if the update response does not contain products) to the intended complete write, including SKU, enabled state, amount, quantity, readiness and variation signature. Unexpected differences keep the job pending. Real Etsy response shape and eventual consistency require staging verification.
- Sold-out listings are included for review; listing renewal/reactivation is intentionally not automated because it may have fees and distinct state behavior. Confirm this workflow during staging.
- Persistence uses normalized Prisma tables for groups, members, aliases, paid receipts, order demands, webhook events, review issues, and synchronization jobs. No catalog snapshot or state JSON blob is persisted; the full catalog is retrieved on demand. Do not delete ledger history casually because it prevents order double allocation.

## Database architecture

Prisma schema and migrations are tracked separately for SQLite development and PostgreSQL production under `prisma/sqlite` and `prisma/postgres`. The models are equivalent; the selected provider requires its own generated Prisma client and migrations. Application/domain modules use a shared repository interface, not raw SQL. Extending to another database provider requires validating equivalent Prisma transaction and migration semantics; it is not a connection-string-only change.

The repository hydrates a consistent domain snapshot, then persists only changed normalized rows in a serializable transaction guarded by a metadata version. Atomic receipt allocation, group edits and outbox changes share that transaction. Historical order demand stores the original group key even if an administrator later removes the group, preserving the immutable allocation ledger. No previous live JSON state was imported; an existing legacy database would need a one-time validated migration/export before switching.

Cloudflare D1 is intentionally not selected for this Prisma architecture because the Prisma v6 D1 adapter does not support ACID transactions. A stock debit and durable outbox update cannot safely be separate operations. See the official [D1 transaction limitation](https://www.prisma.io/docs/orm/v6/overview/databases/cloudflare-d1#transactions-not-supported).

The tests create a fresh migrated SQLite database per fixture and exercise real Prisma operations. The PostgreSQL schema and migration are generated and validated locally; executing them against a real hosted PostgreSQL database remains a release requirement. The current repository loads the complete ledger snapshot per transaction, acceptable for a modest single-shop workload; measure latency and optimize targeted queries for large order histories.
