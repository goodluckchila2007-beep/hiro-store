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
  `);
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

module.exports = { resolveSessionKey, sessionFingerprint, encryptSessionId, decryptSessionId, ensureCustomerSecuritySchema, recordLoginSession, touchLoginSession, listLoginSessions, getSessionForRevocation, markLoginSessionRevoked };
