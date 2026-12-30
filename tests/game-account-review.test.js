"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { evaluateListingApproval, normalizeEvidenceReference } = require("../lib/game-account-review");

const completeChecks = {
    identityVerified: true, ownershipVerified: true, transferPolicyConfirmed: true,
    rankVerified: true, skinsVerified: true, screenshotsVerified: true,
    identityEvidenceRef: "KYC-CASE-2026-100", ownershipEvidenceRef: "OWN-REVIEW-100",
    transferPolicyEvidenceRef: "https://official-game-policy.example/transfer-rules",
    rankEvidenceRef: "RANK-REVIEW-100", skinEvidenceRef: "SKIN-REVIEW-100",
    screenshotEvidenceRef: "SCREENSHOT-SET-100"
};

test("public approval requires all identity, ownership, transfer, rank, skin and screenshot checks", () => {
    const incomplete = evaluateListingApproval({ ...completeChecks, transferPolicyEvidenceRef: "", rankVerified: false });
    assert.equal(incomplete.allowed, false);
    assert.ok(incomplete.missing.some(item => item.includes("transfer-policy confirmation")));
    assert.ok(incomplete.missing.some(item => item.includes("rank checklist")));
});

test("approval passes only when every checklist item has a non-trivial evidence reference", () => {
    assert.deepEqual(evaluateListingApproval(completeChecks), { allowed: true, missing: [] });
});

test("evidence references are normalized and cannot be whitespace-only", () => {
    assert.equal(normalizeEvidenceReference("  CASE\n  123  "), "CASE 123");
    assert.equal(evaluateListingApproval({ ...completeChecks, identityEvidenceRef: "   " }).allowed, false);
});
