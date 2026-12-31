"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { canBuyerRevealVault } = require("../lib/game-account-vault");

const ready = {
  buyer_user_id: 12,
  status: "seller_handover_complete",
  refund_status: "none",
  payment_verified_by: 1,
  payment_verified_at: "2026-12-31T01:00:00.000Z",
  bank_credit_reference: "BANK-REF-123",
  payment_verification_note: "Matched bank credit against statement."
};

test("only the buyer can open the locker after independently verified payment and handover", () => {
  assert.equal(canBuyerRevealVault(ready, 12), true);
  assert.equal(canBuyerRevealVault(ready, 13), false);
  assert.equal(canBuyerRevealVault({ ...ready, status: "funds_confirmed" }, 12), false);
  assert.equal(canBuyerRevealVault({ ...ready, payment_verified_by: null }, 12), false);
  assert.equal(canBuyerRevealVault({ ...ready, refund_status: "requested" }, 12), false);
  assert.equal(canBuyerRevealVault({ ...ready, status: "disputed" }, 12), false);
});
