# HIRO STORE handover — 19 December 2026

Branch: `feature/yanjiestore-admin-fulfilment`  
Base: `feature/nexus-v3-sandbox`

## Yanjiestore identity checker

- Added `lib/yanjiestore-player-checker.js` and automated tests.
- Added `POST /api/yanjiestore/player-check` in `server.js`.
- Uses the approved HTTPS Yanjiestore endpoint server-side; sends `ID` and `server`; parses nickname and account-created country from HTML.
- Includes input validation, timeout, response-size cap, redirect rejection and rate limiting.
- Storefront now presents identity lookup separately from Nexus product Player Check. Identity results do not guarantee region eligibility or fulfilment.

## Admin orders and fulfilment

- Fixed the trailing comma in the Admin order-items SQL query.
- Added `GET /api/admin/orders/:orderId` with customer/payment/item/supplier/webhook/recovery detail.
- Added masked-by-default player/server data with an explicit reveal action.
- Added manual Nexus order records/API/UI with distinct `HS-ADM-` IDs and order types `admin_personal` / `admin_customer_assisted`.
- Manual Nexus submissions use the sandbox-locked Nexus client only. They do not create customer payments or call the production purchase API.
- Added failed-item recovery for paid customer orders only, and only when the latest supplier attempt is confirmed failed. A retry is a new supplier attempt linked to the original customer order/item; it does not create a new customer payment.
- Pending/unknown supplier outcomes are locked against resend until the existing external ID is reconciled.
- Latest supplier status is synchronised to its order item; older supplier attempts cannot overwrite newer attempt state. Recovery attempts have an audit trail.

## Tests and validation

- Added `tests/yanjiestore-player-checker.test.js`.
- Added `tests/admin-manual-order-store.test.js`.
- Updated `.github/workflows/branch-validation.yml` to syntax-check the new modules and include both new test files.
- GitHub Actions has not yet been observed passing. Do not claim the branch is tested until CI completes.
- Still required: verify the parser against an actual permitted Yanjiestore response; run the full test/build workflow; exercise schema migration and recovery flows against the disposable SQLite database.

## Safety boundary

Nexus order creation in these admin tools is sandbox-only. Real production purchases, customer payments, refunds, payouts and live fulfilment remain disabled and require separate explicit authorisation. Existing local uncommitted files on the user's Windows working tree were not touched; changes are isolated on this new branch.
