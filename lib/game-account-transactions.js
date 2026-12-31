"use strict";

const crypto = require("crypto");
const { encryptField, decryptField, resolveKey, migrateSellerBankDetails } = require("./field-encryption");

const ACTIVE_STATUSES = Object.freeze([
    "awaiting_transfer",
    "awaiting_admin_payment_verification",
    "funds_confirmed",
    "paid_in_escrow",
    "transfer_in_progress",
    "seller_handover_complete",
    "buyer_confirmed",
    "pending_admin_release",
    "disputed",
    "final_approved",
    "payout_pending",
    "awaiting_manual_payout",
    "completed"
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
            expires_at TEXT,
            refund_status TEXT NOT NULL DEFAULT 'none',
            refund_reason TEXT,
            refund_requested_at TEXT,
            refund_reference TEXT,
            refunded_at TEXT,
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
        CREATE TABLE IF NOT EXISTS game_account_escrow_rooms (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            transaction_id INTEGER NOT NULL UNIQUE,
            room_status TEXT NOT NULL DEFAULT 'open',
            created_at TEXT NOT NULL,
            closed_at TEXT,
            FOREIGN KEY(transaction_id) REFERENCES game_account_transactions(id)
        );
        CREATE TABLE IF NOT EXISTS game_account_transaction_proofs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            transaction_id INTEGER NOT NULL,
            submitted_by INTEGER NOT NULL,
            submitted_role TEXT NOT NULL CHECK(submitted_role IN ('seller','buyer')),
            proof_type TEXT NOT NULL CHECK(proof_type IN ('handover','buyer_control')),
            storage_key TEXT NOT NULL,
            sha256 TEXT NOT NULL,
            mime_type TEXT NOT NULL,
            size_bytes INTEGER NOT NULL CHECK(size_bytes > 0 AND size_bytes <= 5242880),
            review_status TEXT NOT NULL DEFAULT 'pending_review' CHECK(review_status IN ('pending_review','accepted','rejected')),
            rejection_reason TEXT,
            reviewed_by INTEGER,
            reviewed_at TEXT,
            created_at TEXT NOT NULL,
            FOREIGN KEY(transaction_id) REFERENCES game_account_transactions(id),
            FOREIGN KEY(submitted_by) REFERENCES users(id)
        );
        CREATE INDEX IF NOT EXISTS idx_game_account_transaction_proofs ON game_account_transaction_proofs(transaction_id, created_at);
    `);
    const transactionColumns = db.prepare("PRAGMA table_info(game_account_transactions)").all().map(column => column.name);
    for (const [column, definition] of [
        ["company_display_name", "TEXT NOT NULL DEFAULT 'HIRO OFFICIAL STORE'"],
        ["bank_credit_reference", "TEXT"],
        ["payment_verification_note", "TEXT"],
        ["expires_at", "TEXT"],
        ["refund_status", "TEXT NOT NULL DEFAULT 'none'"],
        ["refund_reason", "TEXT"],
        ["refund_requested_at", "TEXT"],
        ["refund_reference", "TEXT"],
        ["refunded_at", "TEXT"],
        ["payout_hold_active", "INTEGER NOT NULL DEFAULT 0"],
        ["payout_hold_reason", "TEXT"],
        ["payout_hold_by", "INTEGER"],
        ["payout_hold_at", "TEXT"],
        ["seller_bank_verified_by", "INTEGER"],
        ["seller_bank_verified_at", "TEXT"],
        ["seller_bank_verified_last4", "TEXT"],
        ["seller_bank_verification_note", "TEXT"],
        ["payout_approved_by", "INTEGER"],
        ["payout_approved_at", "TEXT"],
        ["payout_approval_note", "TEXT"],
        ["payout_receipt_ref", "TEXT"],
        ["payout_receipt_storage_key", "TEXT"],
        ["payout_receipt_sha256", "TEXT"],
        ["payout_receipt_mime_type", "TEXT"],
        ["payout_receipt_uploaded_at", "TEXT"],
        ["admin_handover_approved_by", "INTEGER"],
        ["admin_handover_approved_at", "TEXT"],
        ["dispute_reason_code", "TEXT"],
        ["chat_strikes", "INTEGER NOT NULL DEFAULT 0"],
        ["handover_deadline_at", "TEXT"],
        ["platform_fee_recorded_at", "TEXT"],
        ["final_approval_note", "TEXT"],
        ["seller_marked_done", "INTEGER NOT NULL DEFAULT 0"],
        ["buyer_marked_done", "INTEGER NOT NULL DEFAULT 0"],
        ["handover_proof_ids_json", "TEXT NOT NULL DEFAULT '[]'"],
        ["buyer_proof_ids_json", "TEXT NOT NULL DEFAULT '[]'"]
    ]) {
        if (!transactionColumns.includes(column)) db.exec("ALTER TABLE game_account_transactions ADD COLUMN " + column + " " + definition);
    }
    db.prepare("UPDATE game_account_transactions SET seller_marked_done = 1 WHERE status IN ('seller_handover_complete','buyer_confirmed','pending_admin_release','final_approved','payout_pending','payout_released') AND seller_marked_done = 0").run();
    db.prepare("UPDATE game_account_transactions SET buyer_marked_done = 1 WHERE status IN ('buyer_confirmed','pending_admin_release','final_approved','payout_pending','payout_released') AND buyer_marked_done = 0").run();
    db.prepare("UPDATE game_account_transactions SET status = 'pending_admin_release' WHERE status = 'buyer_confirmed' AND seller_marked_done = 1 AND buyer_marked_done = 1").run();
    db.prepare("UPDATE game_account_transactions SET status = 'awaiting_manual_payout', admin_handover_approved_by = final_approved_by, admin_handover_approved_at = final_approved_at WHERE status = 'final_approved' AND final_approved_at IS NOT NULL AND admin_handover_approved_at IS NULL").run();
    migrateSellerBankDetails(db);
    db.exec("CREATE INDEX IF NOT EXISTS idx_game_account_transactions_expiry ON game_account_transactions(status, expires_at)");
    db.prepare("UPDATE game_account_transactions SET expires_at = strftime('%Y-%m-%dT%H:%M:%fZ', created_at, '+24 hours') WHERE status = 'awaiting_transfer' AND expires_at IS NULL").run();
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

function createGameAccountTransaction(db, { listingId, buyerId, companyBank, now = new Date().toISOString(), expiryHours = 24 }) {
    const create = db.transaction(() => {
        const listing = db.prepare(`
            SELECT l.*, u.name AS seller_name
            FROM game_account_listings l JOIN users u ON u.id = l.seller_user_id
            WHERE l.id = ?
        `).get(listingId);
        if (listing?.status === "reserved") return { ok: false, status: 409, message: "A transaction is already in progress for this listing." };
        if (!listing || listing.status !== "approved") return { ok: false, status: 404, message: "This approved listing is no longer available." };
        if (Number(listing.seller_user_id) === Number(buyerId)) return { ok: false, status: 409, message: "You cannot buy your own listing." };
        const encryptionKey = resolveKey();
        const sellerBank = {
            bankName: decryptField(listing.seller_bank_name, encryptionKey),
            accountName: decryptField(listing.seller_bank_account_name, encryptionKey),
            accountNumber: decryptField(listing.seller_bank_account_number, encryptionKey)
        };
        if (!encryptionKey) return { ok: false, status: 503, message: "Seller payout encryption is not configured. Purchases are paused until secure key configuration is complete." };
        if (!sellerBank.bankName || !sellerBank.accountName || !sellerBank.accountNumber) {
            return { ok: false, status: 409, message: "Seller payout details are not available in encrypted form. Admin must complete the secure migration before purchase." };
        }
        if (!companyBank?.bankName || !companyBank?.accountName || !companyBank?.accountNumber) {
            return { ok: false, status: 503, message: "HIRO STORE bank transfer details are not configured yet." };
        }
        const existing = db.prepare("SELECT id FROM game_account_transactions WHERE listing_id = ? AND status NOT IN ('cancelled', 'payout_released', 'completed', 'refunded') LIMIT 1").get(listingId);
        if (existing) return { ok: false, status: 409, message: "A transaction is already in progress for this listing." };

        const split = calculateSellerSplit(Number(listing.asking_price_ngn));
        const result = db.prepare(`
            INSERT INTO game_account_transactions
            (public_ref, listing_id, buyer_user_id, seller_user_id, listing_title, game, sale_price_ngn,
             platform_fee_bps, platform_fee_ngn, seller_payout_ngn, company_display_name, company_bank_name, company_account_name,
             company_account_number, seller_bank_name, seller_bank_account_name, seller_bank_account_number,
             status, expires_at, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, 1000, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'awaiting_transfer', ?, ?, ?)
        `).run(
            "HIRO-TXN-TEMP-" + crypto.randomUUID(), listingId, buyerId, listing.seller_user_id, listing.title, listing.game,
            split.salePriceNgn, split.platformFeeNgn, split.sellerPayoutNgn,
            String(companyBank.displayName || "HIRO OFFICIAL STORE").trim().slice(0, 100), companyBank.bankName, companyBank.accountName, companyBank.accountNumber,
            encryptField(sellerBank.bankName, encryptionKey), encryptField(sellerBank.accountName, encryptionKey), encryptField(sellerBank.accountNumber, encryptionKey),
            new Date(Date.parse(now) + Math.max(1, Math.min(168, Number(expiryHours) || 24)) * 60 * 60 * 1000).toISOString(), now, now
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
    encryptField,
    decryptField,
    resolveKey,
    migrateSellerBankDetails,
    calculateSellerSplit,
    getParticipantRole,
    createGameAccountTransaction
};
