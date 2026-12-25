"use strict";

const crypto = require("node:crypto");

const DEFAULT_BASE_URL = "https://nexus.amadeustech.dev";
const DEFAULT_TIMEOUT_MS = 25000;

class NexusApiError extends Error {
    constructor(message, options = {}) {
        super(message || "Nexus API request failed.");
        this.name = "NexusApiError";
        this.status = options.status ?? null;
        this.errorCode = options.errorCode ?? null;
        this.errorId = options.errorId ?? null;
        this.details = options.details ?? null;
    }
}

function normalizeBaseUrl(value) {
    const parsed = new URL(value || DEFAULT_BASE_URL);
    if (!["https:", "http:"].includes(parsed.protocol)) {
        throw new TypeError("Nexus base URL must use HTTP or HTTPS.");
    }
    if (parsed.username || parsed.password || parsed.search || parsed.hash) {
        throw new TypeError("Nexus base URL must not contain credentials, query strings or fragments.");
    }
    if (parsed.protocol !== "https:" || parsed.hostname !== "nexus.amadeustech.dev") {
        throw new TypeError("HIRO STORE is production-only; only the Nexus production HTTPS endpoint is accepted.");
    }
    return parsed.toString().replace(/\/+$/, "");
}

function safeEqualHex(left, right) {
    if (typeof left !== "string" || typeof right !== "string") return false;
    if (!/^[a-f0-9]{64}$/i.test(left) || !/^[a-f0-9]{64}$/i.test(right)) return false;
    const a = Buffer.from(left.toLowerCase(), "hex");
    const b = Buffer.from(right.toLowerCase(), "hex");
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function verifyNexusWebhook(rawBody, signature, shopToken) {
    if (!Buffer.isBuffer(rawBody) || !shopToken || typeof signature !== "string") return false;
    const expected = crypto.createHmac("sha256", shopToken).update(rawBody).digest("hex");
    return safeEqualHex(expected, signature);
}

class NexusClient {
    constructor(options = {}) {
        this.baseUrl = normalizeBaseUrl(options.baseUrl || DEFAULT_BASE_URL);
        const endpoint = new URL(this.baseUrl);
        if (endpoint.protocol !== "https:" || endpoint.hostname !== "nexus.amadeustech.dev") {
            throw new Error("HIRO STORE is production-only; Nexus sandbox and alternate endpoints are disabled.");
        }
        this.shopToken = options.shopToken || process.env.NEXUS_PRODUCTION_SHOP_TOKEN || "";
        this.timeoutMs = Number(options.timeoutMs || process.env.NEXUS_TIMEOUT_MS || DEFAULT_TIMEOUT_MS);
        this.fetch = options.fetch || globalThis.fetch;

        if (!this.shopToken) throw new Error("NEXUS_PRODUCTION_SHOP_TOKEN is required.");
        if (typeof this.fetch !== "function") throw new Error("This Node.js runtime must provide fetch().");
        if (!Number.isFinite(this.timeoutMs) || this.timeoutMs < 1000 || this.timeoutMs > 120000) {
            throw new TypeError("Nexus timeout must be between 1000 and 120000 milliseconds.");
        }
    }

    async request(method, path, options = {}) {
        const url = new URL(path.replace(/^\/+/, ""), this.baseUrl + "/");
        if (options.query) {
            for (const [key, value] of Object.entries(options.query)) {
                if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
            }
        }

        const headers = {
            Accept: "application/json",
            Authorization: "Shop " + this.shopToken,
            ...(options.headers || {})
        };
        let body;
        if (options.body !== undefined) {
            headers["Content-Type"] = "application/json";
            body = JSON.stringify(options.body);
        }

        let response;
        try {
            response = await this.fetch(url, {
                method,
                headers,
                body,
                signal: AbortSignal.timeout(this.timeoutMs)
            });
        } catch (error) {
            throw new NexusApiError("Could not reach Nexus. Check the connection and retry safely.", {
                details: { cause: error.name === "TimeoutError" ? "timeout" : "network" }
            });
        }

        const text = await response.text();
        let data = null;
        if (text) {
            try {
                data = JSON.parse(text);
            } catch {
                throw new NexusApiError("Nexus returned an unreadable response.", { status: response.status });
            }
        }

        if (!response.ok) {
            throw new NexusApiError(data?.errorMessage || data?.message || "Nexus request failed.", {
                status: response.status,
                errorCode: data?.errorCode || data?.code || null,
                errorId: data?.errorId || null,
                details: data
            });
        }
        return data;
    }

    getCatalog(options = {}) {
        return this.request("GET", "/api/v3/catalog", {
            query: options.includeMetadata ? { include: "metadata" } : undefined,
            headers: options.language ? { "Accept-Language": options.language } : undefined
        });
    }

    getGames(options = {}) {
        return this.request("GET", "/api/v3/games/", {
            headers: options.language ? { "Accept-Language": options.language } : undefined
        });
    }

    getCategories(gameId, options = {}) {
        return this.request("GET", "/api/v3/categories", {
            query: { gameId },
            headers: options.language ? { "Accept-Language": options.language } : undefined
        });
    }

    getProducts(categoryId, options = {}) {
        return this.request("GET", "/api/v3/products", {
            query: { categoryId, ...(options.includeMetadata ? { include: "metadata" } : {}) },
            headers: options.language ? { "Accept-Language": options.language } : undefined
        });
    }

    getProduct(productId, options = {}) {
        return this.request("GET", "/api/v3/products/" + encodeURIComponent(productId), {
            query: {
                ...(options.amount !== undefined ? { amount: options.amount } : {}),
                ...(options.allowSplit !== undefined ? { allowSplit: options.allowSplit } : {}),
                ...(options.includeMetadata ? { include: "metadata" } : {})
            },
            headers: options.language ? { "Accept-Language": options.language } : undefined
        });
    }

    getHotProducts(options = {}) {
        return this.request("GET", "/api/v3/hot-products", {
            headers: options.language ? { "Accept-Language": options.language } : undefined
        });
    }

    getBalance() {
        return this.request("GET", "/api/v2/shops/my/balance");
    }

    checkPlayer(productId, deliveryData) {
        return this.request("POST", "/api/v3/utils/player/check", {
            body: { productId, deliveryData }
        });
    }

    createOrder(order) {
        if (!order || typeof order !== "object" ||
            typeof order.product !== "string" || !order.product.trim() ||
            typeof order.externalId !== "string" || !order.externalId.trim() ||
            !order.deliveryData || typeof order.deliveryData !== "object" || Array.isArray(order.deliveryData) ||
            !Number.isFinite(Number(order.amount)) || Number(order.amount) <= 0) {
            throw new TypeError("Nexus order requires product, externalId, deliveryData and a positive amount.");
        }
        if (order.allowSplit === true) {
            throw new TypeError("Split orders are disabled for the initial HIRO STORE integration.");
        }
        return this.request("POST", "/api/v3/orders", {
            body: {
                product: order.product,
                deliveryData: order.deliveryData,
                externalId: order.externalId,
                amount: order.amount,
                ...(order.maxTotalPrice !== undefined ? { maxTotalPrice: order.maxTotalPrice } : {}),
                allowSplit: false
            }
        });
    }

    getOrder(orderId) {
        return this.request("GET", "/api/v3/orders/" + encodeURIComponent(orderId));
    }

    getOrderByExternalId(externalId) {
        return this.request("GET", "/api/v3/orders/external/" + encodeURIComponent(externalId));
    }

    listOrders(query = {}) {
        return this.request("GET", "/api/v3/orders", { query });
    }

    getInstructions(instructionId, options = {}) {
        return this.request("GET", "/api/v3/instructions/" + encodeURIComponent(instructionId), {
            headers: options.language ? { "Accept-Language": options.language } : undefined
        });
    }
}

module.exports = {
    DEFAULT_BASE_URL,
    NexusApiError,
    NexusClient,
    normalizeBaseUrl,
    verifyNexusWebhook
};
