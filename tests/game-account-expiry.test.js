"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const Database = require("better-sqlite3");
const { ensureGameAccountSchema } = require("../lib/game-account-store");
const { ensureGameAccountTransactionSchema } = require("../lib/game-account-transactions");
const { expireAwaitingTransferTransactions } = require("../lib/game-account-expiry");

function setup() {
    const db = new Database(":memory:");
    db.exec("CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, email TEXT)");
    ensureGameAccountSchema(db);
    ensureGameAccountTransactionSchema(db);
    db.exec(`
        INSERT INTO users (id,name,email) VALUES (1,'Buyer','b@example.test'),(2,'Seller','s@example.test');
        INSERT INTO game_account_listings
            (id,public_ref,seller_user_id,game,title,description,asking_price_ngn,seller_phone,ownership_evidence,status,created_at,updated_at)
        VALUES (1,'HIRO-ACC-000001',2,'MLBB','Test account','Description',10000,'08000000000','Reviewed','reserved','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z'),
               (2,'HIRO-ACC-000002',2,'MLBB','New account','Description',10000,'08000000000','Reviewed','reserved','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z');
        INSERT INTO game_account_transactions
            (public_ref,listing_id,buyer_user_id,seller_user_id,listing_title,game,sale_price_ngn,platform_fee_ngn,seller_payout_ngn,
             company_bank_name,company_account_name,company_account_number,seller_bank_name,seller_bank_account_name,seller_bank_account_number,
             status,expires_at,created_at,updated_at)
        VALUES ('HIRO-TXN-0000001',1,1,2,'Test account','MLBB',10000,1000,9000,'Bank','Company','1234567890','enc:v1:AA==','enc:v1:AA==','enc:v1:AA==',
                'awaiting_transfer','2026-01-02T00:00:00.000Z','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z'),
               ('HIRO-TXN-0000002',2,1,2,'New account','MLBB',10000,1000,9000,'Bank','Company','1234567890','enc:v1:AA==','enc:v1:AA==','enc:v1:AA==',
                'awaiting_admin_payment_verification','2026-01-02T00:00:00.000Z','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z');
    `);
    return db;
}

test("only unpaid awaiting-transfer reservations expire and listing is released", () => {
    const db = setup();
    const result = expireAwaitingTransferTransactions(db, { now: "2026-01-03T00:00:00.000Z" });
    assert.equal(result.expired, 1);
    assert.equal(db.prepare("SELECT status FROM game_account_transactions WHERE id=1").get().status, "expired");
    assert.equal(db.prepare("SELECT status FROM game_account_listings WHERE id=1").get().status, "approved");
    assert.equal(db.prepare("SELECT status FROM game_account_transactions WHERE id=2").get().status, "awaiting_admin_payment_verification");
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM game_account_transaction_events WHERE action='transaction_expired'").get().n, 1);
    db.close();
});
