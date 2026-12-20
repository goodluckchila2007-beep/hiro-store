# Nexus v3 integration

## Environment and safety

- Sandbox base URL: `https://nexus-sandbox.amadeustech.dev`.
- Sandbox Shop token: `NEXUS_SHOP_TOKEN` in the untracked local `.env`.
- Production player-check token: `NEXUS_PRODUCTION_SHOP_TOKEN`, server-only and separate from the sandbox token.
- Production catalogue inspection remains read-only. Production order creation is not enabled.
- Keep split orders disabled. Do not guess product IDs, region rules or delivery fields.

## Catalogue activation

The production read-only mapping contains 340 MLBB products across 33 categories. All imported products default to unavailable. An Admin must set a positive NGN retail price and confirm source availability, source release, region compatibility and fulfilment requirements with an evidence note. Source availability/release or policy/schema changes reset the related approvals and disable the product.

Do not publish a product while supplier availability, release or region policy is unknown. The source USD price is not a customer NGN price. Set the Nexus USD/NGN rate explicitly before activation.

## Player verification

The production-only player-check client exposes only `checkPlayer`; it cannot create supplier orders. The API applies a per-IP rate limit and short cache. Regional checks must return a player region matching the product category. A signed, ten-minute token binds the verified product and exact player fields; checkout verifies the token again. Editing player details invalidates the token.

## Payment and sandbox fulfilment

Monnify payment is verified server-side. The browser return is not treated as proof of payment. The server reconciles pending Monnify transactions at startup and every five minutes, and Admin can request a manual reconciliation.

After a verified payment, the server submits eligible Nexus items to the sandbox only when `auto_fulfillment_enabled` is on. Supplier submissions use deterministic external IDs and are recorded before the API call to prevent duplicate submissions. Ambiguous network outcomes remain in review/processing and must be reconciled before any retry. The production order client remains locked/read-only.

## Webhooks

- Nexus and Monnify webhook routes preserve raw request bytes and have narrowly scoped CSRF exemptions.
- Nexus signatures are verified against the exact raw request body using the full Shop token.
- Persist verified events before acknowledging them.
- Duplicate, unmatched and stale events are retained/handled without overwriting newer terminal supplier states.

## Verification

Run `npm test` from the repository root after installing dependencies. Use sandbox credentials and a reachable staging callback URL for end-to-end tests. Do not run production order creation or deploy without separate explicit approval.
