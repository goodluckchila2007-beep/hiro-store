"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const {
    DEFAULT_BASE_URL,
    NexusClient,
    NexusApiError,
    normalizeBaseUrl,
    verifyNexusWebhook
} = require("../lib/nexus-client");

test("defaults to the Nexus production endpoint only", () => {
    assert.equal(DEFAULT_BASE_URL, "https://nexus.amadeustech.dev");
    assert.equal(normalizeBaseUrl("https://nexus.amadeustech.dev/"), DEFAULT_BASE_URL);
    assert.throws(() => normalizeBaseUrl("https://nexus-sandbox.amadeustech.dev/"), /production HTTPS endpoint/);
});

test("rejects Nexus sandbox and alternate hosts", () => {
    assert.throws(() => new NexusClient({ baseUrl: "https://nexus-sandbox.amadeustech.dev", shopToken: "shop-id:test" }), /production-only/);
    assert.throws(() => new NexusClient({ baseUrl: "https://example.com", shopToken: "shop-id:test" }), /production-only/);
});

test("rejects base URLs with credentials, query strings or fragments", () => {
    assert.throws(() => normalizeBaseUrl("https://user:pass@example.com"), /must not contain/);
    assert.throws(() => normalizeBaseUrl("https://example.com/?token=x"), /must not contain/);
});

test("sends Shop authorization and fetches the v3 catalogue", async () => {
    let captured;
    const client = new NexusClient({
        baseUrl: DEFAULT_BASE_URL,
        shopToken: "shop-id:test-secret",
        fetch: async (url, options) => {
            captured = { url: String(url), options };
            return new Response(JSON.stringify({ games: [], categories: [], products: [] }), {
                status: 200,
                headers: { "content-type": "application/json" }
            });
        }
    });

    const result = await client.getCatalog({ includeMetadata: true });
    assert.deepEqual(result.products, []);
    assert.equal(captured.url, DEFAULT_BASE_URL + "/api/v3/catalog?include=metadata");
    assert.equal(captured.options.headers.Authorization, "Shop shop-id:test-secret");
});

test("checks a player using the Nexus v3 utility endpoint", async () => {
    let captured;
    const client = new NexusClient({
        shopToken: "shop-id:test-secret",
        fetch: async (url, options) => {
            captured = { url: String(url), body: JSON.parse(options.body) };
            return new Response(JSON.stringify({ status: "verified", username: "Test Player", region: null }), { status: 200 });
        }
    });
    const result = await client.checkPlayer("mlbb:diamonds-indonesia:3", { player_id: "123456", server: "1234" });
    assert.equal(captured.url, DEFAULT_BASE_URL + "/api/v3/utils/player/check");
    assert.deepEqual(captured.body, { productId: "mlbb:diamonds-indonesia:3", deliveryData: { player_id: "123456", server: "1234" } });
    assert.equal(result.username, "Test Player");
});

test("creates an order with split disabled and a price ceiling", async () => {
    let sent;
    const client = new NexusClient({
        shopToken: "shop-id:test-secret",
        fetch: async (_url, options) => {
            sent = JSON.parse(options.body);
            return new Response(JSON.stringify({ id: "nexus-order-1", status: "pending" }), { status: 201 });
        }
    });

    await client.createOrder({
        product: "game:category:product",
        deliveryData: { player_id: "123", zone_id: "456" },
        externalId: "hiro-order-123-item-1",
        amount: 1,
        maxTotalPrice: 0.75
    });
    assert.equal(sent.allowSplit, false);
    assert.equal(sent.maxTotalPrice, 0.75);
    assert.equal(sent.externalId, "hiro-order-123-item-1");
});

test("refuses split orders and incomplete order payloads", () => {
    const client = new NexusClient({ shopToken: "shop-id:test-secret", fetch: async () => new Response("{}") });
    assert.throws(() => client.createOrder({
        product: "p", deliveryData: {}, externalId: "e", amount: 1, allowSplit: true
    }), /Split orders are disabled/);
    assert.throws(() => client.createOrder({ product: "p" }), /requires product/);
    assert.throws(() => client.createOrder({
        product: "p", deliveryData: {}, externalId: "e"
    }), /positive amount/);
});

test("surfaces Nexus errorCode without depending on errorMessage", async () => {
    const client = new NexusClient({
        shopToken: "shop-id:test-secret",
        fetch: async () => new Response(JSON.stringify({
            errorCode: "NOT_ENOUGH_STOCK",
            errorMessage: "Stock changed"
        }), { status: 409 })
    });
    await assert.rejects(client.getCatalog(), error => {
        assert.ok(error instanceof NexusApiError);
        assert.equal(error.status, 409);
        assert.equal(error.errorCode, "NOT_ENOUGH_STOCK");
        return true;
    });
});

test("verifies the exact raw webhook body with the full shop token", () => {
    const raw = Buffer.from('{"event":"statusChange","order":{"id":"1"}}');
    const token = "shop-id:secret";
    const signature = crypto.createHmac("sha256", token).update(raw).digest("hex");
    assert.equal(verifyNexusWebhook(raw, signature, token), true);
    assert.equal(verifyNexusWebhook(Buffer.from(raw.toString() + " "), signature, token), false);
    assert.equal(verifyNexusWebhook(raw, signature.toUpperCase(), token), true);
    assert.equal(verifyNexusWebhook(raw, "invalid", token), false);
});
