# HIRO STORE

HIRO STORE is a Nigeria-first digital game top-up storefront.

## Current architecture

- **Customer storefront:** Next.js App Router application in `storefront-next/`.
- **API:** Node.js and Express in `server.js`.
- **Data:** SQLite, including customer accounts, order history, support conversations and rewards records.
- **Intended initial catalogue:** Mobile Legends: Bang Bang Global and Philippines. Do not publish products until the matching Nexus catalogue entries and delivery rules are confirmed.

## Current integration progress

Work is continuing on **`feature/nexus-v3-sandbox`**. The main branch has not been changed or merged, and nothing has been deployed.

### Nexus sandbox — connection and first order lifecycle tests

- Backend-only Nexus v3 client added in `lib/nexus-client.js`.
- Sandbox authentication was verified successfully using the local `.env` configuration. The Shop token is not stored in GitHub and must never be pasted into chat.
- Authenticated `GET /api/v3/catalog` succeeded: **2 games, 6 categories and 30 products** were returned.
- Authenticated `GET /api/v2/shops/my/balance` succeeded: sandbox balance reported **USD 1,000** before the order tests.
- Important discovery: the current sandbox catalogue returned only Nexus test fixtures (`test-1` and `test-2`), including deterministic and random top-up, code and account test products. **It did not return MLBB Global or MLBB Philippines products.** These fixtures are for integration testing only and must not be shown as real customer products.
- The deterministic top-up fixture `test-1:det-topup:p1` supports controlled simulated outcomes. All test orders used fake account identifiers and `allowSplit:false`.
- `nexus-sandbox-inspect.js` and `npm run nexus:sandbox:inspect` report catalogue and balance independently, so one failed request does not hide the result of the other.

#### Sandbox tests actually run by the user

| Test | Observed result | Outcome |
|---|---|---|
| Create deterministic success | Order **238**, `completed`, USD 0.515 | Passed |
| Retrieve order 238 by ID | Same order and `completed` state | Passed |
| Repeat identical request with same `externalId` | Nexus returned existing order **238**, same timestamps; no second order | Passed |
| Immediate deterministic `fail` | HTTP **503**, `PROVIDER_ERROR`; no order object returned | Behavior captured |
| Create `pending_success` | Order **240**, initially `pending` | Passed |
| Retrieve order 240 later | Transitioned to `completed` | Passed |
| Create `pending_fail` | Order **241**, initially `pending` | Passed |
| Retrieve order 241 by external ID | Returned an array containing order 241; final state `failed`, error `PROVIDER_ERROR` | Passed |
| Deterministic `fail_credentials` | HTTP **400**, `INVALID_CREDENTIALS`; no order object returned | Behavior captured |

Important implementation implications:

- A successful order-creation HTTP response may mean only `pending`, not completed delivery. Persist the supplier order and wait for a verified final status.
- A pending order can later become either `completed` or `failed`.
- An immediate HTTP 503 `PROVIDER_ERROR` is a supplier-side temporary failure, not a customer fault. Do not treat it as proof that customer payment failed or blindly resubmit. Reconcile safely before retrying.
- The deterministic `fail_credentials` outcome returned HTTP 400 `INVALID_CREDENTIALS`, without an order object. Do not automatically retry the same rejected delivery details; ask for correction or route for review.
- Nexus `externalId` idempotency returned the original completed order for an identical repeat request. HIRO STORE still needs its own durable idempotency protection.
- `getOrderByExternalId` returned an array for the pending-failure lookup; normalize and validate response shapes rather than assuming a single object.
- The above are controlled sandbox observations, not proof that webhook processing or HIRO STORE payment-gated delivery is implemented.

#### Nexus order persistence and webhook implementation — code added, local verification pending

- Added `lib/nexus-order-store.js` with additive SQLite tables for supplier orders and webhook events. The records retain request fingerprints, supplier identifiers, status/error codes and timestamps; they do not store delivery credentials or raw webhook bodies.
- Added server-side raw-body HMAC verification for `POST /api/webhooks/nexus/:pathSecret`. The route checks the configured random path secret and the Nexus `Sign` header using the complete Shop token, then commits the event before acknowledging it.
- Duplicate event keys are ignored. Older status events cannot overwrite newer events or regress a terminal status. Unmatched events are retained for diagnostics.
- Added admin-only read endpoints for supplier orders and webhook events, plus a read-only GET-based reconciliation endpoint for a known external ID.
- Nexus admin requests and reconciliation now fail closed unless the configured hostname is the Nexus sandbox hostname. Production Nexus calls are disabled in this phase.
- Added `tests/nexus-order-store.test.js` for persistence, duplicate delivery, out-of-order status protection, unmatched events, response-shape normalization and polling updates.

