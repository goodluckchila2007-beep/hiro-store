"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const Database = require("better-sqlite3");
const { ensureCustomerSecuritySchema, recordLoginSession, listLoginSessions, getSessionForRevocation, markLoginSessionRevoked, decryptSessionId, createTwoFactorChallenge, verifyTwoFactorChallenge } = require("../lib/customer-security");

const secret = "a-long-session-secret-for-customer-security-tests";

function setup() {
  const db = new Database(":memory:");
  db.exec("CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT); INSERT INTO users VALUES (1,'Customer');");
  ensureCustomerSecuritySchema(db);
  return db;
}

test("login sessions store encrypted session IDs and show only safe device metadata", () => {
  const db = setup();
  recordLoginSession(db, { userId: 1, sessionId: "session-token-123", userAgent: "Chrome on Windows", ip: "127.0.0.1", now: "2026-12-31T00:00:00.000Z", secret });
  const rows = listLoginSessions(db, 1, "session-token-123", secret);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].is_current, 1);
  assert.equal(rows[0].user_agent, "Chrome on Windows");
  const stored = db.prepare("SELECT encrypted_session_id FROM customer_login_sessions").get();
  assert.notEqual(stored.encrypted_session_id, "session-token-123");
  assert.equal(decryptSessionId(stored.encrypted_session_id, secret), "session-token-123");
  db.close();
});

test("customers can revoke another session but cannot revoke the current session through this action", () => {
  const db = setup();
  recordLoginSession(db, { userId: 1, sessionId: "current-session", userAgent: "Chrome", ip: "127.0.0.1", secret });
  recordLoginSession(db, { userId: 1, sessionId: "other-session", userAgent: "Firefox", ip: "10.0.0.2", secret });
  const rows = listLoginSessions(db, 1, "current-session", secret);
  const other = rows.find(row => row.is_current === 0);
  const target = getSessionForRevocation(db, 1, other.id, "current-session", secret);
  assert.equal(target.ok, true);
  assert.equal(target.sessionId, "other-session");
  const current = getSessionForRevocation(db, 1, rows.find(row => row.is_current === 1).id, "current-session", secret);
  assert.equal(current.ok, false);
  markLoginSessionRevoked(db, target.rowId);
  assert.equal(listLoginSessions(db, 1, "current-session", secret).length, 1);
  db.close();
});

test("two-factor challenges are hashed, expire, limit attempts and are single-use", () => {
  const db = setup();
  const token = "a".repeat(64);
  createTwoFactorChallenge(db, { userId: 1, purpose: "login", challengeToken: token, code: "123456", now: "2026-12-31T00:00:00.000Z", expiresAt: "2026-12-31T00:10:00.000Z", secret });
  const stored = db.prepare("SELECT challenge_token_hash,code_hash FROM customer_2fa_challenges").get();
  assert.notEqual(stored.code_hash, "123456");
  assert.notEqual(stored.challenge_token_hash, token);
  assert.equal(verifyTwoFactorChallenge(db, { userId: 1, purpose: "login", challengeToken: token, code: "000000", now: "2026-12-31T00:01:00.000Z", secret }).ok, false);
  const verified = verifyTwoFactorChallenge(db, { userId: 1, purpose: "login", challengeToken: token, code: "123456", now: "2026-12-31T00:02:00.000Z", secret });
  assert.equal(verified.ok, true);
  assert.equal(verifyTwoFactorChallenge(db, { userId: 1, purpose: "login", challengeToken: token, code: "123456", now: "2026-12-31T00:03:00.000Z", secret }).ok, false);
  db.close();
});

test("two-factor challenges expire and lock after five attempts", () => {
  const db = setup();
  const expired = "b".repeat(64);
  createTwoFactorChallenge(db, { userId: 1, purpose: "enable", challengeToken: expired, code: "654321", now: "2026-12-31T00:00:00.000Z", expiresAt: "2026-12-31T00:01:00.000Z", secret });
  assert.match(verifyTwoFactorChallenge(db, { userId: 1, purpose: "enable", challengeToken: expired, code: "654321", now: "2026-12-31T00:02:00.000Z", secret }).reason, /expired/);
  const locked = "c".repeat(64);
  createTwoFactorChallenge(db, { userId: 1, purpose: "enable", challengeToken: locked, code: "654321", now: "2026-12-31T00:00:00.000Z", expiresAt: "2026-12-31T00:10:00.000Z", secret });
  for (let i = 0; i < 5; i++) verifyTwoFactorChallenge(db, { userId: 1, purpose: "enable", challengeToken: locked, code: "000000", now: "2026-12-31T00:01:00.000Z", secret });
  assert.match(verifyTwoFactorChallenge(db, { userId: 1, purpose: "enable", challengeToken: locked, code: "654321", now: "2026-12-31T00:02:00.000Z", secret }).reason, /Too many/);
  db.close();
});

test("two-factor code issuance is rate-limited per user and purpose", () => {
  const db = setup();
  for (let i = 0; i < 3; i++) {
    createTwoFactorChallenge(db, { userId: 1, purpose: "enable", challengeToken: String(i + 1).repeat(64), code: "123456", now: `2026-12-31T00:0${i}:00.000Z`, expiresAt: "2026-12-31T00:20:00.000Z", secret });
  }
  assert.throws(() => createTwoFactorChallenge(db, { userId: 1, purpose: "enable", challengeToken: "4".repeat(64), code: "123456", now: "2026-12-31T00:04:00.000Z", expiresAt: "2026-12-31T00:20:00.000Z", secret }), /Too many security codes/);
  db.close();
});
