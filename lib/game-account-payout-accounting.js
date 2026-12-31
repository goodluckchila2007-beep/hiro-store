"use strict";

function normalizeAccountName(value) {
    return String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function verifySellerBankMatch({ storedBankName, verifiedBankName, storedAccountName, storedAccountNumber, accountLast4, verifiedAccountName, verificationNote }) {
    const expectedLast4 = String(storedAccountNumber || "").slice(-4);
    const submittedLast4 = String(accountLast4 || "").replace(/\D/g, "").slice(-4);
    if (submittedLast4.length !== 4 || submittedLast4 !== expectedLast4) {
        return { ok: false, reason: "The last four account digits do not match the encrypted seller bank record." };
    }
    if (!normalizeAccountName(verifiedBankName) || normalizeAccountName(verifiedBankName) !== normalizeAccountName(storedBankName)) {
        return { ok: false, reason: "The independently verified bank name does not match the seller's recorded bank." };
    }
    if (!normalizeAccountName(verifiedAccountName) || normalizeAccountName(verifiedAccountName) !== normalizeAccountName(storedAccountName)) {
        return { ok: false, reason: "The independently verified account name does not match the seller's recorded bank account name." };
    }
    if (String(verificationNote || "").trim().length < 10) {
        return { ok: false, reason: "Record the bank verification method and reference in at least 10 characters." };
    }
    return { ok: true };
}

function summarizeAccountTransactions(rows) {
    const escrowStatuses = new Set(["funds_confirmed", "paid_in_escrow", "transfer_in_progress", "seller_handover_complete", "buyer_confirmed", "pending_admin_release", "disputed", "final_approved", "payout_pending", "awaiting_manual_payout"]);
    const openStatuses = new Set([...escrowStatuses]);
    const completedRows = rows.filter(row => ["completed", "payout_released"].includes(row.status) && row.refund_status !== "completed");
    const pendingRows = rows.filter(row => openStatuses.has(row.status) && row.refund_status !== "completed");
    const escrowRows = pendingRows;
    const heldRows = rows.filter(row => Number(row.payout_hold_active || 0) === 1 && !["completed", "payout_released", "refunded"].includes(row.status));
    const sum = (items, field) => items.reduce((total, row) => total + Number(row[field] || 0), 0);
    return {
        sellerPendingNgn: sum(pendingRows, "seller_payout_ngn"),
        escrowLockedNgn: sum(escrowRows, "sale_price_ngn"),
        // Seller proceeds are never credited to an internal balance. Payout is a manual bank transfer.
        availableSellerNgn: 0,
        platformFeeAccruedNgn: sum(completedRows, "platform_fee_ngn"),
        payoutHoldCount: heldRows.length,
        payoutHoldNgn: sum(heldRows, "seller_payout_ngn")
    };
}

module.exports = { normalizeAccountName, verifySellerBankMatch, summarizeAccountTransactions };
