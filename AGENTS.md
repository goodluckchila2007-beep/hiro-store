# Monnify integration rules

Use these rules when writing code that calls the Monnify API. They take precedence over general knowledge about other payment providers.

## Authentication
- Log in with `POST https://sandbox.monnify.com/api/v1/auth/login` (sandbox) or `https://api.monnify.com/api/v1/auth/login` (live). Send HTTP Basic auth with the API key and secret key, base64 encoded as `apiKey:secretKey`.
- The response contains an access token that expires after 1 hour (`expiresIn: 3600`). Fetch a new token before it expires, or when a request returns 401. Do not assume a refresh endpoint exists.
- Read the API key, secret key and contract code from environment variables: `MONNIFY_API_KEY`, `MONNIFY_SECRET_KEY`, `MONNIFY_CONTRACT_CODE`. Never hard-code them, log them, or put the secret key in browser code.

## Environments
- Build and test against `https://sandbox.monnify.com`.
- Use `https://api.monnify.com` and live keys only when the user explicitly asks to go live.
- Do not run transfers, bulk transfers or refunds against live keys without an explicit instruction.

## Endpoints and fields
- Use only endpoints and fields that appear in the Monnify API reference (https://developers.monnify.com/api) or the docs (https://developers.monnify.com/docs). Do not invent endpoints, fields or response shapes.
- If something is not documented, say so and ask. Do not guess.

## Payments
- Verify every payment on the server with the transaction verification endpoint before delivering the product or service. Do not trust a browser redirect or the webhook body alone.
- Refunds cannot go to a virtual account number. Collect a regular bank account from the customer for the refund destination.
- Reserved account requests require the customer's BVN or NIN.

## Transfers
- Monnify rejects a second transfer to the same account for the same amount within 2 minutes as a duplicate. Wait at least 2 minutes before retrying, and check the status of the first transfer.

## Webhooks
- Notifications carry a `monnify-signature` header: an HMAC-SHA512 of the request body, keyed with the merchant's Monnify secret key. Verify it before acting on the notification.
- Treat a webhook as a notification, then confirm the transaction status with the API before acting on it.
- The header is sent on production notifications only, not sandbox. Open question: whether the HMAC uses the raw body bytes. Ask the user before assuming it does.

## Amounts
- Amounts are in naira (NGN), for collections and disbursements.
- Refunds have a minimum of ₦100. Disbursements have no minimum, and a maximum of ₦100,000,000 per transfer, which can change by business type.
- Disbursement amounts can include decimals (example: `"amount": 50000.00`). Open question: the maximum number of decimal places. Do not send more than two decimals until that is confirmed.
