"use strict";

const DEFAULT_ENDPOINT = "https://yanjiestore.com/submitt.php";
const MAX_RESPONSE_BYTES = 256 * 1024;

function decodeEntities(value) {
    return String(value || "")
        .replace(/&nbsp;|&#160;/gi, " ")
        .replace(/&amp;/gi, "&")
        .replace(/&quot;/gi, '"')
        .replace(/&#39;|&apos;/gi, "'")
        .replace(/&lt;/gi, "<")
        .replace(/&gt;/gi, ">")
        .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
        .replace(/&#x([\da-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)));
}

function htmlToText(html) {
    return decodeEntities(String(html || "")
        .replace(/<!--[\s\S]*?-->/g, " ")
        .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
        .replace(/<br\s*\/?\s*>/gi, "\n")
        .replace(/<\/(?:p|div|li|tr|h[1-6])\s*>/gi, "\n")
        .replace(/<[^>]*>/g, " "))
        .replace(/[\t\r ]+/g, " ")
        .replace(/\n\s+/g, "\n")
        .trim();
}

function extractLabel(text, labels) {
    const alternatives = labels.map(label => label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
    const pattern = new RegExp("(?:^|\\n|\\s)(?:" + alternatives + ")\\s*:\\s*([\\s\\S]*?)(?=\\n|\\s+(?:Nickname|Akun Dibuat Negara|Account Created Country|Country)\\s*:|$)", "i");
    const match = text.match(pattern);
    return match ? match[1].trim().replace(/\s{2,}/g, " ").slice(0, 100) : null;
}

async function readLimitedBody(response, maxBytes = MAX_RESPONSE_BYTES) {
    const declaredLength = Number(response.headers?.get?.("content-length") || 0);
    if (declaredLength > maxBytes) return null;
    if (response.body?.getReader) {
        const reader = response.body.getReader();
        const chunks = [];
        let total = 0;
        try {
            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                total += value.byteLength;
                if (total > maxBytes) {
                    await reader.cancel().catch(() => {});
                    return null;
                }
                chunks.push(Buffer.from(value));
            }
            return Buffer.concat(chunks, total).toString("utf8");
        } finally {
            reader.releaseLock?.();
        }
    }
    const body = await response.text();
    return Buffer.byteLength(body, "utf8") <= maxBytes ? body : null;
}

function parseYanjiestoreResponse(html) {
    const text = htmlToText(html);
    const nickname = extractLabel(text, ["Nickname", "Nick Name"]);
    const accountCountry = extractLabel(text, ["Akun Dibuat Negara", "Account Created Country", "Account Country"]);
    if (nickname && accountCountry) {
        return { status: "found", nickname, accountCountry };
    }
    if (/not found|tidak ditemukan|invalid (?:user|player)|player.{0,20}not exist/i.test(text)) {
        return { status: "not_found", nickname: null, accountCountry: null };
    }
    return { status: "unavailable", nickname: null, accountCountry: null };
}

function createYanjiestorePlayerChecker(options = {}) {
    const endpoint = String(options.endpoint || process.env.YANJIESTORE_CHECKER_URL || DEFAULT_ENDPOINT);
    const fetchImpl = options.fetch || globalThis.fetch;
    const timeoutMs = Number(options.timeoutMs || process.env.YANJIESTORE_CHECKER_TIMEOUT_MS || 8000);
    if (typeof fetchImpl !== "function") throw new TypeError("A Fetch implementation is required.");
    const parsedEndpoint = new URL(endpoint);
    if (parsedEndpoint.protocol !== "https:" || parsedEndpoint.hostname !== "yanjiestore.com") {
        throw new Error("Yanjiestore checker endpoint must use the approved HTTPS host.");
    }

    return Object.freeze({
        async checkAccount(playerId, serverId) {
            const id = String(playerId || "").trim();
            const server = String(serverId || "").trim();
            if (!/^\d{1,30}$/.test(id) || !/^\d{1,12}$/.test(server)) {
                const error = new Error("Enter a valid numeric User ID and Server ID.");
                error.code = "INVALID_PLAYER_DETAILS";
                throw error;
            }
            const url = new URL(endpoint);
            url.searchParams.set("ID", id);
            url.searchParams.set("server", server);
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), timeoutMs);
            try {
                const response = await fetchImpl(url, {
                    method: "GET",
                    headers: { Accept: "text/html,application/xhtml+xml", "User-Agent": "HIRO-STORE-Account-Checker/1.0" },
                    redirect: "error",
                    signal: controller.signal
                });
                if (!response.ok) return { status: "unavailable", nickname: null, accountCountry: null };
                const body = await readLimitedBody(response);
                if (body === null) return { status: "unavailable", nickname: null, accountCountry: null };
                return parseYanjiestoreResponse(body);
            } catch (error) {
                if (error?.name === "AbortError") {
                    const timeout = new Error("The account checker timed out. Please try again.");
                    timeout.code = "CHECKER_TIMEOUT";
                    throw timeout;
                }
                const unavailable = new Error("The account checker is temporarily unavailable.");
                unavailable.code = "CHECKER_UNAVAILABLE";
                throw unavailable;
            } finally {
                clearTimeout(timer);
            }
        }
    });
}

module.exports = { DEFAULT_ENDPOINT, htmlToText, parseYanjiestoreResponse, readLimitedBody, createYanjiestorePlayerChecker };
