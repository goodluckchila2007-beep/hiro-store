"use strict";

const PRODUCTION_BASE_URL = "https://nexus.amadeustech.dev";
const CATALOG_PATH = "/api/v3/catalog";

class NexusProductionReadOnlyClient {
    constructor(options = {}) {
        this.baseUrl = PRODUCTION_BASE_URL;
        this.shopToken = options.shopToken || process.env.NEXUS_PRODUCTION_SHOP_TOKEN || "";
        this.timeoutMs = Number(options.timeoutMs || process.env.NEXUS_TIMEOUT_MS || 15000);
        this.fetch = options.fetch || globalThis.fetch;
        if (!this.shopToken) throw new Error("NEXUS_PRODUCTION_SHOP_TOKEN is required.");
        if (typeof this.fetch !== "function") throw new Error("This Node.js runtime must provide fetch().");
        if (!Number.isFinite(this.timeoutMs) || this.timeoutMs < 1000 || this.timeoutMs > 120000) {
            throw new TypeError("Nexus timeout must be between 1000 and 120000 milliseconds.");
        }
    }

    async getCatalog() {
        const url = new URL(CATALOG_PATH, this.baseUrl);
        url.searchParams.set("include", "metadata");
        const response = await this.fetch(url, {
            method: "GET",
            headers: {
                Accept: "application/json",
                "Accept-Language": "en",
                Authorization: "Shop " + this.shopToken
            },
            signal: AbortSignal.timeout(this.timeoutMs)
        });
        const text = await response.text();
        let data = null;
        if (text) {
            try {
                data = JSON.parse(text);
            } catch {
                throw new Error("Nexus production returned an unreadable catalogue response.");
            }
        }
        if (!response.ok) {
            const error = new Error(data?.errorMessage || data?.message || "Nexus production catalogue request failed.");
            error.status = response.status;
            error.errorCode = data?.errorCode || data?.code || null;
            throw error;
        }
        return data;
    }
}

module.exports = { PRODUCTION_BASE_URL, CATALOG_PATH, NexusProductionReadOnlyClient };
