# HIRO STORE

HIRO STORE is a Nigeria-first gaming marketplace for digital game top-ups and game-account listings.

This README is the project's handover log. Update it after every meaningful implementation step, test run, architectural decision, or change in scope so a new ChatGPT conversation or developer can understand what is complete, what is pending, and exactly where to resume.

## Project at a glance

- **Repository:** `goodluckchila2007-beep/hiro-store`
- **Active working branch:** `feature/nexus-v3-sandbox`
- **Local Windows path:** `C:\Users\DELL\Downloads\hiro-store`
- **Customer storefront:** Next.js App Router application in `storefront-next/`.
- **API:** Node.js and Express in `server.js`.
- **Data:** SQLite.
- **Current integration approach:** Nexus sandbox for order-flow development and testing; production Nexus may be inspected read-only for the real catalogue and wholesale prices, subject to the safety limits below.
- **Payments:** Monnify sandbox integration is pending.
- **Deployment:** Not approved; no deployment has been performed as part of this work.

## Product scope and decisions

### 1. Game top-ups

The store is intended to support Mobile Legends: Bang Bang (MLBB) products across the regions and product families available to the HIRO STORE Nexus account, not just Global and Philippines.

The MLBB categories supplied by the user include:

- Diamonds: Russia, Russia via code, Global, Brazil, Turkey, Indonesia, United States, Philippines, Vietnam, SGMY, via code, Singapore and Malaysia.
- Passes: Russia, Global, Turkey, Indonesia, Philippines, Malaysia, United States and SGMY.
- Packs: Indonesia, SGMY, Philippines and Turkey.
- Pass & Membership: Philippines and SGMY.
- Other: Indonesia and Philippines.

The supplier catalogue also displayed a large game list (the user reported 7,334 entries). The actual published HIRO STORE catalogue must be driven by the products/categories available to the authorized Nexus account and the supported delivery rules. Do not assume every game or category in a general catalogue is enabled for this shop.

**Catalogue rules:**
- Store the exact Nexus product ID, category/region, supplier price, currency, delivery requirements and availability.
- Do not infer a region from a Player ID or Zone/Server ID.
- Respect Nexus country/region restrictions and product-specific input fields.
- Do not publish a product until its exact supplier ID, price, availability and fulfilment requirements are confirmed.
- Do not map sandbox test fixtures to real MLBB products.

### 2. Nexus supplier pricing

The user has now confirmed that the catalogue prices they supplied are **USD** and are the Nexus wholesale/supplier prices, not HIRO STORE customer retail prices.

Example Global diamond prices supplied by the user:

| Product | Supplier price (USD) | Nexus product ID |
|---|---:|---|
| 86 Diamonds | 1.1433 | `mlbb:diamonds-global:86` |
| 172 Diamonds | 2.2969 | `mlbb:diamonds-global:172` |
| 257 Diamonds | 3.4402 | `mlbb:diamonds-global:257` |
| 344 Diamonds | 5.236960600375235 | `mlbb:diamonds-global:344` |
| 429 Diamonds | 6.444746716697935 | `mlbb:diamonds-global:429` |
| 514 Diamonds | 7.642870544090056 | `mlbb:diamonds-global:514` |
| 600 Diamonds | 8.966604127579737 | `mlbb:diamonds-global:600` |
| 706 Diamonds | 9.1567 | `mlbb:diamonds-global:706` |
| 878 Diamonds | 12.928142589118197 | `mlbb:diamonds-global:878` |
| 963 Diamonds | 14.1359287054409 | `mlbb:diamonds-global:963` |
| 1050 Diamonds | 15.546622889305816 | `mlbb:diamonds-global:1050` |
| 1220 Diamonds | 17.96219512195122 | `mlbb:diamonds-global:1220` |
| 1160 Diamonds | 19.596368 | `mlbb:diamonds-global:1160` |
| 1412 Diamonds | 20.62898686679174 | `mlbb:diamonds-global:1412` |
| 2195 Diamonds | 27.4907 | `mlbb:diamonds-global:2195` |
| 1770 Diamonds | 29.394552 | `mlbb:diamonds-global:1770` |
| 3688 Diamonds | 45.8144 | `mlbb:diamonds-global:3688` |
| 2975 Diamonds | 48.99092 | `mlbb:diamonds-global:2975` |
| 5532 Diamonds | 68.7216 | `mlbb:diamonds-global:5532` |
| 6000 Diamonds | 97.98184 | `mlbb:diamonds-global:6000` |
| 9288 Diamonds | 114.536 | `mlbb:diamonds-global:9288` |

