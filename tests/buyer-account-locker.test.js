"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { canBuyerRevealVault } = require("../lib/game-account-vault");

const ready = {
  buyer_user_id: 12,
  status: "paid_in_escrow",
  refund_status: "none",
  payment_verified_by: 1,
  payment_verified_at: "2026-12-31T01:00:00.000Z",
  bank_credit_reference: "BANK-REF-123",
  payment_verification_note: "Matched bank credit against statement."
};

test("only the buyer can open the locker after independently verified payment and room creation", () => {
  assert.equal(canBuyerRevealVault(ready, 12), true);
  assert.equal(canBuyerRevealVault(ready, 13), false);
  assert.equal(canBuyerRevealVault({ ...ready, status: "awaiting_admin_payment_verification" }, 12), false);
  assert.equal(canBuyerRevealVault({ ...ready, status: "transfer_in_progress" }, 12), true);
  assert.equal(canBuyerRevealVault({ ...ready, payment_verified_by: null }, 12), false);
  assert.equal(canBuyerRevealVault({ ...ready, refund_status: "requested" }, 12), false);
  assert.equal(canBuyerRevealVault({ ...ready, status: "disputed" }, 12), false);
});
