"use strict";

const PAYMENT_STATUS_LABELS = Object.freeze({
    PAID: "Paid",
    PENDING: "Pending",
    INITIALIZING: "Initializing",
    INITIALIZATION_FAILED: "Initialization failed · needs review",
    AMOUNT_MISMATCH: "Amount mismatch · needs review",
    UNKNOWN: "Unknown · needs review",
    FAILED: "Failed",
    EXPIRED: "Expired",
    CANCELLED: "Cancelled",
    REVERSED: "Reversed"
});

function getOrderPaymentStatus(db, orderId, paidAt) {
    const payment = db.prepare("SELECT status FROM monnify_transactions WHERE order_id = ? ORDER BY created_at DESC, id DESC LIMIT 1").get(orderId);
    if (!payment) return paidAt ? "Paid" : "Unconfirmed";
    return PAYMENT_STATUS_LABELS[String(payment.status || "").toUpperCase()] || String(payment.status || "Unconfirmed");
}

module.exports = { PAYMENT_STATUS_LABELS, getOrderPaymentStatus };