These are user-supplied catalogue observations, not yet independently re-fetched from the production API. Preserve the precision returned by Nexus. Do not calculate or publish NGN retail prices until the authorized production catalogue is checked, the USD/NGN conversion policy is agreed, and gateway/operating costs and desired margin are included.

### 3. Production Nexus access — read-only catalogue inspection only

The user wants to use the Nexus production catalogue because the sandbox catalogue inspected earlier contained test fixtures rather than the real MLBB products and prices.

**Approved direction:** production may be used for a strictly read-only inspection of the real catalogue and, if needed, shop balance. This is not approval to place production orders or launch production fulfilment.

Allowed once the user configures the production credentials locally:
- Fetch and inspect the production catalogue, categories, product IDs, region rules, product fields and wholesale USD prices.
- Optionally read the production shop balance.

Not allowed without a separate, explicit user approval:
- Create, retry or cancel a production order.
- Spend supplier balance or perform a live purchase.
- Enable production checkout or automatic fulfilment.
- Change production shop settings, webhook settings or credentials.
- Deploy or launch the application.

Implemented as a separate client in `lib/nexus-production-readonly.js`, pinned to the exact production host and exposing only `getCatalog()`. It has no generic request method, balance method or order-creation method. The command `npm run nexus:production:catalog:inspect` calls only `GET /api/v3/catalog?include=metadata`. Configure `NEXUS_PRODUCTION_SHOP_TOKEN` in the local untracked `.env` first. Never paste it into chat, commit it, expose it to the browser, or reuse it in sandbox tests. Do not weaken the existing sandbox safety lock.

### 4. Game-account marketplace

HIRO STORE will also allow users to submit game accounts for sale. This is a separate marketplace workflow from automatic game top-ups.

**Seller submission:**
- Seller must register/sign in and submit a game, listing details, asking price, description and contact phone number.
- Each listing receives a unique public reference, for example `HIRO-ACC-000001`.
- Seller's phone number is private and must never appear in the public listing.
- Seller can view listing status: pending, approved, rejected, suspended or sold.

**Admin review:**
- New listings are hidden until an admin approves them.
- Admin can inspect the seller's contact details and submitted ownership evidence, approve/reject/suspend/remove listings, and record a reason.
- Admin can search by account ID, game or status and review listing/enquiry history.
- Do not expose passwords, recovery codes, email credentials or other takeover-sensitive information in public pages, logs or analytics.

**Buyer enquiry:**
- An approved listing displays its public account ID, game, description, price and approved images/details.
- Clicking the enquiry action opens WhatsApp to **+2347057484714** with a prefilled message containing the listing's exact account ID and current asking price.
- The buyer sends the message themselves in WhatsApp; the site does not silently send messages.
- Do not include the seller's private phone number in the WhatsApp message.

**KYC and anti-recovery safeguards:**
- User wants seller KYC because a seller may attempt to recover an account after selling it.
- Recommended design is two separate checks: (1) seller identity verification and (2) evidence that the seller controls/owns the game account and can complete the transfer.
- Identity verification alone does not prevent account recovery. Require a seller declaration/contract against recovery or fraudulent resale, document the handover, retain a transaction/audit trail, provide a buyer handover confirmation and support a dispute/suspension process.
- Prefer a privacy-preserving identity-verification provider or consent-based verification flow. Do not casually collect or indefinitely retain NIN slip/card images. If identity documents are collected, restrict access, encrypt them, define a retention/deletion schedule and provide a clear privacy notice and lawful basis. Do not store identity-document images in ordinary listing records.
- Confirm each game's publisher terms before enabling account transfers; some publishers restrict or prohibit account sales. Do not promise that every listed account is transferable or immune from recovery.

