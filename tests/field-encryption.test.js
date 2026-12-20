"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const Database = require("better-sqlite3");
const { encryptField, decryptField, resolveKey, migrateSellerBankDetails } = require("../lib/field-encryption");

const key = Buffer.alloc(32, 7).toString("base64");

test("seller bank fields encrypt and decrypt with authenticated AES-256-GCM", () => {
    const encrypted = encryptField("0123456789", resolveKey(key));
    assert.match(encrypted, /^enc:v1:/);
    assert.notEqual(encrypted, "0123456789");
    assert.equal(decryptField(encrypted, resolveKey(key)), "0123456789");
    assert.equal(decryptField(encrypted, resolveKey(Buffer.alloc(32, 8).toString("base64"))), null);
});

test("encryption is randomized and blank values remain null", () => {
    const a = encryptField("account", resolveKey(key));
    const b = encryptField("account", resolveKey(key));
    assert.notEqual(a, b);
    assert.equal(encryptField("", resolveKey(key)), null);
});

test("invalid or missing encryption keys fail closed", () => {
    assert.throws(() => resolveKey("short"));
    assert.throws(() => encryptField("secret", null), /not configured/);
    assert.equal(decryptField("legacy-plaintext", resolveKey(key)), null);
});


test("legacy plaintext seller bank records migrate in place when a stable key is configured", () => {
    const db = new Database(":memory:");
    db.exec(`
      CREATE TABLE game_account_listings (id INTEGER PRIMARY KEY, seller_bank_name TEXT, seller_bank_account_name TEXT, seller_bank_account_number TEXT);
      CREATE TABLE game_account_transactions (id INTEGER PRIMARY KEY, seller_bank_name TEXT, seller_bank_account_name TEXT, seller_bank_account_number TEXT);
      INSERT INTO game_account_listings VALUES (1,'Example Bank','Seller Name','0123456789');
      INSERT INTO game_account_transactions VALUES (1,'Example Bank','Seller Name','0123456789');
    `);
    const result = migrateSellerBankDetails(db, resolveKey(key));
    assert.equal(result.migrated, 2);
    const listing = db.prepare("SELECT * FROM game_account_listings").get();
    assert.match(listing.seller_bank_account_number, /^enc:v1:/);
    assert.equal(decryptField(listing.seller_bank_account_number, resolveKey(key)), "0123456789");
    db.close();
});
