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

#### Remaining Nexus sandbox tests and implementation

1. Implement durable supplier order records, verified raw-body webhook persistence, duplicate/out-of-order event handling and GET-based reconciliation.
2. Test signed webhook delivery, replay/duplicate events, out-of-order status events, missed-webhook recovery and supplier timeout handling.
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
