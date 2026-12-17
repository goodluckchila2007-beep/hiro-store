"use strict";

const crypto = require("crypto");

const TOKEN_TABLES = Object.freeze({
    email_verification_tokens: true,
    password_reset_tokens: true
});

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

function consumeAuthToken(db, tableName, rawToken, apply, now = new Date().toISOString()) {
    if (!TOKEN_TABLES[tableName]) throw new Error("Unsupported auth token table.");
    const tokenHash = hashAuthToken(rawToken);
    const record = db.prepare("SELECT id, user_id, expires_at, used FROM " + tableName + " WHERE token_hash = ?").get(tokenHash);
    if (!isAuthTokenUsable(record, new Date(now).getTime())) return false;
    const consume = db.transaction(() => {
        const result = db.prepare("UPDATE " + tableName + " SET used = 1 WHERE id = ? AND used = 0 AND expires_at > ?").run(record.id, now);
        if (result.changes !== 1) return false;
        if (typeof apply === "function") apply(record);
        return true;
    });
    return consume();
}

module.exports = { createAuthToken, hashAuthToken, isAuthTokenUsable, consumeAuthToken };
