"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const {
    DEFAULT_BASE_URL,
    MonnifyClient,
    MonnifyApiError,
    isVerifiedMonnifyPayment,
    normalizeBaseUrl,
    verifyMonnifyWebhook
} = require("../lib/monnify-client");

const credentials = { apiKey: "MK_TEST_key", secretKey: "sandbox-secret", contractCode: "1234567890" };

test("Monnify is locked to the official sandbox host", () => {
    assert.equal(DEFAULT_BASE_URL, "https://sandbox.monnify.com");
    assert.equal(normalizeBaseUrl(DEFAULT_BASE_URL + "/"), DEFAULT_BASE_URL);
    assert.throws(() => normalizeBaseUrl("https://api.monnify.com"), /locked to/);
    assert.throws(() => normalizeBaseUrl("https://sandbox.monnify.com.evil.test"), /locked to/);
    assert.throws(() => normalizeBaseUrl("http://sandbox.monnify.com"), /locked to/);
});

test("requires sandbox credentials and never supplies defaults", () => {
    assert.throws(() => new MonnifyClient({ fetch: async () => new Response("{}") }), /MONNIFY_API_KEY/);
});

test("authenticates with Basic API-key and secret credentials and caches the access token", async () => {
    const calls = [];
    const client = new MonnifyClient({
        ...credentials,
        fetch: async (url, options) => {
            calls.push({ url: String(url), options });
            return new Response(JSON.stringify({ requestSuccessful: true, responseBody: { accessToken: "test-access", expiresIn: 3600 } }), { status: 200 });
        }
    });
    assert.equal(await client.getAccessToken(), "test-access");
    assert.equal(await client.getAccessToken(), "test-access");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, DEFAULT_BASE_URL + "/api/v1/auth/login");
    assert.equal(calls[0].options.headers.Authorization, "Basic " + Buffer.from(credentials.apiKey + ":" + credentials.secretKey).toString("base64"));
});

test("initializes an NGN transaction using the server-held contract code", async () => {
    const calls = [];
    const client = new MonnifyClient({
        ...credentials,
        fetch: async (url, options) => {
            calls.push({ url: String(url), options });
            if (String(url).endsWith("/api/v1/auth/login")) {
                return new Response(JSON.stringify({ requestSuccessful: true, responseBody: { accessToken: "token", expiresIn: 3600 } }), { status: 200 });
            }
            return new Response(JSON.stringify({ requestSuccessful: true, responseBody: { checkoutUrl: "https://checkout.monnify.test/abc", transactionReference: "MNFY|123|1" } }), { status: 200 });
        }
    });
    const result = await client.initializeTransaction({
        amount: 2500,
        customerEmail: "buyer@example.com",
        paymentReference: "HIRO-TEST-000001",
        paymentDescription: "HIRO STORE sandbox test",
        redirectUrl: "http://localhost:3001/payment/return"
    });
    assert.equal(result.checkoutUrl, "https://checkout.monnify.test/abc");
    const body = JSON.parse(calls[1].options.body);
    assert.equal(body.amount, 2500);
    assert.equal(body.currencyCode, "NGN");
    assert.equal(body.contractCode, credentials.contractCode);
    assert.deepEqual(body.paymentMethods, ["ACCOUNT_TRANSFER", "CARD"]);
    assert.equal(calls[1].options.headers.Authorization, "Bearer token");
});

test("normalizes Monnify transaction-query legacy currency field before payment verification", async () => {
    const client = new MonnifyClient({
        ...credentials,
        fetch: async (url) => {
            if (String(url).endsWith("/api/v1/auth/login")) {
                return new Response(JSON.stringify({ requestSuccessful: true, responseBody: { accessToken: "token", expiresIn: 3600 } }), { status: 200 });
            }
            return new Response(JSON.stringify({
                requestSuccessful: true,
                responseBody: {
                    paymentStatus: "PAID",
                    amountPaid: "2350.00",
                    currency: "NGN",
                    transactionReference: "MNFY|92|20261228220709|000033"
                }
            }), { status: 200 });
        }
    });
    const result = await client.verifyTransaction({ paymentReference: "HIRO-TEST-000001" });
    assert.equal(result.paymentStatus, "PAID");
    assert.equal(result.amountPaid, "2350.00");
    assert.equal(result.currencyCode, "NGN");
    assert.equal(isVerifiedMonnifyPayment(result, 2350), true);
});

test("rejects invalid amounts, duplicate-shaped references and unsafe redirect URLs before network calls", async () => {
    let calls = 0;
    const client = new MonnifyClient({ ...credentials, fetch: async () => { calls++; return new Response("{}"); } });
    const base = {
        amount: 2500, customerEmail: "buyer@example.com", paymentReference: "HIRO-TEST-000001",
        paymentDescription: "Test", redirectUrl: "http://localhost:3001/payment/return"
    };
    await assert.rejects(client.initializeTransaction({ ...base, amount: 0 }), TypeError);
    await assert.rejects(client.initializeTransaction({ ...base, paymentReference: "short" }), TypeError);
    await assert.rejects(client.initializeTransaction({ ...base, redirectUrl: "http://example.com/return" }), /HTTPS/);
    assert.equal(calls, 0);
});

