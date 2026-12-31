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
    const paid = new Set(["funds_confirmed", "paid_in_escrow", "transfer_in_progress", "seller_handover_complete", "buyer_confirmed", "pending_admin_release", "disputed", "final_approved", "payout_pending", "payout_released"]);
    const escrow = new Set(["funds_confirmed", "paid_in_escrow", "transfer_in_progress", "seller_handover_complete", "buyer_confirmed", "pending_admin_release", "disputed", "final_approved", "payout_pending"]);
    const nonRefunded = row => row.refund_status !== "completed" && row.status !== "refunded";
    const sum = (items, field) => items.reduce((total, row) => total + Number(row[field] || 0), 0);
    const accountingRows = rows.filter(row => paid.has(row.status) && nonRefunded(row));
    const pendingRows = rows.filter(row => ["funds_confirmed", "paid_in_escrow", "transfer_in_progress", "seller_handover_complete", "buyer_confirmed", "pending_admin_release", "disputed", "payout_pending"].includes(row.status) && nonRefunded(row));
    const escrowRows = rows.filter(row => escrow.has(row.status) && nonRefunded(row));
    const availableRows = rows.filter(row => row.status === "final_approved" && row.refund_status !== "requested" && Number(row.payout_hold_active || 0) !== 1 && Boolean(row.seller_bank_verified_at));
    const heldRows = rows.filter(row => Number(row.payout_hold_active || 0) === 1 && row.status !== "payout_released");
    return {
        sellerPendingNgn: sum(pendingRows, "seller_payout_ngn"),
        escrowLockedNgn: sum(escrowRows, "sale_price_ngn"),
        availableSellerNgn: sum(availableRows, "seller_payout_ngn"),
        platformFeeAccruedNgn: sum(accountingRows, "platform_fee_ngn"),
        payoutHoldCount: heldRows.length,
        payoutHoldNgn: sum(heldRows, "seller_payout_ngn")
    };
}

module.exports = { normalizeAccountName, verifySellerBankMatch, summarizeAccountTransactions };
