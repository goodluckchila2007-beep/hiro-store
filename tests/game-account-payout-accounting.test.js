"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { verifySellerBankMatch, summarizeAccountTransactions } = require("../lib/game-account-payout-accounting");

test("seller payout bank check requires matching last four digits, exact verified account name and an audit note", () => {
    const valid = { storedBankName: "Example Bank", verifiedBankName: "EXAMPLE BANK", storedAccountName: "Hiro Seller Ltd", storedAccountNumber: "0123456789", accountLast4: "6789", verifiedAccountName: "HIRO SELLER LTD", verificationNote: "Bank name enquiry confirmed the account holder." };
    assert.deepEqual(verifySellerBankMatch(valid), { ok: true });
    assert.equal(verifySellerBankMatch({ ...valid, accountLast4: "1111" }).ok, false);
    assert.equal(verifySellerBankMatch({ ...valid, verifiedBankName: "Other Bank" }).ok, false);
    assert.equal(verifySellerBankMatch({ ...valid, verifiedAccountName: "Another Person" }).ok, false);
    assert.equal(verifySellerBankMatch({ ...valid, verificationNote: "checked" }).ok, false);
});

test("escrow accounting separates seller pending, gross locked funds, available payout and accrued platform fee", () => {
    const rows = [
        { status: "funds_confirmed", sale_price_ngn: 100000, platform_fee_ngn: 10000, seller_payout_ngn: 90000 },
        { status: "disputed", sale_price_ngn: 50000, platform_fee_ngn: 5000, seller_payout_ngn: 45000 },
        { status: "final_approved", sale_price_ngn: 20000, platform_fee_ngn: 2000, seller_payout_ngn: 18000, seller_bank_verified_at: "2026-12-30T00:00:00.000Z" },
        { status: "final_approved", sale_price_ngn: 30000, platform_fee_ngn: 3000, seller_payout_ngn: 27000, seller_bank_verified_at: null },
        { status: "payout_released", sale_price_ngn: 40000, platform_fee_ngn: 4000, seller_payout_ngn: 36000 },
        { status: "refunded", refund_status: "completed", sale_price_ngn: 60000, platform_fee_ngn: 6000, seller_payout_ngn: 54000 },
        { status: "awaiting_transfer", sale_price_ngn: 70000, platform_fee_ngn: 7000, seller_payout_ngn: 63000 }
    ];
    assert.deepEqual(summarizeAccountTransactions(rows), {
        sellerPendingNgn: 135000,
        escrowLockedNgn: 200000,
        availableSellerNgn: 18000,
        platformFeeAccruedNgn: 24000,
        payoutHoldCount: 0,
        payoutHoldNgn: 0
    });
});

test("payout holds remove funds from available balance and remain visible as frozen seller liabilities", () => {
    const rows = [{ status: "final_approved", sale_price_ngn: 10000, platform_fee_ngn: 1000, seller_payout_ngn: 9000, seller_bank_verified_at: "2026-12-30T00:00:00.000Z", payout_hold_active: 1 }];
    const summary = summarizeAccountTransactions(rows);
    assert.equal(summary.availableSellerNgn, 0);
    assert.equal(summary.payoutHoldCount, 1);
    assert.equal(summary.payoutHoldNgn, 9000);
});
