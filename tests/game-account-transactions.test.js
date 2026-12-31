"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const Database = require("better-sqlite3");
const { ensureGameAccountSchema } = require("../lib/game-account-store");
const { ensureGameAccountTransactionSchema, calculateSellerSplit, createGameAccountTransaction } = require("../lib/game-account-transactions");
const { encryptField, decryptField } = require("../lib/field-encryption");
process.env.SELLER_BANK_ENCRYPTION_KEY = Buffer.alloc(32, 11).toString("base64");

function setup() {
    const db = new Database(":memory:");
    db.exec("CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT); INSERT INTO users VALUES (1, 'Seller', 'seller@example.test'), (2, 'Buyer', 'buyer@example.test');");
    ensureGameAccountSchema(db);
    ensureGameAccountTransactionSchema(db);
    db.prepare(`INSERT INTO game_account_listings
      (public_ref, seller_user_id, game, title, description, asking_price_ngn, seller_phone, ownership_evidence,
       seller_declaration, seller_bank_name, seller_bank_account_name, seller_bank_account_number, status, created_at, updated_at)
      VALUES ('HIRO-ACC-000001', 1, 'Game X', 'Rare account', 'Details', 100000, '+2348000000000',
       'Ownership evidence', 1, ?, ?, ?, 'approved', ?, ?)`).run(encryptField("Example Bank"), encryptField("Seller"), encryptField("0123456789"), "2026-12-17T12:00:00.000Z", "2026-12-17T12:00:00.000Z");
    return db;
}

test("10% fee is deducted from sale price, not added to buyer amount", () => {
    assert.deepEqual(calculateSellerSplit(100000), { salePriceNgn: 100000, platformFeeNgn: 10000, sellerPayoutNgn: 90000 });
    assert.deepEqual(calculateSellerSplit(1999), { salePriceNgn: 1999, platformFeeNgn: 200, sellerPayoutNgn: 1799 });
    assert.throws(() => calculateSellerSplit(0));
});

test("purchase snapshots company and seller bank details and blocks duplicate active transactions", () => {
    const db = setup();
    const args = {
        listingId: 1, buyerId: 2,
        companyBank: { bankName: "HIRO Bank", accountName: "HIRO STORE LTD", accountNumber: "1234567890" },
        now: "2026-12-17T12:30:00.000Z"
    };
    const created = createGameAccountTransaction(db, args);
    assert.equal(created.ok, true);
    assert.equal(created.salePriceNgn, 100000);
    assert.equal(created.platformFeeNgn, 10000);
    assert.equal(created.sellerPayoutNgn, 90000);
    const row = db.prepare("SELECT * FROM game_account_transactions WHERE id = ?").get(created.id);
    assert.equal(row.company_display_name, "HIRO OFFICIAL STORE");
    assert.equal(row.company_account_name, "HIRO STORE LTD");
    assert.match(row.seller_bank_account_number, /^enc:v1:/);
    assert.equal(decryptField(row.seller_bank_account_number), "0123456789");
    assert.equal(row.status, "awaiting_transfer");
    assert.equal(db.prepare("SELECT status FROM game_account_listings WHERE id = 1").get().status, "reserved");
    const duplicate = createGameAccountTransaction(db, args);
    assert.equal(duplicate.ok, false);
    assert.equal(duplicate.status, 409);
    db.close();
});

test("purchase cannot start until official company bank details are configured", () => {
    const db = setup();
    const result = createGameAccountTransaction(db, { listingId: 1, buyerId: 2, companyBank: {} });
    assert.equal(result.ok, false);
    assert.equal(result.status, 503);
    db.close();
});

test("transaction schema includes additive fields for manual bank-credit verification", () => {
    const db = setup();
    const columns = db.prepare("PRAGMA table_info(game_account_transactions)").all().map(row => row.name);
    assert.ok(columns.includes("bank_credit_reference"));
    assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'game_account_escrow_rooms'").get());
    assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'game_account_transaction_proofs'").get());
    assert.ok(columns.includes("payment_verification_note"));
    for (const name of ["payout_hold_active","payout_hold_reason","seller_bank_verified_by","seller_bank_verified_at","seller_bank_verified_last4","seller_bank_verification_note","payout_approved_by","payout_approved_at","payout_approval_note","payout_receipt_ref","payout_receipt_storage_key","payout_receipt_sha256","payout_receipt_mime_type","payout_receipt_uploaded_at","admin_handover_approved_by","admin_handover_approved_at","dispute_reason_code","chat_strikes","handover_deadline_at","platform_fee_recorded_at","seller_marked_done","buyer_marked_done","handover_proof_ids_json","buyer_proof_ids_json","company_display_name","final_approval_note"]) {
        assert.ok(columns.includes(name), "missing payout control column " + name);
    }
    // Re-running the schema initializer is safe for an existing database.
    ensureGameAccountTransactionSchema(db);
    db.close();
});

test("legacy listings gain private bank and accepted-fee snapshot columns additively", () => {
    const db = setup();
    const columns = db.prepare("PRAGMA table_info(game_account_listings)").all().map(row => row.name);
    for (const name of ["seller_bank_name", "seller_bank_account_name", "seller_bank_account_number", "seller_fee_bps", "seller_fee_accepted", "seller_fee_accepted_at"]) {
        assert.ok(columns.includes(name), "missing " + name);
    }
    db.close();
});
