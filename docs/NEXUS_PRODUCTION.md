# Nexus production integration

HIRO STORE uses the Nexus production API exclusively. Sandbox hosts, credentials, fixtures, and automatic fallback are not supported.

## Production configuration

Set the complete production Shop credential in the untracked repository-root `.env`:

```env
NEXUS_PRODUCTION_SHOP_TOKEN=
NEXUS_TIMEOUT_MS=25000
NEXUS_WEBHOOK_PATH_SECRET=
NEXUS_AUTO_FULFILLMENT_ALLOW_PRODUCTION=false
```

Never put the Shop token in a frontend environment variable, commit it, or paste it into chat. The API host is fixed in server code at `https://nexus.amadeustech.dev`; `NEXUS_BASE_URL` and sandbox token variables are intentionally ignored. The client rejects non-production hosts.

## Production operations

- Catalogue, balance, manual supplier orders, order reconciliation, recovery and player checks use the production Shop credential and production host.
- Catalogue metadata and product status use the dedicated read-only production client.
- Webhook signatures are verified against the exact raw request body using the production Shop token. Configure the matching `NEXUS_WEBHOOK_PATH_SECRET` URL path at Nexus.
- Split orders remain disabled. Every supplier order uses a stable external ID and uncertain outcomes must be reconciled against that exact ID before any retry.
- Product activation still requires current supplier availability, country/region compatibility, fulfilment evidence, retail pricing and an Admin evidence note. Missing country policy does not imply worldwide eligibility.

## Automatic fulfilment

Automatic production fulfilment requires both:
1. `NEXUS_AUTO_FULFILLMENT_ALLOW_PRODUCTION=true` in the server environment.
2. The Admin `auto_fulfillment_enabled` setting enabled.

Keep the server flag `false` until a controlled, low-value production supplier order has verified the production credential, payload, webhook, reconciliation and final delivery status. Enabling the flag can submit real supplier orders and spend the Nexus shop balance.

## Validation

From the repository root:

```cmd
npm test
npm run nexus:catalogue:validate
npm run nexus:production:catalog:inspect
npm run build:storefront
```

The production catalogue inspection is read-only. The automated tests use mocked HTTP responses and do not submit real supplier orders.
