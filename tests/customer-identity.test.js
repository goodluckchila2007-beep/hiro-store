"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const Database = require("better-sqlite3");
const { ensureCustomerIdentitySchema, fingerprintIdentity, recordIdentityConsent, linkVerifiedIdentity, checkPayoutIdentityName, getIdentityStatus } = require("../lib/customer-identity");

function setup() {
  const db = new Database(":memory:");
  db.exec("CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, email TEXT); INSERT INTO users VALUES (1,'Seller','seller@test'),(2,'Other','other@test');");
  ensureCustomerIdentitySchema(db);
  return db;
}
const secret = "a-strong-test-fingerprint-secret-32-bytes";

test("identity fingerprints are keyed, deterministic and validate BVN/NIN format", () => {
  assert.equal(fingerprintIdentity("BVN", "12345678901", secret), fingerprintIdentity("BVN", "123 456 78901", secret));
  assert.notEqual(fingerprintIdentity("BVN", "12345678901", secret), fingerprintIdentity("NIN", "12345678901", secret));
  assert.throws(() => fingerprintIdentity("BVN", "123", secret), /11 digits/);
  assert.throws(() => fingerprintIdentity("NIN", "12345678901", ""), /must be configured/);
});

test("one verified BVN/NIN can be linked to only one HIRO STORE account", () => {
  const db = setup();
  assert.deepEqual(linkVerifiedIdentity(db, { userId: 1, identityType: "BVN", identityNumber: "12345678901", verifiedLegalName: "Ada Example", secret }), { ok: true });
  const duplicate = linkVerifiedIdentity(db, { userId: 2, identityType: "BVN", identityNumber: "12345678901", verifiedLegalName: "Ada Example", secret });
  assert.equal(duplicate.ok, false);
  assert.match(duplicate.reason, /already linked/);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM customer_identity_verifications").get().count, 1);
  db.close();
});

test("each account may link only one verified identity and payout requires legal-name match", () => {
  const db = setup();
  linkVerifiedIdentity(db, { userId: 1, identityType: "NIN", identityNumber: "10987654321", verifiedLegalName: "Ada Example", secret });
  assert.equal(linkVerifiedIdentity(db, { userId: 1, identityType: "BVN", identityNumber: "12345678901", verifiedLegalName: "Ada Example", secret }).ok, false);
  assert.equal(checkPayoutIdentityName(db, 1, "ADA EXAMPLE").ok, true);
  const mismatch = checkPayoutIdentityName(db, 1, "Someone Else");
  assert.equal(mismatch.ok, false);
  assert.match(mismatch.reason, /does not match/);
  assert.equal(checkPayoutIdentityName(db, 2, "Other").ok, false);
  assert.equal(getIdentityStatus(db, 1).verified, true);
  db.close();
});

test("consent receipts are immutable and store only privacy receipt metadata", () => {
  const db = setup();
  const receipt = recordIdentityConsent(db, { userId: 1, consentVersion: "2026-12-31-v1", ipHash: "hmac-ip-hash", userAgent: "Browser" });
  assert.ok(receipt.id > 0);
  assert.throws(() => db.prepare("UPDATE customer_identity_consents SET scope='other' WHERE id=?").run(receipt.id), /immutable/);
  assert.throws(() => db.prepare("DELETE FROM customer_identity_consents WHERE id=?").run(receipt.id), /immutable/);
  const columns = db.prepare("PRAGMA table_info(customer_identity_consents)").all().map(row => row.name);
  assert.equal(columns.includes("identity_number"), false);
  db.close();
});
