# HIRO STORE — Windows local setup

This repository contains the Next.js customer storefront and the Express API.

- **Customer storefront:** Next.js, normally on `http://localhost:3001`.
- **API:** Node.js + Express, normally on `http://localhost:3000`.
- **Data:** SQLite for customer accounts, historical orders, support and rewards.

The old static storefront and old admin dashboard have been removed. The replacement admin dashboard is not built yet.

## Before you start

1. Install Node.js 22 LTS for Windows from the official Node.js website.
2. Extract the repository to a folder such as `C:\Projects\hiro-store`.
3. Open PowerShell in the repository root.

Check Node and npm:

```powershell
node -v
npm -v
```

## 1. Configure the API

Copy the environment template:

```powershell
Copy-Item .env.example .env
```

Set local values in `.env`:

```env
NODE_ENV=development
PORT=3000
FRONTEND_ORIGIN=http://localhost:3001
SESSION_SECRET=replace-with-a-long-random-secret
```

Configure SMTP only if you want to test email verification and support notifications. Do not add retired Paystack or FZR credentials; those integrations have been removed.

Install dependencies and start the API:

```powershell
npm ci
npm start
```

Keep this PowerShell window open. The API health endpoint is `http://localhost:3000/api/health`.

## 2. Start the customer storefront

Open a second PowerShell window:

```powershell
cd C:\Projects\hiro-store\storefront-next
Copy-Item .env.example .env.local
npm ci
npm run dev
```

Open `http://localhost:3001`. Keep both windows open while testing.

## 3. Current limitations

- The catalogue scope is Mobile Legends: Bang Bang Global and Philippines only.
- Checkout is intentionally unavailable until Monnify is integrated and tested.
- Player verification and automatic top-up delivery are unavailable until Nexus is integrated and tested.
- The new admin dashboard is pending.
- Historical customer accounts, order history and legacy payment/provider fields are retained. This cleanup does not delete database records.

Do not attempt real payments or live fulfilment from this build.

## 4. Checks before any launch

1. Run `npm test` from the repository root.
2. Run `npm run build:storefront` from the repository root.
3. Complete Monnify sandbox payment, verification and webhook tests.
4. Complete Nexus sandbox validation, order, status and webhook tests for both MLBB regions.
5. Build and test the new admin dashboard.
6. Test account login, order history, support, duplicate events and failure recovery.
7. Review the production database backup/restore procedure before any deployment.

These instructions are for local development only. They do not deploy the live website or modify the production database.
