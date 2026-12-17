# HIRO STORE

HIRO STORE is a Nigeria-first digital game top-up storefront.

## Current architecture

- **Customer storefront:** Next.js App Router application in `storefront-next/`.
- **API:** Node.js and Express in `server.js`.
- **Data:** SQLite, including customer accounts, order history, support conversations and rewards records.
- **Current catalogue scope:** Mobile Legends: Bang Bang Global and Philippines only.

## Current integration status

- Paystack has been removed from the active application code.
- FZR has been removed from the active application code.
- Checkout and automatic delivery are unavailable until the replacement services are integrated and tested.
- Monnify payment integration is pending.
- Nexus v3 sandbox client and read-only catalogue/balance diagnostics have been added on the `feature/nexus-v3-sandbox` branch. Catalogue mapping, durable supplier-order processing, signed webhook persistence and Monnify-gated checkout are still pending.
- The previous admin dashboard has been removed. The replacement admin dashboard is not built yet.

## Preserved records

Historical customer accounts, orders, payment references and legacy provider-related database columns are retained as historical records. The cleanup does not drop database tables or delete existing customer/order data.

## Development

From the repository root:

```bash
npm install
npm test
npm run build:storefront
```

The storefront can be run locally with `npm run dev:storefront`. The API can be run with `npm start`.

## Before launch

1. Configure Monnify in sandbox and implement server-side payment verification and webhook signature checks.
2. Integrate Nexus in sandbox for MLBB Global and Philippines, with idempotent order submission and webhook/status handling.
3. Build the new admin dashboard against the retained account, order, support and reporting APIs.
4. Test successful, failed, pending, duplicate and delayed payment/delivery events.
5. Run the full test suite and production build before any deployment.

No production database migration or live website deployment is part of this repository cleanup.
