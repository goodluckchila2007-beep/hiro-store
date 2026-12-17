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

The MLBB catalogue includes Diamonds (including region-specific and via-code categories), Passes, Packs, Pass & Membership and Other products. Preserve the exact Nexus product/category IDs. Keep Mobile Legends: Bang Bang (`mlbb`) separate from Mobile Legends: Adventure (`ml-adventure`).

**Catalogue rules:**
- Store the exact Nexus product ID, category/region, supplier price, currency, delivery requirements and availability.
- Do not infer a region from a Player ID or Zone/Server ID.
- Respect Nexus country/region restrictions and product-specific input fields.
- Do not publish a product until its exact supplier ID, price, availability and fulfilment requirements are confirmed.
- Do not map sandbox test fixtures to real MLBB products.

### 2. Nexus supplier pricing

The user confirmed that Nexus production catalogue prices are **USD**, based on confirmation from the Nexus developer who provided access. These are supplier prices, not HIRO STORE customer retail prices.

Do not calculate or publish NGN retail prices until the USD/NGN conversion source and update frequency, gateway/operating costs, margin and rounding rules are agreed. Preserve the precision returned by Nexus.

### 3. Production Nexus access — read-only catalogue inspection only

The user approved strictly read-only inspection of the production catalogue. This is not approval to place production orders or launch production fulfilment.

Allowed:
- Fetch and inspect the production catalogue, categories, product IDs, region rules, product fields and wholesale USD prices.

Not allowed without separate, explicit user approval:
- Create, retry or cancel a production order.
- Spend supplier balance or perform a live purchase.
- Enable production checkout or automatic fulfilment.
- Change production shop settings, webhook settings or credentials.
- Deploy or launch the application.

The dedicated client is `lib/nexus-production-readonly.js`, pinned to `https://nexus.amadeustech.dev` and exposing only `getCatalog()`. The command is `npm run nexus:production:catalog:inspect`. Keep `NEXUS_PRODUCTION_SHOP_TOKEN` in the local untracked `.env` only. Never paste it into chat, commit it, expose it to the browser, or reuse it in sandbox tests.

### 4. MLBB catalogue totals and category breakdown

The production read-only inspection reported **340 MLBB products across 33 categories**. Supplier currency is USD, confirmed by the user with the Nexus developer.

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

The local report found **16 products with no `deliveryData`**:
- 2 variable-quantity code products: `mlbb:diamonds-code:11` and `mlbb:diamonds-code:55`, each with `amountType: { type: "multiple", min: 1, step: 1 }`.
- 14 fixed-quantity Russian code products in `mlbb:diamonds-ru-code`: 8, 35, 55, 88, 132, 165, 264, 275, 734, 933, 1724, 1881, 2845 and 6163 diamonds. They declare `amountType: { type: "one" }` but have no `deliveryData`.

Standard direct top-ups observed in the catalogue use required `player_id` (User ID) and `server` (Server ID) text fields. Via-code products must have a distinct input/fulfilment workflow; do not force them into the direct-top-up form.

### 5. MLBB storefront region-card and purchase-restriction decision

- Each supported region/category group gets its own storefront card.
- Each region-specific card must display a prominent warning that its products are only for the named region and must not be purchased for other regions.
- Global products must display a prominent notice that they are unavailable in regions excluded by the supplier's confirmed policy. Do not invent an excluded-region list.
- Repeat region warnings on product detail/selection and at checkout; require the customer to confirm their account region.
- Enforce region compatibility server-side before creating any supplier order. UI warnings alone are insufficient.
- Preserve SGMY, Singapore and Malaysia separately. Do not assume their eligibility is interchangeable.
- Use supplier `countryPolicy`, `regionRestriction`, availability and metadata when populated and validated. Null fields do not prove global availability. Unknown eligibility means unverified and not purchasable until confirmed with Nexus.

### 6. Product mapping pasted into chat — review status (2026-12-17)

The user could not attach the generated `mlbb-products-mapping.json` and instead pasted product objects in chat.

