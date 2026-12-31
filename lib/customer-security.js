"use strict";

const crypto = require("node:crypto");

function resolveSessionKey(secret = process.env.SESSION_SECRET) {
  if (!secret || String(secret).length < 32) throw new Error("SESSION_SECRET must contain at least 32 characters for secure session tracking.");
  return crypto.createHash("sha256").update(String(secret) + ":hiro-customer-session-v1").digest();
}

function sessionFingerprint(sessionId, secret = process.env.SESSION_SECRET) {
  return crypto.createHmac("sha256", resolveSessionKey(secret)).update(String(sessionId)).digest("hex");
}

function encryptSessionId(sessionId, secret = process.env.SESSION_SECRET) {
  const key = resolveSessionKey(secret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(String(sessionId), "utf8"), cipher.final()]);
  return "sid:v1:" + Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64");
}

function decryptSessionId(value, secret = process.env.SESSION_SECRET) {
  try {
    if (!String(value || "").startsWith("sid:v1:")) return null;
    const key = resolveSessionKey(secret);
    const data = Buffer.from(String(value).slice(7), "base64");
    if (data.length < 29) return null;
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
    decipher.setAuthTag(data.subarray(12, 28));
    return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString("utf8");
  } catch { return null; }
}

function ensureCustomerSecuritySchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS customer_login_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      session_fingerprint TEXT NOT NULL UNIQUE,
      encrypted_session_id TEXT NOT NULL,
      user_agent TEXT NOT NULL,
      ip_hash TEXT NOT NULL,
      created_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      revoked_at TEXT,
      FOREIGN KEY(user_id) REFERENCES users(id)
    );
    CREATE INDEX IF NOT EXISTS idx_customer_sessions_user ON customer_login_sessions(user_id, revoked_at, last_seen_at DESC);
    CREATE TABLE IF NOT EXISTS customer_login_alerts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      session_fingerprint TEXT NOT NULL,
      recipient_masked TEXT NOT NULL,
      delivery_status TEXT NOT NULL DEFAULT 'queued',
      created_at TEXT NOT NULL,
      FOREIGN KEY(user_id) REFERENCES users(id)
    );
    CREATE TABLE IF NOT EXISTS customer_2fa_challenges (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      purpose TEXT NOT NULL CHECK(purpose IN ('login','enable')),
      challenge_token_hash TEXT NOT NULL UNIQUE,
      code_hash TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY(user_id) REFERENCES users(id)
    );
  `);
  try { db.exec("ALTER TABLE users ADD COLUMN customer_2fa_enabled INTEGER NOT NULL DEFAULT 0"); }
  catch (error) { if (!/duplicate column/i.test(String(error.message))) throw error; }
}

function recordLoginSession(db, { userId, sessionId, userAgent, ip, now = new Date().toISOString(), secret }) {
  const fingerprint = sessionFingerprint(sessionId, secret);
  const ipHash = crypto.createHmac("sha256", resolveSessionKey(secret)).update(String(ip || "")).digest("hex");
  db.prepare(`INSERT INTO customer_login_sessions
    (user_id,session_fingerprint,encrypted_session_id,user_agent,ip_hash,created_at,last_seen_at,revoked_at)
    VALUES (?,?,?,?,?,?,?,NULL)
    ON CONFLICT(session_fingerprint) DO UPDATE SET user_id=excluded.user_id,user_agent=excluded.user_agent,ip_hash=excluded.ip_hash,last_seen_at=excluded.last_seen_at,revoked_at=NULL`)
    .run(Number(userId), fingerprint, encryptSessionId(sessionId, secret), String(userAgent || "Unknown browser").slice(0, 500), ipHash, now, now);
  return fingerprint;
}

function touchLoginSession(db, sessionId, now = new Date().toISOString(), secret) {
  if (!sessionId) return;
  const fingerprint = sessionFingerprint(sessionId, secret);
  db.prepare("UPDATE customer_login_sessions SET last_seen_at=? WHERE session_fingerprint=? AND revoked_at IS NULL").run(now, fingerprint);
}

function listLoginSessions(db, userId, currentSessionId, secret) {
  const current = currentSessionId ? sessionFingerprint(currentSessionId, secret) : "";
  return db.prepare(`SELECT id,user_agent,created_at,last_seen_at,
    CASE WHEN session_fingerprint=? THEN 1 ELSE 0 END AS is_current
    FROM customer_login_sessions WHERE user_id=? AND revoked_at IS NULL
    ORDER BY last_seen_at DESC LIMIT 30`).all(current, Number(userId));
}

function getSessionForRevocation(db, userId, sessionRowId, currentSessionId, secret) {
  const row = db.prepare("SELECT id,session_fingerprint,encrypted_session_id FROM customer_login_sessions WHERE id=? AND user_id=? AND revoked_at IS NULL").get(Number(sessionRowId), Number(userId));
  if (!row) return { ok: false, reason: "Active session not found." };
  if (row.session_fingerprint === sessionFingerprint(currentSessionId, secret)) return { ok: false, reason: "Use Sign out to end your current session." };
  const sessionId = decryptSessionId(row.encrypted_session_id, secret);
  if (!sessionId) return { ok: false, reason: "This session cannot be safely revoked. Contact support." };
  return { ok: true, rowId: row.id, sessionId };
}

function markLoginSessionRevoked(db, rowId, now = new Date().toISOString()) {
  db.prepare("UPDATE customer_login_sessions SET revoked_at=? WHERE id=? AND revoked_at IS NULL").run(now, Number(rowId));
}


function createTwoFactorChallenge(db, { userId, purpose, challengeToken, code, now = new Date().toISOString(), expiresAt, secret }) {
  if (!["login", "enable"].includes(purpose)) throw new Error("Invalid two-factor challenge purpose.");
  if (!/^[a-f0-9]{64}$/i.test(String(challengeToken || ""))) throw new Error("Invalid two-factor challenge token.");
  if (!/^\d{6}$/.test(String(code || ""))) throw new Error("Two-factor code must contain six digits.");
  const key = resolveSessionKey(secret);
  const cutoff = new Date(Date.parse(now) - 15 * 60 * 1000).toISOString();
  const recent = db.prepare("SELECT COUNT(*) AS count FROM customer_2fa_challenges WHERE user_id=? AND purpose=? AND created_at>=? AND used_at IS NULL").get(Number(userId), purpose, cutoff);
  if (Number(recent.count) >= 3) throw new Error("Too many security codes requested. Wait 15 minutes before requesting another.");
  const tokenHash = crypto.createHmac("sha256", key).update(challengeToken).digest("hex");
  const codeHash = crypto.createHmac("sha256", key).update(Number(userId) + ":" + purpose + ":" + code).digest("hex");
  db.prepare("INSERT INTO customer_2fa_challenges (user_id,purpose,challenge_token_hash,code_hash,attempts,expires_at,created_at) VALUES (?,?,?,?,0,?,?)")
    .run(Number(userId), purpose, tokenHash, codeHash, expiresAt, now);
}

function verifyTwoFactorChallenge(db, { userId, purpose, challengeToken, code, now = new Date().toISOString(), secret }) {
  const key = resolveSessionKey(secret);
  const tokenHash = crypto.createHmac("sha256", key).update(String(challengeToken || "")).digest("hex");
  const row = Number(userId) > 0
    ? db.prepare("SELECT * FROM customer_2fa_challenges WHERE challenge_token_hash=? AND user_id=? AND purpose=? AND used_at IS NULL").get(tokenHash, Number(userId), purpose)
    : db.prepare("SELECT * FROM customer_2fa_challenges WHERE challenge_token_hash=? AND purpose=? AND used_at IS NULL").get(tokenHash, purpose);
  if (!row) return { ok: false, reason: "Two-factor challenge not found or already used." };
  if (row.expires_at <= now) return { ok: false, reason: "Two-factor code expired. Request a new code." };
  if (Number(row.attempts) >= 5) return { ok: false, reason: "Too many incorrect codes. Request a new code." };
  db.prepare("UPDATE customer_2fa_challenges SET attempts=attempts+1 WHERE id=?").run(row.id);
  const expected = crypto.createHmac("sha256", key).update(Number(userId) + ":" + purpose + ":" + String(code || "")).digest("hex");
  const actualBuffer = Buffer.from(expected, "hex"), expectedBuffer = Buffer.from(row.code_hash, "hex");
  if (actualBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(actualBuffer, expectedBuffer)) return { ok: false, reason: "Incorrect two-factor code." };
  db.prepare("UPDATE customer_2fa_challenges SET used_at=? WHERE id=? AND used_at IS NULL").run(now, row.id);
  return { ok: true, userId: Number(row.user_id) };
}

module.exports = { resolveSessionKey, sessionFingerprint, encryptSessionId, decryptSessionId, ensureCustomerSecuritySchema, recordLoginSession, touchLoginSession, listLoginSessions, getSessionForRevocation, markLoginSessionRevoked, createTwoFactorChallenge, verifyTwoFactorChallenge };
