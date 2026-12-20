"use strict";

const crypto = require("crypto");

const ACTIVE_STATUSES = Object.freeze([
    "awaiting_transfer",
    "awaiting_admin_payment_verification",
    "funds_confirmed",
    "seller_handover_complete",
    "buyer_confirmed",
    "disputed",
    "final_approved",
    "payout_pending",
    "refund_pending"
]);

function ensureGameAccountTransactionSchema(db) {
    const listingColumns = db.prepare("PRAGMA table_info(game_account_listings)").all().map(column => column.name);
    for (const [column, definition] of [
        ["seller_bank_name", "TEXT"],
        ["seller_bank_account_name", "TEXT"],
        ["seller_bank_account_number", "TEXT"],
        ["seller_fee_bps", "INTEGER NOT NULL DEFAULT 1000"],
        ["seller_fee_accepted", "INTEGER NOT NULL DEFAULT 0"],
        ["seller_fee_accepted_at", "TEXT"]
    ]) {
        if (!listingColumns.includes(column)) db.exec("ALTER TABLE game_account_listings ADD COLUMN " + column + " " + definition);
    }

    db.exec(`
        CREATE TABLE IF NOT EXISTS game_account_transactions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            public_ref TEXT NOT NULL UNIQUE,
            listing_id INTEGER NOT NULL,
            buyer_user_id INTEGER NOT NULL,
            seller_user_id INTEGER NOT NULL,
            listing_title TEXT NOT NULL,
            game TEXT NOT NULL,
            sale_price_ngn INTEGER NOT NULL CHECK(sale_price_ngn > 0),
            platform_fee_bps INTEGER NOT NULL DEFAULT 1000 CHECK(platform_fee_bps = 1000),
            platform_fee_ngn INTEGER NOT NULL CHECK(platform_fee_ngn >= 0),
            seller_payout_ngn INTEGER NOT NULL CHECK(seller_payout_ngn >= 0),
            company_bank_name TEXT NOT NULL,
            company_account_name TEXT NOT NULL,
            company_account_number TEXT NOT NULL,
            seller_bank_name TEXT NOT NULL,
            seller_bank_account_name TEXT NOT NULL,
            seller_bank_account_number TEXT NOT NULL,
            transfer_reference TEXT,
            receipt_evidence_ref TEXT,
            status TEXT NOT NULL DEFAULT 'awaiting_transfer',
            dispute_reason TEXT,
            payment_verified_by INTEGER,
            payment_verified_at TEXT,
            bank_credit_reference TEXT,
            payment_verification_note TEXT,
            final_approved_by INTEGER,
            final_approved_at TEXT,
            payout_released_by INTEGER,
            payout_released_at TEXT,
            payout_reference TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            FOREIGN KEY(listing_id) REFERENCES game_account_listings(id),
            FOREIGN KEY(buyer_user_id) REFERENCES users(id),
            FOREIGN KEY(seller_user_id) REFERENCES users(id)
        );
        CREATE INDEX IF NOT EXISTS idx_game_account_transactions_buyer ON game_account_transactions(buyer_user_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_game_account_transactions_seller ON game_account_transactions(seller_user_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_game_account_transactions_status ON game_account_transactions(status, created_at DESC);
        CREATE TABLE IF NOT EXISTS game_account_transaction_messages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            transaction_id INTEGER NOT NULL,
            sender_user_id INTEGER NOT NULL,
            sender_role TEXT NOT NULL,
            message TEXT NOT NULL,
            created_at TEXT NOT NULL,
            FOREIGN KEY(transaction_id) REFERENCES game_account_transactions(id),
            FOREIGN KEY(sender_user_id) REFERENCES users(id)
        );
        CREATE TABLE IF NOT EXISTS game_account_transaction_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            transaction_id INTEGER NOT NULL,
            actor_user_id INTEGER,
            actor_role TEXT NOT NULL,
            action TEXT NOT NULL,
            details TEXT,
            created_at TEXT NOT NULL,
            FOREIGN KEY(transaction_id) REFERENCES game_account_transactions(id)
        );
    `);
    const transactionColumns = db.prepare("PRAGMA table_info(game_account_transactions)").all().map(column => column.name);
    for (const [column, definition] of [
        ["bank_credit_reference", "TEXT"],
        ["payment_verification_note", "TEXT"],
        ["refund_status", "TEXT NOT NULL DEFAULT 'not_required'"],
        ["refund_reference", "TEXT"],
        ["refund_recorded_by", "INTEGER"],
        ["refund_recorded_at", "TEXT"]
    ]) {
        if (!transactionColumns.includes(column)) db.exec("ALTER TABLE game_account_transactions ADD COLUMN " + column + " " + definition);
    }
}