### 5. Payments and fulfilment

- Monnify sandbox integration is pending.
- Implement server-side payment verification, webhook signature validation, amount/currency matching and duplicate-event protection.
- A Nexus supplier order must not be created until the corresponding Monnify payment is verified.
- Checkout and automatic delivery remain disabled until payment and supplier-delivery flows are implemented and tested.
- Keep customer payment status separate from supplier fulfilment status. A supplier order may remain pending after creation.
- Do not treat a supplier error as proof that customer payment failed.

## Current architecture and implementation

- Backend: Node.js CommonJS + Express 5.
- Database: SQLite via `better-sqlite3`.
- Frontend: Next.js 15 / React 19 in `storefront-next/`.
- Nexus client: `lib/nexus-client.js`.
- Nexus order persistence/webhook event store: `lib/nexus-order-store.js`.
- Nexus integration notes: `docs/NEXUS_SANDBOX.md`.
- Local environment secrets belong in the untracked root `.env`.
- Existing legacy Paystack/payment references and historical records must be preserved unless the user explicitly approves a carefully scoped migration/removal.

## Nexus sandbox work completed

### Connection and catalogue inspection

- Backend-only Nexus v3 client added in `lib/nexus-client.js`.
- Sandbox authentication was verified using local `.env` configuration. The Shop token is not stored in GitHub and must never be pasted into chat.
- Authenticated `GET /api/v3/catalog` succeeded: **2 games, 6 categories and 30 products** were returned.
- Authenticated `GET /api/v2/shops/my/balance` succeeded: sandbox balance reported **USD 1,000** before the order tests.
- The sandbox catalogue returned only Nexus test fixtures (`test-1` and `test-2`), not MLBB Global or Philippines products. These fixtures must never be shown as real customer products.
- `nexus-sandbox-inspect.js` and `npm run nexus:sandbox:inspect` report catalogue and balance independently.

### Sandbox order lifecycle tests run by the user

| Test | Observed result | Outcome |
|---|---|---|
| Create deterministic success | Order **238**, `completed`, USD 0.515 | Passed |
| Retrieve order 238 by ID | Same order and `completed` state | Passed |
| Repeat identical request with same `externalId` | Nexus returned existing order 238; no second order | Passed |
| Immediate deterministic `fail` | HTTP 503, `PROVIDER_ERROR`; no order object | Behavior captured |
| Create `pending_success` | Order **240**, initially `pending` | Passed |
| Retrieve order 240 later | Transitioned to `completed` | Passed |
| Create `pending_fail` | Order **241**, initially `pending` | Passed |
| Retrieve order 241 by external ID | Returned an array containing order 241; final state `failed`, `PROVIDER_ERROR` | Passed |
| Deterministic `fail_credentials` | HTTP 400, `INVALID_CREDENTIALS`; no order object | Behavior captured |

Implementation implications:
- A successful order-creation HTTP response may mean only `pending`, not completed delivery. Persist the supplier order and wait for a verified final status.
- A pending order can later become `completed` or `failed`.
- An immediate HTTP 503 `PROVIDER_ERROR` is a supplier-side temporary failure. Reconcile safely before retrying; do not blindly resubmit.
- Do not automatically retry `INVALID_CREDENTIALS`; request corrected details or manual review.
- Nexus `externalId` idempotency returned the original completed order for an identical repeat request. HIRO STORE still needs durable internal idempotency.
- `getOrderByExternalId` returned an array in one test; normalize and validate response shapes.

### Nexus persistence and webhook code added

