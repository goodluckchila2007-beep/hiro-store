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