**Count reconciliation from the product batches available in the current conversation record:**
- First recorded batch: 41 product objects.
- Second recorded batch: 18 product objects (an earlier assistant acknowledgement incorrectly called this 20; 18 is the corrected count).
- Latest recorded batch, beginning with `mlbb:diamonds-sgmy:1788` and ending with `mlbb:diamonds:9288`: 64 product objects.
- **Total currently accounted for: 123 pasted product objects.**
- Production catalogue target: 340 products.
- **217 products are not accounted for in the available pasted batches.** Therefore the full 340-product mapping has NOT been reviewed in this chat. Do not describe the mapping as complete.

The 64-object latest batch is predominantly standard fixed-quantity diamond products. Most have `amountType.type = "one"`, required `player_id` and `server` delivery fields, and null `categoryId`, `countryPolicy`, `regionRestriction`, `available` and `metadata`. The batch includes:
- SGMY diamond quantities including 1,788, 14,430, 1,801, 19,240, 2,162, 2,670, 2,976, 3,005, 3,074, 3,172, 3,601, 3,606, 3,832, 4,060, 4,562, 4,810, 5,432, 5,952, 6,012, 6,307, 6,822 and 7,502.
- Indonesia diamond quantities including 284, 301, 340, 370, 436, 466, 493, 510, 536, 648, 704, 720, 789, 816, 903, 934, 960, 1,000, 1,045, 1,115, 1,136, 1,171, 1,283, 1,368, 1,453, 1,523, 1,691, 1,704, 1,750, 1,835, 2,625, 4,020 and 6,030.
- Unqualified/default-category IDs such as `mlbb:diamonds:355`, `:716`, `:1084`, `:1446`, `:2010`, `:2976`, `:7502` and `:9288`. Their region eligibility is not established by the ID alone.
- `mlbb:diamonds-global:9288` includes metadata `region.global = true` and `countryPolicyKind = "worldwide"`. Preserve this metadata, but still validate the actual supplier policy before sale.

The pasted product records are not stored as a machine-readable file in the repository. Do not invent or reconstruct the 217 missing products. Next step is to obtain the remaining product records or the actual JSON file, then reconcile all 340 IDs against the production catalogue and check for duplicate/missing IDs. Treat all null policy/availability fields as unknown. Do not set retail prices yet.

### 7. Game-account marketplace

HIRO STORE will also allow users to submit game accounts for sale. This is a separate marketplace workflow from automatic game top-ups.

**Seller submission:**
- Seller must register/sign in and submit a game, listing details, asking price, description and contact phone number.
- Each listing receives a unique public reference, for example `HIRO-ACC-000001`.
- Seller's phone number is private and must never appear in the public listing.
- Seller can view listing status: pending, approved, rejected, suspended or sold.

**Admin review:**
- New listings are hidden until an admin approves them.
- Admin can inspect seller contact details and submitted ownership evidence, approve/reject/suspend/remove listings, and record a reason.
- Admin can search by account ID, game or status and review listing/enquiry history.
- Do not expose passwords, recovery codes, email credentials or other takeover-sensitive information in public pages, logs or analytics.

**Buyer enquiry:**
- An approved listing displays its public account ID, game, description, price and approved images/details.
- The enquiry action opens WhatsApp to **+2347057484714** with a prefilled message containing the listing's exact account ID and current asking price.
- The buyer sends the message themselves; the site does not silently send messages.
- Do not include the seller's private phone number in the WhatsApp message.

**KYC and anti-recovery safeguards:**
- Identity verification and evidence of control/ownership of the game account are separate checks.
- Identity verification alone does not prevent account recovery. Require a seller declaration/contract against recovery or fraudulent resale, document the handover, retain an audit trail, provide buyer handover confirmation and support disputes/suspension.
- Prefer a privacy-preserving identity-verification provider or consent-based flow. Restrict access to identity documents, encrypt them, define retention/deletion and provide a privacy notice and lawful basis. Do not store identity-document images in ordinary listing records.
- Confirm each game's publisher terms before enabling account transfers; some publishers restrict or prohibit account sales.