- `lib/nexus-order-store.js` creates additive SQLite tables for supplier orders and webhook events.
- Stored order fields include internal ID, item ID, external ID, Nexus order ID, product ID, amount, maximum price, request fingerprint, status/error and timestamps.
- Do not persist delivery credentials or raw webhook bodies.
- `POST /api/webhooks/nexus/:pathSecret` captures the raw request body and verifies the Nexus `Sign` HMAC-SHA256 signature using the complete Shop token.
- The route checks a configured random path secret and commits the event before acknowledging it.
- Duplicate events are ignored; older status events cannot overwrite newer events or regress a terminal status; unmatched events are retained for diagnostics.
- Admin-only endpoints exist for supplier orders, webhook events and GET-based reconciliation of a known external ID.
- The current Nexus admin client is sandbox-locked; production calls are disabled in the existing implementation.
- Webhook end-to-end verification against a reachable callback is still pending.

## Latest test feedback

**User ran these checks after pulling the latest feature branch (17 Dec 2026):**
- `node --test tests/nexus-client.test.js`: **7 passed, 0 failed**.
- `npm test`: **20 tests total, 18 passed, 2 failed**.
- All 14 Nexus tests passed (7 Nexus client tests + 7 Nexus order-store tests).
- The two remaining failures are legacy FZR/rewards tests, not Nexus tests:
  - `tests/rewards-ledger.test.js`: cannot find module `../lib/fzr-catalogue`.
  - `tests/rewards-schema.test.js`: assertion that the rewards schema block must exist.
- Syntax checks passed:
  - `node --check server.js`
  - `node --check lib/nexus-client.js`
  - `node --check lib/nexus-order-store.js`
- `git status --short` showed only `D docs/IMPLEMENTATION_STATUS.md`. This is an intentional user-owned deletion. **Do not restore this file.**
- Do not delete FZR/rewards data or code blindly. Audit dependencies and clarify the requested removal scope. Preserve historical records unless the user explicitly approves a data migration.

## Current status — exact handover point

**Branch:** `feature/nexus-v3-sandbox`

**Latest confirmed feature-branch commit before this README update:** `a4d50c69642fe5c3c9b8a44a691739f595beead7` (production inspector implementation update).

**Completed:**
- Nexus sandbox connection and controlled order lifecycle tests.
- Nexus client implementation and unit tests.
- SQLite supplier-order/webhook-event persistence.
- Nexus webhook route and signature-verification code.
- Admin read/reconciliation endpoints.
- User has supplied real-looking MLBB category/product catalogue information and confirmed sample wholesale prices are USD.
- User approved read-only production catalogue inspection. Production credentials were configured locally by the user and were not shared in chat or committed.

**Not completed:**
- Production read-only catalogue inspector has been run by the user against production. The five targeted tests passed before the inspection.
- Full MLBB catalogue import/validation for all supported regions and product families.
- NGN retail price policy and margin calculation.
- End-to-end Nexus webhook callback verification.
- Monnify sandbox integration and payment verification.
- Payment-gated Nexus order creation and customer checkout.
- Game-account marketplace, seller KYC/ownership checks, admin moderation and WhatsApp enquiry integration.
- Admin dashboard rebuild.
- FZR/rewards legacy audit and decision on scoped cleanup.
- Full test suite green.
- Production launch or deployment.

## Recommended next steps — resume in this order

1. **Complete review of the production catalogue report:** the user has run `npm run nexus:production:catalog:inspect` after the five targeted tests passed. The report excerpt confirms real MLBB diamond product IDs across at least Indonesia, SGMY and an unqualified/default region. The complete report summary/counts and all product families still need to be reviewed.
2. Save a dated catalogue snapshot or normalized report containing exact product IDs, category/region, supplier USD prices, required player/account fields, restrictions and availability. Do not commit secrets.
3. Compare the production catalogue with the user's supplied MLBB categories and sample prices. Identify missing/unavailable products.
4. Agree on USD-to-NGN conversion source/update frequency, gateway costs, pricing margin and rounding rules before setting retail prices.
5. Finish and verify Nexus webhook handling using a reachable sandbox callback, including valid/invalid signatures, duplicate events, out-of-order events and reconciliation.
6. Integrate Monnify sandbox. Verify payment server-side and make webhook processing idempotent.
7. Implement payment-verified-only Nexus supplier order creation and customer order status tracking.
8. Build the full region-aware MLBB catalogue and customer top-up flow.
9. Design and implement the game-account marketplace: seller onboarding, privacy-conscious KYC, ownership evidence, listing moderation, unique account IDs, public listings, WhatsApp enquiry and dispute controls.
10. Rebuild the admin dashboard to cover top-ups, suppliers, payments, sellers, account listings, KYC review, disputes and audit logs.
11. Audit FZR/rewards legacy failures without deleting historical records; then run the full suite and production build.
12. Ask the user for explicit approval before any production order, production checkout, merge or deployment.

