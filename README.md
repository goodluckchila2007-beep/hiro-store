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
- **Current integration approach:** production Nexus is used only for the dedicated, read-only customer Player ID check; the 340-product production catalogue snapshot was inspected read-only. Nexus order creation/fulfilment and Monnify checkout remain disabled. Optional Admin diagnostics may still use the isolated sandbox client.
- **Payments:** Monnify sandbox API client foundation is implemented; checkout/payment-attempt persistence and webhook routes remain pending.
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

### 6. Production MLBB mapping snapshot and validation (2026-12-17)

The complete read-only production catalogue mapping is committed as `mlbb-products-mapping.json`. It contains 340 records across 33 exact Nexus supplier categories.

Automated structural validation:
- 340 records and 340 unique product IDs; no duplicate IDs.
- All 340 supplier prices are positive finite USD values.
- Every record retains the source keys: `id`, `name`, `priceUSD`, `categoryId`, `amountType`, `deliveryData`, `countryPolicy`, `regionRestriction`, `available` and `metadata`.
- 324 records have the standard `player_id` and `server` delivery fields; 16 records have an empty `deliveryData` array and require a separate code/fulfilment workflow.
- 338 records have unknown/missing release status; one is explicitly released and one explicitly not released.
- All 340 records have unknown availability (`available: null`); none is confirmed available or unavailable by that field.
- Only 11 records contain any region/policy evidence; null policy fields remain unknown and must not be treated as global.
- Two code products use variable amount selection; the 14 Russian code products are fixed-amount but have no delivery fields.

This is a structurally validated source snapshot, **not approval to publish all products**. Do not infer region eligibility from null fields or product IDs. Preserve exact supplier IDs and USD source prices. The 11 region destinations plus the separate locked Code Products and Region Unconfirmed destinations cover all 33 source supplier categories. New regional purchase activation remains blocked pending authoritative Nexus developer confirmation, product-level availability/release checks, fulfilment verification and approved NGN retail pricing.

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
**Local Windows path:** `C:\\Users\\DELL\\Downloads\\hiro-store`

Completed:
- Nexus v3 sandbox API client, sandbox hostname lock, order/webhook persistence, HMAC verification, duplicate/stale event handling and admin reconciliation endpoints.
- Production catalogue inspection using the dedicated read-only client. It requested only the production catalogue endpoint; no production order, balance request or setting mutation was performed.
- Complete 340-product / 33-category MLBB mapping committed and structurally validated. All 340 records remain unverified for availability; policy nulls are not eligibility.
- Storefront has 13 MLBB destinations. Global and Philippines retain their existing enabled UI status; all additional regions are setup-only; code and unconfirmed-region groups are locked.
- First visual storefront refresh pushed: premium navy/lime styling, improved card hierarchy, responsive grid refinements and revised shopping copy. Existing customer interactions and purchase gating were preserved.

Current next steps:
1. Finish visual QA and run the Next.js production build plus existing test suite. Do not deploy.
2. Build a backend-only, auditable Nexus catalogue snapshot/import layer that preserves exact supplier IDs, USD prices, amountType, deliveryData and policy metadata without making unknown products purchasable.
3. Await Nexus developer confirmation for the additional regions requested by the user. Verify exact product-level region eligibility, release status, availability and code fulfilment before activation.
4. Agree USD/NGN FX source and refresh cadence, gateway costs, margin and rounding before setting retail prices.
5. Complete reachable sandbox webhook end-to-end verification.
6. Integrate Monnify sandbox payment verification and idempotent webhooks; only then consider supplier order creation after verified payment.
7. Add server-side region/account compatibility enforcement before enabling any newly verified region.
8. Audit the existing legacy rewards/FZR failures without deleting historical records; run the complete tests and build.
9. Obtain separate explicit approval before production checkout/orders, merge or deployment.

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

### 10. Nexus catalogue preflight tooling (2026-12-17)

- Added `lib/nexus-catalogue-mapping.js` with an explicit mapping from all 33 source supplier category IDs to the 13 storefront destinations. It does not infer account eligibility from product IDs.
- Added `npm run nexus:catalogue:validate` and `tests/nexus-catalogue-mapping.test.js` to validate product IDs, source category coverage, USD prices, direct-top-up delivery fields and the separate code fulfilment set.
- The preflight deliberately treats unknown availability/release status as non-saleable. A product requires explicit region approval, fulfilment approval and a positive approved NGN retail price before the eligibility helper can return true.
- Added `.github/workflows/branch-validation.yml` to run the focused Nexus tests, catalogue preflight and storefront build on pushes/PRs to this branch. No workflow run has been observed yet; build/test status remains unverified until Actions reports a result.
- This is a validation/preparation layer only. It does not import records into the live `products` table, publish offers, create Nexus orders, enable checkout or alter production.

### 11. Storefront utility audit and customer support completion pass (2026-12-17)

- Audit found the general API rate limiter was declared but never mounted. It is now applied to `/api` routes; customer and admin support message POST routes also have a separate 12-message / 10-minute limiter.
- Audit found `server.js` referenced `getCategory` and `normalizePlayerFields` without defining or importing either helper. Added `lib/game-categories.js` and wired both helpers into the backend. All 13 storefront destinations are recognized; code and unassigned destinations do not accept Player ID / Server ID fields.
- Added additive `lib/support-store.js` schema initialization for `support_conversations` and `support_messages`, including foreign keys and indexes. This fixes fresh-database support setup without deleting or rewriting existing complaints, orders or customer records.
- Customer support now reloads the latest conversation even when it is resolved; a customer message after resolution starts a new open conversation. Admin replies reopen the selected conversation. Admin message endpoints validate IDs, enforce the 3,000-character limit and return 404 for missing conversations.
- Added a responsive admin support inbox inside the protected `/admin` dashboard, using the existing admin-session API. It supports Open/Resolved/All filters, message history, replies, resolve/reopen actions and order references.
- Saved-game-account category selection now excludes code and region-unconfirmed destinations that do not take player/server details.
- Corrected storefront copy that claimed instant checkout and secure payments while checkout is intentionally unavailable. The checkout button is now disabled until the payment and Nexus flow is ready.
- Kept the legacy failed/cancelled-order complaint workflow and its records intact; it is not removed as part of this cleanup.
- Added SQLite-backed support-schema and backend-category tests and included them in branch CI. GitHub Actions run `50062805284` completed successfully: focused Nexus/support/category tests, the 340-product catalogue preflight and the Next.js production build all passed. This is CI verification, not a live staging support test. No production changes or deployment.


## Admin console and game-account marketplace (2026-12-17)

- Added protected /admin console using /api/admin/session and existing admin APIs for overview analytics, orders, customers, coupons and settings. Support inbox is reachable only from the Support section inside the admin dashboard.
- Removed the floating support chat and Help & Support tab from customer storefront/account UI. Existing support APIs, conversation history and admin inbox remain; no support records were deleted.
- Added /sell-account seller submission and /accounts public buyer marketplace. Listings receive unique HIRO-ACC references and stay pending/private until approved.
- Added additive game_account_listings and game_account_listing_events SQLite tables. Seller phone and ownership evidence are exposed only to authenticated admin review; seller own-listing response omits these private fields.
- Admin approval is gated on separate identity verification, ownership evidence review and game transfer-policy confirmation. Current identity check is manual/external admin attestation; no KYC provider or secure identity-document vault is integrated. Listing form does not collect identity-document images, passwords, recovery codes or email credentials.
- Public marketplace responses contain approved listings only. WhatsApp enquiry opens +2347057484714 with exact listing reference and displayed asking price; seller phone is not exposed.
- No production orders, payments, settings or deployment were touched. No merge or production release was performed.
- Still required: run full tests and frontend build; test registration, seller submission, admin review gates, public visibility, WhatsApp enquiry and admin support inbox against staging. No CI/build result is claimed until observed.


### Verification update — admin console and account marketplace

- GitHub Actions run 50066436361 passed on commit 4dacc7d34c18e46db893036f0b4c99b34b14e410: focused Nexus/support/category tests, Nexus catalogue structural validation and Next.js production build.
- The admin sign-in link returns to /admin after successful account login using the next=admin redirect.
- Admin catalogue and reports views are read-only. Retail pricing and region availability remain unchanged because pricing/eligibility decisions are not authorised by this work.
- This CI result is not a full end-to-end test: authenticated browser flows, a staging database migration, seller review workflow, WhatsApp handoff and real identity verification provider remain unverified/not integrated. The full legacy npm test suite has not been rerun; previously documented FZR/rewards failures remain separate work.


### Customer support access correction

- Customer support is customer-facing again at `/support`, linked from the storefront navigation and the signed-in player account sidebar.
- Customers must sign in to create and view their private support conversation. Messages use the existing `/api/support/conversation` endpoints and are handled in the protected Support section inside `/admin`.
- The storefront floating chat widget remains removed; support is a dedicated page rather than a floating overlay. Existing support records are preserved.
- The customer support page and navigation have been added to the `feature/nexus-v3-sandbox` branch. CI is running for these changes; no production deployment was made.