## Current architecture and implementation

- Backend: Node.js CommonJS + Express 5.
- Database: SQLite via `better-sqlite3`.
- Frontend: Next.js 15 / React 19 in `storefront-next/`.
- Nexus client: `lib/nexus-client.js`.
- Nexus order persistence/webhook event store: `lib/nexus-order-store.js`.
- Production read-only client: `lib/nexus-production-readonly.js`.
- Nexus integration notes: `docs/NEXUS_SANDBOX.md`.
- Local environment secrets belong in the untracked root `.env`.
- Existing legacy Paystack/payment references and historical records must be preserved unless the user explicitly approves a carefully scoped migration/removal.

## Nexus sandbox work completed

- Sandbox base: `https://nexus-sandbox.amadeustech.dev`; production base: `https://nexus.amadeustech.dev`.
- Auth header: `Authorization: Shop <shopId>:<token>`.
- Sandbox catalogue returned 2 games, 6 categories and 30 products, with only test fixtures rather than MLBB catalogue entries.
- Sandbox balance reported USD 1,000 at the time of testing.
- Test order 238 completed for USD 0.515; repeating the identical request with the same `externalId` returned the same order (idempotency).
- Pending-success order 240 transitioned from pending to completed.
- Pending-fail order 241 transitioned from pending to failed with `PROVIDER_ERROR`.
- Immediate deterministic failure returned HTTP 503 `PROVIDER_ERROR`; invalid credentials returned HTTP 400 `INVALID_CREDENTIALS`.
- Nexus client, SQLite supplier-order/webhook-event persistence, raw-body HMAC verification, duplicate-event handling, out-of-order status protection and admin reconciliation endpoints have been implemented.
- Webhook end-to-end callback verification against a reachable callback remains pending.
- Current Nexus order client remains sandbox-locked; production order creation is not approved.

## Latest test feedback

User previously reported:
- `node --test tests/nexus-client.test.js`: 7 passed, 0 failed.
- All 14 Nexus tests passed (7 client + 7 store).
- `npm test`: 20 total, 18 passed, 2 failed. The two failures were legacy rewards/FZR issues:
  - `tests/rewards-ledger.test.js`: missing module `../lib/fzr-catalogue`.
  - `tests/rewards-schema.test.js`: rewards schema block must exist.
- Syntax checks passed for `server.js`, `lib/nexus-client.js` and `lib/nexus-order-store.js`.
- `git status --short` previously showed only `D docs/IMPLEMENTATION_STATUS.md`; this is an intentional user-owned deletion. Do not restore it.
- Do not delete FZR/rewards data or code blindly. Audit dependencies and clarify scope; preserve historical records unless explicitly approved.

## Exact handover point — 2026-12-17

**Repository:** `goodluckchila2007-beep/hiro-store`  
**Branch:** `feature/nexus-v3-sandbox`  
**Local Windows path:** `C:\Users\DELL\Downloads\hiro-store`

Completed:
- Nexus sandbox client, lifecycle tests and order persistence/webhook code.
- Dedicated production read-only catalogue inspector; user reported its 5 targeted tests passed.
- Production catalogue inspection confirmed 340 MLBB products across 33 categories and USD supplier pricing (USD confirmed by Nexus developer).
- MLBB region-card and server-side region validation requirements decided.
- 123 product objects are accounted for from the pasted batches recorded in this conversation, but this is only a partial review of the 340-product catalogue.

Next, in order:
1. Reconcile the remaining 217 product records (or obtain the JSON file) and compare all 340 unique product IDs against the production report.
2. Create a normalized catalogue snapshot in the repo only after the complete dataset is available; retain exact USD precision, product IDs, amountType, deliveryData, metadata and policy fields.
3. Resolve region eligibility for default/unqualified and region-specific products with authoritative Nexus policy data. Unknown/null policy means not saleable until verified.
4. Confirm code-product fulfilment requirements with Nexus.
5. Agree USD/NGN FX source/update cadence, gateway costs, platform margin and rounding rules before retail pricing.
6. Complete Nexus webhook end-to-end verification.
7. Integrate Monnify sandbox with server-side verification and idempotent webhooks.
8. Gate Nexus order creation on verified customer payment; implement customer order tracking.
9. Build the full region-aware MLBB storefront, account marketplace and admin tools.
10. Audit legacy FZR/rewards failures without deleting historical data; run the full test suite and production build.
11. Obtain explicit user approval before any production order, production checkout, merge or deployment.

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

