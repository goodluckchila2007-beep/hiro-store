"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { evaluateListingApproval, normalizeEvidenceReference } = require("../lib/game-account-review");

test("public approval requires three distinct completed checks and evidence references", () => {
    const incomplete = evaluateListingApproval({
        identityVerified: true,
        ownershipVerified: true,
        transferPolicyConfirmed: true,
        identityEvidenceRef: "KYC-12345",
        ownershipEvidenceRef: "OWN-12345",
        transferPolicyEvidenceRef: ""
    });
    assert.equal(incomplete.allowed, false);
    assert.ok(incomplete.missing.some(item => item.includes("transfer-policy confirmation")));
});

test("approval passes only when every check has a non-trivial evidence reference", () => {
    const result = evaluateListingApproval({
        identityVerified: true,
        ownershipVerified: true,
        transferPolicyConfirmed: true,
        identityEvidenceRef: "KYC-CASE-2026-100",
        ownershipEvidenceRef: "OWN-REVIEW-100",
        transferPolicyEvidenceRef: "https://official-game-policy.example/transfer-rules"
    });
    assert.deepEqual(result, { allowed: true, missing: [] });
});

test("evidence references are normalized and cannot be whitespace-only", () => {
    assert.equal(normalizeEvidenceReference("  CASE\n  123  "), "CASE 123");
    assert.equal(evaluateListingApproval({ identityVerified: true, ownershipVerified: true, transferPolicyConfirmed: true, identityEvidenceRef: "   ", ownershipEvidenceRef: "OWN-123", transferPolicyEvidenceRef: "https://official-game-policy.example/transfer-rules" }).allowed, false);
});