## Local development commands

Run from the repository root in Windows CMD:

```cmd
npm install
npm test
npm run nexus:sandbox:inspect
npm run nexus:production:catalog:inspect
npm run build:storefront
```

Keep credentials in the untracked root `.env`. Never commit `.env`, Nexus Shop tokens, Monnify secrets or production credentials.

## Release gates — not approved yet

- [ ] Production catalogue inspection completed in read-only mode and product data verified.
- [ ] NGN retail pricing and margin policy agreed.
- [ ] Nexus sandbox lifecycle, webhook signature, idempotency and reconciliation tests pass.
- [ ] Monnify sandbox payment verification and webhook handling pass.
- [ ] Supplier orders can only be created after verified customer payment.
- [ ] Region-aware MLBB catalogue and customer top-up workflows are complete.
- [ ] Game-account marketplace, KYC/ownership safeguards and admin moderation are complete.
- [ ] Admin dashboard and audit trail are complete.
- [ ] Full test suite and production build pass.
- [ ] User explicitly approves production ordering, checkout, merge and deployment as separate decisions.

**Safety status:** Production catalogue GET has been called by the user through the dedicated read-only inspector. No production order has been placed, no production settings changed, and no production credentials are stored in the repository. No production order has been placed, no merge to the main branch has been made, and no deployment has occurred.


## Production read-only inspector implementation update

- Added `lib/nexus-production-readonly.js`, pinned to `https://nexus.amadeustech.dev`. It exposes only a catalogue GET method and does not expose generic requests, balance reads or order creation.
- Added `nexus-production-catalog-inspect.js`, which prints catalogue counts and MLBB-focused product details (IDs, names, USD prices, category IDs, delivery fields, restrictions and availability where returned).
- Added `tests/nexus-production-readonly.test.js` covering exact host pinning, GET-only request behavior, absence of order methods, missing credentials and supplier error handling.
- Added `NEXUS_PRODUCTION_SHOP_TOKEN` as a separate local environment variable in `.env.example`; no token value is committed.
- Added command: `npm run nexus:production:catalog:inspect`.
- User ran `node --test tests/nexus-production-readonly.test.js`: **5 passed, 0 failed**.
- User then ran the production catalogue inspection. The shared output is truncated and contains MLBB diamond records such as `mlbb:diamonds-indonesia:648`, `mlbb:diamonds-sgmy:5952`, and `mlbb:diamonds:1084`.
- Example products require `player_id` (User ID) and `server` (Server ID). In the shown records, `currency`, `countryPolicy`, `regionRestriction`, and `available` were absent/null; the displayed currency is the inspector fallback, not proof that the API returned USD. The user's earlier sample prices were stated to be USD, but production response currency still needs confirmation.
- Next: capture the complete catalogue summary and product-family/region counts, verify whether currency is provided elsewhere in the response or account configuration, then map products. Do not infer availability or regional eligibility from null fields.
- Never request or commit the production Shop token.


## Production catalogue inspection — user test result (2026-12-17)

