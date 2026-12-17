"use strict";

const crypto = require("crypto");

function createAuthToken() {
    const rawToken = crypto.randomBytes(32).toString("hex");
    return {
        rawToken,
        tokenHash: crypto.createHash("sha256").update(rawToken).digest("hex")
    };
}

function hashAuthToken(rawToken) {
    return crypto.createHash("sha256").update(String(rawToken || "")).digest("hex");
}

function isAuthTokenUsable(record, now = Date.now()) {
    if (!record || Number(record.used) === 1 || record.used === true) return false;
    const expiry = new Date(record.expires_at).getTime();
    return Number.isFinite(expiry) && expiry > Number(now);
}

module.exports = { createAuthToken, hashAuthToken, isAuthTokenUsable };
