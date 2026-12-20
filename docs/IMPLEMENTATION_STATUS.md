# HIRO STORE — Current implementation status

> Detailed release gates and the latest cross-feature status are maintained in [CURRENT_IMPLEMENTATION_STATUS.md](CURRENT_IMPLEMENTATION_STATUS.md).

**Repository:** `goodluckchila2007-beep/hiro-store`  
**Working branch:** `fix/hiro-store-production-readiness`  
**Base branch:** `feature/nexus-v3-sandbox`  
**Local Windows path:** `C:\Users\DELL\Downloads\hiro-store`

This document describes the current Nexus + Monnify codebase. Older FZR/Paystack notes in archived handover documents are historical and must not be used as current setup instructions.

## Current architecture

- Customer storefront and admin: Next.js App Router in `storefront-next/`.
- API, authentication, sessions, payment verification and supplier workflows: Express in `server.js`.
- Database: SQLite with additive schema migrations.
- Payments: Monnify sandbox only. Production payment credentials and cutover are not enabled.
- Supplier: Nexus v3. Sandbox order submission is the only permitted order-write path. The production Nexus client remains read-only.
- Catalogue: 340 mapped MLBB products across 33 categories. Supplier prices are USD; customer prices are separate NGN values.

## Fix batch in progress

### Monnify and checkout
- Monnify webhook path is explicitly exempted from browser CSRF while checkout and admin endpoints remain protected.
- Verified payments are reconciled on the server at startup and every five minutes, independently of the customer's browser return.
- Admin can manually reconcile a payment by its reference.
- Pending Monnify orders are not expired while their provider transaction remains pending; provider verification must determine the payment result.
- Checkout records a per-unit NGN supplier-cost snapshot using the configured Nexus USD/NGN rate.
- Confirmed payment invokes idempotent Nexus sandbox fulfilment when automatic fulfilment is enabled.
- Customer order history distinguishes payment state from fulfilment state.

### Nexus catalogue and player verification
- Imported products default to unavailable and unapproved.
- Activation requires positive NGN retail price, source availability and release, and four recorded Admin approvals: supplier availability, release, region and fulfilment.
- Admin approval requires an evidence note. Source availability/release changes, region-policy changes or delivery-schema changes disable the product and reset the relevant approval.
- Player checks have a per-IP rate limit, five-minute result cache and 25-second client timeout.
- Regional products require a signed, short-lived player-verification token bound to the exact product and submitted player details. The backend checks region compatibility again at checkout.
- Editing or re-verifying cart player details invalidates the previous token.

### Account marketplace
- Seller submissions collect 4–5 JPEG/PNG/WebP screenshots (1 MB each, 5 MB total), skin count, highest rank and account region.
- Listing images are stored in SQLite and remain private until listing approval.
- Seller bank payout details are encrypted at rest with AES-256-GCM. The encryption key is derived from `SESSION_SECRET`; keep that secret stable or migrate encrypted data before rotating it.
- Unpaid account reservations expire after the configured pending-order expiry window (24 hours by default).
- Disputes require a recorded, independently verified incoming bank credit.
- Cancelling a verified-payment dispute enters `refund_pending`; the listing remains reserved until an Admin records the actual outgoing refund reference.

### Admin and reporting
- Capital Management records NGN/USD investments and expenses, preserving the exchange rate used for each USD entry.
- Sales revenue and supplier cost are calculated from paid orders. Profit and capital position are withheld if paid supplier items lack an NGN cost snapshot.
- Store maintenance mode blocks checkout and account purchases.
- Maximum quantity and automatic fulfilment settings are connected to server-side behaviour.
- Admin has a payment reconciliation action and account-sale refund recording.

## Verification status

The changes above are committed to the working branch. CI must complete successfully before this batch is considered build-verified. No local database, `.env`, production site or live provider account has been modified by this remote repository work.

## Still required before production

1. Pull the branch into a clean local working copy and run the full root test suite.
2. Run the Next.js production build and browser regression on desktop and mobile.
3. Test Monnify sandbox success, cancellation, delayed webhook, missing webhook, duplicate webhook and wrong amount/currency.
4. Test Nexus sandbox order submission and supplier status webhooks using sandbox products only.
5. Restore a database backup into staging and verify all additive migrations, including bank-field encryption and listing-photo storage.
6. Verify a legacy database migration with existing seller payout details and confirm decryption works with the stable `SESSION_SECRET`.
7. Test seller listing submission, private pending photos, Admin review, approved public photos, account-sale payment verification, dispute, refund and payout workflows.
8. Check profit coverage for historical orders; do not treat missing supplier costs as zero-cost items.
9. Confirm SMTP, Nexus, Monnify, HTTPS, backups and reverse-proxy routing in staging.
10. Obtain explicit approval before production payment credentials, production Nexus ordering or deployment are enabled.

## Operational notes

- Never paste provider tokens, session secrets, bank account numbers or the contents of `.env` into chat.
- SQLite now stores account listing photos as BLOBs. Include the database and WAL state in backup/restore tests and monitor database size.
- Production Nexus catalogue/player verification is separate from the sandbox order client. Production order creation remains disabled.
- Keep all unverified Nexus catalogue products visibly unavailable.
