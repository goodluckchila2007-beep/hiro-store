"use strict";

const crypto = require("node:crypto");

const DEFAULT_BASE_URL = "https://sandbox.monnify.com";
const DEFAULT_TIMEOUT_MS = 15000;
const ALLOWED_PAYMENT_METHODS = new Set(["CARD", "ACCOUNT_TRANSFER", "USSD", "PHONE_NUMBER"]);

class MonnifyApiError extends Error {
    constructor(message, options = {}) {
        super(message || "Monnify API request failed.");
        this.name = "MonnifyApiError";
        this.status = options.status ?? null;
        this.responseCode = options.responseCode ?? null;
        this.details = options.details ?? null;
    }
}

function normalizeBaseUrl(value = DEFAULT_BASE_URL) {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:" || parsed.hostname !== "sandbox.monnify.com" ||
        parsed.username || parsed.password || parsed.port || parsed.pathname !== "/" ||
        parsed.search || parsed.hash) {
        throw new TypeError("HIRO STORE Monnify integration is locked to https://sandbox.monnify.com.");
    }
    return DEFAULT_BASE_URL;
}

function safeEqualHex(left, right) {
    if (typeof left !== "string" || typeof right !== "string" ||
        !/^[a-f0-9]{128}$/i.test(left) || !/^[a-f0-9]{128}$/i.test(right)) return false;
    const a = Buffer.from(left, "hex");
    const b = Buffer.from(right, "hex");
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function verifyMonnifyWebhook(rawBody, signature, secretKey) {
    if (!Buffer.isBuffer(rawBody) || !secretKey || typeof signature !== "string") return false;
    const expected = crypto.createHmac("sha512", secretKey).update(rawBody).digest("hex");
    return safeEqualHex(expected, signature);
}

function isVerifiedMonnifyPayment(verification, expectedAmount) {
    const body = verification?.responseBody || verification;
    const expected = Number(expectedAmount);
    const paid = Number(body?.amountPaid);
    return body?.paymentStatus === "PAID" &&
        body?.currencyCode === "NGN" &&
        Number.isFinite(expected) && expected > 0 &&
        Number.isFinite(paid) && Math.abs(paid - expected) < 0.005;
}

class MonnifyClient {
    constructor(options = {}) {
        this.baseUrl = normalizeBaseUrl(options.baseUrl || DEFAULT_BASE_URL);
        this.apiKey = options.apiKey || process.env.MONNIFY_API_KEY || "";
        this.secretKey = options.secretKey || process.env.MONNIFY_SECRET_KEY || "";
        this.contractCode = options.contractCode || process.env.MONNIFY_CONTRACT_CODE || "";
        this.timeoutMs = Number(options.timeoutMs || process.env.MONNIFY_TIMEOUT_MS || DEFAULT_TIMEOUT_MS);
        this.fetch = options.fetch || globalThis.fetch;
        this.accessToken = null;
        this.accessTokenExpiresAt = 0;

        if (!this.apiKey || !this.secretKey || !this.contractCode) {
            throw new Error("MONNIFY_API_KEY, MONNIFY_SECRET_KEY and MONNIFY_CONTRACT_CODE are required for sandbox integration.");
        }
        if (typeof this.fetch !== "function") throw new Error("This Node.js runtime must provide fetch().");
        if (!Number.isFinite(this.timeoutMs) || this.timeoutMs < 1000 || this.timeoutMs > 120000) {
            throw new TypeError("Monnify timeout must be between 1000 and 120000 milliseconds.");
        }
    }

    async request(method, path, options = {}) {
        const url = new URL(path.replace(/^\/+/, ""), this.baseUrl + "/");
        if (options.query) {
            for (const [key, value] of Object.entries(options.query)) {
                if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
            }
        }
        const headers = { Accept: "application/json", ...(options.headers || {}) };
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
            throw new MonnifyApiError("Could not reach Monnify sandbox. Check the connection and retry safely.", {
                details: { cause: error.name === "TimeoutError" ? "timeout" : "network" }
            });
        }

        const responseText = await response.text();
        let data = null;
        if (responseText) {
            try {
                data = JSON.parse(responseText);
            } catch {
                throw new MonnifyApiError("Monnify returned an unreadable response.", { status: response.status });
            }
        }
        if (!response.ok || data?.requestSuccessful === false) {
            throw new MonnifyApiError(data?.responseMessage || data?.message || "Monnify request failed.", {
                status: response.status,
                responseCode: data?.responseCode || null,
                details: data
            });
        }
        return data;
    }

    async getAccessToken() {
        if (this.accessToken && Date.now() < this.accessTokenExpiresAt - 60000) return this.accessToken;
        const credentials = Buffer.from(this.apiKey + ":" + this.secretKey).toString("base64");
        const response = await this.request("POST", "/api/v1/auth/login", {
            headers: { Authorization: "Basic " + credentials }
        });
        const token = response?.responseBody?.accessToken;
        const expiresIn = Number(response?.responseBody?.expiresIn);
        if (typeof token !== "string" || !token || !Number.isFinite(expiresIn) || expiresIn <= 0) {
            throw new MonnifyApiError("Monnify did not return a valid access token.", { details: response });
        }
        this.accessToken = token;
        this.accessTokenExpiresAt = Date.now() + expiresIn * 1000;
        return token;
    }

    async authenticatedRequest(method, path, options = {}) {
        let token = await this.getAccessToken();
        try {
            return await this.request(method, path, {
                ...options,
                headers: { ...(options.headers || {}), Authorization: "Bearer " + token }
            });
        } catch (error) {
            if (!(error instanceof MonnifyApiError) || error.status !== 401) throw error;
            // Monnify documents token expiry and re-login on 401; it does not document a refresh endpoint.
            this.accessToken = null;
            this.accessTokenExpiresAt = 0;
            token = await this.getAccessToken();
            return this.request(method, path, {
                ...options,
                headers: { ...(options.headers || {}), Authorization: "Bearer " + token }
            });
        }
    }

    async initializeTransaction(input) {
        const amount = Number(input?.amount);
        const customerEmail = String(input?.customerEmail || "").trim().toLowerCase();
        const paymentReference = String(input?.paymentReference || "").trim();
        const paymentDescription = String(input?.paymentDescription || "").trim();
        const redirectUrl = String(input?.redirectUrl || "").trim();
        const paymentMethods = input?.paymentMethods || ["ACCOUNT_TRANSFER", "CARD"];

        if (!Number.isFinite(amount) || amount <= 0 ||
            !customerEmail.includes("@") ||
            !/^[A-Za-z0-9._:-]{8,100}$/.test(paymentReference) ||
            !paymentDescription || paymentDescription.length > 150 ||
            !redirectUrl || !Array.isArray(paymentMethods) || !paymentMethods.length ||
            paymentMethods.some(method => !ALLOWED_PAYMENT_METHODS.has(method))) {
            throw new TypeError("Monnify transaction requires a positive NGN amount, customer email, unique reference, description, redirect URL and supported payment methods.");
        }
        const parsedRedirect = new URL(redirectUrl);
        if (!["https:", "http:"].includes(parsedRedirect.protocol) ||
            (parsedRedirect.protocol === "http:" && !["localhost", "127.0.0.1"].includes(parsedRedirect.hostname))) {
            throw new TypeError("Monnify redirect URL must use HTTPS, except for local development.");
        }

        const response = await this.authenticatedRequest("POST", "/api/v1/merchant/transactions/init-transaction", {
            body: {
                amount,
                customerEmail,
                paymentReference,
                paymentDescription,
                currencyCode: "NGN",
                contractCode: this.contractCode,
                redirectUrl,
                paymentMethods,
                ...(input.metadata && typeof input.metadata === "object" && !Array.isArray(input.metadata)
                    ? { metadata: input.metadata } : {})
            }
        });
        const result = response?.responseBody;
        if (!result || typeof result.checkoutUrl !== "string" || !result.checkoutUrl ||
            typeof result.transactionReference !== "string" || !result.transactionReference) {
            throw new MonnifyApiError("Monnify did not return a usable checkout URL and transaction reference.", { details: response });
        }
        return result;
    }

    async verifyTransaction(input = {}) {
        const paymentReference = String(input.paymentReference || "").trim();
        const transactionReference = String(input.transactionReference || "").trim();
        if (Boolean(paymentReference) === Boolean(transactionReference)) {
            throw new TypeError("Provide exactly one Monnify paymentReference or transactionReference.");
        }
        const response = await this.authenticatedRequest("GET", "/api/v2/merchant/transactions/query", {
            query: paymentReference ? { paymentReference } : { transactionReference }
        });
        if (!response?.responseBody || typeof response.responseBody.paymentStatus !== "string") {
            throw new MonnifyApiError("Monnify returned an invalid transaction verification response.", { details: response });
        }
        const body = response.responseBody;
        // Monnify's transaction-query API has returned both "currencyCode"
        // and the legacy "currency" field across response versions.
        // Normalize the provider's NGN currency field before payment validation.
        const currencyCode = String(body.currencyCode || body.currency || "").trim().toUpperCase();
        return { ...body, currencyCode };
    }
}

module.exports = {
    ALLOWED_PAYMENT_METHODS,
    DEFAULT_BASE_URL,
    MonnifyApiError,
    MonnifyClient,
    isVerifiedMonnifyPayment,
    normalizeBaseUrl,
    verifyMonnifyWebhook
};
