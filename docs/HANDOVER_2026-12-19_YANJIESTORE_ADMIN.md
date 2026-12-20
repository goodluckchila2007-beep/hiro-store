# HIRO STORE handover — 19 December 2026

> **Historical handover.** This captures the 19 December branch and PR state only. Use [CURRENT_IMPLEMENTATION_STATUS.md](CURRENT_IMPLEMENTATION_STATUS.md) for the active Nexus/Monnify implementation.

Branch: `feature/yanjiestore-admin-fulfilment`  
Base: `feature/nexus-v3-sandbox`

## Yanjiestore identity checker

- Added `lib/yanjiestore-player-checker.js` and automated tests.
- Added `POST /api/yanjiestore/player-check` in `server.js`.
- Uses the approved HTTPS Yanjiestore endpoint server-side; sends `ID` and `server`; parses nickname and account-created country from HTML.
- Includes numeric input validation, timeout, streaming response-size cap, redirect rejection, HTTPS host allowlisting, rate limiting, and ignores HTML scripts/styles/comments before parsing.
- Storefront and Admin Manual Nexus Orders now present the same identity lookup separately from Nexus product Player Check. When an Admin lookup succeeds, nickname and account-created country are stored on the manual-order record and shown in its detail/history; player IDs remain omitted from list responses and masked in detail by default. Identity results do not guarantee region eligibility or fulfilment.

## Admin orders and fulfilment

- Fixed the trailing comma in the Admin order-items SQL query.
- Added `GET /api/admin/orders/:orderId` with customer/payment/item/supplier/webhook/recovery detail. Central lookup also resolves `HS-ADM-` manual order IDs. Added order attention/processing/completed summary cards and filters.
- Added masked-by-default player/server data with an explicit reveal action.
- Added manual Nexus order records/API/UI with distinct `HS-ADM-` IDs and order types `admin_personal` / `admin_customer_assisted`. The picker includes only supplier products confirmed available and released, including eligible code products. The Admin manual-order form also supports the Yanjiestore nickname/country lookup and stores the returned identity details separately from delivery credentials.
- Manual Nexus submissions use the sandbox-locked Nexus client only. They do not create customer payments or call the production purchase API. Delivery credentials are omitted from the manual-order list response and shown only in protected order detail, masked by default.
- Added failed-item recovery for paid customer orders only, and only when the latest supplier attempt is confirmed failed. A retry is a new supplier attempt linked to the original customer order/item; it does not create a new customer payment.
- Pending/unknown supplier outcomes are locked against resend until the existing external ID is reconciled. A manual order with an unknown submission outcome blocks further manual submissions in both UI and API until reconciled; manual order intent and supplier attempt records are created atomically.
- Latest supplier status is synchronised to its order item; older supplier attempts cannot overwrite newer attempt state. Late create-order responses cannot overwrite an earlier terminal webhook. Terminal webhook/poll results release only the matching recovery lock. Recovery re-maps saved delivery fields against the current Nexus product schema and has an audit trail.
- Orders workspace includes all/needs-attention/processing/completed summary cards and matching status filters.
- Verified Nexus webhooks and Admin polling both update manual-order status/history; manual delivery credentials are not returned by the manual-order list API.

## Tests and validation

- Added `tests/yanjiestore-player-checker.test.js`.
- Added `tests/admin-manual-order-store.test.js`.
- Updated `.github/workflows/branch-validation.yml` to syntax-check the new modules and include both new test files.
- GitHub Actions Branch validation run **#251 passed** on commit `740c0dd253ed168a8120415460b345b36a2f3058`: Express syntax checks, new integration module syntax checks, selected backend tests (including response-size, manual-order migration, webhook-lock and late-response race tests), Nexus catalogue validation and storefront production build.
- Still required: verify the parser against an actual permitted Yanjiestore response and exercise schema migration, manual order, supplier reconciliation and recovery end-to-end against the disposable SQLite database.

## Safety boundary

Nexus order creation in these admin tools is sandbox-only. Real production purchases, customer payments, refunds, payouts and live fulfilment remain disabled and require separate explicit authorisation. Changes are in draft PR [#1](https://github.com/goodluckchila2007-beep/hiro-store/pull/1) from `feature/yanjiestore-admin-fulfilment` into `feature/nexus-v3-sandbox`. Existing local uncommitted files on the user's Windows working tree were not touched.
