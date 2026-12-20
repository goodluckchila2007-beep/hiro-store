# HIRO STORE — current implementation status

**Snapshot date:** 2026-12-20  
**Working branch:** `fix/hiro-store-production-readiness`  
**Base branch:** `feature/nexus-v3-sandbox`  
**Status:** implementation and automated validation in progress; not merged, deployed or approved for live transactions.

This document is the current source of truth for the active code. Older FZR/Paystack working-copy notes and dated handovers are historical records, not descriptions of the current Nexus/Monnify application.

## Implemented in the current working branch

### Monnify payments
- Checkout calculates the amount from server-side catalogue prices and persists the order/payment attempt before redirecting to Monnify sandbox.
- Production session cookies use `SameSite=Lax` so the buyer's session survives Monnify's top-level return navigation; unsafe requests remain protected by CSRF tokens and origin checks.
- A payment is marked paid only after server-side Monnify verification confirms PAID, NGN and the exact expected amount.
- The Monnify webhook path is exempted from browser CSRF checks; webhook authenticity is still checked separately. Sandbox unsigned webhook acceptance is opt-in. Production webhook signature verification remains disabled until Monnify confirms the exact raw-body HMAC input and the environment flag is explicitly enabled.
- Customer return verification, Admin reconciliation and a scheduled background reconciliation job are present. Admin can recheck an already-paid attempt to restore a legacy order state and retry its supplier-fulfilment callback.
- Uncertain checkout-initialization failures stay recoverable and are not immediately cancelled or stripped of reserved rewards. Known configuration/4xx failures are handled separately. Failed verification attempts rotate fairly and do not permanently starve later payments.
- Payment success is kept distinct from supplier fulfilment: a Nexus failure does not turn a confirmed Monnify payment into a failed payment response.

### Nexus catalogue, player checks and delivery
- Catalogue activation requires source availability/release information, all four Admin approval flags, a positive NGN retail price and an evidence note. Refreshes reset affected approvals when source requirements change.
- Player checks have a dedicated rate limit, in-memory result cache and 25-second minimum request timeout.
- Regional player verification is enforced server-side using a signed, short-lived token bound to the exact Nexus product, category and submitted player details. Changing cart details or selecting another saved account invalidates the prior token.
- Region aliases include common abbreviations and shared SGMY eligibility.
- A verified Monnify payment submits eligible approved order lines to the Nexus **sandbox** when Admin automatic fulfilment is enabled. Supplier request records are persisted before the API call to prevent unsafe duplicate submissions, and the supplier spend cap uses the USD price snapshot captured at checkout rather than a later catalogue price.
- **Production Nexus order creation and fulfilment remain disabled.** The production Shop client used for player checks is deliberately read-only for player verification; it does not expose order creation. Do not enable live orders without explicit user approval and a separately tested production-order integration.

### Game-account marketplace
- Seller listing submission supports 4–5 JPEG/PNG/WebP screenshots, skin count, highest rank and account region. Listing, photos and audit event are saved in one database transaction.
- Public listing projection exposes only approved listing details and photo metadata; private seller contact, ownership evidence and payout details are not public.
- Seller payout bank fields are encrypted at rest with AES-256-GCM; startup migration encrypts legacy plaintext values in both listing and transaction records.
- Unpaid reservations without transfer evidence expire after the configured period (default 24 hours). Submitted transfer evidence is not auto-expired while Admin payment verification is pending.
- A dispute can only be opened after Admin records an incoming bank-credit reference and verification timestamp. Resuming a dispute without verified bank credit is blocked. Cancelling a paid disputed transaction creates a refund-pending state; Admin must record the actual outgoing refund reference before closing it.

### Profit and capital reporting
- Checkout stores the supplier USD price and the NGN supplier-cost snapshot used for that order line.
- Profit and margin are withheld when any included paid order line lacks a recorded supplier cost; the Admin report shows cost coverage and the count of uncosted lines instead of overstating profit.
- Capital Management exists in the Admin UI and backend. It records NGN or USD investments/expenses, preserves the exchange rate used for each USD entry and withholds profit/capital-position figures when supplier costs are incomplete.

### Store settings
- Maintenance mode is surfaced in the customer storefront and disables checkout; the backend rejects Monnify checkout initialization and new game-account purchases while leaving Admin/support access available. The storefront remains viewable.
- Maximum quantity is checked server-side during checkout.
- Automatic fulfilment is controlled by the Admin setting and remains sandbox-locked.

## Validation still required

- Full backend test suite and Next.js production build must pass on the final branch head.
- Browser-level tests must cover payment return, account marketplace upload, Admin payment reconciliation and account-sale dispute/refund controls.
- Run the Monnify sandbox end-to-end flow using the user's own local credentials and a reachable webhook URL. Do not paste secrets into chat.
- Confirm the Monnify webhook signing input and source-IP requirements with Monnify before enabling production webhook acceptance.
- Confirm Nexus production order API permissions and contract before writing any live order integration.
- Verify database backup/restore against the actual deployment database before any rollout.
- Test production environment variables and encrypted seller bank-field migration on a copy of the database. Keep `SESSION_SECRET` stable: seller payout encryption keys are derived from it, so rotating it requires a deliberate data re-encryption migration.
- Review historical paid orders with missing supplier-cost snapshots. Their profit figures intentionally remain unavailable until reconciled.

## Explicitly not done

- No local Windows files, local `.env`, database, existing orders, or Git stashes have been changed by these remote branch edits.
- No pull request has been merged and no production deployment has been performed.
- No live Monnify payment, Nexus order, supplier spend, payout or refund has been initiated.
- Production Nexus fulfilment is not enabled.