### Authentication, admin and game-account marketplace completion pass

- Added Next.js customer email-verification and password-reset routes at `/verify-email` and `/reset-password`; verification and reset emails now point to these app routes instead of the legacy static HTML pages.
- Customer registration and sign-in now expose a resend-verification path when the initial email cannot be delivered or the customer tries to sign in before verification. Signup responses explicitly report whether the verification email was sent.
- Centralised cryptographically random token creation, SHA-256 token hashing and atomic single-use token consumption. Verification and password-reset tokens expire, cannot be replayed, and account updates roll back if token consumption fails.
- Password reset links remain short-lived (30 minutes); email verification links remain short-lived (60 minutes). Unknown-account password reset and verification resend responses do not disclose account existence.
- Added persistent buyer enquiry records. Only signed-in customers with verified email may enquire, only about approved listings, and sellers cannot enquire about their own listings. Admins can view enquiries and track them as new/contacted/closed. Existing WhatsApp enquiry links remain available.
- Extracted additive game-account marketplace schema and public-listing projection into `lib/game-account-store.js`. Public listings are selected from approved rows only and the public projection deliberately excludes seller phone, ownership evidence and KYC references.
- Added three distinct approval evidence references: external/in-person identity or KYC case, account ownership review, and official HTTPS game transfer-policy source. Admin approval is blocked unless all three checks are marked complete and each has a non-empty evidence reference. Review references and actions are recorded in listing audit history.
- Admin now has a Buyer Enquiries workspace, and seller moderation shows private evidence summaries, review references and audit history. Support remains available to customers at `/support` and to authorised staff only inside `/admin`.
- Added database-backed tests for registration-to-verification state, single-use verification/reset tokens, rollback on failed account updates, expired tokens, seller listing privacy, additive schema migration, approved-listing enquiry rules and approval evidence requirements.
- **KYC limitation:** this is an auditable manual KYC gate, not an integrated identity-verification provider. No government ID images or sensitive identity documents are collected or stored. Before production marketplace launch, choose and integrate a KYC provider or approve a secure documented in-person verification process, with data-retention and privacy rules.
- **Still required:** live SMTP delivery testing, staging browser walkthroughs with separate customer/seller/admin accounts, and real KYC provider selection/integration. CI verifies code and builds, not deliverability or identity checks.
- No production database, customer account, payment, supplier order, setting, deployment or merge was changed.


### Verification update — auth and marketplace completion pass