function expireUnpaidGameAccountTransactions(db, { now = new Date().toISOString(), expiryHours = 24 } = {}) {
    const hours = Number.isFinite(Number(expiryHours)) && Number(expiryHours) >= 1 && Number(expiryHours) <= 168 ? Number(expiryHours) : 24;
    const expired = db.prepare(`SELECT id, listing_id FROM game_account_transactions
        WHERE status = 'awaiting_transfer' AND transfer_reference IS NULL AND receipt_evidence_ref IS NULL
          AND datetime(created_at) <= datetime(?, '-' || ? || ' hours')`).all(now, hours);
    if (!expired.length) return 0;
    const expire = db.transaction(() => {
        for (const row of expired) {
            db.prepare("UPDATE game_account_transactions SET status = 'cancelled', refund_status = 'not_required', updated_at = ? WHERE id = ? AND status = 'awaiting_transfer'").run(now, row.id);
            db.prepare("UPDATE game_account_listings SET status = 'approved', updated_at = ? WHERE id = ? AND status = 'reserved'").run(now, row.listing_id);
            db.prepare("INSERT INTO game_account_transaction_events (transaction_id, actor_user_id, actor_role, action, details, created_at) VALUES (?, NULL, 'system', 'unpaid_transaction_expired', ?, ?)").run(row.id, "No transfer evidence was submitted before the " + hours + " hour expiry.", now);
        }
    });
    expire();
    return expired.length;
}

function calculateSellerSplit(price) {
    const amount = Number(price);
    if (!Number.isSafeInteger(amount) || amount < 1) throw new Error("Sale price must be a positive whole NGN amount.");
    const platformFee = Math.round(amount * 0.10);
    return { salePriceNgn: amount, platformFeeNgn: platformFee, sellerPayoutNgn: amount - platformFee };
}

function getParticipantRole(transaction, userId) {
    if (Number(transaction.buyer_user_id) === Number(userId)) return "buyer";
    if (Number(transaction.seller_user_id) === Number(userId)) return "seller";
    return null;
}

function createGameAccountTransaction(db, { listingId, buyerId, companyBank, now = new Date().toISOString() }) {
    const create = db.transaction(() => {
        const listing = db.prepare(`
            SELECT l.*, u.name AS seller_name
            FROM game_account_listings l JOIN users u ON u.id = l.seller_user_id
            WHERE l.id = ?
        `).get(listingId);
        if (listing?.status === "reserved") return { ok: false, status: 409, message: "A transaction is already in progress for this listing." };
        if (!listing || listing.status !== "approved") return { ok: false, status: 404, message: "This approved listing is no longer available." };
        if (Number(listing.seller_user_id) === Number(buyerId)) return { ok: false, status: 409, message: "You cannot buy your own listing." };
        if (!listing.seller_bank_name || !listing.seller_bank_account_name || !listing.seller_bank_account_number) {
            return { ok: false, status: 409, message: "The seller has not completed private payout details. HIRO STORE must review the listing before it can be purchased." };
        }
        if (!companyBank?.bankName || !companyBank?.accountName || !companyBank?.accountNumber) {
            return { ok: false, status: 503, message: "HIRO STORE bank transfer details are not configured yet." };
        }
        const existing = db.prepare("SELECT id FROM game_account_transactions WHERE listing_id = ? AND status NOT IN ('cancelled', 'payout_released') LIMIT 1").get(listingId);
        if (existing) return { ok: false, status: 409, message: "A transaction is already in progress for this listing." };

        const split = calculateSellerSplit(Number(listing.asking_price_ngn));
        const result = db.prepare(`
            INSERT INTO game_account_transactions
            (public_ref, listing_id, buyer_user_id, seller_user_id, listing_title, game, sale_price_ngn,
             platform_fee_bps, platform_fee_ngn, seller_payout_ngn, company_bank_name, company_account_name,
             company_account_number, seller_bank_name, seller_bank_account_name, seller_bank_account_number,
             status, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, 1000, ?, ?, ?, ?, ?, ?, ?, ?, 'awaiting_transfer', ?, ?)
        `).run(
            "HIRO-TXN-TEMP-" + crypto.randomUUID(), listingId, buyerId, listing.seller_user_id, listing.title, listing.game,
            split.salePriceNgn, split.platformFeeNgn, split.sellerPayoutNgn,
            companyBank.bankName, companyBank.accountName, companyBank.accountNumber,
            listing.seller_bank_name, listing.seller_bank_account_name, listing.seller_bank_account_number, now, now
        );
        const id = Number(result.lastInsertRowid);
        const publicRef = "HIRO-TXN-" + String(id).padStart(7, "0");
        db.prepare("UPDATE game_account_transactions SET public_ref = ? WHERE id = ?").run(publicRef, id);
        const reserved = db.prepare("UPDATE game_account_listings SET status = 'reserved', updated_at = ? WHERE id = ? AND status = 'approved'").run(now, listingId);
        if (reserved.changes !== 1) throw new Error("Listing reservation could not be secured.");
        db.prepare("INSERT INTO game_account_transaction_events (transaction_id, actor_user_id, actor_role, action, details, created_at) VALUES (?, ?, 'buyer', 'transaction_created', ?, ?)")
            .run(id, buyerId, JSON.stringify({ listingId, salePriceNgn: split.salePriceNgn, platformFeeNgn: split.platformFeeNgn, sellerPayoutNgn: split.sellerPayoutNgn }), now);
        return { ok: true, id, publicRef, ...split, status: "awaiting_transfer" };
    });
    return create();
}

module.exports = {
    ACTIVE_STATUSES,
    ensureGameAccountTransactionSchema,
    expireUnpaidGameAccountTransactions,
    calculateSellerSplit,
    getParticipantRole,
    createGameAccountTransaction
};
