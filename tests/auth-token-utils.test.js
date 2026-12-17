"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createAuthToken, hashAuthToken, isAuthTokenUsable, consumeAuthToken } = require("../lib/auth-token-utils");
const Database = require("better-sqlite3");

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

test("email verification and password reset tokens are consumed once and update the intended user", () => {
    const db = new Database(":memory:");
    db.exec("CREATE TABLE users (id INTEGER PRIMARY KEY, email_verified INTEGER NOT NULL DEFAULT 0, password_hash TEXT); INSERT INTO users (id) VALUES (1);");
    db.exec("CREATE TABLE email_verification_tokens (id INTEGER PRIMARY KEY, user_id INTEGER, token_hash TEXT UNIQUE, expires_at TEXT, used INTEGER DEFAULT 0);");
    db.exec("CREATE TABLE password_reset_tokens (id INTEGER PRIMARY KEY, user_id INTEGER, token_hash TEXT UNIQUE, expires_at TEXT, used INTEGER DEFAULT 0);");
    const now = "2026-12-17T12:00:00.000Z";
    const verify = createAuthToken();
    db.prepare("INSERT INTO email_verification_tokens (user_id, token_hash, expires_at, used) VALUES (1, ?, ?, 0)").run(verify.tokenHash, "2026-12-17T13:00:00.000Z");
    assert.equal(consumeAuthToken(db, "email_verification_tokens", verify.rawToken, row => db.prepare("UPDATE users SET email_verified = 1 WHERE id = ?").run(row.user_id), now), true);
    assert.equal(db.prepare("SELECT email_verified FROM users WHERE id = 1").get().email_verified, 1);
    assert.equal(consumeAuthToken(db, "email_verification_tokens", verify.rawToken, () => {}, now), false);

    const reset = createAuthToken();
    db.prepare("INSERT INTO password_reset_tokens (user_id, token_hash, expires_at, used) VALUES (1, ?, ?, 0)").run(reset.tokenHash, "2026-12-17T13:00:00.000Z");
    assert.equal(consumeAuthToken(db, "password_reset_tokens", reset.rawToken, row => db.prepare("UPDATE users SET password_hash = 'new-hash' WHERE id = ?").run(row.user_id), now), true);
    assert.equal(db.prepare("SELECT password_hash FROM users WHERE id = 1").get().password_hash, "new-hash");
    assert.equal(consumeAuthToken(db, "password_reset_tokens", reset.rawToken, () => {}, now), false);
    assert.throws(() => consumeAuthToken(db, "users", "anything", () => {}, now), /Unsupported auth token table/);
    db.close();
});

test("auth token consumption rolls back token use if the associated account update fails", () => {
    const db = new Database(":memory:");
    db.exec("CREATE TABLE email_verification_tokens (id INTEGER PRIMARY KEY, user_id INTEGER, token_hash TEXT UNIQUE, expires_at TEXT, used INTEGER DEFAULT 0);");
    const token = createAuthToken();
    db.prepare("INSERT INTO email_verification_tokens (user_id, token_hash, expires_at, used) VALUES (1, ?, ?, 0)").run(token.tokenHash, "2026-12-17T13:00:00.000Z");
    assert.throws(() => consumeAuthToken(db, "email_verification_tokens", token.rawToken, () => { throw new Error("simulated update failure"); }, "2026-12-17T12:00:00.000Z"), /simulated update failure/);
    assert.equal(db.prepare("SELECT used FROM email_verification_tokens WHERE token_hash = ?").get(token.tokenHash).used, 0);
    db.close();
});
