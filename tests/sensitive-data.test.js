"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const Database = require("better-sqlite3");
const { encryptSensitiveField, decryptSensitiveField, migrateLegacySellerBankDetails } = require("../lib/sensitive-data");

const secret = "test-session-secret-with-enough-entropy";

test("seller payout fields are encrypted with authenticated encryption", () => {
  const encrypted = encryptSensitiveField("0123456789", secret);
  assert.match(encrypted, /^enc:v1:/);
  assert.equal(encrypted.includes("0123456789"), false);
  assert.equal(decryptSensitiveField(encrypted, secret), "0123456789");
  assert.throws(() => decryptSensitiveField(encrypted, "different-secret-material-that-is-long"));
});

test("legacy seller payout values are migrated in listings and transactions", () => {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE game_account_listings (id INTEGER PRIMARY KEY, seller_bank_name TEXT, seller_bank_account_name TEXT, seller_bank_account_number TEXT);
    CREATE TABLE game_account_transactions (id INTEGER PRIMARY KEY, seller_bank_name TEXT, seller_bank_account_name TEXT, seller_bank_account_number TEXT);
    INSERT INTO game_account_listings VALUES (1, 'Example Bank', 'Seller Name', '0123456789');
    INSERT INTO game_account_transactions VALUES (1, 'Example Bank', 'Seller Name', '0123456789');
  `);
  assert.equal(migrateLegacySellerBankDetails(db, secret), 6);
  const listing = db.prepare("SELECT * FROM game_account_listings WHERE id = 1").get();
  const transaction = db.prepare("SELECT * FROM game_account_transactions WHERE id = 1").get();
  assert.match(listing.seller_bank_account_number, /^enc:v1:/);
  assert.equal(decryptSensitiveField(listing.seller_bank_account_number, secret), "0123456789");
  assert.equal(decryptSensitiveField(transaction.seller_bank_name, secret), "Example Bank");
  assert.equal(migrateLegacySellerBankDetails(db, secret), 0);
  db.close();
});
