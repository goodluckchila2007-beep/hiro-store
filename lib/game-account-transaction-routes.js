"use strict";

const {
    ensureGameAccountTransactionSchema,
    getParticipantRole,
    createGameAccountTransaction
} = require("./game-account-transactions");
const { decryptField, resolveKey } = require("./field-encryption");
const { summarizeAccountTransactions, verifySellerBankMatch } = require("./game-account-payout-accounting");
const { checkPayoutIdentityName } = require("./customer-identity");
const { ensureWalletSchema, postWalletEntry } = require("./wallet-ledger");
const { storePrivateImage, readPrivateImage, privateImageUpload, MAX_BYTES } = require("./escrow-proof-storage");

const DISPUTE_ELIGIBLE_STATUSES = Object.freeze([
    "funds_confirmed",
    "paid_in_escrow",
    "transfer_in_progress",
    "seller_handover_complete",
    "buyer_confirmed",
    "pending_admin_release",
    "final_approved",
    "payout_pending",
    "awaiting_manual_payout"
]);

function hasVerifiedBankCredit(row) {
    return Boolean(
        row &&
        row.payment_verified_by &&
        row.payment_verified_at &&
        String(row.bank_credit_reference || "").trim().length >= 4 &&
        String(row.payment_verification_note || "").trim().length >= 10
    );
}

function canOpenDispute(status) {
    return DISPUTE_ELIGIBLE_STATUSES.includes(String(status || ""));
}

function requirePayoutIdentityMatch(db, row) {
    const key = resolveKey();
    if (!key) return { ok: false, reason: "Seller bank encryption key is unavailable. Payout identity matching is locked." };
    const bankAccountName = decryptField(row.seller_bank_account_name, key);
    return checkPayoutIdentityName(db, row.seller_user_id, bankAccountName);
}

function safeJsonArray(value) {
    try { const parsed = JSON.parse(value || "[]"); return Array.isArray(parsed) ? parsed : []; }
    catch { return []; }
}

function hasOffPlatformContact(value) {
    const message = String(value || "");
    const patterns = [
        /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i,
        /\b(?:https?:\/\/|www\.)\S+/i,
        /\b(?:wa\.me|t\.me|telegram\.me|whatsapp\.com|telegram\.org)\b/i,
        /(?:whatsapp|telegram|phone|call|text)\s*(?:me|:)?\s*[@+]?\d[\d\s().-]{6,}/i,
        /(?:\+?\d[\d\s().-]{7,}\d)/,
        /@[a-z0-9_]{4,}/i
    ];
    return patterns.some(pattern => pattern.test(message));
}