- [ ] All 340 MLBB products reconciled by exact unique product ID.
- [ ] Region policy, availability and via-code fulfilment requirements verified.
- [ ] NGN retail pricing and margin policy agreed.
- [ ] Nexus sandbox lifecycle, webhook signature, idempotency and reconciliation tests pass.
- [ ] Monnify sandbox payment verification and webhook handling pass.
- [ ] Supplier orders can only be created after verified customer payment.
- [ ] Region-aware MLBB catalogue and customer top-up workflows are complete.
- [ ] Game-account marketplace, KYC/ownership safeguards and admin moderation are complete.
- [ ] Admin dashboard and audit trail are complete.
- [ ] Full test suite and production build pass.
- [ ] User explicitly approves production ordering, checkout, merge and deployment as separate decisions.

**Safety status:** Production catalogue inspection was read-only. No production order has been placed, no production settings changed, no production credentials are stored in the repository, no merge to the main branch has been made, and no deployment has occurred.


### 8. MLBB storefront region and product-family expansion (2026-12-17)

- Expanded the storefront from Global and Philippines to 11 distinct regional destinations: Global, Philippines, Indonesia, Malaysia, SGMY, Singapore, Brazil, Russia, Turkey, United States and Vietnam.
- Region cards now show a prominent warning, a product-family summary and a catalogue state. Packs, Pass, Pass & Membership and Other products are included in the relevant region group where those supplier categories exist.
- SGMY, Singapore and Malaysia remain separate destinations. The SGMY warning asks customers to verify account eligibility and does not claim that SGMY is interchangeable with either Singapore or Malaysia.
- Added a separate locked Code Products destination for Russian code products and generic code products. These products do not receive the standard Player ID / Server ID form because their supplier records have no deliveryData and need a distinct fulfilment workflow.
- Added a separate locked Region Unconfirmed destination for the unqualified `mlbb:diamonds` and `mlbb:pass` supplier categories. Their region is not inferred from their IDs.
- Preserved exact supplier category IDs in `storefront-next/lib/catalogue.ts`. Global and Philippines remain the only currently enabled storefront categories; all newly added destinations remain non-purchasable until their eligibility, fulfilment, retail price and admin activation are verified.
- Expanded the public `/api/products` allowlist to recognize the new storefront destination IDs. The endpoint still returns only database products marked available. This change does not import the 340 supplier records or make unknown products available.
- **Not done:** supplier-to-store database import/mapping, per-product policy verification, admin category activation, NGN retail pricing, server-side account-region eligibility checks and the code fulfilment workflow.
- No production Nexus order, payment, production setting, deployment or live customer record was changed. No merge was performed.


### 9. Storefront redesign — first visual pass (2026-12-17)

- Started a shopping-first visual refresh on `feature/nexus-v3-sandbox`: premium dark navy surfaces, electric-lime action colour, clearer hierarchy, rounded navigation and cards, improved desktop grid density and mobile breakpoints.
- Updated homepage copy to focus on finding a game, checking the account region and shopping with clarity.
- Preserved existing cart, account, wishlist, support chat, Trustpilot embed, category selection, region warnings and purchase gating. This is a presentation pass; it does not enable new regions or change checkout/Nexus behaviour.
- Current storefront still has a single MLBB artwork asset in the regional feature; broader per-game artwork and a full visual QA pass remain follow-ups.
- Nexus production access remains read-only. Awaiting the user's requested developer confirmation for additional regional eligibility; do not activate new regions until authoritative confirmation and product-level checks are received.
- Validation still required: install/build, browser desktop/mobile review and existing API/test suite. No deployment, merge or production transaction was performed.
