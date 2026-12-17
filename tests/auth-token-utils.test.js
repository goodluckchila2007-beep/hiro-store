"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createAuthToken, hashAuthToken, isAuthTokenUsable } = require("../lib/auth-token-utils");

test("auth tokens are cryptographically random and only their SHA-256 hash is stored", () => {
    const first = createAuthToken();
    const second = createAuthToken();
    assert.match(first.rawToken, /^[a-f0-9]{64}$/);
    assert.equal(first.tokenHash, hashAuthToken(first.rawToken));
    assert.notEqual(first.rawToken, first.tokenHash);
    assert.notEqual(first.rawToken, second.rawToken);
});

test("auth token validity rejects missing, used, expired and malformed records", () => {
    const now = Date.parse("2026-12-17T12:00:00.000Z");
    assert.equal(isAuthTokenUsable(null, now), false);
    assert.equal(isAuthTokenUsable({ used: 1, expires_at: "2026-12-18T12:00:00.000Z" }, now), false);
    assert.equal(isAuthTokenUsable({ used: 0, expires_at: "2026-12-17T11:59:59.000Z" }, now), false);
    assert.equal(isAuthTokenUsable({ used: 0, expires_at: "not-a-date" }, now), false);
    assert.equal(isAuthTokenUsable({ used: 0, expires_at: "2026-12-17T12:00:01.000Z" }, now), true);
});
