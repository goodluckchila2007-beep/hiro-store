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
    assert.equal(client.getBalance, undefined);
    assert.equal(client.getCatalog, undefined);
    assert.equal(client.listOrders, undefined);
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


for (const status of ["not_verified", "not_found", "check_failed"]) {
    test("production player-check client preserves the " + status + " response", async () => {
        const client = createNexusProductionPlayerCheckClient({
            shopToken: "production-shop-id:production-test-secret",
            fetch: async () => new Response(JSON.stringify({ status }), { status: 200 })
        });
        const result = await client.checkPlayer("mlbb:diamonds-indonesia:3", {
            player_id: "123456",
            server: "1234"
        });
        assert.equal(result.status, status);
    });
}

test("production player-check client surfaces unsupported-product responses without enabling orders", async () => {
    const client = createNexusProductionPlayerCheckClient({
        shopToken: "production-shop-id:production-test-secret",
        fetch: async () => new Response(JSON.stringify({
            errorCode: "PLAYER_CHECK_UNSUPPORTED",
            errorMessage: "Player check is not supported for this product."
        }), { status: 422 })
    });
    await assert.rejects(
        client.checkPlayer("mlbb:diamonds-indonesia:3", { player_id: "123456", server: "1234" }),
        error => error.status === 422 && error.errorCode === "PLAYER_CHECK_UNSUPPORTED"
    );
});


test("production player-check client reports network unavailability without exposing credentials", async () => {
    const client = createNexusProductionPlayerCheckClient({
        shopToken: "production-shop-id:production-test-secret",
        fetch: async () => { throw new TypeError("simulated network failure"); }
    });
    await assert.rejects(
        client.checkPlayer("mlbb:diamonds-indonesia:3", { player_id: "123456", server: "1234" }),
        error => error.details?.cause === "network" && !String(error.message).includes("production-test-secret")
    );
});
