"use strict";

const { NexusClient } = require("./nexus-client");

const PRODUCTION_BASE_URL = "https://nexus.amadeustech.dev";

/**
 * Dedicated production player-check client.
 * It intentionally exposes only checkPlayer so this integration cannot
 * create supplier orders, read balances, or change supplier settings.
 */
function createNexusProductionPlayerCheckClient(options = {}) {
    const shopToken = options.shopToken || process.env.NEXUS_PRODUCTION_SHOP_TOKEN || "";
    if (!shopToken) {
        throw new Error("NEXUS_PRODUCTION_SHOP_TOKEN is required.");
    }

    const client = new NexusClient({
        baseUrl: PRODUCTION_BASE_URL,
        shopToken,
        timeoutMs: options.timeoutMs ?? 25_000,
        fetch: options.fetch
    });

    return Object.freeze({
        checkPlayer(productId, deliveryData) {
            return client.checkPlayer(productId, deliveryData);
        }
    });
}

module.exports = { PRODUCTION_BASE_URL, createNexusProductionPlayerCheckClient };