- User pulled the feature branch and ran `node --test tests/nexus-production-readonly.test.js`: **5 tests passed, 0 failed**.
- User then ran `npm run nexus:production:catalog:inspect`; the production catalogue GET returned MLBB product records.
- Shared excerpt includes diamond products for Indonesia and SGMY plus unqualified IDs, including `mlbb:diamonds-indonesia:648`, `mlbb:diamonds-sgmy:5952`, and `mlbb:diamonds:1084`.
- Example product delivery fields are `player_id` (labelled User ID) and `server` (labelled Server ID), both required text fields.
- In the shared excerpt, `currency`, `countryPolicy`, `regionRestriction`, and `available` were absent/null. The inspector's currency text is a fallback label, not a confirmed field returned by Nexus. Earlier user-supplied sample prices were described as USD, but the production response/account currency still needs confirmation.
- The pasted report is truncated, so total catalogue counts, full MLBB region/category coverage, passes/packs/memberships and complete product inventory remain unverified.
- Safety: only the read-only production catalogue endpoint was used. No production order, balance read, checkout, setting change, merge or deployment was performed.

**Immediate next step:** obtain the report's opening summary/counts and full MLBB category/product-family coverage, then verify currency and regional eligibility before importing or pricing products.


## Production catalogue findings — confirmed by user (2026-12-17)

- User confirmed that Nexus production catalogue prices are **USD**, based on confirmation from the Nexus developer who provided access. Treat USD as the supplier currency for catalogue analysis; the inspector's fallback currency string is not a supplier response field.
- Production inspection report timestamp: `2026-12-17T12:35:49.099Z`.
- Overall production catalogue counts: **7,262 games**, **8,959 categories**, **20,006 products**.
- MLBB-filtered counts: **2 games**, **33 categories**, **340 products**.
- The two separate game records are `mlbb` (Mobile Legends: Bang Bang) and `ml-adventure` (Mobile Legends: Adventure). Keep these catalogues separate; do not mix Adventure products into MLBB top-ups.
- The 33 MLBB category IDs/names in the user's report cover Diamonds (default/global and regional variants, including Brazil, Indonesia, Malaysia, Philippines, Russia, SGMY, Singapore, Turkey, United States and Vietnam), Diamonds via code (including RU via code), Pass (default/global and regional variants), Packs (Indonesia, Philippines, SGMY, Turkey), Pass & Membership (Philippines, Turkey, Indonesia, SGMY), and Other (Indonesia, Philippines). The full exact category list is in the user's conversation report; do not infer product availability from category presence alone.
- Product examples show required delivery inputs `player_id` (User ID) and `server` (Server ID) for direct top-ups. Some via-code products have empty `deliveryData`; those require a distinct fulfillment/input flow and must not be forced into the direct-top-up form.
- In the inspected product records, `categoryId`, `countryPolicy`, `regionRestriction`, `available`, and `metadata` appeared null. Determine category/region from the exact product ID prefix and authoritative Nexus documentation/developer confirmation where needed; do not invent availability or regional eligibility.
- The user ran the production inspector in read-only mode. No production order, checkout, balance read, settings change, merge or deployment was performed.

**Next catalogue task:** produce a compact summary of all 340 MLBB products grouped by product family and region, including exact product ID, display name, USD supplier price, amountType, and required delivery fields. Separately identify via-code products and any products with non-standard amount rules. Then confirm region eligibility before storefront publication.


## MLBB production catalogue breakdown — 2026-12-17

Read-only production catalogue inspection has now been grouped by product ID prefix. Confirmed total remains **340 MLBB products across 33 categories** (USD supplier prices, as confirmed by the user with the Nexus developer).

### Product counts by category

| Category ID | Products |
|---|---:|
| mlbb:diamonds | 31 |
| mlbb:diamonds-brazil | 11 |
| mlbb:diamonds-code | 2 |
| mlbb:diamonds-global | 12 |
| mlbb:diamonds-indonesia | 68 |
| mlbb:diamonds-malaysia | 12 |
| mlbb:diamonds-philippines | 15 |
| mlbb:diamonds-ru-code | 14 |
| mlbb:diamonds-russia | 19 |
| mlbb:diamonds-sgmy | 62 |
| mlbb:diamonds-singapore | 13 |
| mlbb:diamonds-turkey | 10 |
| mlbb:diamonds-united-states | 10 |
| mlbb:diamonds-vietnam | 2 |
| mlbb:other-indonesia | 1 |
| mlbb:other-philippines | 1 |
| mlbb:packs-indonesia | 6 |
| mlbb:packs-philippines | 4 |
| mlbb:packs-sgmy | 6 |
| mlbb:packs-turkey | 2 |
| mlbb:pass | 6 |
| mlbb:pass-and-membership-indonesia | 9 |
| mlbb:pass-and-membership-philippines | 5 |
| mlbb:pass-and-membership-sgmy | 3 |
| mlbb:pass-and-membership-turkey | 1 |
| mlbb:pass-global | 2 |
| mlbb:pass-indonesia | 3 |
| mlbb:pass-malaysia | 1 |
| mlbb:pass-philippines | 1 |
| mlbb:pass-russia | 1 |
| mlbb:pass-sgmy | 2 |
| mlbb:pass-turkey | 4 |
| mlbb:pass-united-states | 1 |
| **Total** | **340** |

