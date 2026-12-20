"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { canOpenDispute, hasVerifiedBankCredit } = require("../lib/game-account-transaction-routes");

test("account disputes cannot be opened before independent payment confirmation", () => {
    for (const status of ["awaiting_transfer", "awaiting_admin_payment_verification", "disputed", "cancelled", "payout_released"]) {
        assert.equal(canOpenDispute(status), false, status + " must not be dispute-eligible");
    }
    for (const status of ["funds_confirmed", "seller_handover_complete", "buyer_confirmed", "final_approved", "payout_pending"]) {
        assert.equal(canOpenDispute(status), true, status + " should be dispute-eligible");
    }
});

test("a disputed account transaction can resume only with a recorded verified bank credit", () => {
    assert.equal(hasVerifiedBankCredit({ status: "disputed" }), false);
    assert.equal(hasVerifiedBankCredit({
        payment_verified_by: 1,
        payment_verified_at: "2026-12-20T09:00:00.000Z",
        bank_credit_reference: "MP-12345",
        payment_verification_note: "Matched incoming credit on bank statement."
    }), true);
    for (const missing of [
        { payment_verified_at: "2026-12-20T09:00:00.000Z", bank_credit_reference: "MP-12345", payment_verification_note: "Matched incoming credit on bank statement." },
        { payment_verified_by: 1, bank_credit_reference: "MP-12345", payment_verification_note: "Matched incoming credit on bank statement." },
        { payment_verified_by: 1, payment_verified_at: "2026-12-20T09:00:00.000Z", payment_verification_note: "Matched incoming credit on bank statement." },
        { payment_verified_by: 1, payment_verified_at: "2026-12-20T09:00:00.000Z", bank_credit_reference: "MP-12345" }
    ]) assert.equal(hasVerifiedBankCredit(missing), false);
});