test("re-authenticates once and retries an API request after a 401", async () => {
    const calls = [];
    let loginCount = 0;
    const client = new MonnifyClient({
        ...credentials,
        fetch: async (url, options) => {
            const address = String(url);
            calls.push({ address, authorization: options.headers.Authorization });
            if (address.endsWith("/api/v1/auth/login")) {
                loginCount++;
                return new Response(JSON.stringify({ requestSuccessful: true, responseBody: { accessToken: "token-" + loginCount, expiresIn: 3600 } }), { status: 200 });
            }
            if (options.headers.Authorization === "Bearer token-1") {
                return new Response(JSON.stringify({ requestSuccessful: false, responseCode: "401", responseMessage: "Unauthorized" }), { status: 401 });
            }
            return new Response(JSON.stringify({ requestSuccessful: true, responseBody: { paymentStatus: "PAID", amountPaid: 2500, currencyCode: "NGN" } }), { status: 200 });
        }
    });
    const result = await client.verifyTransaction({ paymentReference: "HIRO-TEST-000001" });
    assert.equal(result.paymentStatus, "PAID");
    assert.equal(loginCount, 2);
    assert.deepEqual(calls.map(call => call.authorization), [
        "Basic " + Buffer.from(credentials.apiKey + ":" + credentials.secretKey).toString("base64"),
        "Bearer token-1",
        "Basic " + Buffer.from(credentials.apiKey + ":" + credentials.secretKey).toString("base64"),
        "Bearer token-2"
    ]);
});

test("rejects an authentication response without a documented positive expiresIn", async () => {
    const client = new MonnifyClient({
        ...credentials,
        fetch: async () => new Response(JSON.stringify({ requestSuccessful: true, responseBody: { accessToken: "token" } }), { status: 200 })
    });
    await assert.rejects(client.getAccessToken(), /valid access token/);
});

test("verifies a payment by paymentReference and returns the authoritative response body", async () => {
    const calls = [];
    const client = new MonnifyClient({
        ...credentials,
        fetch: async (url, options) => {
            calls.push({ url: String(url), options });
            if (String(url).endsWith("/api/v1/auth/login")) {
                return new Response(JSON.stringify({ requestSuccessful: true, responseBody: { accessToken: "token", expiresIn: 3600 } }), { status: 200 });
            }
            return new Response(JSON.stringify({ requestSuccessful: true, responseBody: { paymentStatus: "PAID", amountPaid: 2500, currencyCode: "NGN" } }), { status: 200 });
        }
    });
    const result = await client.verifyTransaction({ paymentReference: "HIRO-TEST-000001" });
    assert.equal(result.paymentStatus, "PAID");
    assert.match(calls[1].url, /paymentReference=HIRO-TEST-000001/);
});

test("requires exactly one verification reference", async () => {
    const client = new MonnifyClient({ ...credentials, fetch: async () => new Response("{}") });
    await assert.rejects(client.verifyTransaction({}), /exactly one/);
    await assert.rejects(client.verifyTransaction({ paymentReference: "a", transactionReference: "b" }), /exactly one/);
});

test("only confirms exact NGN PAID amounts, never pending or partial payments", () => {
    assert.equal(isVerifiedMonnifyPayment({ paymentStatus: "PAID", amountPaid: 2500, currencyCode: "NGN" }, 2500), true);
    assert.equal(isVerifiedMonnifyPayment({ paymentStatus: "PENDING", amountPaid: 2500, currencyCode: "NGN" }, 2500), false);
    assert.equal(isVerifiedMonnifyPayment({ paymentStatus: "PARTIALLY_PAID", amountPaid: 2000, currencyCode: "NGN" }, 2500), false);
    assert.equal(isVerifiedMonnifyPayment({ paymentStatus: "PAID", amountPaid: 2501, currencyCode: "NGN" }, 2500), false);
    assert.equal(isVerifiedMonnifyPayment({ paymentStatus: "PAID", amountPaid: 2500, currencyCode: "USD" }, 2500), false);
});

test("HMAC helper checks SHA-512 for supplied bytes; Monnify signing input remains unconfirmed", () => {
    const raw = Buffer.from('{"eventType":"SUCCESSFUL_TRANSACTION","eventData":{"paymentStatus":"PAID"}}');
    const signature = crypto.createHmac("sha512", credentials.secretKey).update(raw).digest("hex");
    assert.equal(verifyMonnifyWebhook(raw, signature, credentials.secretKey), true);
    assert.equal(verifyMonnifyWebhook(Buffer.from(raw.toString() + " "), signature, credentials.secretKey), false);
    assert.equal(verifyMonnifyWebhook(raw, "invalid", credentials.secretKey), false);
    assert.equal(verifyMonnifyWebhook(raw, signature, ""), false);
});

test("surfaces Monnify API errors without exposing credentials", async () => {
    const client = new MonnifyClient({
        ...credentials,
        fetch: async () => new Response(JSON.stringify({ requestSuccessful: false, responseCode: "99", responseMessage: "Rejected" }), { status: 400 })
    });
    await assert.rejects(client.getAccessToken(), error => {
        assert.ok(error instanceof MonnifyApiError);
        assert.equal(error.status, 400);
        assert.equal(error.responseCode, "99");
        assert.equal(error.message, "Rejected");
        return true;
    });
});
