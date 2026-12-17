# HIRO STORE

HIRO STORE is a Nigeria-first digital game top-up storefront.

## Current architecture

- **Customer storefront:** Next.js App Router application in `storefront-next/`.
- **API:** Node.js and Express in `server.js`.
- **Data:** SQLite, including customer accounts, order history, support conversations and rewards records.
- **Intended initial catalogue:** Mobile Legends: Bang Bang Global and Philippines. Do not publish products until the matching Nexus catalogue entries and delivery rules are confirmed.

## Current integration progress

Work is continuing on **`feature/nexus-v3-sandbox`**. The main branch has not been changed or merged, and nothing has been deployed.

### Nexus sandbox — connection verified

- Backend-only Nexus v3 client added in `lib/nexus-client.js`.
- Sandbox authentication was verified successfully using the local `.env` configuration. The Shop token is not stored in GitHub and must never be pasted into chat.
- Authenticated `GET /api/v3/catalog` succeeded: **2 games, 6 categories and 30 products** were returned.
- Authenticated `GET /api/v2/shops/my/balance` succeeded: sandbox balance reported **USD 1,000**.
- Important discovery: the current sandbox catalogue returned only Nexus test fixtures (`test-1` and `test-2`), including deterministic and random top-up, code and account test products. **It did not return MLBB Global or MLBB Philippines products.** These fixtures are for integration testing only and must not be shown as real customer products.
- The deterministic top-up fixture `test-1:det-topup:p1` can be used for controlled sandbox lifecycle testing. Its test-only `outcome` field supports simulated outcomes; use fake test account details only.
- `nexus-sandbox-inspect.js` and `npm run nexus:sandbox:inspect` report catalogue and balance independently, so one failed request does not hide the result of the other.
- Nexus client tests: **7 passed** in the user's local run. The complete test run reported **11 passed and 2 pre-existing rewards/FZR-related failures** (`tests/rewards-ledger.test.js` and `tests/rewards-schema.test.js`). Those failures still need a separate audit; they are not evidence that the Nexus client tests failed.

### Nexus implementation still required

1. Exercise deterministic sandbox order outcomes (success, failed, pending then success, pending then failed, and credential failure) using a unique `externalId` for each distinct test order.
2. Implement durable supplier order records, verified raw-body webhook persistence, duplicate/out-of-order event handling and GET-based reconciliation.
3. Obtain/enable the real MLBB Global and Philippines product catalogue for the appropriate authorized environment. Do not invent product IDs or map the generic test fixtures to MLBB.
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

- [ ] Deterministic Nexus sandbox lifecycle tests and recovery behavior pass.
- [ ] Real MLBB Global and Philippines catalogue access is confirmed; product IDs and delivery forms are sourced from Nexus, not guessed.
- [ ] Durable Nexus order state, signed webhooks, idempotency and reconciliation are implemented and tested.
- [ ] Monnify sandbox payment verification and webhook handling pass.
- [ ] Payment-verified-only supplier delivery is enforced.
- [ ] Admin dashboard and required customer workflows are complete.
- [ ] Full tests and production build pass.
- [ ] User reviews and explicitly approves production credentials/configuration and deployment.

**Current status:** sandbox connectivity is confirmed; deterministic order lifecycle testing and the remaining integration work are next. No Nexus order has been submitted by this project work, no production API has been called, no production credentials have been configured, no merge to the main branch has been made, and no hosting/deployment has occurred.
