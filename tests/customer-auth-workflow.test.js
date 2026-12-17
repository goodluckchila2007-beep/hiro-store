"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const Database = require("better-sqlite3");
const { createAuthToken, consumeAuthToken } = require("../lib/auth-token-utils");

function createAuthDb() {
    const db = new Database(":memory:");
    db.exec(`
        CREATE TABLE users (
            id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
            password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'customer',
            email_verified INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE email_verification_tokens (
            id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
            token_hash TEXT NOT NULL UNIQUE, expires_at TEXT NOT NULL, used INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE password_reset_tokens (
            id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
            token_hash TEXT NOT NULL UNIQUE, expires_at TEXT NOT NULL, used INTEGER NOT NULL DEFAULT 0
        );
    `);
    return db;
}

test("customer registration remains unverified until the email token is consumed", () => {
    const db = createAuthDb();
    const result = db.prepare("INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)").run("Test Customer", "customer@example.test", "bcrypt-hash");
    const userId = Number(result.lastInsertRowid);
    const token = createAuthToken();
    db.prepare("INSERT INTO email_verification_tokens (user_id, token_hash, expires_at) VALUES (?, ?, ?)").run(userId, token.tokenHash, "2026-12-17T13:00:00.000Z");
    assert.equal(db.prepare("SELECT email_verified FROM users WHERE id = ?").get(userId).email_verified, 0);
    assert.equal(consumeAuthToken(db, "email_verification_tokens", token.rawToken, record => db.prepare("UPDATE users SET email_verified = 1 WHERE id = ?").run(record.user_id), "2026-12-17T12:00:00.000Z"), true);
    assert.equal(db.prepare("SELECT email_verified FROM users WHERE id = ?").get(userId).email_verified, 1);
    assert.equal(consumeAuthToken(db, "email_verification_tokens", token.rawToken, () => {}, "2026-12-17T12:00:01.000Z"), false);
    db.close();
});

test("password reset changes the stored password only with a valid, unused token", () => {
    const db = createAuthDb();
    const result = db.prepare("INSERT INTO users (name, email, password_hash, email_verified) VALUES (?, ?, ?, 1)").run("Test Customer", "customer@example.test", "old-hash");
    const userId = Number(result.lastInsertRowid);
    const token = createAuthToken();
    db.prepare("INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES (?, ?, ?)").run(userId, token.tokenHash, "2026-12-17T12:30:00.000Z");
    assert.equal(consumeAuthToken(db, "password_reset_tokens", token.rawToken, record => db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run("new-bcrypt-hash", record.user_id), "2026-12-17T12:10:00.000Z"), true);
    assert.equal(db.prepare("SELECT password_hash FROM users WHERE id = ?").get(userId).password_hash, "new-bcrypt-hash");
    assert.equal(consumeAuthToken(db, "password_reset_tokens", token.rawToken, () => {}, "2026-12-17T12:11:00.000Z"), false);
    db.close();
});

test("expired verification and reset links cannot change customer state", () => {
    const db = createAuthDb();
    const result = db.prepare("INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)").run("Test Customer", "customer@example.test", "old-hash");
    const userId = Number(result.lastInsertRowid);
    const verify = createAuthToken(), reset = createAuthToken();
    db.prepare("INSERT INTO email_verification_tokens (user_id, token_hash, expires_at) VALUES (?, ?, ?)").run(userId, verify.tokenHash, "2026-12-17T11:00:00.000Z");
    db.prepare("INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES (?, ?, ?)").run(userId, reset.tokenHash, "2026-12-17T11:00:00.000Z");
    const now = "2026-12-17T12:00:00.000Z";
    assert.equal(consumeAuthToken(db, "email_verification_tokens", verify.rawToken, () => db.prepare("UPDATE users SET email_verified = 1 WHERE id = ?").run(userId), now), false);
    assert.equal(consumeAuthToken(db, "password_reset_tokens", reset.rawToken, () => db.prepare("UPDATE users SET password_hash = 'new' WHERE id = ?").run(userId), now), false);
    assert.deepEqual(db.prepare("SELECT email_verified, password_hash FROM users WHERE id = ?").get(userId), { email_verified: 0, password_hash: "old-hash" });
    db.close();
});