### Non-standard fulfillment/input products

The local report identified **16 products with no deliveryData**:

- **2 variable-quantity code products**: `mlbb:diamonds-code:11` and `mlbb:diamonds-code:55`. Both declare `amountType: { type: "multiple", min: 1, step: 1 }`. These need a dedicated code-product flow and must not be rendered as ordinary player-ID/server-ID top-ups.
- **14 fixed-quantity Russian code products** in `mlbb:diamonds-ru-code`: 8, 35, 55, 88, 132, 165, 264, 275, 734, 933, 1724, 1881, 2845 and 6163 diamonds. They declare `amountType: { type: "one" }` but have no `deliveryData`; fulfillment requirements still need confirmation from Nexus before publication.

All other products were not flagged by this particular check (their amount type was `one` and deliveryData was non-empty). This does **not** establish regional eligibility or live availability.

### Current interpretation and next work

- Preserve every exact Nexus product ID and supplier USD price; do not merge similarly named regional categories.
- Keep Mobile Legends: Bang Bang (`mlbb`) separate from Mobile Legends: Adventure (`ml-adventure`).
- Standard direct top-ups use the observed required player ID and server ID fields only where the product's own `deliveryData` specifies them.
- Keep the two code-product groups out of the standard top-up checkout until their customer inputs and fulfillment method are confirmed.
- Product country policy, region restrictions and availability fields were null in the inspected excerpt. Do not infer global eligibility from null values or category presence.
- Next: generate a complete machine-readable product mapping for all 340 products (ID, name, USD price, category, amountType, deliveryData and policy/availability fields), then verify region rules and special fulfillment requirements with Nexus. No NGN retail pricing until FX source, gateway fees, margin and rounding rules are agreed.
- No production order, balance query, catalogue write, supplier setting change, merge or deployment was performed as part of this inspection.


## MLBB storefront region-card and purchase-restriction decision — 2026-12-17

The MLBB storefront will organize products into clearly separated region cards rather than presenting all regional products in one undifferentiated list.

- Each supported region/category group gets its own card and product listing.
- Each region-specific card must display a prominent, bold warning stating that its products are only for the named region and must not be purchased for other regions.
- Global products get a prominent notice that they are not available in any regions excluded by the supplier's confirmed policy. Do not claim a list of excluded regions until Nexus confirms it.
- Show the region warning again on product detail/selection and at checkout; require the customer to confirm their account region.
- Enforce region compatibility server-side before creating any supplier order. UI warnings alone are not sufficient.
- Preserve Nexus category/product IDs exactly. In particular, do not collapse SGMY, Singapore and Malaysia into one region or assume their eligibility is interchangeable.
- Use the supplier's explicit countryPolicy/regionRestriction/availability data when populated and validated. Null policy fields do not prove global availability. Where eligibility is unknown, mark the product as unverified and do not offer it for purchase until confirmed with Nexus.
- This is a storefront/product-catalogue requirement only. It does not authorize production orders, deployment, or changes to supplier settings.

The user successfully generated `mlbb-products-mapping.json` locally from the read-only production catalogue report; the command reported **340 products exported**. The JSON file has not yet been attached in chat, so its complete contents have not yet been reviewed. Next step: user attaches `mlbb-products-mapping.json` for full product-level mapping and region-policy review.
