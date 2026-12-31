"use strict";

const crypto = require("node:crypto");

const PREFIX = "hiro-vault:v1:";

function resolveVaultKey(value = process.env.GAME_ACCOUNT_CREDENTIALS_KEY) {
    if (!value) return null;
    const raw = String(value).trim();
    const key = /^[a-f0-9]{64}$/i.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
    if (key.length !== 32) throw new Error("GAME_ACCOUNT_CREDENTIALS_KEY must encode exactly 32 random bytes (base64 or 64-character hex).");
    return key;
}

function encryptVault(value, key) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
    const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
    return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64");
}

function decryptVault(value, key) {
    if (!value || !String(value).startsWith(PREFIX)) return null;
    try {
        const payload = Buffer.from(String(value).slice(PREFIX.length), "base64");
        if (payload.length < 29) return null;
        const decipher = crypto.createDecipheriv("aes-256-gcm", key, payload.subarray(0, 12));
        decipher.setAuthTag(payload.subarray(12, 28));
        const plain = Buffer.concat([decipher.update(payload.subarray(28)), decipher.final()]).toString("utf8");
        const parsed = JSON.parse(plain);
        return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
    } catch {
        return null;
    }
}

function ensureGameAccountVaultSchema(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS game_account_credential_vault (
            listing_id INTEGER PRIMARY KEY,
            encrypted_payload TEXT NOT NULL,
            updated_by INTEGER NOT NULL,
            updated_at TEXT NOT NULL,
            FOREIGN KEY(listing_id) REFERENCES game_account_listings(id),
            FOREIGN KEY(updated_by) REFERENCES users(id)
        );
        CREATE TABLE IF NOT EXISTS game_account_credential_vault_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            listing_id INTEGER NOT NULL,
            actor_user_id INTEGER NOT NULL,
            action TEXT NOT NULL,
            purpose TEXT,
            reason TEXT NOT NULL,
            created_at TEXT NOT NULL,
            FOREIGN KEY(listing_id) REFERENCES game_account_listings(id),
            FOREIGN KEY(actor_user_id) REFERENCES users(id)
        );
        CREATE INDEX IF NOT EXISTS idx_game_account_vault_events_listing
            ON game_account_credential_vault_events(listing_id, created_at DESC);
    `);
}

function canBuyerRevealVault(transaction, buyerUserId) {
    if (!transaction || Number(transaction.buyer_user_id) !== Number(buyerUserId)) return false;
    if (!["paid_in_escrow", "transfer_in_progress", "funds_confirmed", "seller_handover_complete", "buyer_confirmed", "pending_admin_release", "final_approved"].includes(String(transaction.status))) return false;
    if (["requested", "completed"].includes(String(transaction.refund_status || "none"))) return false;
    return Boolean(transaction.payment_verified_by && transaction.payment_verified_at &&
        String(transaction.bank_credit_reference || "").trim().length >= 4 &&
        String(transaction.payment_verification_note || "").trim().length >= 10);
}

function mountGameAccountVaultRoutes(app, db, requireAdmin, requireMasterAdmin = requireAdmin) {
    ensureGameAccountVaultSchema(db);

    app.post("/api/game-account-transactions/:id/vault/reveal", (req, res) => {
        try {
            const userId = Number(req.session?.userId || 0);
            if (!userId) return res.status(401).json({ success: false, message: "Please sign in to open your purchased account locker." });
            const transactionId = Number(req.params.id);
            const transaction = Number.isSafeInteger(transactionId) && transactionId > 0
                ? db.prepare("SELECT * FROM game_account_transactions WHERE id = ?").get(transactionId) : null;
            if (!transaction) return res.status(404).json({ success: false, message: "Transaction not found." });
            if (!canBuyerRevealVault(transaction, userId)) {
                return res.status(409).json({ success: false, message: "Your account locker unlocks only after HIRO STORE verifies payment and opens your escrow room." });
            }
            const room = db.prepare("SELECT id FROM game_account_escrow_rooms WHERE transaction_id = ? AND room_status = 'open'").get(transactionId);
            if (!room) return res.status(409).json({ success: false, message: "Open the active escrow room before revealing purchased account credentials." });
            const key = resolveVaultKey();
            if (!key) return res.status(503).json({ success: false, message: "The account locker is temporarily unavailable. Contact HIRO STORE support." });
            const vault = db.prepare("SELECT encrypted_payload FROM game_account_credential_vault WHERE listing_id = ?").get(transaction.listing_id);
            const credentials = vault ? decryptVault(vault.encrypted_payload, key) : null;
            if (!credentials) return res.status(404).json({ success: false, message: "The seller credentials have not yet been placed in the secure locker. Contact support." });
            const stamp = new Date().toISOString();
            db.prepare("INSERT INTO game_account_credential_vault_events (listing_id, actor_user_id, action, purpose, reason, created_at) VALUES (?, ?, 'buyer_vault_revealed', 'buyer_delivery', 'Buyer opened the purchased account locker after verified handover.', ?)")
                .run(transaction.listing_id, userId, stamp);
            return res.json({ success: true, credentials, revealedAt: stamp, warning: "These credentials are private. Change the password and recovery details after confirming you control the account." });
        } catch (error) {
            console.error("Buyer account locker reveal failed:", error.message);
            return res.status(500).json({ success: false, message: "Unable to open your purchased account locker." });
        }
    });

    app.post("/api/admin/game-account-listings/:id/vault", requireMasterAdmin, (req, res) => {
        try {
            const id = Number(req.params.id);
            const listing = Number.isSafeInteger(id) && id > 0
                ? db.prepare("SELECT id, status FROM game_account_listings WHERE id = ?").get(id) : null;
            if (!listing) return res.status(404).json({ success: false, message: "Listing not found." });
            if (["sold", "removed", "rejected"].includes(String(listing.status))) {
                return res.status(409).json({ success: false, message: "Credentials cannot be changed for a closed listing." });
            }
            const key = resolveVaultKey();
            if (!key) return res.status(503).json({ success: false, message: "Credential vault is locked. Configure GAME_ACCOUNT_CREDENTIALS_KEY before storing credentials." });
            const input = req.body?.credentials || {};
            const credentials = {
                loginIdentifier: String(input.loginIdentifier || "").trim().slice(0, 240),
                password: String(input.password || "").slice(0, 500),
                recoveryEmail: String(input.recoveryEmail || "").trim().slice(0, 240),
                recoveryPhone: String(input.recoveryPhone || "").trim().slice(0, 80),
                recoveryMetadata: String(input.recoveryMetadata || "").trim().slice(0, 2000)
            };
            const reason = String(req.body?.reason || "").trim().slice(0, 500);
            if (!reason || reason.length < 10) return res.status(400).json({ success: false, message: "Enter an audit reason of at least 10 characters." });
            if (!Object.values(credentials).some(Boolean)) return res.status(400).json({ success: false, message: "Enter at least one credential or recovery field." });
            const now = new Date().toISOString();
            db.prepare(`INSERT INTO game_account_credential_vault (listing_id, encrypted_payload, updated_by, updated_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(listing_id) DO UPDATE SET encrypted_payload=excluded.encrypted_payload,
                updated_by=excluded.updated_by, updated_at=excluded.updated_at`)
                .run(id, encryptVault(credentials, key), req.session.userId, now);
            db.prepare("INSERT INTO game_account_credential_vault_events (listing_id, actor_user_id, action, purpose, reason, created_at) VALUES (?, ?, 'vault_saved', 'admin_maintenance', ?, ?)")
                .run(id, req.session.userId, reason, now);
            return res.json({ success: true, hasVaultedCredentials: true, message: "Credentials encrypted and stored in the vault." });
        } catch (error) {
            console.error("Game account credential vault save failed:", error.message);
            return res.status(500).json({ success: false, message: "Unable to store vaulted credentials." });
        }
    });

    app.post("/api/admin/game-account-listings/:id/vault/reveal", requireMasterAdmin, (req, res) => {
        try {
            const id = Number(req.params.id);
            const listing = Number.isSafeInteger(id) && id > 0
                ? db.prepare("SELECT id, status FROM game_account_listings WHERE id = ?").get(id) : null;
            if (!listing) return res.status(404).json({ success: false, message: "Listing not found." });
            const purpose = String(req.body?.purpose || "").trim();
            const reason = String(req.body?.reason || "").trim().slice(0, 500);
            const transactionId = Number(req.body?.transactionId || 0);
            if (!["handover", "audit"].includes(purpose) || reason.length < 10) {
                return res.status(400).json({ success: false, message: "Choose handover or audit and provide a reason of at least 10 characters." });
            }
            if (purpose === "handover") {
                const transaction = Number.isSafeInteger(transactionId) && transactionId > 0
                    ? db.prepare("SELECT id, status FROM game_account_transactions WHERE id = ? AND listing_id = ?").get(transactionId, id) : null;
                if (!transaction || !["funds_confirmed", "seller_handover_complete"].includes(String(transaction.status))) {
                    return res.status(409).json({ success: false, message: "Credential handover reveal requires a linked transaction with verified funds or an active handover." });
                }
            } else if (!["reserved", "sold", "removed"].includes(String(listing.status))) {
                return res.status(409).json({ success: false, message: "Audit reveal is limited to reserved or closed listings." });
            }
            const key = resolveVaultKey();
            if (!key) return res.status(503).json({ success: false, message: "Credential vault is locked. Configure GAME_ACCOUNT_CREDENTIALS_KEY." });
            const vault = db.prepare("SELECT encrypted_payload FROM game_account_credential_vault WHERE listing_id = ?").get(id);
            const credentials = vault ? decryptVault(vault.encrypted_payload, key) : null;
            if (!credentials) return res.status(404).json({ success: false, message: "No readable vaulted credentials are available." });
            const now = new Date().toISOString();
            db.prepare("INSERT INTO game_account_credential_vault_events (listing_id, actor_user_id, action, purpose, reason, created_at) VALUES (?, ?, 'vault_revealed', ?, ?, ?)")
                .run(id, req.session.userId, purpose, reason, now);
            return res.json({ success: true, credentials, revealedAt: now, purpose, warning: "Sensitive credentials are displayed once. Do not copy them into notes, messages, screenshots or logs." });
        } catch (error) {
            console.error("Game account credential vault reveal failed:", error.message);
            return res.status(500).json({ success: false, message: "Unable to reveal vaulted credentials." });
        }
    });
}

module.exports = { PREFIX, resolveVaultKey, encryptVault, decryptVault, ensureGameAccountVaultSchema, canBuyerRevealVault, mountGameAccountVaultRoutes };
