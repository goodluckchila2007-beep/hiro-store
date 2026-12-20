"use strict";

const { decryptSensitiveField } = require("./sensitive-data");

const {
    ensureGameAccountTransactionSchema,
    getParticipantRole,
    createGameAccountTransaction
} = require("./game-account-transactions");

function canOpenDispute(row) {
    return Boolean(row?.payment_verified_at && row?.bank_credit_reference &&
        ["funds_confirmed", "seller_handover_complete", "buyer_confirmed", "final_approved", "disputed"].includes(row.status));
}

function resolveDisputeOutcome(row, outcome) {
    if (!["resume", "cancel"].includes(outcome)) throw new Error("Choose resume or cancel.");
    if (outcome === "resume") {
        if (!row?.payment_verified_at || !row?.bank_credit_reference) throw new Error("A disputed transaction cannot resume until the incoming bank credit has been independently verified and recorded.");
        return { status: "funds_confirmed", refundStatus: row.refund_status || "not_required", releaseListing: false };
    }
    if (row?.payment_verified_at) return { status: "refund_pending", refundStatus: "pending", releaseListing: false };
    return { status: "cancelled", refundStatus: "not_required", releaseListing: true };
}

function mountGameAccountTransactionRoutes(app, db, requireAdmin, isStorefrontInMaintenance = () => false) {
    ensureGameAccountTransactionSchema(db);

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
        salePriceNgn: row.sale_price_ngn, platformFeeNgn: row.platform_fee_ngn,
        sellerPayoutNgn: row.seller_payout_ngn, status: row.status,
        companyBank: role === "buyer" ? {
            bankName: row.company_bank_name, accountName: row.company_account_name,
            accountNumber: row.company_account_number
        } : undefined,
        sellerPayout: role === "seller" ? {
            bankName: decryptSensitiveField(row.seller_bank_name), accountName: decryptSensitiveField(row.seller_bank_account_name),
            accountNumber: decryptSensitiveField(row.seller_bank_account_number)
        } : undefined,
        transferReference: role === "buyer" || role === "seller" ? row.transfer_reference : undefined,
        receiptEvidenceRef: role === "buyer" || role === "seller" ? row.receipt_evidence_ref : undefined,
        payoutReference: row.payout_reference || null,
        refundStatus: row.refund_status || "not_required",
        refundReference: row.refund_reference || null,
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
            if (isStorefrontInMaintenance()) return res.status(503).json({ success: false, message: "HIRO STORE is temporarily in maintenance. Please try again later." });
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
                    bankName: getSetting("account_sale_company_bank_name", ""),
                    accountName: getSetting("account_sale_company_account_name", ""),
                    accountNumber: getSetting("account_sale_company_account_number", "")
                },
                now: now()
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
        return res.json({ success: true, transaction: publicTransaction(row, role), messages });
    });

    app.post("/api/game-account-transactions/:id/messages", (req, res) => {
        const id = Number(req.params.id), row = Number.isSafeInteger(id) && id > 0 ? getTransaction(id) : null;
        if (!row) return res.status(404).json({ success: false, message: "Transaction not found." });
        const role = participant(req, res, row);
        if (!role) return;
        if (!["funds_confirmed", "seller_handover_complete", "buyer_confirmed", "disputed"].includes(row.status)) return res.status(409).json({ success: false, message: "The private transaction room opens only after HIRO STORE confirms receipt of funds." });
        const message = String(req.body?.message || "").trim();
        if (!message || message.length > 3000) return res.status(400).json({ success: false, message: "Enter a message of 1–3,000 characters." });
        const stamp = now();
        db.prepare("INSERT INTO game_account_transaction_messages (transaction_id, sender_user_id, sender_role, message, created_at) VALUES (?, ?, ?, ?, ?)").run(id, req.session.userId, role, message, stamp);
        db.prepare("UPDATE game_account_transactions SET updated_at = ? WHERE id = ?").run(stamp, id);
        audit.run(id, req.session.userId, role, "room_message", "Private transaction message recorded.", stamp);
        return res.status(201).json({ success: true, message: "Message sent." });
    });

    app.post("/api/game-account-transactions/:id/handover-complete", (req, res) => {
        const id = Number(req.params.id), row = Number.isSafeInteger(id) && id > 0 ? getTransaction(id) : null;
        if (!row) return res.status(404).json({ success: false, message: "Transaction not found." });
        const role = participant(req, res, row);
        if (!role) return;
        if (role !== "seller") return res.status(403).json({ success: false, message: "Only the seller can confirm account handover." });
        if (row.status !== "funds_confirmed") return res.status(409).json({ success: false, message: "Handover can be marked only after admin confirms the buyer's payment." });
        const stamp = now();
        db.prepare("UPDATE game_account_transactions SET status = 'seller_handover_complete', updated_at = ? WHERE id = ? AND status = 'funds_confirmed'").run(stamp, id);
        audit.run(id, req.session.userId, "seller", "seller_handover_complete", "Seller marked account handover complete.", stamp);
        return res.json({ success: true, message: "Handover marked complete. The buyer must independently confirm account control." });
    });

    app.post("/api/game-account-transactions/:id/buyer-confirm", (req, res) => {
        const id = Number(req.params.id), row = Number.isSafeInteger(id) && id > 0 ? getTransaction(id) : null;
        if (!row) return res.status(404).json({ success: false, message: "Transaction not found." });
        const role = participant(req, res, row);
        if (!role) return;
        if (role !== "buyer") return res.status(403).json({ success: false, message: "Only the buyer can confirm receipt and control." });
        if (row.status !== "seller_handover_complete") return res.status(409).json({ success: false, message: "The seller must first mark handover complete." });
        const stamp = now();
        db.prepare("UPDATE game_account_transactions SET status = 'buyer_confirmed', updated_at = ? WHERE id = ? AND status = 'seller_handover_complete'").run(stamp, id);
        audit.run(id, req.session.userId, "buyer", "buyer_confirmed_receipt", "Buyer independently confirmed account receipt and control.", stamp);
        return res.json({ success: true, message: "Your confirmation is recorded. HIRO STORE must complete final review before payout." });
    });

    app.post("/api/game-account-transactions/:id/dispute", (req, res) => {
        const id = Number(req.params.id), row = Number.isSafeInteger(id) && id > 0 ? getTransaction(id) : null;
        if (!row) return res.status(404).json({ success: false, message: "Transaction not found." });
        const role = participant(req, res, row);
        if (!role) return;
        if (["payout_released", "cancelled", "refund_pending"].includes(row.status)) return res.status(409).json({ success: false, message: "This transaction can no longer be disputed here." });
        if (!canOpenDispute(row)) {
            return res.status(409).json({ success: false, message: "A dispute can be opened only after HIRO STORE has independently verified the buyer's incoming bank credit." });
        }
        const reason = String(req.body?.reason || "").trim().slice(0, 1500);
        if (reason.length < 10) return res.status(400).json({ success: false, message: "Describe the dispute in at least 10 characters." });
        const stamp = now();
        db.prepare("UPDATE game_account_transactions SET status = 'disputed', dispute_reason = ?, updated_at = ? WHERE id = ?").run(reason, stamp, id);
        audit.run(id, req.session.userId, role, "dispute_opened", reason, stamp);
        return res.json({ success: true, message: "Dispute opened. Payout is paused pending admin resolution." });
    });

    app.get("/api/admin/game-account-transactions", requireAdmin, (req, res) => {
        const rows = db.prepare(`
            SELECT t.*, b.name AS buyer_name, b.email AS buyer_email, b.phone AS buyer_phone,
                   s.name AS seller_name, s.email AS seller_email, s.phone AS seller_phone
            FROM game_account_transactions t
            JOIN users b ON b.id = t.buyer_user_id JOIN users s ON s.id = t.seller_user_id
            ORDER BY t.created_at DESC LIMIT 300
        `).all();
        const events = db.prepare("SELECT actor_user_id AS actorUserId, actor_role AS actorRole, action, details, created_at AS createdAt FROM game_account_transaction_events WHERE transaction_id = ? ORDER BY created_at ASC, id ASC");
        return res.json({ success: true, transactions: rows.map(row => ({
            id: row.id, publicRef: row.public_ref, listingId: row.listing_id, listingTitle: row.listing_title, game: row.game,
            buyer: { id: row.buyer_user_id, name: row.buyer_name, email: row.buyer_email, phone: row.buyer_phone },
            seller: { id: row.seller_user_id, name: row.seller_name, email: row.seller_email, phone: row.seller_phone },
            salePriceNgn: row.sale_price_ngn, platformFeeNgn: row.platform_fee_ngn, sellerPayoutNgn: row.seller_payout_ngn,
            status: row.status, transferReference: row.transfer_reference, receiptEvidenceRef: row.receipt_evidence_ref,
            bankCreditReference: row.bank_credit_reference, paymentVerificationNote: row.payment_verification_note,
            refundStatus: row.refund_status || "not_required", refundReference: row.refund_reference || null,
            companyBank: { bankName: row.company_bank_name, accountName: row.company_account_name, accountNumber: row.company_account_number },
            sellerBank: { bankName: decryptSensitiveField(row.seller_bank_name), accountName: decryptSensitiveField(row.seller_bank_account_name), accountNumber: decryptSensitiveField(row.seller_bank_account_number) },
            disputeReason: row.dispute_reason, payoutReference: row.payout_reference,
            events: events.all(row.id)
        })) });
    });

    app.patch("/api/admin/game-account-transactions/:id", requireAdmin, (req, res) => {
        try {
            const id = Number(req.params.id), row = Number.isSafeInteger(id) && id > 0 ? getTransaction(id) : null;
            if (!row) return res.status(404).json({ success: false, message: "Transaction not found." });
            const action = String(req.body?.action || "").trim();
            const stamp = now();
            const update = db.transaction(() => {
                if (action === "confirm_payment") {
                    if (row.status !== "awaiting_admin_payment_verification") throw new Error("Only transactions awaiting payment verification can be confirmed.");
                    const bankCreditReference = String(req.body?.bankCreditReference || "").trim().slice(0, 160);
                    const verificationNote = String(req.body?.verificationNote || "").trim().slice(0, 1000);
                    if (bankCreditReference.length < 4 || verificationNote.length < 10) {
                        throw new Error("Enter the Moniepoint bank-credit reference and a verification note of at least 10 characters before confirming funds.");
                    }
                    db.prepare("UPDATE game_account_transactions SET status = 'funds_confirmed', payment_verified_by = ?, payment_verified_at = ?, bank_credit_reference = ?, payment_verification_note = ?, updated_at = ? WHERE id = ?")
                        .run(req.session.userId, stamp, bankCreditReference, verificationNote, stamp, id);
                } else if (action === "final_approve") {
                    if (row.status !== "buyer_confirmed") throw new Error("Final approval requires seller handover and the buyer's independent confirmation.");
                    db.prepare("UPDATE game_account_transactions SET status = 'final_approved', final_approved_by = ?, final_approved_at = ?, updated_at = ? WHERE id = ?").run(req.session.userId, stamp, stamp, id);
                } else if (action === "release_payout") {
                    const payoutReference = String(req.body?.payoutReference || "").trim().slice(0, 160);
                    if (row.status !== "final_approved") throw new Error("Payout is blocked until final admin approval.");
                    if (payoutReference.length < 4) throw new Error("Record the manual bank payout reference before marking payout released.");
                    db.prepare("UPDATE game_account_transactions SET status = 'payout_released', payout_reference = ?, payout_released_by = ?, payout_released_at = ?, updated_at = ? WHERE id = ?").run(payoutReference, req.session.userId, stamp, stamp, id);
                    db.prepare("UPDATE game_account_listings SET status = 'sold', updated_at = ? WHERE id = ? AND status = 'reserved'").run(stamp, row.listing_id);
                } else if (action === "resolve_dispute") {
                    if (row.status !== "disputed") throw new Error("Only disputed transactions can be resolved.");
                    const resolution = String(req.body?.resolution || "").trim().slice(0, 1000);
                    const outcome = String(req.body?.outcome || "").trim();
                    if (resolution.length < 10 || !["resume", "cancel"].includes(outcome)) throw new Error("Provide a resolution and choose resume or cancel.");
                    const transition = resolveDisputeOutcome(row, outcome);
                    db.prepare("UPDATE game_account_transactions SET status = ?, refund_status = ?, dispute_reason = ?, updated_at = ? WHERE id = ?")
                        .run(transition.status, transition.refundStatus, resolution, stamp, id);
                    if (transition.releaseListing) {
                        db.prepare("UPDATE game_account_listings SET status = 'approved', updated_at = ? WHERE id = ? AND status = 'reserved'").run(stamp, row.listing_id);
                    }
                } else if (action === "record_refund") {
                    if (row.status !== "refund_pending" || row.refund_status !== "pending") throw new Error("Only a verified-payment dispute awaiting refund can be marked refunded.");
                    const refundReference = String(req.body?.refundReference || "").trim().slice(0, 160);
                    if (refundReference.length < 4) throw new Error("Record the actual outgoing bank refund reference before closing this transaction.");
                    db.prepare("UPDATE game_account_transactions SET status = 'cancelled', refund_status = 'refunded', refund_reference = ?, refund_recorded_by = ?, refund_recorded_at = ?, updated_at = ? WHERE id = ?")
                        .run(refundReference, req.session.userId, stamp, stamp, id);
                    db.prepare("UPDATE game_account_listings SET status = 'suspended', updated_at = ? WHERE id = ? AND status = 'reserved'").run(stamp, row.listing_id);
                } else {
                    throw new Error("Unsupported admin transaction action.");
                }
                const eventDetails = action === "confirm_payment"
                    ? JSON.stringify({ bankCreditReference: String(req.body?.bankCreditReference || "").trim(), verificationNote: String(req.body?.verificationNote || "").trim(), method: "Manual Moniepoint bank statement/app verification" })
                    : action === "record_refund" ? String(req.body?.refundReference || "").trim()
                    : String(req.body?.resolution || req.body?.payoutReference || "Admin reviewed transaction.");
                audit.run(id, req.session.userId, "admin", action, eventDetails, stamp);
            });
            update();
            return res.json({ success: true, message: "Transaction updated." });
        } catch (error) {
            return res.status(409).json({ success: false, message: error.message || "Unable to update transaction." });
        }
    });

    app.get("/api/admin/game-account-bank-settings", requireAdmin, (req, res) => {
        return res.json({ success: true, bank: {
            bankName: getSetting("account_sale_company_bank_name", ""),
            accountName: getSetting("account_sale_company_account_name", ""),
            accountNumber: getSetting("account_sale_company_account_number", ""),
            confirmed: getSetting("account_sale_company_bank_confirmed", "false") === "true"
        }});
    });

    app.put("/api/admin/game-account-bank-settings", requireAdmin, (req, res) => {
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

module.exports = { mountGameAccountTransactionRoutes, canOpenDispute, resolveDisputeOutcome };
