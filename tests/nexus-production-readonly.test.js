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


test("production metadata endpoint supports cursor pagination and status lookup using GET", async () => {
    const requests = [];
    const client = new NexusProductionReadOnlyClient({
        shopToken: "shop-id:production-secret",
        fetch: async (url, options) => {
            requests.push({ url: String(url), options });
            const parsed = new URL(String(url));
            if (parsed.pathname.endsWith("/catalog/metadata")) {
                const cursor = parsed.searchParams.get("cursor");
                return new Response(JSON.stringify(cursor
                    ? { products: [{ productId: "p2", metadata: { countryPolicy: { kind: "worldwide" } } }] }
                    : { products: [{ productId: "p1", metadata: { countryPolicy: { kind: "allow", countries: ["NG"] } } }], nextCursor: "page-2" }));
            }
            return new Response(JSON.stringify({ products: [{ productId: "p3", status: "degraded" }] }));
        }
    });
    const metadata = await client.getAllCatalogMetadata({ limit: 50 });
    const status = await client.getProductStatus();
    assert.deepEqual(metadata.map(item => item.productId), ["p1", "p2"]);
    assert.equal(status.products[0].status, "degraded");
    assert.equal(requests.length, 3);
    assert.ok(requests.every(item => item.options.method === "GET"));
    assert.ok(requests[0].url.includes("limit=50"));
    assert.ok(requests[1].url.includes("cursor=page-2"));
    assert.ok(requests[2].url.endsWith("/api/v3/products/status"));
});
