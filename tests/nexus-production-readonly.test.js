"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
    PRODUCTION_BASE_URL,
    CATALOG_PATH,
    NexusProductionReadOnlyClient
} = require("../lib/nexus-production-readonly");

test("production read-only client is pinned to the exact Nexus production host", () => {
    const client = new NexusProductionReadOnlyClient({
        shopToken: "shop-id:production-secret",
        fetch: async () => new Response(JSON.stringify({ games: [], categories: [], products: [] }))
    });
    assert.equal(client.baseUrl, PRODUCTION_BASE_URL);
    assert.equal(PRODUCTION_BASE_URL, "https://nexus.amadeustech.dev");
    assert.equal(CATALOG_PATH, "/api/v3/catalog");
});

test("production catalogue inspection sends only GET with the production Shop token", async () => {
    let captured;
    const client = new NexusProductionReadOnlyClient({
        shopToken: "shop-id:production-secret",
        fetch: async (url, options) => {
            captured = { url: String(url), options };
            return new Response(JSON.stringify({ games: [], categories: [], products: [] }), { status: 200 });
        }
    });
    const result = await client.getCatalog();
    assert.deepEqual(result.products, []);
    assert.equal(captured.options.method, "GET");
    assert.equal(captured.url, PRODUCTION_BASE_URL + CATALOG_PATH + "?include=metadata");
    assert.equal(captured.options.headers.Authorization, "Shop shop-id:production-secret");
});

test("production read-only client exposes no order-creation method", () => {
    const client = new NexusProductionReadOnlyClient({
        shopToken: "shop-id:production-secret",
        fetch: async () => new Response("{}")
    });
    assert.equal(typeof client.createOrder, "undefined");
    assert.equal(typeof client.request, "undefined");
});

test("production catalogue inspection fails closed without production credentials", () => {
    assert.throws(() => new NexusProductionReadOnlyClient({ shopToken: "" }), /NEXUS_PRODUCTION_SHOP_TOKEN is required/);
});

test("production catalogue inspection surfaces supplier errors without leaking the token", async () => {
    const client = new NexusProductionReadOnlyClient({
        shopToken: "shop-id:production-secret",
        fetch: async () => new Response(JSON.stringify({
            errorCode: "UNAUTHORIZED",
            errorMessage: "Invalid credentials"
        }), { status: 401 })
    });
    await assert.rejects(client.getCatalog(), error => {
        assert.equal(error.status, 401);
        assert.equal(error.errorCode, "UNAUTHORIZED");
        assert.equal(error.message, "Invalid credentials");
        assert.equal(error.message.includes("production-secret"), false);
        return true;
    });
});
