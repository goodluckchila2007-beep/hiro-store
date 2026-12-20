"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
    PRODUCTION_BASE_URL,
    createNexusProductionPlayerCheckClient
} = require("../lib/nexus-production-player-check");

test("production player-check client uses the production host and Shop authorization", async () => {
    let captured;
    const client = createNexusProductionPlayerCheckClient({
        shopToken: "production-shop-id:production-test-secret",
        fetch: async (url, options) => {
            captured = { url: String(url), options, body: JSON.parse(options.body) };
            return new Response(JSON.stringify({ status: "verified", username: "Test Player" }), { status: 200 });
        }
    });

    assert.equal(typeof client.checkPlayer, "function");
    assert.equal(client.createOrder, undefined);
    const result = await client.checkPlayer("mlbb:diamonds-indonesia:3", {
        player_id: "123456",
        server: "1234"
    });

    assert.equal(captured.url, PRODUCTION_BASE_URL + "/api/v3/utils/player/check");
    assert.equal(captured.options.headers.Authorization, "Shop production-shop-id:production-test-secret");
    assert.deepEqual(captured.body, {
        productId: "mlbb:diamonds-indonesia:3",
        deliveryData: { player_id: "123456", server: "1234" }
    });
    assert.equal(result.username, "Test Player");
});

test("production player-check client requires its production Shop credential", () => {
    assert.throws(
        () => createNexusProductionPlayerCheckClient({ shopToken: "" }),
        /NEXUS_PRODUCTION_SHOP_TOKEN is required/
    );
});

test("production player-check client defaults to the documented 25-second timeout", async () => {
    const originalTimeout = AbortSignal.timeout;
    let capturedTimeout = null;
    AbortSignal.timeout = milliseconds => {
        capturedTimeout = milliseconds;
        return new AbortController().signal;
    };
    try {
        const client = createNexusProductionPlayerCheckClient({
            shopToken: "production-shop-id:production-test-secret",
            fetch: async () => new Response(JSON.stringify({ status: "verified" }), { status: 200 })
        });
        await client.checkPlayer("mlbb:diamonds-indonesia:3", { player_id: "123456", server: "1234" });
        assert.equal(capturedTimeout, 25_000);
    } finally {
        AbortSignal.timeout = originalTimeout;
    }
});