function mountGameAccountTransactionRoutes(app, db, requireAdmin, getSetting = () => '24', requireMasterAdmin = requireAdmin) {
    ensureGameAccountTransactionSchema(db);
    ensureWalletSchema(db);

    const now = () => new Date().toISOString();
    const audit = db.prepare("INSERT INTO game_account_transaction_events (transaction_id, actor_user_id, actor_role, action, details, created_at) VALUES (?, ?, ?, ?, ?, ?)");
    const getTransaction = id => db.prepare("SELECT * FROM game_account_transactions WHERE id = ?").get(id);
    const participant = (req, res, transaction) => {
        if (!req.session?.userId) {
            res.status(401).json({ success: false, message: "Please sign in." });
            return null;
        }
        const role = getParticipantRole(transaction, req.session.userId);
        if (!role) {
            res.status(403).json({ success: false, message: "This transaction is private to its buyer and seller." });
            return null;
        }
        return role;
    };
    const publicTransaction = (row, role) => ({
        id: row.id, publicRef: row.public_ref, listingTitle: row.listing_title, game: row.game,
        participantRole: role,
        salePriceNgn: row.sale_price_ngn, platformFeeNgn: row.platform_fee_ngn,
        sellerPayoutNgn: row.seller_payout_ngn, status: row.status,
        sellerMarkedDone: Number(row.seller_marked_done || 0) === 1, buyerMarkedDone: Number(row.buyer_marked_done || 0) === 1,
        payoutStatus: role === "seller" ? (["completed","payout_released"].includes(row.status) ? "paid" : Number(row.payout_hold_active || 0) === 1 || row.status === "disputed" ? "on_hold" : row.status === "awaiting_manual_payout" ? "awaiting_manual_bank_payout" : "awaiting_admin_review") : undefined,
        companyBank: role === "buyer" ? {
            companyName: row.company_display_name || "HIRO OFFICIAL STORE", bankName: row.company_bank_name, accountName: row.company_account_name,
            accountNumber: row.company_account_number
        } : undefined,
        transferReference: role === "buyer" || role === "seller" ? row.transfer_reference : undefined,
        receiptEvidenceRef: role === "buyer" || role === "seller" ? row.receipt_evidence_ref : undefined,
        payoutReference: row.payout_reference || null,
        expiresAt: row.expires_at || null, handoverDeadlineAt: row.handover_deadline_at || null, chatStrikes: Number(row.chat_strikes || 0), refundStatus: row.refund_status || 'none',
        refundReason: row.refund_reason || null, refundRequestedAt: row.refund_requested_at || null,
        refundReference: row.refund_reference || null, refundedAt: row.refunded_at || null,
        disputeReasonCode: row.dispute_reason_code || null, adminHandoverApprovedAt: row.admin_handover_approved_at || null,
        createdAt: row.created_at, updatedAt: row.updated_at
    });

    app.get("/api/game-account-transactions", (req, res) => {
        const userId = Number(req.session?.userId || 0);
        if (!userId) return res.status(401).json({ success: false, message: "Please sign in." });
        const rows = db.prepare("SELECT * FROM game_account_transactions WHERE buyer_user_id = ? OR seller_user_id = ? ORDER BY created_at DESC LIMIT 100").all(userId, userId);
        return res.json({ success: true, transactions: rows.map(row => publicTransaction(row, getParticipantRole(row, userId))) });
    });

    app.post("/api/game-account-listings/:id/purchase", (req, res) => {
        try {
            const buyerId = Number(req.session?.userId || 0);
            if (!buyerId) return res.status(401).json({ success: false, message: "Sign in to purchase this account." });
            const buyer = db.prepare("SELECT id, email_verified FROM users WHERE id = ? AND role = 'customer'").get(buyerId);
            if (!buyer || Number(buyer.email_verified) !== 1) return res.status(403).json({ success: false, message: "A verified customer account is required." });
            const listingId = Number(req.params.id);
            if (!Number.isSafeInteger(listingId) || listingId < 1) return res.status(400).json({ success: false, message: "Invalid listing." });
            if (getSetting("account_sale_company_bank_confirmed", "false") !== "true") {
                return res.status(503).json({ success: false, message: "HIRO STORE has not confirmed its company bank details for customer transfers yet." });
            }
            const result = createGameAccountTransaction(db, {
                listingId, buyerId,
                companyBank: {
                    displayName: getSetting("account_sale_company_name", "HIRO OFFICIAL STORE"),
                    bankName: getSetting("account_sale_company_bank_name", ""),
                    accountName: getSetting("account_sale_company_account_name", ""),
                    accountNumber: getSetting("account_sale_company_account_number", "")
                },
                now: now(),
                expiryHours: Number(getSetting("account_transaction_expiry_hours", "24"))
            });
            if (!result.ok) return res.status(result.status).json({ success: false, message: result.message });
            return res.status(201).json({ success: true, transaction: result, message: "Transaction created. Transfer only to the HIRO STORE account shown in your transaction." });
        } catch (error) {
            console.error("Game-account purchase setup failed:", error.message);
            return res.status(500).json({ success: false, message: "Unable to start this transaction." });
        }
    });

    app.post("/api/game-account-transactions/:id/cancel", (req, res) => {
        const id = Number(req.params.id), row = Number.isSafeInteger(id) && id > 0 ? getTransaction(id) : null;
        if (!row) return res.status(404).json({ success: false, message: "Transaction not found." });
        const role = participant(req, res, row);
        if (!role) return;
        if (role !== "buyer") return res.status(403).json({ success: false, message: "Only the buyer can cancel before submitting payment evidence." });
        if (row.status !== "awaiting_transfer") return res.status(409).json({ success: false, message: "This transaction can no longer be cancelled by the buyer." });
        const stamp = now();
        const cancel = db.transaction(() => {
            db.prepare("UPDATE game_account_transactions SET status = 'cancelled', updated_at = ? WHERE id = ? AND status = 'awaiting_transfer'").run(stamp, id);
            db.prepare("UPDATE game_account_listings SET status = 'approved', updated_at = ? WHERE id = ? AND status = 'reserved'").run(stamp, row.listing_id);
                    db.prepare("UPDATE game_account_escrow_rooms SET room_status = 'closed', closed_at = ? WHERE transaction_id = ? AND room_status = 'open'").run(stamp, id);
            audit.run(id, req.session.userId, "buyer", "transaction_cancelled", "Buyer cancelled before submitting transfer evidence.", stamp);
        });
        cancel();
        return res.json({ success: true, message: "Transaction cancelled. The listing is available again." });
    });

    app.post("/api/game-account-transactions/:id/payment-evidence", (req, res) => {
        try {
            const id = Number(req.params.id), row = Number.isSafeInteger(id) && id > 0 ? getTransaction(id) : null;
            if (!row) return res.status(404).json({ success: false, message: "Transaction not found." });
            const role = participant(req, res, row);
            if (!role) return;
            if (role !== "buyer") return res.status(403).json({ success: false, message: "Only the buyer can submit transfer evidence." });
            if (row.status !== "awaiting_transfer") return res.status(409).json({ success: false, message: "Transfer evidence has already been submitted or this transaction has moved on." });
            const reference = String(req.body?.transferReference || "").trim().slice(0, 120);
            const evidenceRef = String(req.body?.receiptEvidenceRef || "").trim().slice(0, 500);
            if (reference.length < 4 || evidenceRef.length < 5) return res.status(400).json({ success: false, message: "Enter the bank transfer reference and a receipt evidence reference." });
            const stamp = now();
            db.prepare("UPDATE game_account_transactions SET transfer_reference = ?, receipt_evidence_ref = ?, status = 'awaiting_admin_payment_verification', updated_at = ? WHERE id = ? AND status = 'awaiting_transfer'").run(reference, evidenceRef, stamp, id);
            audit.run(id, req.session.userId, "buyer", "payment_evidence_submitted", "Receipt evidence reference recorded; funds not yet verified.", stamp);
            return res.json({ success: true, message: "Evidence submitted. Your transaction is awaiting independent admin bank verification. A screenshot is not proof of payment." });
        } catch (error) {
            console.error("Payment evidence submission failed:", error.message);
            return res.status(500).json({ success: false, message: "Unable to submit payment evidence." });
        }
    });

    app.get("/api/game-account-transactions/:id", (req, res) => {
        const id = Number(req.params.id), row = Number.isSafeInteger(id) && id > 0 ? getTransaction(id) : null;
        if (!row) return res.status(404).json({ success: false, message: "Transaction not found." });
        const role = participant(req, res, row);
        if (!role) return;
        const messages = db.prepare("SELECT sender_role AS senderRole, message, created_at AS createdAt FROM game_account_transaction_messages WHERE transaction_id = ? ORDER BY created_at ASC, id ASC").all(id);
        const room = db.prepare("SELECT id, room_status AS status, created_at AS createdAt FROM game_account_escrow_rooms WHERE transaction_id = ?").get(id) || null;
        const proofs = db.prepare("SELECT id, submitted_role AS submittedRole, proof_type AS proofType, sha256, mime_type AS mimeType, size_bytes AS sizeBytes, review_status AS reviewStatus, rejection_reason AS rejectionReason, created_at AS createdAt FROM game_account_transaction_proofs WHERE transaction_id = ? ORDER BY created_at ASC, id ASC").all(id);
        const events = db.prepare("SELECT actor_role AS actorRole, action, details, created_at AS createdAt FROM game_account_transaction_events WHERE transaction_id = ? ORDER BY created_at ASC, id ASC").all(id);
        return res.json({ success: true, transaction: publicTransaction(row, role), room, messages, proofs, events });
    });

    app.post("/api/game-account-transactions/:id/proofs", privateImageUpload(), (req, res) => {
        try {
            const id = Number(req.params.id), row = Number.isSafeInteger(id) && id > 0 ? getTransaction(id) : null;
            if (!row) return res.status(404).json({ success: false, message: "Transaction not found." });
            const role = participant(req, res, row);
            if (!role) return;
            if (row.status === "disputed" || row.refund_status === "requested" || row.refund_status === "completed") return res.status(409).json({ success: false, message: "Proof uploads are frozen while this transaction is under review or closed." });
            if (!["funds_confirmed","paid_in_escrow","transfer_in_progress","seller_handover_complete","buyer_confirmed"].includes(row.status)) return res.status(409).json({ success: false, message: "Proof uploads are available only during the active handover, before Mark Done." });
            if ((role === "seller" && Number(row.seller_marked_done || 0) === 1) || (role === "buyer" && Number(row.buyer_marked_done || 0) === 1)) return res.status(409).json({ success: false, message: "Your proof uploads are locked after you mark your side done." });
            const room = db.prepare("SELECT id FROM game_account_escrow_rooms WHERE transaction_id = ? AND room_status = 'open'").get(id);
            if (!room) return res.status(409).json({ success: false, message: "The escrow room is not open." });
            const proofType = String(req.headers["x-proof-type"] || "").trim();
            const expectedType = role === "seller" ? "handover" : "buyer_control";
            if (proofType !== expectedType) return res.status(400).json({ success: false, message: "Upload the proof type assigned to your participant role." });
            if (!Buffer.isBuffer(req.body)) return res.status(400).json({ success: false, message: "Send the image file directly with JPEG, PNG or WebP content type." });
            const mimeType = String(req.get("content-type") || "").split(";")[0].trim().toLowerCase();
            const stored = storePrivateImage(req.body, mimeType);
            if (db.prepare("SELECT id FROM game_account_transaction_proofs WHERE sha256 = ? LIMIT 1").get(stored.sha256)) return res.status(409).json({ success: false, message: "This exact proof image has already been submitted." });
            const stamp = now();
            const result = db.prepare("INSERT INTO game_account_transaction_proofs (transaction_id, submitted_by, submitted_role, proof_type, storage_key, sha256, mime_type, size_bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
                .run(id, req.session.userId, role, proofType, stored.storageKey, stored.sha256, stored.mimeType, stored.sizeBytes, stamp);
            const proofId = Number(result.lastInsertRowid);
            const column = role === "seller" ? "handover_proof_ids_json" : "buyer_proof_ids_json";
            const ids = safeJsonArray(row[column]); ids.push(proofId);
            db.prepare("UPDATE game_account_transactions SET " + column + " = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(ids), stamp, id);
            audit.run(id, req.session.userId, role, "proof_uploaded", JSON.stringify({ proofId, proofType, sha256: stored.sha256, mimeType: stored.mimeType, sizeBytes: stored.sizeBytes }), stamp);
            return res.status(201).json({ success: true, proof: { id: proofId, submittedRole: role, proofType, sha256: stored.sha256, mimeType: stored.mimeType, sizeBytes: stored.sizeBytes, createdAt: stamp }, message: "Proof uploaded securely." });
        } catch (error) {
            const status = /Only JPEG|Only JPEG|Invalid|Malformed|Incomplete|Image must/.test(error.message) ? 400 : 500;
            return res.status(status).json({ success: false, message: error.message || "Unable to store proof image." });
        }
    });

    app.get("/api/game-account-transactions/:id/proofs/:proofId/image", (req, res) => {
        const id = Number(req.params.id), proofId = Number(req.params.proofId), row = Number.isSafeInteger(id) && id > 0 ? getTransaction(id) : null;
        if (!row) return res.status(404).json({ success: false, message: "Transaction not found." });
        const role = participant(req, res, row);
        if (!role) return;
        const proof = db.prepare("SELECT storage_key, mime_type FROM game_account_transaction_proofs WHERE id = ? AND transaction_id = ?").get(proofId, id);
        if (!proof) return res.status(404).json({ success: false, message: "Proof not found." });
        try {
            res.set({ "Content-Type": proof.mime_type, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
            return res.send(readPrivateImage(proof.storage_key));
        } catch { return res.status(404).json({ success: false, message: "Private proof image is unavailable." }); }
    });

    app.post("/api/admin/game-account-transactions/:id/payout-receipt", requireMasterAdmin, privateImageUpload(), (req, res) => {
        try {
            const id = Number(req.params.id), row = Number.isSafeInteger(id) && id > 0 ? getTransaction(id) : null;
            if (!row) return res.status(404).json({ success: false, message: "Transaction not found." });
            if (row.status !== "awaiting_manual_payout" || !row.admin_handover_approved_at || !row.seller_bank_verified_at || !row.payout_approved_at || Number(row.payout_hold_active || 0) === 1 || row.refund_status === "requested") return res.status(409).json({ success: false, message: "A payout receipt can be attached only to an approved, bank-verified and unfrozen manual payout." });
            if (!Buffer.isBuffer(req.body)) return res.status(400).json({ success: false, message: "Send the receipt image directly as JPEG, PNG or WebP." });
            const mimeType = String(req.get("content-type") || "").split(";")[0].trim().toLowerCase();
            const stored = storePrivateImage(req.body, mimeType);
            const stamp = now();
            db.prepare("UPDATE game_account_transactions SET payout_receipt_storage_key = ?, payout_receipt_sha256 = ?, payout_receipt_mime_type = ?, payout_receipt_uploaded_at = ?, payout_receipt_ref = ?, updated_at = ? WHERE id = ?")
                .run(stored.storageKey, stored.sha256, stored.mimeType, stamp, "private:" + stored.storageKey, stamp, id);
            audit.run(id, req.session.userId, "admin", "payout_receipt_uploaded", JSON.stringify({ sha256: stored.sha256, mimeType: stored.mimeType, sizeBytes: stored.sizeBytes }), stamp);
            return res.status(201).json({ success: true, sha256: stored.sha256, uploadedAt: stamp, message: "Manual bank transfer receipt stored privately." });
        } catch (error) {
            return res.status(400).json({ success: false, message: error.message || "Unable to store payout receipt." });
        }
    });

    app.get("/api/admin/game-account-transactions/:id/proofs/:proofId/image", requireMasterAdmin, (req, res) => {
        const id = Number(req.params.id), proofId = Number(req.params.proofId);
        const proof = db.prepare("SELECT storage_key, mime_type FROM game_account_transaction_proofs WHERE id = ? AND transaction_id = ?").get(proofId, id);
        if (!proof) return res.status(404).json({ success: false, message: "Proof not found." });
        try {
            res.set({ "Content-Type": proof.mime_type, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
            return res.send(readPrivateImage(proof.storage_key));
        } catch { return res.status(404).json({ success: false, message: "Private proof image is unavailable." }); }
    });

    app.get("/api/admin/game-account-transactions/:id/payout-receipt", requireMasterAdmin, (req, res) => {
        const id = Number(req.params.id), row = Number.isSafeInteger(id) && id > 0 ? getTransaction(id) : null;
        if (!row || !row.payout_receipt_storage_key) return res.status(404).json({ success: false, message: "Payout receipt not found." });
        try {
            res.set({ "Content-Type": row.payout_receipt_mime_type || "application/octet-stream", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
            return res.send(readPrivateImage(row.payout_receipt_storage_key));
        } catch { return res.status(404).json({ success: false, message: "Payout receipt image is unavailable." }); }
    });

    app.post("/api/game-account-transactions/:id/messages", (req, res) => {
        const id = Number(req.params.id), row = Number.isSafeInteger(id) && id > 0 ? getTransaction(id) : null;
        if (!row) return res.status(404).json({ success: false, message: "Transaction not found." });
        const role = participant(req, res, row);
        if (!role) return;
        if (!["funds_confirmed", "paid_in_escrow", "transfer_in_progress", "seller_handover_complete", "buyer_confirmed", "pending_admin_release", "disputed"].includes(row.status)) return res.status(409).json({ success: false, message: "The private escrow room opens only after Master Admin confirms receipt of funds." });
        const room = db.prepare("SELECT id FROM game_account_escrow_rooms WHERE transaction_id = ? AND room_status = 'open'").get(id);
        if (!room) return res.status(409).json({ success: false, message: "The escrow room has not been opened for this transaction." });
        const message = String(req.body?.message || "").trim();
        if (!message || message.length > 3000) return res.status(400).json({ success: false, message: "Enter a message of 1–3,000 characters." });
        if (hasOffPlatformContact(message)) {
            const strikes = Number(row.chat_strikes || 0) + 1;
            const stamp = now();
            db.prepare("UPDATE game_account_transactions SET chat_strikes = ?, updated_at = ? WHERE id = ?").run(strikes, stamp, id);
            audit.run(id, req.session.userId, role, "off_platform_contact_blocked", JSON.stringify({ strikeCount: strikes }), stamp);
            return res.status(400).json({ success: false, code: "OFF_PLATFORM_CONTACT_BLOCKED", strikeCount: strikes, warning: "For your protection, phone numbers, WhatsApp/Telegram handles, emails and external links are blocked. Repeated attempts are recorded for Admin review.", message: "Remove the off-platform contact details or link and send your message again." });
        }
        const stamp = now();
        db.prepare("INSERT INTO game_account_transaction_messages (transaction_id, sender_user_id, sender_role, message, created_at) VALUES (?, ?, ?, ?, ?)").run(id, req.session.userId, role, message, stamp);
        db.prepare("UPDATE game_account_transactions SET status = CASE WHEN status = 'paid_in_escrow' THEN 'transfer_in_progress' ELSE status END, updated_at = ? WHERE id = ?").run(stamp, id);
        audit.run(id, req.session.userId, role, "room_message", "Private transaction message recorded.", stamp);
        return res.status(201).json({ success: true, message: "Message sent." });
    });

    app.post("/api/game-account-transactions/:id/handover-complete", (req, res) => {
        const id = Number(req.params.id), row = Number.isSafeInteger(id) && id > 0 ? getTransaction(id) : null;
        if (!row) return res.status(404).json({ success: false, message: "Transaction not found." });
        const role = participant(req, res, row);
        if (!role) return;
        if (role !== "seller") return res.status(403).json({ success: false, message: "Only the seller can confirm account handover." });
        if (row.refund_status === "requested") return res.status(409).json({ success: false, message: "Seller handover is paused while the buyer's refund request is under Admin review." });
        if (!["funds_confirmed", "paid_in_escrow", "transfer_in_progress", "buyer_confirmed", "seller_handover_complete"].includes(row.status)) return res.status(409).json({ success: false, message: "Handover can be marked only after Master Admin confirms the buyer's payment." });
        if (Number(row.seller_marked_done || 0) === 1) return res.status(409).json({ success: false, message: "Seller handover confirmation has already been recorded." });
        if (!db.prepare("SELECT id FROM game_account_transaction_proofs WHERE transaction_id = ? AND submitted_role = 'seller' LIMIT 1").get(id)) return res.status(409).json({ success: false, message: "Upload your handover image proof before marking done." });
        const stamp = now();
        const changed = db.prepare("UPDATE game_account_transactions SET seller_marked_done = 1, status = CASE WHEN buyer_marked_done = 1 THEN 'pending_admin_release' ELSE 'seller_handover_complete' END, updated_at = ? WHERE id = ? AND seller_marked_done = 0").run(stamp, id);
        if (changed.changes !== 1) return res.status(409).json({ success: false, message: "This handover confirmation was already submitted." });
        const nextStatus = getTransaction(id).status;
        audit.run(id, req.session.userId, "seller", "seller_marked_done", "Seller confirmed handover completion.", stamp);
        return res.json({ success: true, status: nextStatus, message: nextStatus === "pending_admin_release" ? "Both parties have confirmed. The transaction is waiting for Master Admin review and payout release." : "Your handover confirmation is recorded. The buyer must independently mark their side done." });
    });

    app.post("/api/game-account-transactions/:id/buyer-confirm", (req, res) => {
        const id = Number(req.params.id), row = Number.isSafeInteger(id) && id > 0 ? getTransaction(id) : null;
        if (!row) return res.status(404).json({ success: false, message: "Transaction not found." });
        const role = participant(req, res, row);
        if (!role) return;
        if (role !== "buyer") return res.status(403).json({ success: false, message: "Only the buyer can confirm receipt and control." });
        if (row.refund_status === "requested") return res.status(409).json({ success: false, message: "Buyer confirmation is paused while the refund request is under Admin review." });
        if (!["funds_confirmed", "paid_in_escrow", "transfer_in_progress", "seller_handover_complete", "buyer_confirmed"].includes(row.status)) return res.status(409).json({ success: false, message: "Buyer confirmation is available after the company payment has been verified." });
        if (Number(row.buyer_marked_done || 0) === 1) return res.status(409).json({ success: false, message: "Buyer confirmation has already been recorded." });
        if (!db.prepare("SELECT id FROM game_account_transaction_proofs WHERE transaction_id = ? AND submitted_role = 'buyer' LIMIT 1").get(id)) return res.status(409).json({ success: false, message: "Upload your account-control image proof before marking done." });
        const stamp = now();
        const changed = db.prepare("UPDATE game_account_transactions SET buyer_marked_done = 1, status = CASE WHEN seller_marked_done = 1 THEN 'pending_admin_release' ELSE 'buyer_confirmed' END, updated_at = ? WHERE id = ? AND buyer_marked_done = 0").run(stamp, id);
        if (changed.changes !== 1) return res.status(409).json({ success: false, message: "Your confirmation was already submitted." });
        const nextStatus = getTransaction(id).status;
        audit.run(id, req.session.userId, "buyer", "buyer_marked_done", "Buyer independently confirmed full account control.", stamp);
        return res.json({ success: true, status: nextStatus, message: nextStatus === "pending_admin_release" ? "Both parties have confirmed. The transaction is waiting for Master Admin review and payout release." : "Your confirmation is recorded. The seller must also mark handover done." });
    });

    app.post("/api/game-account-transactions/:id/refund-request", (req, res) => {
        const id = Number(req.params.id), row = Number.isSafeInteger(id) && id > 0 ? getTransaction(id) : null;
        if (!row) return res.status(404).json({ success: false, message: "Transaction not found." });
        const role = participant(req, res, row);
        if (!role) return;
        if (role !== "buyer") return res.status(403).json({ success: false, message: "Only the buyer can request a refund." });
        if (!hasVerifiedBankCredit(row)) return res.status(409).json({ success: false, message: "A refund can be requested only after HIRO STORE has independently confirmed the buyer's bank transfer." });
        if (!["funds_confirmed", "paid_in_escrow", "transfer_in_progress", "seller_handover_complete", "buyer_confirmed", "pending_admin_release", "disputed"].includes(row.status)) return res.status(409).json({ success: false, message: "This transaction is not eligible for a refund request." });
        const reason = String(req.body?.reason || "").trim().slice(0, 1000);
        if (reason.length < 10) return res.status(400).json({ success: false, message: "Explain the refund request in at least 10 characters." });
        if (row.refund_status === "completed") return res.status(409).json({ success: false, message: "This transaction has already been refunded." });
        const stamp = now();
        db.prepare("UPDATE game_account_transactions SET refund_status = 'requested', refund_reason = ?, refund_requested_at = ?, updated_at = ? WHERE id = ?")
            .run(reason, stamp, stamp, id);
        audit.run(id, req.session.userId, "buyer", "refund_requested", reason, stamp);
        return res.json({ success: true, message: "Refund request recorded. No money has been moved; HIRO STORE must review and independently verify any bank refund." });
    });

    app.post("/api/game-account-transactions/:id/dispute", (req, res) => {
        const id = Number(req.params.id), row = Number.isSafeInteger(id) && id > 0 ? getTransaction(id) : null;
        if (!row) return res.status(404).json({ success: false, message: "Transaction not found." });
        const role = participant(req, res, row);
        if (!role) return;
        if (!canOpenDispute(row.status)) return res.status(409).json({ success: false, message: "A dispute can be opened only after HIRO STORE has independently confirmed receipt of the buyer's funds." });
        const reasonCode = String(req.body?.reasonCode || "other").trim();
        const allowedReasons = new Set(["stalled_no_show","bad_credentials","bind_skin_mismatch","off_platform_push","reclaim_risk","other"]);
        const note = String(req.body?.note || req.body?.reason || "").trim().slice(0, 1500);
        if (!allowedReasons.has(reasonCode) || note.length < 10) return res.status(400).json({ success: false, message: "Choose a valid review reason and provide a note of at least 10 characters." });
        const reason = reasonCode + ": " + note;
        const stamp = now();
        db.prepare("UPDATE game_account_transactions SET status = 'disputed', dispute_reason = ?, dispute_reason_code = ?, payout_hold_active = 1, payout_hold_reason = ?, payout_hold_by = ?, payout_hold_at = ?, updated_at = ? WHERE id = ?")
            .run(reason, reasonCode, reason, req.session.userId, stamp, stamp, id);
        audit.run(id, req.session.userId, role, "admin_review_requested", JSON.stringify({ reasonCode, note, proofsLocked: true, payoutFrozen: true }), stamp);
        return res.json({ success: true, message: "Admin review requested. The room is frozen and payout is paused." });
    });

    app.post("/api/admin/game-account-transactions/:id/messages", requireMasterAdmin, (req, res) => {
        const id = Number(req.params.id), row = Number.isSafeInteger(id) && id > 0 ? getTransaction(id) : null;
        if (!row) return res.status(404).json({ success: false, message: "Transaction not found." });
        const message = String(req.body?.message || "").trim();
        if (!message || message.length > 3000) return res.status(400).json({ success: false, message: "Enter a message of 1–3,000 characters." });
        if (hasOffPlatformContact(message)) return res.status(400).json({ success: false, message: "Keep all communication inside HIRO STORE. External contact details and links are blocked." });
        const stamp = now();
        db.prepare("INSERT INTO game_account_transaction_messages (transaction_id, sender_user_id, sender_role, message, created_at) VALUES (?, ?, 'admin', ?, ?)").run(id, req.session.userId, message, stamp);
        audit.run(id, req.session.userId, "admin", "admin_room_message", "Master Admin sent a message in the escrow room.", stamp);
        return res.status(201).json({ success: true, message: "Admin message sent." });
    });

    app.get("/api/admin/game-account-transactions", requireMasterAdmin, (req, res) => {
        const rows = db.prepare(`
            SELECT t.*, b.name AS buyer_name, b.email AS buyer_email, b.phone AS buyer_phone,
                   s.name AS seller_name, s.email AS seller_email, s.phone AS seller_phone
            FROM game_account_transactions t
            JOIN users b ON b.id = t.buyer_user_id JOIN users s ON s.id = t.seller_user_id
            ORDER BY t.created_at DESC LIMIT 300
        `).all();
        const events = db.prepare("SELECT actor_user_id AS actorUserId, actor_role AS actorRole, action, details, created_at AS createdAt FROM game_account_transaction_events WHERE transaction_id = ? ORDER BY created_at ASC, id ASC");
        const messages = db.prepare("SELECT sender_role AS senderRole, message, created_at AS createdAt FROM game_account_transaction_messages WHERE transaction_id = ? ORDER BY created_at ASC, id ASC");
        const proofs = db.prepare("SELECT id, submitted_role AS submittedRole, proof_type AS proofType, sha256, mime_type AS mimeType, size_bytes AS sizeBytes, review_status AS reviewStatus, rejection_reason AS rejectionReason, created_at AS createdAt FROM game_account_transaction_proofs WHERE transaction_id = ? ORDER BY created_at ASC, id ASC");
        const key = resolveKey();
        const decrypt = value => key ? decryptField(value, key) : "";
        const accounting = summarizeAccountTransactions(rows);
        return res.json({ success: true, accounting, transactions: rows.map(row => {
            const bankName = decrypt(row.seller_bank_name), accountName = decrypt(row.seller_bank_account_name), accountNumber = decrypt(row.seller_bank_account_number);
            return ({
            id: row.id, publicRef: row.public_ref, listingId: row.listing_id, listingTitle: row.listing_title, game: row.game,
            buyer: { id: row.buyer_user_id, name: row.buyer_name, email: row.buyer_email, phone: row.buyer_phone },
            seller: { id: row.seller_user_id, name: row.seller_name, email: row.seller_email, phone: row.status === "awaiting_manual_payout" ? row.seller_phone : null },
            salePriceNgn: row.sale_price_ngn, platformFeeNgn: row.platform_fee_ngn, sellerPayoutNgn: row.seller_payout_ngn,
            status: row.status, sellerMarkedDone: Number(row.seller_marked_done || 0) === 1, buyerMarkedDone: Number(row.buyer_marked_done || 0) === 1,
            handoverProofIds: safeJsonArray(row.handover_proof_ids_json), buyerProofIds: safeJsonArray(row.buyer_proof_ids_json),
            adminReleasedBy: row.payout_released_by || null, adminReleasedAt: row.payout_released_at || null,
            transferReference: row.transfer_reference, receiptEvidenceRef: row.receipt_evidence_ref,
            bankCreditReference: row.bank_credit_reference, paymentVerificationNote: row.payment_verification_note,
            expiresAt: row.expires_at || null, refundStatus: row.refund_status || 'none', refundReason: row.refund_reason || null,
            refundRequestedAt: row.refund_requested_at || null, refundReference: row.refund_reference || null, refundedAt: row.refunded_at || null,
            companyBank: { companyName: row.company_display_name || "HIRO OFFICIAL STORE", bankName: row.company_bank_name, accountName: row.company_account_name, accountNumber: row.company_account_number },
            sellerBankMasked: true,
            sellerBank: { bankName: "Locked · reveal after handover approval", accountName: "Locked · reveal after handover approval", accountLast4: accountNumber ? accountNumber.slice(-4) : null },
            sellerBankVerifiedAt: row.seller_bank_verified_at || null,
            sellerBankVerifiedLast4: row.seller_bank_verified_last4 || null,
            sellerBankVerificationNote: row.seller_bank_verification_note || null,
            finalApprovalNote: row.final_approval_note || null,
            payoutApprovedAt: row.payout_approved_at || null,
            payoutApprovalNote: row.payout_approval_note || null,
            payoutHoldActive: Number(row.payout_hold_active||0) === 1,
            payoutHoldReason: row.payout_hold_reason || null,
            payoutHoldAt: row.payout_hold_at || null,
            chatStrikes: Number(row.chat_strikes || 0),
            payoutReceiptRef: row.payout_receipt_ref || null, payoutReceiptSha256: row.payout_receipt_sha256 || null, payoutReceiptUploadedAt: row.payout_receipt_uploaded_at || null,
            disputeReason: row.dispute_reason, payoutReference: row.payout_reference,
            events: events.all(row.id), messages: messages.all(row.id), proofs: proofs.all(row.id)
        }); }) });
    });

    app.patch("/api/admin/game-account-transactions/:id", requireMasterAdmin, (req, res) => {
        try {
            const id = Number(req.params.id), row = Number.isSafeInteger(id) && id > 0 ? getTransaction(id) : null;
            if (!row) return res.status(404).json({ success: false, message: "Transaction not found." });
            const action = String(req.body?.action || "").trim();
            const stamp = now();
            let identityMismatch = null;
            const update = db.transaction(() => {
                if (action === "confirm_payment") {
                    if (row.status !== "awaiting_admin_payment_verification") throw new Error("Only transactions awaiting payment verification can be confirmed.");
                    const bankCreditReference = String(req.body?.bankCreditReference || "").trim().slice(0, 160);
                    const verificationNote = String(req.body?.verificationNote || "").trim().slice(0, 1000);
                    if (bankCreditReference.length < 4 || verificationNote.length < 10) {
                        throw new Error("Enter the actual HIRO OFFICIAL STORE bank-credit reference and a verification note of at least 10 characters before confirming funds.");
                    }
                    const handoverDeadline = new Date(Date.parse(stamp) + 24 * 60 * 60 * 1000).toISOString();
                    db.prepare("UPDATE game_account_transactions SET status = 'paid_in_escrow', payment_verified_by = ?, payment_verified_at = ?, bank_credit_reference = ?, payment_verification_note = ?, handover_deadline_at = ?, updated_at = ? WHERE id = ?")
                        .run(req.session.userId, stamp, bankCreditReference, verificationNote, handoverDeadline, stamp, id);
                    db.prepare("INSERT OR IGNORE INTO game_account_escrow_rooms (transaction_id, room_status, created_at) VALUES (?, 'open', ?)").run(id, stamp);
                } else if (action === "final_approve") {
                    if (row.refund_status === "requested") throw new Error("Final approval is blocked while a buyer refund request is under review.");
                    if (row.status !== "pending_admin_release" || Number(row.seller_marked_done || 0) !== 1 || Number(row.buyer_marked_done || 0) !== 1) throw new Error("Master Admin handover review requires both seller and buyer completion confirmations.");
                    const proofCounts = db.prepare("SELECT submitted_role, COUNT(*) AS count FROM game_account_transaction_proofs WHERE transaction_id = ? GROUP BY submitted_role").all(id);
                    if (!proofCounts.some(item => item.submitted_role === "seller" && Number(item.count) > 0) || !proofCounts.some(item => item.submitted_role === "buyer" && Number(item.count) > 0)) throw new Error("Both buyer and seller must upload at least one direct image proof before handover approval.");
                    const approvalNote = String(req.body?.approvalNote || "").trim().slice(0, 1000);
                    if (approvalNote.length < 10) throw new Error("Record a review note of at least 10 characters before approving seller payout.");
                    db.prepare("UPDATE game_account_transactions SET status = 'awaiting_manual_payout', final_approved_by = ?, final_approved_at = ?, final_approval_note = ?, admin_handover_approved_by = ?, admin_handover_approved_at = ?, payout_approved_by = ?, payout_approved_at = ?, payout_approval_note = ?, updated_at = ? WHERE id = ?").run(req.session.userId, stamp, approvalNote, req.session.userId, stamp, req.session.userId, stamp, approvalNote, stamp, id);
                } else if (action === "verify_seller_bank") {
                    if (row.status !== "awaiting_manual_payout") throw new Error("Seller bank details can be verified only after Master Admin approves the handover.");
                    if (Number(row.payout_hold_active||0) === 1) throw new Error("Remove the payout hold before verifying payout eligibility.");
                    const accountLast4 = String(req.body?.accountLast4 || "").replace(/\D/g,"").slice(-4);
                    const verifiedBankName = String(req.body?.verifiedBankName || "").trim();
                    const verifiedAccountName = String(req.body?.verifiedAccountName || "").trim();
                    const verificationNote = String(req.body?.verificationNote || "").trim().slice(0,1000);
                    const key = resolveKey();
                    if (!key) throw new Error("Seller bank encryption key is unavailable. Bank verification is locked.");
                    const actualBankName = decryptField(row.seller_bank_name,key);
                    const actualName = decryptField(row.seller_bank_account_name,key);
                    const actualNumber = decryptField(row.seller_bank_account_number,key);
                    const bankMatch = verifySellerBankMatch({ storedBankName: actualBankName, verifiedBankName, storedAccountName: actualName, storedAccountNumber: actualNumber, accountLast4, verifiedAccountName, verificationNote });
                    if (!bankMatch.ok) throw new Error(bankMatch.reason);
                    const identityMatch = checkPayoutIdentityName(db, row.seller_user_id, verifiedAccountName);
                    if (!identityMatch.ok) {
                        identityMismatch = identityMatch.reason;
                        db.prepare("UPDATE game_account_transactions SET payout_hold_active=1,payout_hold_reason=?,payout_hold_by=?,payout_hold_at=?,payout_approved_by=NULL,payout_approved_at=NULL,updated_at=? WHERE id=?")
                            .run(identityMismatch,req.session.userId,stamp,stamp,id);
                        audit.run(id, req.session.userId, "admin", "seller_bank_identity_mismatch", identityMismatch, stamp);
                    } else {
                        db.prepare("UPDATE game_account_transactions SET seller_bank_verified_by=?,seller_bank_verified_at=?,seller_bank_verified_last4=?,seller_bank_verification_note=?,updated_at=? WHERE id=?")
                            .run(req.session.userId,stamp,accountLast4,verificationNote,stamp,id);
                    }
                } else if (action === "approve_payout") {
                    const approvalNote = String(req.body?.approvalNote || "").trim().slice(0,1000);
                    if (row.status !== "awaiting_manual_payout") throw new Error("Manual payout requires Master Admin handover approval.");
                    if (!row.seller_bank_verified_at) throw new Error("Verify the seller's bank account before approving payout.");
                    const identityMatch = requirePayoutIdentityMatch(db, row);
                    if (!identityMatch.ok) throw new Error(identityMatch.reason);
                    if (Number(row.payout_hold_active||0) === 1) throw new Error("Payout is frozen. Resolve the hold before approval.");
                    if (row.refund_status === "requested") throw new Error("Payout is blocked while a refund request is unresolved.");
                    if (approvalNote.length < 10) throw new Error("Record the reason for payout approval in at least 10 characters.");
                    db.prepare("UPDATE game_account_transactions SET payout_approved_by=?,payout_approved_at=?,payout_approval_note=?,updated_at=? WHERE id=?")
                        .run(req.session.userId,stamp,approvalNote,stamp,id);
                } else if (action === "hold_payout") {
                    const holdReason = String(req.body?.holdReason || "").trim().slice(0,1000);
                    if (!["awaiting_manual_payout","final_approved","payout_pending"].includes(row.status)) throw new Error("A payout hold can be placed only on an approved payout.");
                    if (holdReason.length < 10) throw new Error("Enter a clear hold/freeze reason of at least 10 characters.");
                    db.prepare("UPDATE game_account_transactions SET payout_hold_active=1,payout_hold_reason=?,payout_hold_by=?,payout_hold_at=?,payout_approved_by=NULL,payout_approved_at=NULL,payout_approval_note=NULL,updated_at=? WHERE id=?")
                        .run(holdReason,req.session.userId,stamp,stamp,id);
                } else if (action === "release_payout_hold") {
                    const releaseReason = String(req.body?.releaseReason || "").trim().slice(0,1000);
                    if (Number(row.payout_hold_active||0) !== 1) throw new Error("This payout has no active hold.");
                    if (releaseReason.length < 10) throw new Error("Record why the payout hold is being lifted.");
                    db.prepare("UPDATE game_account_transactions SET payout_hold_active=0,payout_hold_reason=NULL,payout_hold_by=NULL,payout_hold_at=NULL,updated_at=? WHERE id=?").run(stamp,id);
                } else if (action === "release_payout") {
                    const payoutReference = String(req.body?.payoutReference || "").trim().slice(0, 160);
                    const payoutReceiptRef = String(req.body?.payoutReceiptRef || "").trim().slice(0, 500);
                    if (row.refund_status === "requested") throw new Error("Seller payout is blocked while a buyer refund request is under review.");
                    if (row.status !== "awaiting_manual_payout") throw new Error("Manual bank payout is available only after Master Admin approves handover.");
                    if (!row.seller_bank_verified_at) throw new Error("Seller bank verification is required before payout.");
                    const identityMatch = requirePayoutIdentityMatch(db, row);
                    if (!identityMatch.ok) throw new Error(identityMatch.reason);
                    if (!row.payout_approved_at) throw new Error("A second manual payout approval is required before release.");
                    if (Number(row.payout_hold_active||0) === 1) throw new Error("This payout is frozen. Resolve the hold before release.");
                    if (payoutReference.length < 4) throw new Error("Record the actual manual bank payout reference.");
                    if (!row.payout_receipt_storage_key) throw new Error("Upload the actual bank transfer receipt image before completing this payout.");
                    db.prepare("UPDATE game_account_transactions SET status = 'completed', payout_reference = ?, payout_released_by = ?, payout_released_at = ?, platform_fee_recorded_at = ?, updated_at = ? WHERE id = ?").run(payoutReference,req.session.userId,stamp,stamp,stamp,id);
                    db.prepare("UPDATE game_account_listings SET status = 'sold', updated_at = ? WHERE id = ? AND status = 'reserved'").run(stamp, row.listing_id);
                    db.prepare("UPDATE game_account_escrow_rooms SET room_status = 'closed', closed_at = ? WHERE transaction_id = ? AND room_status = 'open'").run(stamp, id);
                } else if (action === "reject_refund") {
                    const rejectionNote = String(req.body?.rejectionNote || "").trim().slice(0, 1000);
                    if (row.refund_status !== "requested") throw new Error("There is no pending buyer refund request to reject.");
                    if (!hasVerifiedBankCredit(row) || rejectionNote.length < 10) throw new Error("Record a reason of at least 10 characters after reviewing the verified incoming payment.");
                    db.prepare("UPDATE game_account_transactions SET refund_status = 'rejected', updated_at = ? WHERE id = ?").run(stamp, id);
                } else if (action === "confirm_refund") {
                    const refundNote = String(req.body?.refundNote || "").trim().slice(0, 1000);
                    if (!hasVerifiedBankCredit(row)) throw new Error("Refund cannot be credited without verified incoming bank-credit evidence.");
                    if (row.refund_status !== "requested" && row.status !== "disputed") throw new Error("A buyer refund request or an active dispute is required.");
                    if (refundNote.length < 10) throw new Error("Record a refund decision note of at least 10 characters.");
                    postWalletEntry(db, { userId: row.buyer_user_id, eventType: "refund_credit", bucket: "available", amountNgn: Number(row.sale_price_ngn), idempotencyKey: "hiro-account-refund:" + id, reference: row.public_ref, description: "Game account escrow refund · " + row.public_ref, metadata: { transactionId: id, platformFeeNgn: 0, sellerPayoutNgn: 0 }, createdAt: stamp });
                    db.prepare("UPDATE game_account_transactions SET status = 'refunded', refund_status = 'completed', platform_fee_ngn = 0, seller_payout_ngn = 0, platform_fee_recorded_at = NULL, refund_reference = ?, refunded_at = ?, refund_reason = COALESCE(refund_reason, ?), payout_hold_active = 1, payout_hold_reason = 'Refund completed to buyer Hiro Balance', updated_at = ? WHERE id = ?")
                        .run("HIRO-BALANCE:" + row.public_ref, stamp, refundNote, stamp, id);
                    db.prepare("UPDATE game_account_listings SET status = 'approved', updated_at = ? WHERE id = ? AND status = 'reserved'").run(stamp, row.listing_id);
                    db.prepare("UPDATE game_account_escrow_rooms SET room_status = 'closed', closed_at = ? WHERE transaction_id = ? AND room_status = 'open'").run(stamp, id);
                } else if (action === "resolve_dispute") {
                    if (row.status !== "disputed") throw new Error("Only disputed transactions can be resolved.");
                    const resolution = String(req.body?.resolution || "").trim().slice(0, 1000);
                    const outcome = String(req.body?.outcome || "").trim();
                    if (resolution.length < 10 || !["resume", "cancel"].includes(outcome)) throw new Error("Provide a resolution and choose resume or cancel.");
                    if (outcome === "resume" && !hasVerifiedBankCredit(row)) {
                        throw new Error("Cannot resume this transaction: verified bank-credit evidence is missing. Confirm the actual bank credit before any seller handover or payout can proceed.");
                    }
                    if (outcome === "cancel") {
                        if (!hasVerifiedBankCredit(row)) throw new Error("A disputed transaction can be refunded only after incoming company funds were independently verified.");
                        postWalletEntry(db, { userId: row.buyer_user_id, eventType: "refund_credit", bucket: "available", amountNgn: Number(row.sale_price_ngn), idempotencyKey: "hiro-account-refund:" + id, reference: row.public_ref, description: "Game account escrow refund · " + row.public_ref, metadata: { transactionId: id, platformFeeNgn: 0, sellerPayoutNgn: 0 }, createdAt: stamp });
                        db.prepare("UPDATE game_account_transactions SET status = 'refunded', refund_status = 'completed', platform_fee_ngn = 0, seller_payout_ngn = 0, platform_fee_recorded_at = NULL, refund_reference = ?, refunded_at = ?, dispute_reason = ?, payout_hold_active = 1, payout_hold_reason = 'Refund completed to buyer Hiro Balance', updated_at = ? WHERE id = ?")
                            .run("HIRO-BALANCE:" + row.public_ref, stamp, resolution, stamp, id);
                        db.prepare("UPDATE game_account_listings SET status = 'approved', updated_at = ? WHERE id = ? AND status = 'reserved'").run(stamp, row.listing_id);
                        db.prepare("UPDATE game_account_escrow_rooms SET room_status = 'closed', closed_at = ? WHERE transaction_id = ? AND room_status = 'open'").run(stamp, id);
                    } else {
                        db.prepare("UPDATE game_account_transactions SET status = CASE WHEN seller_marked_done = 1 AND buyer_marked_done = 1 THEN 'pending_admin_release' WHEN seller_marked_done = 1 THEN 'seller_handover_complete' WHEN buyer_marked_done = 1 THEN 'buyer_confirmed' ELSE 'transfer_in_progress' END, refund_status = CASE WHEN refund_status = 'requested' THEN 'rejected' ELSE refund_status END, payout_hold_active = 0, payout_hold_reason = NULL, payout_hold_by = NULL, payout_hold_at = NULL, dispute_reason = ?, dispute_reason_code = NULL, updated_at = ? WHERE id = ?").run(resolution, stamp, id);
                    }
                } else {
                    throw new Error("Unsupported admin transaction action.");
                }
                const eventDetails = ["verify_seller_bank","approve_payout","hold_payout","release_payout_hold"].includes(action)
                    ? JSON.stringify({ ...req.body, sellerBankAccountNumber: undefined, method: action === "verify_seller_bank" ? "Manual independent bank verification" : "Admin payout control" })
                    : action === "release_payout"
                        ? JSON.stringify({ payoutReference: String(req.body?.payoutReference || "").trim(), payoutReceiptSha256: row.payout_receipt_sha256 || null, method: "Manual bank transfer confirmed by Master Admin" })
                    : action === "final_approve"
                    ? JSON.stringify({ approvalNote: String(req.body?.approvalNote || "").trim(), decision: "Master Admin approved handover after dual confirmation; seller bank details unlocked for manual payout" })
                    : action === "confirm_payment"
                    ? JSON.stringify({ bankCreditReference: String(req.body?.bankCreditReference || "").trim(), verificationNote: String(req.body?.verificationNote || "").trim(), method: "Manual HIRO OFFICIAL STORE company bank statement/app verification" })
                    : action === "confirm_refund"
                        ? JSON.stringify({ refundReference: String(req.body?.refundReference || "").trim(), refundNote: String(req.body?.refundNote || "").trim(), method: "Full buyer refund credited to Hiro Balance; zero seller payout and zero platform fee" })
                        : action === "reject_refund"
                            ? JSON.stringify({ rejectionNote: String(req.body?.rejectionNote || "").trim(), method: "Admin refund-request review" })
                            : action === "resolve_dispute"
                            ? JSON.stringify({ resolution: String(req.body?.resolution || "").trim(), outcome: String(req.body?.outcome || ""), refundReference: String(req.body?.refundReference || "").trim() })
                            : String(req.body?.payoutReference || "Admin reviewed transaction.");
                audit.run(id, req.session.userId, "admin", action, eventDetails, stamp);
            });
            update();
            if (identityMismatch) return res.status(409).json({ success: false, code: "SELLER_BANK_IDENTITY_MISMATCH", payoutFrozen: true, message: identityMismatch });
            return res.json({ success: true, message: "Transaction updated." });
        } catch (error) {
            return res.status(409).json({ success: false, message: error.message || "Unable to update transaction." });
        }
    });

    app.post("/api/admin/game-account-transactions/:id/payout-bank-details/reveal", requireMasterAdmin, (req,res) => {
        try {
            const id=Number(req.params.id),row=Number.isSafeInteger(id)&&id>0?getTransaction(id):null;
            if(!row)return res.status(404).json({success:false,message:"Transaction not found."});
            if (row.status !== "awaiting_manual_payout" || !row.admin_handover_approved_at || Number(row.payout_hold_active || 0) === 1 || row.refund_status === "requested") return res.status(409).json({success:false,message:"Seller bank details unlock only after Master Admin approves handover and no payout hold is active."});
            const reason=String(req.body?.reason||"").trim().slice(0,500);
            if(reason.length<10)return res.status(400).json({success:false,message:"Enter a reason of at least 10 characters to reveal seller bank details."});
            const key=resolveKey();if(!key)return res.status(503).json({success:false,message:"Seller bank encryption key is unavailable."});
            const details={bankName:decryptField(row.seller_bank_name,key),accountName:decryptField(row.seller_bank_account_name,key),accountNumber:decryptField(row.seller_bank_account_number,key)};
            if(!details.bankName||!details.accountName||!details.accountNumber)return res.status(409).json({success:false,message:"Encrypted seller bank details could not be decrypted."});
            audit.run(id,req.session.userId,"admin","seller_payout_bank_details_revealed",JSON.stringify({reason,accountLast4:details.accountNumber.slice(-4)}),now());
            return res.json({success:true,details});
        }catch(error){return res.status(500).json({success:false,message:"Unable to reveal seller payout details."});}
    });

    app.get("/api/admin/game-account-bank-settings", requireMasterAdmin, (req, res) => {
        return res.json({ success: true, bank: {
            bankName: getSetting("account_sale_company_bank_name", ""),
            accountName: getSetting("account_sale_company_account_name", ""),
            accountNumber: getSetting("account_sale_company_account_number", ""),
            confirmed: getSetting("account_sale_company_bank_confirmed", "false") === "true"
        }});
    });

    app.put("/api/admin/game-account-bank-settings", requireMasterAdmin, (req, res) => {
        const bankName = String(req.body?.bankName || "").trim().slice(0, 100);
        const accountName = String(req.body?.accountName || "").trim().slice(0, 120);
        const accountNumber = String(req.body?.accountNumber || "").replace(/\s+/g, "").slice(0, 30);
        if (!bankName || accountName.length < 3 || !/^\d{10,30}$/.test(accountNumber)) {
            return res.status(400).json({ success: false, message: "Enter a bank name, account name and valid account number." });
        }
        setSetting("account_sale_company_bank_name", bankName);
        setSetting("account_sale_company_account_name", accountName);
        setSetting("account_sale_company_account_number", accountNumber);
        const confirmed = req.body?.confirmed === true;
        setSetting("account_sale_company_bank_confirmed", confirmed ? "true" : "false");
        db.prepare("INSERT INTO admin_activity_log (admin_id, admin_email, action, method, path, created_at) SELECT id, email, 'Updated game-account company bank details', 'PUT', '/api/admin/game-account-bank-settings', ? FROM users WHERE id = ?").run(now(), req.session.userId);
        return res.json({ success: true, message: "Company bank transfer details saved." });
    });

    function getSetting(key, fallback) {
        const row = db.prepare("SELECT value FROM store_settings WHERE key = ?").get(key);
        return row ? row.value : fallback;
    }
    function setSetting(key, value) {
        db.prepare("INSERT INTO store_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, String(value));
    }
}

module.exports = { mountGameAccountTransactionRoutes, canOpenDispute, hasVerifiedBankCredit, hasOffPlatformContact };
