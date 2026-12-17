# Nexus v3 sandbox integration

## Environment

Copy .env.example to .env and set NEXUS_SHOP_TOKEN to the complete sandbox Shop token from the Nexus control panel. Do not add the token to frontend variables, commit it, or paste it into chat.

The default base URL is https://nexus-sandbox.amadeustech.dev. Keep sandbox credentials paired with this URL. Production credentials and URLs must be configured separately only after explicit launch approval.

## Initial integration rules

- Use Nexus API v3 for catalogue, products, player checks and orders.
- Keep split orders disabled.
- Do not assume an MLBB Global or Philippines product ID; identify IDs from the authenticated sandbox catalogue.
- Nexus product prices are USD. Do not overwrite HIRO STORE retail prices during catalogue sync. Review the existing NGN exchange-rate and margin rules before publishing imported products.
- Build delivery forms from each product's deliveryData; do not hard-code a universal Player ID / Zone ID form.
- Treat availableAmount as a live limit, not a stock reservation.
- Use a unique external ID per HIRO STORE order item and pass maxTotalPrice.
- Verify Nexus webhook signatures against the exact raw request body using the complete Shop token. Persist a verified event before acknowledging it.
- Reconcile orders using the Nexus order GET endpoint because webhook delivery can be missed.
- Never automatically retry DELIVERY_UNCONFIRMED; it requires manual review.

## Current code

lib/nexus-client.js provides the backend-only API client and raw-body HMAC verifier. tests/nexus-client.test.js covers authentication headers, catalogue requests, price ceilings, disabled split orders, structured error codes and webhook signature verification.

This is the first integration layer. Catalogue mapping, durable supplier order state, webhook persistence, and Monnify-gated checkout are subsequent steps; no live order is submitted by this module alone.

## Test

Run npm test from the repository root after installing dependencies.

## Durable order and webhook foundation

- `lib/nexus-order-store.js` creates additive SQLite tables for supplier orders and webhook events. It stores a SHA-256 request fingerprint rather than delivery credentials or raw request bodies.
- The server preserves exact raw JSON bytes for `/api/webhooks/nexus/*`, exempts only that webhook path from browser CSRF, checks the secret URL segment and verifies the `Sign` HMAC using the complete Shop token.
- A valid event is committed to SQLite before the server acknowledges it. Duplicate event keys are ignored, unmatched events are retained for investigation, and older events cannot overwrite a newer or terminal supplier status.
- Admin-only diagnostics are available at `GET /api/admin/nexus/orders` and `GET /api/admin/nexus/webhook-events`. A read-only reconciliation endpoint is available at `POST /api/admin/nexus/orders/:externalId/reconcile`.
- The server is explicitly locked to the Nexus sandbox hostname in this phase. Setting a production URL causes Nexus admin calls and reconciliation to fail closed.
- Generate `NEXUS_WEBHOOK_PATH_SECRET` locally with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. Keep it in the untracked `.env`; configure the matching full HTTPS webhook URL in the Nexus sandbox control panel when a reachable sandbox callback URL is available.

This foundation does not yet submit Nexus orders from customer checkout. Supplier order creation remains gated until Monnify payment verification is integrated. Local execution and end-to-end webhook delivery tests are still required before this milestone can be marked verified.

## Production catalogue inspection (read-only, separate credentials)

The user approved production catalogue inspection only, to obtain the real MLBB catalogue and USD wholesale prices. This does not authorize production orders, checkout, fulfilment, settings changes or deployment.

- The sandbox client and its hostname lock remain unchanged.
- `lib/nexus-production-readonly.js` is a separate client pinned to the exact host `https://nexus.amadeustech.dev`.
- It exposes only `getCatalog()`; it has no generic request method, order creation method, balance method or write operation.
- It uses the separate environment variable `NEXUS_PRODUCTION_SHOP_TOKEN`. Never reuse the sandbox token or expose the production token to the frontend.
- Run `npm run nexus:production:catalog:inspect` from the repository root after setting the production token in the local, untracked `.env`.
- The script sends only `GET /api/v3/catalog?include=metadata` and prints an MLBB-focused report with catalogue counts, product IDs, names, prices, category IDs, delivery fields, restrictions and availability where returned.
- The script does not save credentials or catalogue data to disk, create orders, inspect balance, or modify Nexus settings.
- Do not run this command until the user has independently placed the production Shop token in the local `.env`. Never ask the user to paste the token into chat.
- If the production API returns no MLBB products or a different response shape, stop and inspect the response safely. Do not guess IDs or substitute sandbox fixtures.

Example local `.env` entry (value stays private on the user's machine):

```env
NEXUS_PRODUCTION_SHOP_TOKEN=
```

The production read-only inspection has been executed and its 340 MLBB records across 33 categories are stored in the repository mapping file `mlbb-products-mapping.json`. The mapping has passed structural validation, but availability is null for all 340 records and most policy/release data is unknown. This does not authorize publication or ordering. The user has asked the Nexus developers to confirm additional regional access; keep those regions non-purchasable until authoritative confirmation and product-level checks are complete.