- GitHub Actions run [50071075178](https://github.com/goodluckchila2007-beep/hiro-store/actions/runs/50071075178) passed on the current branch: Express syntax check, focused Nexus/support/category/auth/marketplace tests, catalogue preflight and Next.js production build.
- Added database-backed coverage for registration-to-verification state, password reset, expiry, one-time token consumption and rollback; marketplace tests cover private seller data, public approved-only listings, buyer enquiry restrictions and schema migration.
- This is automated CI plus isolated in-memory database testing. It is not a live SMTP delivery test or an authenticated staging browser walkthrough.
- The full legacy `npm test` suite has not been claimed as passing; its previously documented FZR/rewards legacy failures remain separate work.


## Game-account sale transactions — implementation update (2026-12-17)

- Replaced the buyer-enquiry-first marketplace CTA with a bank-transfer purchase entry point. Approved listings can start a private transaction only for a signed-in, email-verified customer who is not the seller.
- Seller submissions now require private bank name, account name and account number, a bank-account-name match against the customer's profile name, and explicit acceptance of the 10% seller fee. The accepted fee basis points and acceptance timestamp are stored with the listing. Manual KYC must still independently verify identity and the bank account name; a profile-name match is not proof of identity.
- The fee is deducted from the sale price. For a ₦100,000 transaction, the buyer amount is ₦100,000, HIRO STORE fee is ₦10,000 and seller proceeds are ₦90,000. The split is snapshotted when the transaction is created.
- Added additive transaction, private-room message and audit-event tables. A listing is reserved when a transaction starts, preventing a second buyer from creating a competing active transaction. A buyer may cancel only before submitting payment evidence, which releases the reservation.
- Buyers see the configured HIRO STORE bank details and exact amount. They submit a bank transfer reference and a receipt-evidence reference. The transaction remains awaiting admin verification; receipt references/screenshots are not treated as proof of funds.
- Admin can inspect buyer/seller contact details and payout bank details, record independent incoming-funds verification, and only then open the private buyer/seller transaction room. Seller handover and buyer receipt/control confirmations are separate actions.
- Admin final approval is required after the buyer confirms receipt/control. Payout is a manual bank transfer; admin must record the payout reference to mark it released. Disputes pause payout and require an audited admin resolution. No payment gateway, bank API, escrow service, or automatic payout integration is active.
- Added the account-sale transaction workspace to the /admin dashboard, including configurable HIRO STORE company bank details, transaction review, manual payout-reference recording and audit history. The customer transaction centre is /account/game-account-transactions.
- The existing customer support inbox is now selectable inside the /admin dashboard workspace; the separate admin support route has been removed. Customer support at /support remains available.
- Added automated tests for the 10% split, immutable transaction bank/fee snapshots, duplicate active transaction prevention, missing company bank configuration and additive schema migration.
- NOT YET PRODUCTION-READY: secure receipt file upload/storage is not connected; the current form stores only a receipt evidence reference. The company bank account has not been configured. KYC remains manual and no identity provider or secure identity-document vault is integrated. No real bank statement verification, payout, WhatsApp notification, SMTP delivery, or staging browser walkthrough has been performed.
- No production database, customer account, live payment, supplier order, payout, production setting, deployment or merge was changed. These changes are limited to the development branch.


### Account-sale reservation and cancellation refinement

- Starting a purchase now changes the listing to `reserved`, so it disappears from the public approved-only catalogue while payment/handover is in progress. Duplicate buyers receive a conflict instead of creating competing transactions.
- The buyer can cancel only while the transaction is still `awaiting_transfer`; this releases the reservation. Once transfer evidence is submitted, cancellation requires admin dispute resolution.
- Final payout changes a reserved listing to `sold`. An admin dispute cancellation returns the reserved listing to approved availability.
- CI was previously green on the initial transaction implementation. The latest reservation/cancellation refinement is awaiting its own CI run; do not treat the earlier run as verification of these later commits.


### Seller bank-detail review and audit note

- Seller payout bank details are included in the protected admin listing-review response and shown in the manual KYC review workspace. They are not part of the public listing projection or the seller's public-facing listing response.
- Seller submission audit history explicitly records acceptance of the 10% fee (1,000 basis points). The listing also stores the accepted fee basis and timestamp. Admin must still compare the bank account name with independently verified identity evidence; matching the customer profile name alone is insufficient.
- Latest UI/API refinements after the earlier green workflow run have not yet been independently validated by a completed CI run.


### Final development-branch handover note

- Transaction creation and listing reservation now execute in one SQLite transaction, so a failed reservation rolls back the transaction record instead of leaving an inconsistent partial state.
- Buyer cancellation, dispute cancellation and successful payout each release or close the listing reservation through their corresponding audited state transition.
- The latest reservation, cancellation, seller bank-review and atomicity refinements were committed after the previously observed successful CI run. A fresh CI run for the latest head has not yet been observed; the earlier green run does not certify these later commits.


### Verification record — initial account-sale implementation

- GitHub Actions run 50075037885 passed on commit `e5f90e141abdb977ff6db4f1ce0f52852c331b01`: Express syntax check, focused Nexus/support/auth/marketplace tests including `game-account-transactions.test.js`, Nexus catalogue preflight, and Next.js production build all passed. Run: https://github.com/goodluckchila2007-beep/hiro-store/actions/runs/50075037885
- This run predates the later listing-reservation/cancellation refinements, seller bank-detail display and atomic transaction-creation refinement. Those later commits have not yet had a completed CI run observed.


## Admin dashboard access and UI polish (2026-12-17)

### Admin sign-in

- Added a dedicated administrator sign-in page at `/admin/login`; the dashboard at `/admin` now directs unauthenticated visitors there.
- Added server-only environment settings: `ADMIN_USERNAME`, `ADMIN_NAME`, and `ADMIN_PASSWORD`. The username must be 3–64 letters, numbers, dots, underscores or hyphens; the password must be at least 14 characters.
- At server startup, the configured admin is provisioned as an administrator user. Only a bcrypt password hash is stored in SQLite; the raw password is not sent to the browser or written to the repository. The dedicated login endpoint compares the supplied username and password on the server and regenerates the session on successful login.
- Added an admin sign-out action. Existing `requireAdmin` protection remains on admin APIs.
- Configure these values in the hosting provider's private environment settings (and in an untracked local `.env` for development). Never put real credentials in `.env.example`, source code, Git commits, or any `NEXT_PUBLIC_*` variable. The example file leaves the admin username and password blank intentionally; set them only in your untracked local `.env` or private hosting environment.
- If these variables are absent, the dedicated admin login stays disabled. No default production password is supplied.

### Design and responsive layout pass

- Added a dedicated customer transaction-centre visual system for `/account/game-account-transactions`: clearer transaction list and detail hierarchy, transfer/payment information panels, fee split, private room, form controls, status messaging and responsive single-column mobile layout.
- Refined the seller listing form at `/sell-account`, including a prominent red 10% seller-fee notice, acceptance checkbox, private bank-detail form styling, focus states and responsive layout.
- Refined the admin operations shell and transaction/payout workspace: sidebar states, top bar, sign-out action, bank settings form, transaction cards, fee summary, private party/bank information, audit history, action buttons, tables and responsive stacking.
- Kept the existing Support inbox available as an Admin dashboard section, with no separate `/admin/support` route. Customer support remains available at `/support`; the customer support workflow and records are not removed by this styling pass.
- Added a dedicated dark HIRO STORE admin login design. The admin console and customer marketplace operations screens retain their light operational surfaces for legibility, while the sign-in page uses the dark navy/lime brand palette.
- CSS and component changes are implemented, but a human desktop/mobile browser visual review is still required. Responsive CSS is not a substitute for device testing.

### Current implemented areas

- Customer registration, login, email verification and password-reset routes with hashed, expiring, single-use tokens.
- Admin dashboard sections for overview, catalogue/pricing, orders, game-account listing review, buyer enquiries, account-sale transactions/payouts, customers, promotions/rewards, support, reports and read-only store settings.
- Customer support at `/support`; protected staff inbox inside `/admin` only inside the protected `/admin` dashboard.
- Customer game-account listing submission and status history at `/sell-account`; approved-only public marketplace at `/accounts`.
- Manual listing review gates for identity/KYC, ownership and official game transfer-policy evidence. This is a manual gate, not an integrated KYC provider.
- Seller bank details are private and admin-only. The seller must explicitly accept the 10% fee; it is deducted from the sale price, not added to the buyer amount.
- Bank-transfer transaction records, listing reservation, payment-evidence reference, independent admin funds verification, private buyer/seller room, separate handover/receipt confirmations, dispute pause, final admin approval and manual payout-reference record.
- Transaction creation and listing reservation are atomic in SQLite. Transaction fee/bank snapshots and workflow events are recorded for audit.
- Nexus catalogue mapping and validation tooling; supplier availability/release/policy unknowns remain non-saleable. No new supplier products or regional purchase access are enabled by this UI pass.

### Remaining work before production launch

**Must complete before real account-sale payments**
- Configure and independently confirm the official HIRO STORE company bank account in the admin transaction settings.
- Add secure receipt upload and private file storage. Current buyer submission stores a transfer reference and receipt-evidence reference only; it is not a secure file-upload workflow.
- Establish a documented bank-credit verification procedure and access controls for the staff who can confirm incoming funds and approve/release payouts.
- Manual listing review is the temporary approved process. Admin must check identity, ownership and the game's official transfer policy before approving each listing. No automated KYC provider or secure identity-document vault exists; keep a listing pending if evidence cannot be checked safely. Do not collect ID images until secure private storage and retention rules are in place.
- Test the full buyer/seller/admin lifecycle in staging using separate accounts, including cancellation, reservation release, dispute, buyer confirmation, admin final approval and manual payout record.
- Review legal terms, seller agreement, refund/dispute policy, privacy notice, prohibited-account rules and game publisher transfer-policy requirements.

**Communications and operations**
- Perform live SMTP configuration and delivery testing before launch; this is intentionally postponed during development.
- Decide whether WhatsApp notifications are needed and, if so, add them as supplementary notifications. The authoritative transaction record and confirmations must remain on HIRO STORE.
- Add staff assignment/permissions, operational alerts and security/activity review if multiple administrators will operate the marketplace.

**Nexus catalogue and digital top-ups**
- Obtain authoritative developer confirmation of exact product-level region eligibility, release and fulfilment rules. Do not infer eligibility from product IDs, category names or null policy fields.
- Build and test the approved supplier catalogue import/snapshot process. The committed mapping JSON is a source snapshot, not a published product import.
- Agree FX source/update frequency, gateway costs, margin and rounding before calculating NGN retail prices.
- Complete server-side region enforcement and payment-gated Nexus fulfilment before enabling digital top-up checkout. Code products with no `deliveryData` need a separate fulfilment/input workflow.
- Test sandbox fulfilment and webhook idempotency. Do not use production supplier credentials or create production orders during development verification.

**QA and release**
- Run a fresh GitHub Actions workflow against the latest branch head and record its result. The previously documented green transaction workflow predates the later reservation/cancellation and UI refinements; it does not certify this latest work.
- Run the focused account-sale test suite and the full legacy test suite. Previously documented FZR/rewards legacy failures remain unresolved and must be triaged without deleting historical data or bypassing tests.
- Perform authenticated browser QA at desktop, tablet and mobile widths for admin login, all dashboard sections, customer support, seller listing, transaction centre and private room.
- Test database backup/restore and migration behaviour in staging.
- Configure production secrets and SMTP only in the hosting provider's private environment; review access, logging, backups, monitoring and incident response.
- Production deployment, merge, real bank transfer, real payout, production Nexus order and live payment processing are not part of this branch work and require separate explicit approval.

### Verification boundary for this update

- This update records source changes on `feature/nexus-v3-sandbox` only.
- The admin credential provisioning/login flow and new styling still require a fresh CI run and staging/browser verification. Do not treat earlier green Actions runs as verification of this latest commit.
- No production database, customer account, company bank account, payment, supplier order, payout, production setting, deployment or merge was changed.


### Clarification: exactly two product sides and manual bank controls

- HIRO STORE has exactly two product sides: **Customer** and **Admin**. Sellers are customers using customer-side listing and transaction features; there is no seller portal or seller dashboard.
- The separate /admin/support page route has been removed. The support inbox component now lives inside the protected /admin dashboard only. Customer support remains at /support; support APIs and stored conversations remain intact.
- Company receiving-bank details are configured in the protected Admin → Account transactions & payouts section, not hardcoded in source code or committed environment files. The admin must tick an explicit confirmation after checking the Moniepoint business account details independently. Until that confirmation is saved, the purchase endpoint refuses to create new account-sale transactions.
- Manual incoming-payment verification is the current approved approach: admin checks the actual Moniepoint account credit/statement, matches exact amount and transfer details, and records the bank-credit reference plus a verification note before the system opens the private room. A buyer screenshot, SMS or receipt reference alone cannot confirm payment.
- Seller listing review remains manual for now. Admin must review identity, ownership evidence and official game-transfer policy before approval. There is no integrated KYC provider, automated identity check or secure identity-document vault. Listings should remain pending if evidence cannot be checked safely.
- Receipt-file upload is still not implemented. The current form accepts reference text only. Before accepting real uploads, choose private object storage (for example, a private S3-compatible bucket), issue short-lived signed upload URLs from the backend, restrict file types and sizes, scan files for malware, encrypt at rest, keep objects private, and authorise downloads only for the transaction participants and admins. Store only opaque object keys and audit metadata in SQLite; never use public file URLs. Do not accept identity documents through the receipt field.
- Manual payout remains admin-controlled: after seller handover, buyer confirmation and final admin review, the admin makes the bank transfer and records the outgoing bank reference. This is a manual record, not an automatic Moniepoint payout integration.
- New transaction schema fields store the independently checked bank-credit reference and admin verification note. The admin verification action requires both fields and writes an audit event.
- No company account number has been hardcoded in GitHub, source files or README. Enter and confirm it only through the protected admin bank settings in the local/staging database.




### Local customer-account testing and marketplace brand alignment

- Added an explicit development-only signup switch: set `NODE_ENV=development` and `DEV_AUTO_VERIFY_ACCOUNTS=true` in the untracked local root `.env` to create local customer test accounts without the email-verification step. The backend checks both values; production mode cannot enable the bypass. New accounts created with the switch off retain the existing verification requirement.
- The development bypass applies to newly registered accounts only. Existing pending accounts are not silently verified. The normal customer login, seller listing, buyer transaction, admin listing review and transaction state controls remain in place.
- Updated the public game-account marketplace, seller submission and account-sale transaction-centre screens to use the storefront's navy, lime and cyan brand palette rather than the previous light blue/white operations palette. The seller fee remains visibly highlighted as a fee disclosure.
- Test locally with a separate customer account. Do not enable this switch in a deployed environment. No production customer records, bank details, payments, supplier orders, settings or deployments were changed.



### Monnify sandbox client foundation

- Added a server-side Monnify API client locked to `https://sandbox.monnify.com`; it rejects live Monnify hosts and requires private `MONNIFY_API_KEY`, `MONNIFY_SECRET_KEY` and `MONNIFY_CONTRACT_CODE` values.
- The client supports Basic-auth token acquisition/caching, hosted checkout transaction initialization, server-side transaction lookup by payment or transaction reference, NGN paid-amount validation, and a constant-time SHA-512 HMAC webhook-signature helper.
- Added isolated mocked-fetch tests for sandbox host lock, credential handling, token caching, transaction initialization, verification, exact amount/status checks and webhook HMAC validation.
- **Not wired to storefront checkout yet:** cart checkout remains disabled. No payment initialization endpoint, payment webhook route, paid-order transition or Nexus fulfilment trigger has been enabled. This is intentional until pricing, order/payment persistence, and the full payment-to-fulfilment sequence are reviewed and tested.
- Monnify documents the sandbox host, API-first auth/initialization flow and server-side verification; never treat the browser redirect as proof of payment. Webhook signatures are absent in sandbox, so sandbox events must be reconciled with the verification API. Production signatures must be validated before processing.
- Next integration work: add durable payment-attempt records and idempotent payment webhook/reconciliation routes, wire the storefront to a server-calculated order total, then gate Nexus sandbox order creation strictly on server-verified Monnify payment. Do not enable production checkout or production Nexus orders.



### Nexus Admin catalogue importer and pricing workspace (2026-12-18)

- Added `lib/nexus-admin-catalogue.js` as an additive, backend-only import and approval layer for the committed production MLBB snapshot.
- Added additive columns to the existing `products` table for the exact Nexus product ID, source category, amount type, delivery fields, country/region policy, metadata, raw source JSON, API availability/release values and separate admin confirmations. Existing product rows, customer orders, retail prices and availability are preserved.
- Added protected Admin endpoints to import/refresh the 340-product snapshot, read the Nexus catalogue, save the dedicated Nexus USD/NGN rate, and update per-product pricing/approval state. Import is transactional and idempotent; supplier refresh updates supplier fields only.
- New imports start with `available = 0` and `retail_price_ngn = 0`. No product is published by import. Supplier availability confirmation from the Nexus developer is stored separately from the original API `available: null` value. Source release status remains distinct from admin release confirmation; an explicit source `isReleased: false` cannot be overridden.
- Product activation requires a positive NGN retail price, an explicitly configured Nexus FX rate, release confirmation, exact-region confirmation and fulfilment confirmation. Each product pricing/approval/activation change is written to `nexus_catalogue_audit` with the admin user ID, action, timestamp and details/evidence note.
- Admin → Catalogue & pricing now has a snapshot import/refresh action, product search and destination filter, paginated product controls, USD supplier cost, NGN supplier-cost estimate, editable retail price, estimated margin before payment fees, source metadata, delivery-field display and per-product release/region/fulfilment checks.
- Nexus FX uses a dedicated `nexus_usd_ngn_rate` setting and starts unset. It does not silently inherit the legacy store rate or assume an exchange rate. Updating the Nexus FX rate recalculates estimates only and does not change manually entered retail prices.
- Monnify fee calculation remains unconfigured pending confirmation of the merchant fee terms. The UI explicitly labels margin as before payment fees. Monnify checkout, supplier orders, automatic fulfilment and production writes remain disabled.
- Added `tests/nexus-admin-catalogue.test.js` for snapshot validation, 340-product import, disabled-by-default behaviour, supplier refresh preservation, approval gates, evidence-note requirement and audit records; the branch-validation workflow now includes this suite.
- **Verification pending:** fresh GitHub Actions run and browser QA. Do not mark the implementation production-ready until CI, local database migration/recovery, admin browser workflow and storefront gating are verified.

**Current safety state:** this code only imports the committed read-only production snapshot into HIRO STORE's local product catalogue when an administrator clicks Import. It does not call the production Nexus API, submit an order, modify Nexus settings, initialize Monnify checkout or deploy the application.



### CI verification — Nexus Admin catalogue milestone (2026-12-18)

- GitHub Actions run [#50236523631](https://github.com/goodluckchila2007-beep/hiro-store/actions/runs/50236523631) completed successfully on commit `f5d5e17afe1f1d80a66a0cf781f3fcf82106fbee`.
- Passed: Express `server.js` syntax check; focused Nexus, mapping, Admin importer, support, authentication, game-account and Monnify client tests; 340-product catalogue structural validation; Next.js production build and TypeScript checking.
- The new Admin importer tests passed, including idempotent supplier refresh, retail-price/availability preservation, disabled-by-default imports, evidence-note requirements, explicit unreleased-product blocking and audit records.
- Still required before using the local Admin import button: verify the additive SQLite migration against a copy of the user's existing local database, sign in and inspect the Admin catalogue in a browser, then perform desktop/mobile visual QA. Do not deploy or activate newly imported products as part of this verification.
- The full historical `npm test` suite has not been certified by this focused workflow; previously documented FZR/rewards legacy failures remain separately unresolved.

## Local verification and database preflight (2026-12-18 to 2026-12-19)

This section records the user's local verification work. These checks were performed against the local Windows checkout and local SQLite files; they are not GitHub Actions results and do not mean the application is production-ready.

#### Repository and dependency state

- The GitHub branch head was checked against commit `12f76051879c8ed00505a50f81949cdb0e0edec3`; the branch and that commit were identical at the time of this review.
- The local root `npm ci` completed successfully and reported zero vulnerabilities.
- The local storefront dependency install completed. The storefront initially reported two moderate audit findings; the user updated Next.js locally from `15.5.28` to `15.5.31`, after which `npm audit` reported zero vulnerabilities.
- The local storefront production build on Next.js `15.5.31` completed successfully, including TypeScript checks and generation of 14 static pages/routes. The user also set `outputFileTracingRoot` in the local `storefront-next/next.config.ts` to remove Next.js's incorrect workspace-root warning.
- **Local-only changes not yet committed to GitHub:** `storefront-next/package.json`, `storefront-next/package-lock.json` and `storefront-next/next.config.ts`. The GitHub branch still contains Next.js `15.5.28` and its existing Next config. Do not describe the local dependency/configuration changes as part of the GitHub branch until they are reviewed and committed.
- The local working tree also contains the untracked `nexus-production-catalog-report.txt` and `admin-login-local.patch`. The login patch appears redundant with the show/hide password control already present in the current login page; do not apply it blindly. The stash created before the Nexus sync remains a recovery backup and must not be dropped until local work is reconciled.

#### MLBB mapping preflight

The user ran `npm run nexus:catalogue:validate` locally. Structural preflight passed with:

- 340 products and 340 unique IDs; no duplicates.
- 340 positive USD supplier prices.
- 33 source categories mapped to 13 HIRO STORE destinations; no unmapped product IDs or categories.
- 324 standard Player ID + Server ID delivery products and 16 separate-fulfilment/code products.
- Amount types: 338 fixed-one and 2 variable/multiple.
- Source availability is unknown for all 340 records (`available: null`).
- Release metadata: 1 explicitly released, 1 explicitly unreleased and 338 unknown.
- 11 products contain policy evidence; missing policy data must remain unknown.

This is a structural preflight only. It is not supplier eligibility approval, a database import, or permission to publish products.

#### Local SQLite backup and read-only inspection

Before any database migration or import, the user created a cold-copy backup under:

`backups/pre-nexus-20261218/`

- `hiro-store.db`: 4,096 bytes.
- `hiro-sessions.db`: 12,288 bytes.
- Both copies passed Windows `fc /b` byte-for-byte comparison against their source files.
- Read-only SQLite `integrity_check` returned `ok` for both databases.
- The main database contains the existing `products`, `store_settings`, `users`, `orders`, game-account, support, wallet and other tables. The sessions database contains `sessions`.
- Existing main-database row counts observed: `products` 0, `users` 2, `orders` 0 and `store_settings` 17. No customer data or credentials were copied into this README.
- The existing `products` table has a unique constraint/index on `(category_id, offer_id)`, matching the Nexus importer's `ON CONFLICT(category_id, offer_id)` key.
- These checks were read-only. The Nexus catalogue migration and 340-product import have **not** been run against the user's real database. The backup directory is local-only and must never be committed.

#### Nexus importer approval safeguards — implemented on GitHub

The importer and focused regression tests have now been updated directly on `feature/nexus-v3-sandbox`.

- Every newly imported product now starts with `nexus_release_confirmed = 0`, even when Nexus metadata reports `isReleased: true`. Supplier release metadata and explicit Admin approval remain separate.
- On refresh, an existing release confirmation is retained only if the source release status is unchanged. If it changes, release confirmation is reset.
- Region confirmation is reset when either the source country policy or region restriction changes.
- Fulfilment confirmation is reset when the source amount type or delivery-data requirements change.
- If any of those approval-driving source fields change, the previous evidence note is cleared and the product is disabled (`available = 0`) so it cannot remain published under stale approval.
- An explicitly unreleased source product is disabled on refresh as an additional safeguard.
- If the approval-driving source fields are unchanged, existing manual retail price, availability and valid confirmations are preserved during a supplier price refresh.
- The import remains transactional and idempotent using the existing unique key `(category_id, offer_id)`. It does not enable products or assign NGN retail prices during import.
- Regression coverage now includes new-import release approval pending, unchanged-source approval preservation, country/region policy invalidation, delivery requirement invalidation, release-status invalidation, activation gates, evidence notes, audit records and explicit unreleased-product blocking.
- **Verification still pending:** the latest GitHub Actions run must pass, and the additive migration plus full 340-product import must be tested against a disposable copy of the user's verified database backup. The real local database has not been migrated or imported.

#### Current safe handover point

1. Keep GitHub as the source of truth. The importer and regression-test changes are committed on `feature/nexus-v3-sandbox`; do not independently edit these files in the local checkout.
2. Confirm the GitHub Actions result for the latest code commit. If a test fails, fix the source/tests on GitHub and rerun CI.
3. Pull the reviewed GitHub commits into the local checkout only after the user is ready to sync; preserve the existing stash and untracked report/patch.
4. Test the additive migration and complete 340-product import against a disposable copy of `backups/pre-nexus-20261218/`, never the live database first.
5. Only after that test passes, inspect the Admin catalogue. Keep products disabled, FX unset until configured, and retail prices manually controlled.
6. Do not enable Monnify checkout, Nexus supplier orders, production fulfilment or deployment as part of this catalogue verification.

No production Nexus order, production setting, live payment, customer record, payout, merge to the main branch or deployment was changed during these checks.


## Storefront interaction and Admin workspace handover (2026-12-19)

### Customer storefront interaction pass

- Added a shared ToastProvider in `storefront-next/components/ui/toast-provider.tsx`, mounted at the application root. It provides dismissible success, error and informational notifications.
- Added initial toast coverage for customer registration/login, password reset and verification-email requests, profile changes, saved game accounts, wishlist changes, cart additions/removals and the current disabled-checkout state.
- Added initial toast coverage for Admin login/logout, listing-review updates, Nexus exchange-rate saves and per-product catalogue saves. This is a first pass, not yet proof that every action in every Admin section has complete success/error feedback.
- Added card hover/press effects, catalogue entrance transitions, add-to-cart button success feedback, button shine/press effects, toast entrance motion and reduced-motion support.
- Selecting a storefront game/region card now selects that category and smoothly scrolls to the offers catalogue.
- The cart's MLBB direct-top-up flow now offers a Verify Player ID action. It sends the selected Nexus product ID and the product's required delivery fields to the backend; it does not expose the Nexus Shop token to the browser.
- The verification UI distinguishes confirmed, invalid, inconclusive and failed responses. It only displays a verified state when the backend receives an explicit positive verification result from Nexus. The account name is displayed only if Nexus returns one.
- The verification endpoint is POST /api/nexus/player-check in server.js; the client call is NexusClient.checkPlayer() in lib/nexus-client.js, using the sandbox utility endpoint /api/v3/utils/player/check.
- Player verification is a validation request only. It does not create a supplier order, charge a customer or enable checkout. Monnify checkout and Nexus order fulfilment remain disabled.

### Current player-verification issue — not resolved yet

The user tested the button locally and received:

```text
Player verification is temporarily unavailable. Please try again shortly.
```

This is the generic response returned when the backend verification request throws an error. It is not evidence that the entered Player ID is invalid. The current backend catches configuration, network, timeout and Nexus API errors and deliberately returns a generic customer-facing message.

Check the local backend terminal immediately after clicking Verify Player ID. The backend diagnostic logging has been improved to show the safe error code, HTTP status, error class, short error message and network/timeout cause. It deliberately does not log Player ID/Server ID values or credentials. Likely checks, without revealing any secret:
- Confirm the backend process has loaded the root untracked .env.
- Confirm NEXUS_SHOP_TOKEN is present in that backend process environment. Never paste or print the token.
- Confirm NEXUS_BASE_URL is https://nexus-sandbox.amadeustech.dev, not the production host.
- Confirm the local test database contains the selected product as active and has its nexus_delivery_data_json fields.
- If credentials and product state are correct, inspect the backend error status/code and confirm the Nexus sandbox supports player checking for the selected product.

Do not work around this by marking a player verified locally, hardcoding a success response, weakening the sandbox hostname lock, or calling the production Nexus endpoint. The next debugging step is to inspect the backend terminal output for one verification attempt, with credentials redacted.

### Admin Console — agreed step-by-step operating plan

The protected Admin Console currently exposes these workspace sections:

1. Overview
2. Catalogue & pricing
3. Orders & fulfilment
4. Game accounts
5. Buyer enquiries
6. Account transactions & payouts
7. Customers
8. Promotions & rewards
9. Support inbox
10. Reports
11. Store settings

The user wants to review and configure these areas one at a time. Do not bulk-change settings or assume a section is production-ready because it appears in the navigation. For each section: inspect what it currently does, explain the controls and risks in plain language, agree the intended behaviour, make one scoped change, test it locally, then record the result here before moving to the next section.

Suggested starting point after Player ID verification is diagnosed: Overview, then Catalogue & pricing, then proceed through the remaining sections in the order the user chooses. No Admin settings should be changed without the user's explicit direction.

### Latest local sync and test record

- User successfully stashed local uncommitted work with git stash push -u -m "Backup before Nexus Admin catalogue update", fast-forwarded the branch to the simplified Nexus catalogue commit, and reapplied the stash without conflicts.
- The re-applied local changes remained in storefront-next/next.config.ts, storefront-next/package.json, storefront-next/package-lock.json, plus untracked admin-login-local.patch and nexus-production-catalog-report.txt. Preserve these files and all stashes; do not reset, clean or drop them without explicit approval.
- The user's focused local command node --test tests/nexus-admin-catalogue.test.js passed all 10 tests (0 failures).
- GitHub Actions on the storefront-interaction milestone completed with both the Next.js production build and focused Nexus test job successful. This verifies the committed CI snapshot only; it does not verify local Nexus credentials, real sandbox player-check behaviour, browser animations or all Admin workflows.
- No production Nexus order, live Monnify payment, production setting change, merge to the main branch or deployment was performed.

### Immediate next steps

1. Diagnose the local Nexus player-check error from the backend terminal and verify sandbox configuration without exposing secrets.
2. Test the region-card transition, cart toast, customer auth toasts and player-check states in the local browser.
3. Begin a guided review of the Admin Console, one workspace section at a time, starting with Overview unless the user chooses another section.
4. Continue Monnify integration only after the customer top-up flow, server-side price calculation, payment persistence and sandbox verification boundaries are agreed and tested.
5. Keep the README updated after each completed section, meaningful test run, architecture decision or scope change.

**Current release boundary:** customer checkout is still unavailable; Nexus player verification is not yet confirmed working locally; supplier order creation, Monnify checkout, production Nexus writes and deployment remain disabled.

- Added safe Nexus player-check diagnostics in `server.js` (commit `38171dc3bd2274581aefce3bad6e7219e407b988`): the backend log now records a bounded error message and network/timeout cause without logging customer delivery fields or supplier credentials. Missing Shop token and a non-sandbox URL now return distinct safe error codes/messages. This improves diagnosis but does not itself prove the local player check works.

### Responsive region-first purchase flow (2026-12-19)

- Reworked the storefront purchase entry point: choosing a pack opens a compact account-details step before the item can be added to the cart. Product cards no longer add immediately or repeat Player ID and Server ID inputs.
- User ID and Server ID are remembered in sessionStorage under a key scoped to the selected game region. Details autofill for other packs in that same region during the current browser session; switching to another region uses a separate saved set. The values are not copied between regions.
- Nexus verification remains product-specific: the selected product ID is sent with the delivery fields. The buyer may continue after `verified`, `not_verified`, `check_failed`, or `unsupported`; only `verified` confirms the account. `not_found` requires correction. Changing either account field or selecting a different saved account clears the prior verification state.
- Cart rows now show pack, region, quantity and price without asking for email or phone number. The header cart icon/count remains visible, and adding a verified pack triggers a short animated accent towards the cart. Reduced-motion preferences are respected and the layout includes small-screen adjustments.
- Payment remains deliberately disabled. The cart is review-only; its submit action is disabled and no Monnify transaction is initialized. No payment can be accepted through this change.
- Historical note: the sandbox route previously returned HTTP 404 before the supplier clarified the endpoint contract and credential format. The supplier has since confirmed the route and MLBB product-level coverage; local end-to-end sandbox verification still needs to be tested. The flow must never mark IDs verified locally or treat one product's check as proof for another product.
- This is a committed source change, not yet browser-verified. Run the storefront production build and test desktop/tablet/mobile layout, region-specific session autofill, field-change invalidation, product-specific verification gating, cart animation, and the disabled payment state before treating the UI milestone as fully verified.

### Nexus player-check contract clarified by supplier (2026-12-19)

- The Nexus developer confirmed `POST /api/v3/utils/player/check`, Shop authorization (`Shop <id>:<token>`), and the request body `{ productId, deliveryData }`. The existing Nexus client already uses this route and authorization scheme; keep the project sandbox-locked.
- The official response statuses are `verified`, `not_verified`, `not_found`, and `check_failed`. Only `verified` is a confirmed account and can show the returned `username`. `not_found` blocks continuation until the buyer corrects the details. `not_verified`, `check_failed`, and HTTP 422 `unsupported` allow the buyer to continue with an explicit warning; none is presented as a verified account.
- The server now normalizes the supplier response and handles HTTP 422 as unsupported. The storefront recognizes the four documented statuses, displays the username on a verified response, and allows the documented non-confirming outcomes to continue. Product-specific verification remains the safe assumption until supplier confirms coverage per product.
- Sandbox uses the supplier's stub behavior: last digit 0 => `not_found`, 1 => `not_verified`, 2 => `check_failed`, other digits => `verified`. Sandbox checks do not establish real account validity. Limit 60 checks/minute, responses may take up to 25 seconds, and supplier cache duration is 5 minutes.
- The local environment must use the sandbox base URL and the exact Shop authorization value expected by the developer: `Shop <shop-id>:<token>` (stored in the server-side `NEXUS_SHOP_TOKEN` setting as `shop-id:token`). Never expose this value in the browser or logs. If the sandbox still returns 404, report the host, route, HTTP status, product ID, and timestamp to the Nexus developer without sharing credentials or player details.
- Payment remains disabled and is not part of this player-check integration.

### MLBB product-check coverage confirmed by Nexus (2026-12-19)

- Nexus confirmed that Mobile Legends: Bang Bang player checks are supported through the existing `POST /api/v3/utils/player/check` endpoint. Send the exact selected product ID and the same delivery fields used for that product's order: `player_id` (User ID) and `server` (Server/Zone ID).
- Coverage is per product, not blanket coverage for every MLBB item. Nexus says diamond and pass products in most of these catalogue regions are covered: Global, Indonesia, Philippines, SG/MY, Brazil, Russia, Turkey, USA and Vietnam.
- Some Malaysia and Singapore products, and voucher-code products, are not covered yet and return HTTP 422 `unsupported`. The storefront must skip the automatic check for these and allow the buyer to continue with a clear warning. Do not treat an unsupported result as verified.
- If a specific product returns `unsupported` and verification is required, send its exact Nexus product ID to the supplier for coverage review.
- The current server and storefront already send the selected product ID with its delivery data, handle `unsupported` as a non-confirming continue outcome, and keep `not_found` blocked. No broad game-level verification assumption should be introduced.


### Production Nexus player verification enabled (2026-12-19)

The Nexus developer confirmed that player checks are served by the production environment and require the production Shop credentials. Customer MLBB verification now uses:

- Host: `https://nexus.amadeustech.dev`
- Route: `POST /api/v3/utils/player/check`
- Header: `Authorization: Shop <production-shop-id>:<production-token>`
- Backend environment variable: `NEXUS_PRODUCTION_SHOP_TOKEN=<shop-id>:<token>`

The dedicated module `lib/nexus-production-player-check.js` is pinned to the production host and exposes only `checkPlayer()`. It does not expose order creation, balance reads, catalogue writes or shop-setting operations. The customer player-check route uses this dedicated client. The existing sandbox client remains isolated for optional Admin diagnostics only; its credentials are not used for customer verification.

Keep the production credential only in the untracked local `.env`; never paste it into chat, commit it, log it or expose it to the browser. A current production Shop token must be copied from **My shops** in the production Control Panel at `https://nexus.amadeustech.dev`. The full stored value is `shopId:token`; the backend adds the `Shop ` prefix.

Verification remains a validation request only. It does not create a Nexus order, charge a customer, enable checkout or trigger fulfilment. Monnify payments and Nexus supplier order creation remain disabled. The production player-check integration still requires local browser testing with the user's production Shop credentials; automated tests use fake credentials and do not call Nexus.


---

# Authoritative handover — 2026-12-19 (current state)

> **Read this section first when continuing in a new ChatGPT conversation.** Then read this entire README from the beginning, including the earlier project decisions and implementation history. This section is the latest authority where an older historical note conflicts with it. Older notes are retained as history, not as current instructions.

## 1. Exact repository and local state

- Repository: `goodluckchila2007-beep/hiro-store`
- Active branch: `feature/nexus-v3-sandbox`
- Local Windows checkout: `C:\Users\DELL\Downloads\hiro-store`
- Latest branch commit pulled by the user in this handover: `a5bf9220eaa74fb7d9ed6f28b9fb4b2fa0e05e7b` — “Document production Nexus player verification boundary”.
- The user successfully ran `git pull --ff-only origin feature/nexus-v3-sandbox`. It fast-forwarded from `adbfb05` to `a5bf922`; the five files in the pull were `.env.example`, `README.md`, `lib/nexus-production-player-check.js`, `server.js` and `tests/nexus-production-player-check.test.js`.
- Immediately after the pull, `git status --short` showed the following **local work still present**:
  - Modified: `storefront-next/next.config.ts`
  - Modified: `storefront-next/package-lock.json`
  - Modified: `storefront-next/package.json`
  - Untracked: `admin-login-local.patch`
  - Untracked: `nexus-production-catalog-report.txt`
- Preserve all five items. Do not reset, checkout over, clean, delete, overwrite, or blindly apply the local patch.
- Five existing stashes were reported and must be preserved:
  - `stash@{0}`: Backup before MLBB verification update
  - `stash@{1}`: Backup before verification diagnostics update
  - `stash@{2}`: Backup before storefront interaction update
  - `stash@{3}`: Backup before Nexus Admin catalogue update
  - `stash@{4}`: Backup before Nexus admin catalogue sync
- Do not run `git stash pop`, `git stash drop`, `git reset --hard` or `git clean`. GitHub branch is the source of truth for committed code; the local files and stashes are user-owned work/recovery points.
- The user's local package adjustments previously showed Next.js `15.5.31`, React/React DOM `19.1.0` and Sharp `0.35.5`; the local Next config sets `outputFileTracingRoot` to the repository root and `images.unoptimized: true`. Do not discard these adjustments without reviewing why they were made.

## 2. Immediate task: complete Nexus customer Player ID verification

The supplier has clarified that the player-check endpoint is on **production**, not sandbox. This is a deliberate exception for account validation only. It does not authorise production orders or fulfilment.

**Exact supplier contract**
- Production host: `https://nexus.amadeustech.dev`
- Method/path: `POST /api/v3/utils/player/check`
- Full URL: `https://nexus.amadeustech.dev/api/v3/utils/player/check`
- Header format: `Authorization: Shop <shopId>:<token>`
- Body format:
  ```json
  {
    "productId": "mlbb:diamonds-indonesia:3",
    "deliveryData": {
      "player_id": "123456789",
      "server": "1234"
    }
  }
  ```
- `player_id` is the User ID; `server` is the Server/Zone ID.
- Production Shop ID/token must be copied from the production Control Panel at `https://nexus.amadeustech.dev` → My shops. A sandbox token and a production token are not interchangeable. A regenerated token invalidates the old one.
- Store the combined value as `NEXUS_PRODUCTION_SHOP_TOKEN=shopId:token` in the untracked root `.env`. The code adds the `Shop ` prefix. Never paste, print, log, commit or send the token to ChatGPT. Do not ask the user to reveal it.
- `NEXUS_BASE_URL` and `NEXUS_SHOP_TOKEN` are for optional isolated sandbox Admin diagnostics only. They do **not** control customer Player ID verification. The customer verification client is pinned to production and reads only `NEXUS_PRODUCTION_SHOP_TOKEN`.
- The user has already confirmed that they copied the normal production Shop credentials from the normal production Control Panel. The remaining task is to configure the dedicated environment variable locally and test safely.

**Implementation committed on GitHub**
- `lib/nexus-production-player-check.js` creates a client pinned to `https://nexus.amadeustech.dev`.
- The returned frozen client exposes only `checkPlayer(productId, deliveryData)`. It does not expose order creation, balance, catalogue, or settings operations.
- `server.js` now routes customer player checks through this dedicated production-only client. The older sandbox client remains separate for optional Admin diagnostics.
- `tests/nexus-production-player-check.test.js` uses a fake token and fake fetch to test the production host, Shop header/body and absence of order-creation capability. It does not call the live Nexus API.
- `.env.example` and this README document the separation.
- Commits in the implementation sequence:
  - `3adc7091b9c65641dd6c3c1170ce25fffecede7f`
  - `5d4a91d9c8a1918ae0f2027f3979ed0abd7474c8`
  - `d78afc6c28d636b0baa83d82ebde384555801e85`
  - `bfc3b810bb9b2fd4efa1c15b987ae0e3ee57e7eb`
  - README boundary update: `a5bf9220eaa74fb7d9ed6f28b9fb4b2fa0e05e7b`

**Next local steps — do these in order**
1. Do not change or reveal credentials in chat. Open the local file:
   ```cmd
   notepad C:\Users\DELL\Downloads\hiro-store\.env
   ```
2. Add/update only this line using the current production Shop ID and token copied privately from Nexus:
   ```dotenv
   NEXUS_PRODUCTION_SHOP_TOKEN=PRODUCTION_SHOP_ID:CURRENT_PRODUCTION_TOKEN
   ```
   The words above are placeholders; replace them locally. Do not add quotes or the literal `Shop ` prefix. Keep the whole value on one line. Leave the sandbox token blank if sandbox Admin diagnostics are not being used.
3. Start the backend and storefront using the project's established local test setup. For an isolated backend test, the previously used disposable setup was:
   ```cmd
   cd /d C:\Users\DELL\Downloads\hiro-store\backups\nexus-disposable-test\admin-ui-run
   set NODE_ENV=development
   set PORT=3100
   set FRONTEND_ORIGIN=http://localhost:3001
   set SESSION_SECRET=hiro-local-disposable-test-session-2026-very-long-random-secret
   node ..\..\..\server.js
   ```
   In a second CMD window:
   ```cmd
   cd /d C:\Users\DELL\Downloads\hiro-store
   set NEXT_PUBLIC_HIRO_API_BASE=http://localhost:3100
   npm --prefix storefront-next run dev
   ```
   Confirm the correct disposable database is being used before testing. Do not accidentally point the test at the main customer database.
4. In the storefront, choose a standard released MLBB product with the normal `player_id` and `server` fields, such as `mlbb:diamonds-indonesia:3`. Test one real account check only as needed. This is a production **validation** request, not a purchase.
5. If it returns 401, do not ask the user to share the token. Check privately that the backend loaded the root `.env`, that `NEXUS_PRODUCTION_SHOP_TOKEN` is present and contains a colon, and that the token is current and from production My shops. Safe diagnostics may report only whether the variable is present and whether it has the expected `shopId:token` shape.
6. If the supplier still reports 401, collect only: exact URL, redacted header shape such as `Authorization: Shop 123:***` (the ID may also be masked if preferred), and request time. Never include the actual token, Player ID or Server ID in a support message.
7. The backend previously printed an SMTP verification warning during local startup. Treat that as a separate email configuration issue unless the player-check route itself reports an SMTP-related failure.

**Player-check result rules**
- `verified`: only this status confirms the account; show the supplier-returned username/nickname only when present.
- `not_found`: block adding the item until the buyer corrects User ID and Server ID.
- `not_verified`, `check_failed`, and HTTP 422 `unsupported`: allow the buyer to continue only with a clear warning; do not label the account verified.
- Checks are product-specific. Never assume that one product's result proves another product.
- Supplier-confirmed coverage includes many MLBB diamond/pass products in Global, Indonesia, Philippines, SG/MY, Brazil, Russia, Turkey, USA and Vietnam. Some Malaysia/Singapore products and voucher-code products may return `unsupported`. The exact product response is authoritative.
- Supplier limits previously communicated: 60 checks per minute per shop, up to 25 seconds response time, five-minute cache. Do not add retry loops that could exceed the rate limit.
- Sandbox's deterministic last-digit test behaviour is historical only and is **not** a substitute for production verification.

## 3. Customer storefront requirements — preserve these decisions

The user wants the Nexus top-up catalogue and purchase flow completed before spending time on the account marketplace or Admin redesign.

**Region-first purchase flow**
- Customer chooses the game/region first, then a pack/product.
- Ask for User ID and Server ID once in the account-details step, not repeatedly on every product card.
- Remember the entered pair only for the current browser session and only within the same selected region. Switching region must not reuse the previous region's details.
- A product check sends that exact Nexus product ID and the saved delivery fields. Verification state must be invalidated if either ID changes or the selected account changes.
- Show the verified nickname only for an explicit `verified` supplier response.
- A product may be added to cart only according to the result rules above.
- Cart rows show the product/pack, region, quantity and price. Do not ask for buyer phone number or email as part of this cart flow.
- Keep a single visible cart icon/count. The short item/diamond-to-cart animation is desired; respect reduced-motion preferences and maintain responsive desktop/tablet/mobile behaviour.
- Do not duplicate User ID/Server ID fields on each product card.
- Payment remains disabled. Cart is review-only; no Monnify transaction should start and no customer should be told that payment works.

**Catalogue and product safety**
- Production snapshot: 340 MLBB products across 33 supplier categories; supplier currency USD.
- Preserve exact supplier product IDs, category IDs, prices and all source metadata.
- 324 products use the standard `player_id` + `server` fields. 16 products have no `deliveryData` and need a distinct code/voucher fulfilment flow. Do not force those 16 into the normal account form.
- The mapping has unknown availability for all 340 products, 338 unknown release statuses, one explicitly released and one explicitly unreleased. Unknown country policy is not proof of global eligibility.
- New regional categories and products must remain locked until product-level availability, release, region policy, fulfilment and retail pricing are explicitly confirmed.
- Keep MLBB separate from Mobile Legends: Adventure. Keep Malaysia, Singapore and SGMY separate.
- Do not publish or enable products based only on a category label, a null policy field, or an assumed Player ID region.
- Nexus Admin catalogue import/approval safeguards described earlier in this README remain authoritative: new imports disabled with zero retail price; explicit Admin evidence/confirmation required; source changes invalidate affected approvals and disable stale products.

## 4. Game-account marketplace — later phase, not the current priority

After Nexus catalogue and purchase-flow verification are settled, continue the separate game-account marketplace. The user wants seller submissions to be attractive and informative:
- Account listing submission should support 4–5 clear account screenshots/photos.
- Capture and display relevant account facts such as skin count, highest rank and account region, along with game, price and description.
- Public listings must not expose seller-private contact details, passwords, recovery codes, email credentials or other account takeover information.
- Seller listings require Admin approval before public display.
- Existing README account-sale workflow, fee, transaction, reservation, manual bank verification and dispute safeguards must be read and preserved. Do not invent a new seller dashboard: the agreed product has exactly two sides, Customer and Admin; sellers use customer-side listing/transaction features.
- Respect each game's publisher terms before enabling account transfers. Keep identity and proof-of-ownership review distinct.

## 5. Admin workspace — guided one section at a time

The user wants to finish Nexus first. Once ready to move to Admin, review the sections one by one, starting with **Overview**. Do not attempt to redesign every Admin section in one pass. Inspect current behaviour, explain it plainly, agree on one scoped improvement, implement and test that improvement, then record it in this README.

Existing Admin navigation recorded in this README includes Overview, Catalogue & pricing, Orders & fulfilment, Game accounts, Buyer enquiries, Account transactions & payouts, Customers, Promotions & rewards, Support inbox, Reports and Store settings. Preserve existing access controls and audit trails. Do not make financial, payment, bank, payout, supplier or production setting changes without explicit user direction.

## 6. Project-wide non-negotiable safety boundaries

- No production Nexus supplier order, cancellation, fulfilment, balance operation or setting mutation is approved.
- The production Nexus client in use for the customer flow must remain limited to Player ID validation only.
- No Monnify checkout/payment initialization, live payment, automatic payout or production payment flow is approved. The cart must remain disabled for payment.
- Do not deploy, merge to the main branch, or enable production services without separate explicit approval.
- Never commit `.env`, Shop tokens, Monnify credentials, admin passwords, session secrets, customer delivery fields or private account data.
- Do not log credentials, Player IDs, Server IDs, identity documents or private bank data.
- Preserve existing customer/account-sale records and historical rewards/FZR code/data. Investigate old test failures rather than deleting or bypassing tests.
- Do not run destructive database migrations or catalogue imports against the user's main database as an initial test. Use a verified backup and disposable copy first.
- No local files or stashes listed in Section 1 may be discarded without the user's explicit approval.

## 7. Latest verification status and honest limits

- The user has confirmed the fast-forward pull and the exact local `git status --short` shown in Section 1.
- The latest known branch head is `a5bf9220eaa74fb7d9ed6f28b9fb4b2fa0e05e7b`.
- The GitHub Actions lookup performed for this exact latest commit did not return a workflow run. Do not claim CI passed for this latest head unless a new run is checked and its conclusion is `success`.
- Earlier CI success recorded elsewhere in this README applies only to the exact earlier commit/run stated there. It does not certify the new production Player ID client or current local environment.
- The new production player-check test file is committed, but the user has not yet reported a successful local production credential test in the browser.
- The local environment, real Nexus credentials, browser UI, SMTP, disposable database selection and end-to-end supplier response remain unverified until tested.
- The storefront purchase-flow work is committed but must still be browser-checked at desktop, tablet and mobile widths, including region-scoped session autofill, field-change invalidation, verification outcomes, cart animation and disabled checkout.
- No production order, Monnify transaction, payout, deployment or main-branch merge has been performed or approved as part of this handover.

## 8. Instructions for the next ChatGPT conversation

1. Start by opening and reading the **entire latest README** on `feature/nexus-v3-sandbox`, not just this handover excerpt. Confirm the branch head and the current status before editing code.
2. Treat this “Authoritative handover — 2026-12-19” section as the latest state. Earlier sandbox Player ID troubleshooting entries are historical and superseded by the production Player ID contract in Section 2.
3. Do not ask the user to repeat the project history or decisions already documented here. Acknowledge the exact local modifications and stashes; never overwrite them.
4. Continue with the immediate task in Section 2: configure the production-only Player ID credential privately, then safely test one standard MLBB product. Do not test checkout or supplier order creation.
5. Keep instructions beginner-friendly and step-by-step. When giving Windows CMD instructions, put only executable commands in code blocks. Do not prefix commands with Markdown bullets or explanatory hyphens; the user previously pasted explanatory bullet lines into CMD and received “'-' is not recognized”.
6. After each meaningful implementation, test, or decision, update this README with the date, exact files/commits, what passed, what remains unverified and safety impact.
7. Once Nexus catalogue/purchase flow is settled, proceed to the game-account marketplace, then guided Admin review starting at Overview, following the user's direction.


### Nexus Phase 2 — production Player ID test harness and catalogue safety audit (2026-12-19)

- Added `scripts/test-nexus-production-player-check.js` and `npm run nexus:production:player-check`. It loads the production Shop token from the ignored root `.env`, prompts locally for a standard MLBB product ID / Player ID / Server ID, and calls only the pinned production Player ID check endpoint.
- The CLI never prints or persists the Shop token, Player ID or Server ID. It reports only the outcome, HTTP status/error code where available, and whether a player name or region was returned. Supplier response text is intentionally not echoed, because it could contain request details.
- Expanded `tests/nexus-production-player-check.test.js` to cover verified, not-verified, not-found, check-failed, unsupported (422) and network-unavailable responses, and to assert that the production client exposes no order, balance, catalogue or order-list methods.
- Updated branch CI to syntax-check the new CLI and run both production read-only client test files. CI run **50481438958** passed on commit `a14acd76da567b5eecdd4f0655a7f066c8b5ada0`; the later activation-safety changes are awaiting their own CI result.
- Audited `mlbb-products-mapping.json`: 340 unique products; 33 source categories derived from the exact supplier product-ID prefixes (the source `categoryId` field is null on all 340 records); all 340 prices are positive USD values, ranging from USD 0.06763602251407129 to USD 299.2356; 324 products use `player_id` + `server`; 16 have no `deliveryData` and must remain outside the normal Player ID flow. No product ID or name in this snapshot matches Mobile Legends: Adventure.
- The snapshot still has unknown source availability for all 340 products, unknown release status for 338 (one true, one false), and null country/region policy for all 340. This is not enough evidence to activate products. Do not infer global eligibility or activate products based on the source category alone.
- Found and corrected an activation gap: the prior helper could allow activation with a retail price and supplier-availability flag while release, region and fulfilment approvals were still false. `canActivateProduct` now requires supplier availability, non-blocked source availability/release, all three explicit approval flags and a non-empty evidence note. Startup safety checks and catalogue refresh fail closed by disabling previously active products that lack these approvals. The Admin UI shows the reason activation is locked; no repetitive per-product approval forms were reintroduced.
- **Still pending:** the actual production credential has not been entered or verified in the user's local `.env`; no real Player ID request has been made. Do not ask the user to paste the Shop token into chat. Once the branch is approved and present in the local checkout, the user can run `npm run nexus:production:player-check` locally and enter one standard MLBB Player ID / Server ID at the prompt.
- No production catalogue fetch, production order, balance request, checkout, payment, fulfilment, database import, deployment or merge was performed during this step. The CLI is ready for a single real Player ID check only.


- Added `storefront-next/lib/nexus-pricing.js` plus TypeScript declarations and `tests/nexus-pricing.test.js`. The admin catalogue now uses a tested helper for `Math.round(priceUSD × supplied USD/NGN rate)` and gross-margin estimate `retail NGN − rounded supplier cost NGN`. Invalid prices/rates return no estimate. Changing the FX setting continues to leave saved retail prices untouched; the rate is an operator-supplied setting, not an assumed live FX quote.
- Added explicit mapping coverage that the 340-product MLBB snapshot and its 33 category mappings contain no Mobile Legends: Adventure products/categories.
- Extracted production Player ID response mapping into `lib/nexus-player-check-response.js` and added tests for verified, not-found, not-verified, check-failed, unsupported, unknown and network-unavailable states. The Express route uses this tested mapping; inconclusive/unavailable outcomes are not incorrectly treated as a confirmed invalid account.
- Catalogue activation now fails closed until evidence-backed release, region and fulfilment flags are all present. The current Admin screen intentionally has no repetitive per-product approval forms, so unknown/unreviewed offers remain inactive pending an agreed approval workflow. This is deliberate safety, not a claim that the products are ready for sale.
- Latest successful build/test run before the response-mapping extraction: **50481902397** on commit `7f96c65ed4faf8f6bab744fd40fa71d8c18eebef`; it passed storefront build, focused Nexus tests (including the new USD/NGN pricing and Adventure-separation tests), and catalogue preflight. The response-mapping extraction and its new tests are awaiting CI run **50481969546**.


- Selected `mlbb:diamonds-global:5532` as the CLI's default real-check product because it is the only standard Player ID / Server ID product in this snapshot explicitly marked released. The CLI still makes only the Player ID check request; it does not purchase or fulfil this product. The other 338 release states remain unknown and one code product is explicitly unreleased.
- Added regression assertions for the current 340-product availability/release counts and null country/region policy evidence, so a refreshed catalogue that changes those facts requires review.
- GitHub Actions run **50482154095** passed on commit `7feff1494983aec7bfe2c2b711bd3790f1dba342`: storefront build, API syntax check, all focused Nexus/catalogue/support/account/payment tests, USD/NGN calculation tests, Player ID response mapping tests and the 340-product catalogue preflight all passed.
- Live production credential entry and a real account check remain the only external verification blockers in this phase. Keep the credential only in the local ignored `.env`; do not add it to GitHub, Render, source code or chat.


### Admin settings controls and CLI default correction (2026-12-19)

- Made the existing Admin Store Settings screen editable using the existing protected `PATCH /api/admin/settings` endpoint: maintenance mode, automatic fulfilment, maximum quantity, pending-order expiry, store announcement, notification email and notification toggles. Inputs are validated in the UI and server-side validation remains authoritative.
- Corrected the read-only production Player ID CLI prompt so its default product ID matches the selected released standard MLBB product (`mlbb:diamonds-global:5532`); previously the prompt displayed that ID but Enter selected an Indonesia product instead.
- No production credentials or Player IDs were entered, no real Player ID request was made, and no supplier order/payment/fulfilment was triggered. CI for these two latest commits is pending.


### Admin customer management controls (2026-12-19)

- Added admin customer creation. The server generates a random password hash; the admin never sees a password. A one-time password-setup link is emailed, and the new account remains email-unverified until the customer completes normal verification.
- Added an explicit manual email-verification override requiring a 10–500 character reason. It invalidates outstanding email-verification tokens and writes the reason to the customer admin audit log. Use only after independently confirming ownership of the email address.
- Expanded the customer screen with per-customer order/payment history, profile summary, verification and password-reset email actions, tags, private notes, and feature-access controls. These controls use existing protected admin endpoints.
- Permanent account deletion is intentionally not exposed yet. User records can be linked to orders, payment references, rewards, disputes and accounting history; hard deletion before defining retention/anonymisation rules risks corrupting audit trails. A reversible suspension/deactivation control should be implemented and tested before any deletion workflow.
- No live customer account was created or modified during development. Latest customer-management changes are awaiting CI.


### Reversible customer suspension and reactivation (2026-12-19)

- Added backward-compatible users.account_status fields; existing customer accounts default to active. The migration also records the last status-change reason, timestamp and admin ID.
- Added PATCH /api/admin/customers/:userId/status for explicit active / suspended transitions. Both suspension and reactivation require a 10–500 character reason and write a structured customer_admin_audit event with the admin identity, previous status and next status.
- Added Admin customer detail controls for suspension/reactivation, confirmation prompts, reason capture and account-status visibility in the customer table.
- Suspended customers are blocked at login. A request middleware also revokes already-issued customer sessions and denies subsequent requests; logout remains available. Admin accounts are unaffected.
- Suspension is reversible and does not delete customer data, alter orders/payments, cancel fulfilment or remove rewards. Permanent deletion remains unavailable.
- Added tests/customer-account-status.test.js covering suspend/reactivate transitions, audit records, reason validation, invalid statuses and rejection of non-customer accounts.
- Implementation commits on feature/nexus-production-player-check: helper 3a9b5329, tests 15cd439a, API/migration 57136e92, Admin UI c7f4c876. Latest code commit at this handover: c7f4c87605f405debcf229d9f5b5bfd78d8c4a7b.
- Verification pending: CI must run against the latest commit. No live customer was suspended/reactivated. No production credential, supplier request, payment, deployment, merge or local checkout change was performed. Browser inspection of the updated customer controls remains pending.
- Next work block after CI: review the run and inspect the customer-management UI in a browser. Keep the one-phase-at-a-time pace; do not proceed into checkout or account-marketplace work during this block.
