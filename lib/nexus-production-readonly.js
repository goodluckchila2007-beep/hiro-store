"use strict";

const PRODUCTION_BASE_URL = "https://nexus.amadeustech.dev";
const CATALOG_PATH = "/api/v3/catalog";
const METADATA_PATH = "/api/v3/catalog/metadata";
const PRODUCT_STATUS_PATH = "/api/v3/products/status";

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

    async fetchJson(path, query = {}) {
        const url = new URL(path, this.baseUrl);
        for (const [key, value] of Object.entries(query)) {
            if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, String(value));
        }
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
                throw new Error("Nexus production returned an unreadable response.");
            }
        }
        if (!response.ok) {
            const error = new Error(data?.errorMessage || data?.message || "Nexus production request failed.");
            error.status = response.status;
            error.errorCode = data?.errorCode || data?.code || null;
            throw error;
        }
        return data;
    }

    async getCatalog() {
        return this.fetchJson(CATALOG_PATH, { include: "metadata" });
    }

    async getCatalogMetadata(options = {}) {
        return this.fetchJson(METADATA_PATH, {
            updatedSince: options.updatedSince,
            cursor: options.cursor,
            limit: options.limit ?? 100
        });
    }

    async getAllCatalogMetadata(options = {}) {
        const products = [];
        let cursor = options.cursor || undefined;
        let pages = 0;
        do {
            const page = await this.getCatalogMetadata({
                updatedSince: options.updatedSince,
                cursor,
                limit: options.limit ?? 100
            });
            const entries = Array.isArray(page) ? page :
                Array.isArray(page?.products) ? page.products :
                Array.isArray(page?.items) ? page.items :
                Array.isArray(page?.data) ? page.data : [];
            products.push(...entries);
            cursor = page?.nextCursor ?? page?.next_cursor ?? page?.pagination?.nextCursor ?? null;
            pages += 1;
            if (pages > 10000) throw new Error("Nexus metadata pagination exceeded the safety limit.");
        } while (cursor);
        return products;
    }

    async getProductStatus() {
        return this.fetchJson(PRODUCT_STATUS_PATH);
    }
}

module.exports = { PRODUCTION_BASE_URL, CATALOG_PATH, METADATA_PATH, PRODUCT_STATUS_PATH, NexusProductionReadOnlyClient };