**Local test feedback (17 Dec 2026):** the first full run reported four failures in the newly added webhook-store tests. Inspection identified an extra `event` wrapper in the test fixture; the fixture has now been corrected in commit `7208ace2372b0e269aaefdbc0fff991f0414335f`. The user still needs to pull that correction and rerun the Nexus tests. The full suite also reported the two previously known unrelated rewards/FZR failures (`fzr-catalogue` missing and rewards schema block assertion). The user’s intentional deletion of `docs/IMPLEMENTATION_STATUS.md` remains preserved.

**Important:** these changes are committed to the feature branch but have not yet been fully verified locally. The app still does not submit supplier orders from customer checkout. That will remain gated until Monnify payment verification is implemented.

#### Remaining Nexus sandbox verification

1. Pull the feature branch and run the full test suite; fix any regressions.
2. Generate a local `NEXUS_WEBHOOK_PATH_SECRET`, configure the sandbox webhook URL, and test valid/invalid signatures, duplicate events, out-of-order events and missed-webhook reconciliation against a reachable sandbox callback.
3. Add durable supplier-order creation to the payment-gated fulfillment service after Monnify verification is in place.
4. Obtain/enable the real MLBB Global and Philippines product catalogue for the appropriate authorized environment. Do not invent product IDs or map generic test fixtures to MLBB.
5. Confirm delivery form fields, product restrictions, amount rules, prices and NGN retail-margin policy before publishing any products.
3. Obtain/enable the real MLBB Global and Philippines product catalogue for the appropriate authorized environment. Do not invent product IDs or map generic test fixtures to MLBB.
4. Confirm delivery form fields, product restrictions, amount rules, prices and NGN retail-margin policy before publishing any products.
5. Only after the sandbox lifecycle and recovery tests pass, configure the real Nexus production URL/token locally and explicitly verify the production catalogue. Never send sandbox credentials to production or production credentials to sandbox.

### Monnify and checkout

- Monnify sandbox integration is pending.
- Implement server-side payment verification, webhook signature validation, amount/currency matching and duplicate-event protection.
- A Nexus supplier order must not be created until the corresponding Monnify payment is verified.
- Checkout and automatic delivery remain disabled until payment and supplier-delivery flows are fully implemented and tested.

### Admin and legacy records

- The previous admin dashboard was removed; the replacement dashboard is not built yet.
- Historical customer accounts, orders, payment references and legacy provider-related database columns are retained as historical records. Do not delete historical records as part of the new integration.
- Audit old rewards/FZR-related test failures separately before removing or changing any legacy code or data.

## Local development and sandbox commands

From the repository root:

```bash
npm install
npm test
npm run nexus:sandbox:inspect
npm run build:storefront
```

Keep local credentials in the untracked root `.env` file. Do not commit `.env`, supplier tokens, Monnify secrets or production credentials.

## Release gates — not yet approved

- [ ] Deterministic Nexus sandbox lifecycle tests and recovery behavior pass, including credential failure.
- [ ] Real MLBB Global and Philippines catalogue access is confirmed; product IDs and delivery forms are sourced from Nexus, not guessed.
- [ ] Durable Nexus order state, signed webhooks, idempotency and reconciliation are implemented and tested.
- [ ] Monnify sandbox payment verification and webhook handling pass.
- [ ] Payment-verified-only supplier delivery is enforced.
- [ ] Admin dashboard and required customer workflows are complete.
- [ ] Full tests and production build pass.
- [ ] User reviews and explicitly approves production credentials/configuration and deployment.

**Current status:** sandbox connectivity and the first deterministic order lifecycle cases are verified. The user has submitted sandbox-only test orders 238, 240 and 241; no production API has been called, no production credentials have been configured, no merge to the main branch has been made, and no hosting/deployment has occurred.
