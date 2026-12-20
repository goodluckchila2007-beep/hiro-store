# HIRO STORE — Customer storefront QA handoff

## Current customer workflows

- Next.js customer storefront and account pages use the Express API as the system of record.
- Top-up checkout uses Monnify sandbox. Payment is confirmed by server-side verification, not by the browser return.
- Customer orders display payment status separately from fulfilment status.
- Player checks are rate-limited and cached; regional products require a signed verification token bound to the product and player fields.
- Account listings collect 4–5 screenshots, skin count, highest rank and account region. Pending listing photos are private; only approved listing photos are publicly served.

## Required local/staging checks

1. Install root and storefront dependencies, run the full test suite, and run the Next.js production build.
2. Test Monnify sandbox success, failure/cancellation, delayed/missing/duplicate webhook, wrong amount and manual/scheduled reconciliation.
3. Confirm Nexus sandbox supplier submission happens only after verified payment and does not create duplicate orders.
4. Verify regional player checks, token expiry, changed player fields, wrong-region rejection and rate limits.
5. Test cart and order history on desktop and mobile.
6. Test seller account listing submission, private photo review, approval and public image delivery.
7. Test account-sale transfer, bank-credit verification, dispute/refund, expiry and payout states.
8. Verify SMTP, secure cookies, HTTPS, backups and production-like environment configuration.

## Safety boundary

No production site, production database, live Monnify collection, production Nexus order or deployment is changed by this code branch. Do not enable production payment or supplier ordering without staging sign-off and explicit approval.
