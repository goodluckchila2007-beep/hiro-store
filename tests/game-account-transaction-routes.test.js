"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { canOpenDispute, resolveDisputeOutcome } = require("../lib/game-account-transaction-routes");

test("unpaid transactions cannot be disputed or resumed into funds-confirmed", () => {
  const unpaid = { status: "awaiting_transfer", payment_verified_at: null, bank_credit_reference: null };
  assert.equal(canOpenDispute(unpaid), false);
  assert.throws(() => resolveDisputeOutcome(unpaid, "resume"), /independently verified/);
  assert.deepEqual(resolveDisputeOutcome(unpaid, "cancel"), {
    status: "cancelled", refundStatus: "not_required", releaseListing: true
  });
});

test("only bank-verified transactions can be disputed and resumed", () => {
  const verified = { status: "funds_confirmed", payment_verified_at: "2026-12-19T10:00:00.000Z", bank_credit_reference: "BANK-REF-1234" };
  assert.equal(canOpenDispute(verified), true);
  const disputed = { ...verified, status: "disputed" };
  assert.equal(canOpenDispute(disputed), false);
  assert.deepEqual(resolveDisputeOutcome(disputed, "resume"), {
    status: "funds_confirmed", refundStatus: "not_required", releaseListing: false
  });
});

test("cancelling a verified dispute requires a refund before releasing the listing", () => {
  const verified = { status: "disputed", payment_verified_at: "2026-12-19T10:00:00.000Z", bank_credit_reference: "BANK-REF-1234" };
  assert.deepEqual(resolveDisputeOutcome(verified, "cancel"), {
    status: "refund_pending", refundStatus: "pending", releaseListing: false
  });
});
