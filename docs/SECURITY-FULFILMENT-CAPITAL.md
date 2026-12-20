# Security, fulfilment and capital-management changes

This change set is intentionally not a production activation. It adds guarded code paths and admin controls; live payment, supplier-order and payout credentials still require owner-controlled configuration and verification.

## Automatic Nexus fulfilment

- A verified Monnify payment invokes the Nexus fulfilment processor only after the order is recorded as paid and a matching Monnify transaction is stored as `PAID`.
- Each order item receives a deterministic supplier external ID. The intent is persisted before the network request.
- If the supplier outcome is uncertain, the attempt is marked `unknown` and is not blindly resubmitted. Reconcile that external ID with the supplier before any retry.
- The worker is pinned to `nexus-sandbox.amadeustech.dev`. It requires both `NEXUS_AUTO_FULFILLMENT_ALLOW_SANDBOX=true` and the admin setting `auto_fulfillment_enabled=1`. Both are off by default. This flag does not enable production order creation.

## Player-region compatibility

- Checkout requires a two-letter account country code for each Nexus item.
- The server evaluates the submitted account country against supplier country/region policy stored on the product.
- Missing, unrecognised or contradictory policy blocks checkout. Admin confirmation alone is not a substitute for supplier policy evidence.

## Game-account expiry and refunds

- Unpaid `awaiting_transfer` reservations expire after the configured account-sale reservation window (default 24 hours; admin range 1–168 hours).
- Transactions with submitted transfer evidence, verified funds, disputes or completed handover are not automatically expired.
- A buyer can request a refund only after HIRO STORE has independently verified incoming bank credit.
- Admin can mark a refund complete only after recording the actual outgoing bank refund reference and verification note. No automatic refund transfer is initiated.

## Seller bank-detail encryption

- Seller bank name, account name and account number use AES-256-GCM with a 32-byte key.
- Configure `SELLER_BANK_ENCRYPTION_KEY` as base64 or 64-character hex generated from 32 cryptographically random bytes.
- Back up this key securely and keep it stable. Losing it makes encrypted bank details unrecoverable.
- On startup, legacy plaintext seller bank fields are migrated in place when the key is configured. Without the key, the application hides legacy plaintext values and pauses new seller submissions and account purchases; configure the key before reopening those flows.

## Capital Management

- Admins can record NGN inflows and outflows, review a manual ledger, and reverse entries with an audit reason. Entries are never silently deleted.
- Verified Monnify receipts, verified account-sale receipts, seller payouts and account-sale refunds are displayed separately as read-only system activity. They are not automatically added to the manual ledger, preventing double counting.
- The ledger is an operational cash-movement register, not a substitute for bank reconciliation or formal accounting.

## Game-account listings

- New submissions require skin count, highest rank, account region and four or five unique HTTPS image links ending in JPG/JPEG/PNG/WEBP/AVIF.
- The application displays those links in public and admin listing views. A managed in-app upload/object-storage service is not configured by this change; sellers must use a trusted image host until that is added.

## Admin settings

- Maintenance mode blocks checkout.
- Maximum quantity is enforced by the checkout API.
- Pending-order expiry and account-sale reservation expiry are separately configurable.
- Notification settings remain stored and used by the existing notification paths.
- Automatic fulfilment is visibly locked unless the explicit sandbox-only server flag is enabled.

## Activation checklist

1. Configure and back up `SELLER_BANK_ENCRYPTION_KEY`, then verify legacy bank-detail migration.
2. Confirm Monnify sandbox and Nexus sandbox credentials.
3. Import verified supplier country/region policy and confirm the product allowlists.
4. Run sandbox payment, webhook, reconciliation and fulfilment end-to-end tests.
5. Reconcile the Capital Management ledger against actual bank statements.
6. Configure managed image storage before enabling direct in-app photo uploads.
7. Obtain explicit approval before any production credentials, live supplier orders, payouts, merge or deployment.
