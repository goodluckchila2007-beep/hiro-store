# HIRO STORE — Staging and production-readiness plan

## 1. Preserve production

- Do not replace the current site or database during development.
- Create a SQLite backup using the online backup API or a clean stopped-service copy including WAL state.
- Restore that backup into a separate staging database and compare users, products, orders, order items, account listings, transactions and support records.
- Keep `.env` and all provider credentials outside Git and build artifacts.

## 2. Services and routing

- Express API remains on the configured API port (default 3000).
- Next.js customer storefront and admin run from `storefront-next/`.
- Configure `NEXT_PUBLIC_HIRO_API_BASE` and `FRONTEND_ORIGIN` consistently with the reverse proxy.
- Keep API, CSRF, authentication, Monnify/Nexus webhook and account routes directed to Express.
- Preserve rollback to the existing deployed frontend and proxy configuration.

## 3. Staging configuration

- Configure Monnify sandbox credentials and webhook path secret only.
- Configure Nexus sandbox token for supplier order tests.
- Configure the separate production Nexus token only for production read-only player checks/catalogue inspection.
- Keep `SESSION_SECRET` stable because seller payout details are encrypted using a key derived from it.
- Verify SMTP, HTTPS, CORS, secure cookies, database backups and log redaction.

## 4. Catalogue and pricing

- Import the 340-product MLBB mapping and confirm 33 categories.
- Keep products unavailable until source availability/release, region, fulfilment, retail NGN price and Admin evidence approvals are complete.
- Confirm the USD/NGN rate and margin calculations.
- Verify regional player checks against the exact product region and delivery fields.

## 5. Required staging workflows

- Customer signup, email verification, login/logout, password recovery and account profile.
- Monnify success, cancellation, wrong amount/currency/reference, duplicate webhook, delayed webhook, missing webhook, scheduled reconciliation and manual reconciliation.
- Nexus sandbox order creation after confirmed payment, duplicate prevention, supplier pending/completed/failed states and ambiguous network timeout.
- Cart player verification, token expiry, changed player fields, wrong region and rate limiting.
- Seller listing with 4–5 photos, skin count, highest rank and account region; verify pending photos are private and approved photos become public.
- Seller bank-field encryption and legacy database migration using the configured stable session secret.
- Account-sale transfer evidence, Admin bank-credit verification, disputes, refund-pending state, refund reference and seller payout.
- Capital investments, USD conversion, expenses, paid revenue, supplier cost coverage and incomplete historical costs.
- Maintenance mode, maximum quantity, automatic fulfilment toggle, customer order history and Admin payment view.
- Desktop/mobile layouts, keyboard accessibility and browser console/network errors.

## 6. Production gate

Production payment credentials, Nexus production order creation, live supplier fulfilment and deployment remain disabled until staging sign-off and explicit owner approval. Before cutover, take another verified database backup, retain rollback assets, and monitor payment reconciliation, supplier orders, refunds, support and error logs.
