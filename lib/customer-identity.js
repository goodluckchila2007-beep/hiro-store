"use strict";

const crypto = require("node:crypto");
const { normalizeAccountName } = require("./game-account-payout-accounting");

const CONSENT_SCOPE = "monnify_reserved_account_kyc";
const CONSENT_VERSION = "2026-12-31-v1";

function ensureCustomerIdentitySchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS customer_identity_consents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      consent_version TEXT NOT NULL,
      scope TEXT NOT NULL CHECK(scope = 'monnify_reserved_account_kyc'),
      consented_at TEXT NOT NULL,
      ip_hash TEXT NOT NULL,
      user_agent TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY(user_id) REFERENCES users(id)
    );
    CREATE INDEX IF NOT EXISTS idx_identity_consents_user ON customer_identity_consents(user_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS customer_identity_verifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL UNIQUE,
      identity_type TEXT NOT NULL CHECK(identity_type IN ('BVN','NIN')),
      identity_fingerprint TEXT NOT NULL UNIQUE,
      verified_legal_name TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('verified','review','rejected')),
      provider_reference TEXT,
      created_at TEXT NOT NULL,
      verified_at TEXT NOT NULL,
      FOREIGN KEY(user_id) REFERENCES users(id)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_customer_identity_fingerprint ON customer_identity_verifications(identity_fingerprint);
    CREATE TRIGGER IF NOT EXISTS identity_consent_no_update
      BEFORE UPDATE ON customer_identity_consents BEGIN SELECT RAISE(ABORT, 'Identity consent receipts are immutable'); END;
    CREATE TRIGGER IF NOT EXISTS identity_consent_no_delete
      BEFORE DELETE ON customer_identity_consents BEGIN SELECT RAISE(ABORT, 'Identity consent receipts are immutable'); END;
  `);
}

function fingerprintIdentity(identityType, identityNumber, secret = process.env.IDENTITY_FINGERPRINT_SECRET) {
  const type = String(identityType || "").trim().toUpperCase();
  const number = String(identityNumber || "").replace(/\D/g, "");
  if (!["BVN", "NIN"].includes(type)) throw new Error("Choose BVN or NIN.");
  if (!/^\d{11}$/.test(number)) throw new Error("BVN/NIN must contain exactly 11 digits.");
  if (!secret || String(secret).length < 32) throw new Error("IDENTITY_FINGERPRINT_SECRET must be configured with at least 32 characters.");
  return crypto.createHmac("sha256", String(secret)).update(type + ":" + number).digest("hex");
}

function recordIdentityConsent(db, { userId, consentVersion = CONSENT_VERSION, scope = CONSENT_SCOPE, consentedAt = new Date().toISOString(), ipHash, userAgent }) {
  if (scope !== CONSENT_SCOPE) throw new Error("Invalid identity consent scope.");
  if (!String(consentVersion || "").trim()) throw new Error("Consent version is required.");
  if (!String(ipHash || "").trim()) throw new Error("A privacy-preserving IP hash is required.");
  if (!String(userAgent || "").trim()) throw new Error("A user-agent receipt is required.");
  const result = db.prepare(`INSERT INTO customer_identity_consents
    (user_id, consent_version, scope, consented_at, ip_hash, user_agent, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).run(Number(userId), String(consentVersion), scope, consentedAt, String(ipHash), String(userAgent).slice(0, 500), new Date().toISOString());
  return { id: Number(result.lastInsertRowid), consentVersion, scope, consentedAt };
}

function linkVerifiedIdentity(db, { userId, identityType, identityNumber, verifiedLegalName, providerReference = null, verifiedAt = new Date().toISOString(), secret }) {
  const legalName = String(verifiedLegalName || "").trim().replace(/\s+/g, " ");
  if (legalName.length < 3) throw new Error("The verified legal name is missing.");
  const fingerprint = fingerprintIdentity(identityType, identityNumber, secret);
  try {
    db.prepare(`INSERT INTO customer_identity_verifications
      (user_id, identity_type, identity_fingerprint, verified_legal_name, status, provider_reference, created_at, verified_at)
      VALUES (?, ?, ?, ?, 'verified', ?, ?, ?)`).run(Number(userId), String(identityType).toUpperCase(), fingerprint, legalName, providerReference, verifiedAt, verifiedAt);
    return { ok: true };
  } catch (error) {
    if (/UNIQUE constraint failed/.test(String(error.message))) {
      const existing = db.prepare("SELECT user_id FROM customer_identity_verifications WHERE identity_fingerprint = ? OR user_id = ?").get(fingerprint, Number(userId));
      if (existing && Number(existing.user_id) !== Number(userId)) return { ok: false, reason: "This BVN/NIN is already linked to another HIRO STORE account." };
      if (existing && Number(existing.user_id) === Number(userId)) return { ok: false, reason: "This HIRO STORE account already has a verified BVN/NIN. Contact support if it needs correction." };
    }
    throw error;
  }
}

function checkPayoutIdentityName(db, sellerUserId, bankAccountName) {
  const identity = db.prepare("SELECT verified_legal_name, status FROM customer_identity_verifications WHERE user_id = ?").get(Number(sellerUserId));
  if (!identity || identity.status !== "verified") {
    return { ok: false, reason: "Seller BVN/NIN verification is required before payout." };
  }
  if (!normalizeAccountName(identity.verified_legal_name) || normalizeAccountName(identity.verified_legal_name) !== normalizeAccountName(bankAccountName)) {
    return { ok: false, reason: "Payout blocked: the bank account name does not match the seller's verified BVN/NIN name. Update the payout account or contact support." };
  }
  return { ok: true };
}

function getIdentityStatus(db, userId) {
  const row = db.prepare("SELECT identity_type, verified_legal_name, status, verified_at FROM customer_identity_verifications WHERE user_id = ?").get(Number(userId));
  return row ? { verified: row.status === "verified", identityType: row.identity_type, legalName: row.verified_legal_name, verifiedAt: row.verified_at } : { verified: false, identityType: null, legalName: null, verifiedAt: null };
}

module.exports = { CONSENT_SCOPE, CONSENT_VERSION, ensureCustomerIdentitySchema, fingerprintIdentity, recordIdentityConsent, linkVerifiedIdentity, checkPayoutIdentityName, getIdentityStatus };
