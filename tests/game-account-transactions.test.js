"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const Database = require("better-sqlite3");
const { ensureGameAccountSchema } = require("../lib/game-account-store");
const { ensureGameAccountTransactionSchema, expireUnpaidGameAccountTransactions, calculateSellerSplit, createGameAccountTransaction } = require("../lib/game-account-transactions");
const { canOpenDispute, resolveDisputeOutcome } = require("../lib/game-account-transaction-routes");
const { canOpenDispute, resolveDisputeOutcome } = require("../lib/game-account-transaction-routes");

function setup() {
    const db = new Database(":memory:");
    db.exec("CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT); INSERT INTO users VALUES (1, 'Seller', 'seller@example.test'), (2, 'Buyer', 'buyer@example.test');");
    ensureGameAccountSchema(db);
    ensureGameAccountTransactionSchema(db);
    db.prepare(`INSERT INTO game_account_listings
      (public_ref, seller_user_id, game, title, description, asking_price_ngn, seller_phone, ownership_evidence,
       seller_declaration, seller_bank_name, seller_bank_account_name, seller_bank_account_number, status, created_at, updated_at)
      VALUES ('HIRO-ACC-000001', 1, 'Game X', 'Rare account', 'Details', 100000, '+2348000000000',
       'Ownership evidence', 1, 'Example Bank', 'Seller', '0123456789', 'approved', ?, ?)`).run("2026-12-17T12:00:00.000Z", "2026-12-17T12:00:00.000Z");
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
    assert.equal(row.company_account_name, "HIRO STORE LTD");
    assert.equal(row.seller_bank_account_number, "0123456789");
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

test("unpaid account reservations expire after the configured period and release the listing", () => {
    const db = setup();
    const created = createGameAccountTransaction(db, {
        listingId: 1, buyerId: 2,
        companyBank: { bankName: "HIRO Bank", accountName: "HIRO STORE LTD", accountNumber: "1234567890" },
        now: "2026-12-17T12:00:00.000Z"
    });
    assert.equal(expireUnpaidGameAccountTransactions(db, { now: "2026-12-18T13:00:00.000Z", expiryHours: 24 }), 1);
    assert.equal(db.prepare("SELECT status FROM game_account_transactions WHERE id = ?").get(created.id).status, "cancelled");
    assert.equal(db.prepare("SELECT status FROM game_account_listings WHERE id = 1").get().status, "approved");
    assert.equal(db.prepare("SELECT action FROM game_account_transaction_events WHERE transaction_id = ? ORDER BY id DESC LIMIT 1").get(created.id).action, "unpaid_transaction_expired");
    db.close();
});

test("transfer evidence prevents unpaid auto-expiry while admin verification is pending", () => {
    const db = setup();
    const created = createGameAccountTransaction(db, {
        listingId: 1, buyerId: 2,
        companyBank: { bankName: "HIRO Bank", accountName: "HIRO STORE LTD", accountNumber: "1234567890" },
        now: "2026-12-17T12:00:00.000Z"
    });
    db.prepare("UPDATE game_account_transactions SET transfer_reference = ?, status = ? WHERE id = ?").run("BANK-REF-1234", "awaiting_admin_payment_verification", created.id);
    assert.equal(expireUnpaidGameAccountTransactions(db, { now: "2026-12-20T12:00:00.000Z", expiryHours: 24 }), 0);
    assert.equal(db.prepare("SELECT status FROM game_account_transactions WHERE id = ?").get(created.id).status, "awaiting_admin_payment_verification");
    db.close();
});

test("disputes and dispute resumption require independently verified incoming bank credit", () => {
    assert.equal(canOpenDispute({ status: "awaiting_transfer" }), false);
    const verified = { status: "funds_confirmed", payment_verified_at: "2026-12-17T12:00:00.000Z", bank_credit_reference: "BANK-REF-1234" };
    assert.equal(canOpenDispute(verified), true);
    assert.throws(() => resolveDisputeOutcome({ status: "disputed" }, "resume"), /independently verified/);
    assert.deepEqual(resolveDisputeOutcome({ status: "disputed", ...verified }, "resume"), { status: "funds_confirmed", refundStatus: "not_required", releaseListing: false });
    assert.deepEqual(resolveDisputeOutcome({ status: "disputed", ...verified }, "cancel"), { status: "refund_pending", refundStatus: "pending", releaseListing: false });
});

test("transaction schema includes additive fields for manual bank-credit verification", () => {
    const db = setup();
    const columns = db.prepare("PRAGMA table_info(game_account_transactions)").all().map(row => row.name);
    assert.ok(columns.includes("bank_credit_reference"));
    assert.ok(columns.includes("payment_verification_note"));
    // Re-running the schema initializer is safe for an existing database.
    ensureGameAccountTransactionSchema(db);
    db.close();
});

test("dispute transitions cannot resume or refund without bank-verified payment", () => {
    const unverified = { status: "disputed", payment_verified_at: null, bank_credit_reference: null };
    assert.equal(canOpenDispute({ status: "awaiting_transfer" }), false);
    assert.throws(() => resolveDisputeOutcome(unverified, "resume"), /independently verified/);
    const verified = { status: "disputed", payment_verified_at: "2026-12-17T12:00:00.000Z", bank_credit_reference: "BANK-REF-1234" };
    assert.equal(canOpenDispute(verified), true);
    assert.deepEqual(resolveDisputeOutcome(verified, "resume"), { status: "funds_confirmed", refundStatus: "not_required", releaseListing: false });
    assert.deepEqual(resolveDisputeOutcome(verified, "cancel"), { status: "refund_pending", refundStatus: "pending", releaseListing: false });
});

test("legacy listings gain private bank and accepted-fee snapshot columns additively", () => {
    const db = setup();
    const columns = db.prepare("PRAGMA table_info(game_account_listings)").all().map(row => row.name);
    for (const name of ["seller_bank_name", "seller_bank_account_name", "seller_bank_account_number", "seller_fee_bps", "seller_fee_accepted", "seller_fee_accepted_at"]) {
        assert.ok(columns.includes(name), "missing " + name);
    }
    db.close();
});

test("unpaid account-sale reservations expire and return the listing to approved", () => {
    const db = setup();
    const created = createGameAccountTransaction(db, {
        listingId: 1, buyerId: 2,
        companyBank: { bankName: "HIRO Bank", accountName: "HIRO STORE LTD", accountNumber: "1234567890" },
        now: "2026-12-17T12:00:00.000Z"
    });
    assert.equal(created.ok, true);
    const expired = expireUnpaidGameAccountTransactions(db, { now: "2026-12-19T12:00:00.000Z", expiryHours: 24 });
    assert.equal(expired, 1);
    assert.equal(db.prepare("SELECT status FROM game_account_transactions WHERE id = ?").get(created.id).status, "cancelled");
    assert.equal(db.prepare("SELECT refund_status FROM game_account_transactions WHERE id = ?").get(created.id).refund_status, "not_required");
    assert.equal(db.prepare("SELECT status FROM game_account_listings WHERE id = 1").get().status, "approved");
    assert.equal(db.prepare("SELECT action FROM game_account_transaction_events WHERE transaction_id = ? ORDER BY id DESC LIMIT 1").get(created.id).action, "unpaid_transaction_expired");
    db.close();
});
