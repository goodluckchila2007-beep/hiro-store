"use strict";

const REVIEW_FIELDS = Object.freeze([
    { flag: "identityVerified", reference: "identityEvidenceRef", label: "identity/KYC verification" },
    { flag: "ownershipVerified", reference: "ownershipEvidenceRef", label: "account ownership verification" },
    { flag: "transferPolicyConfirmed", reference: "transferPolicyEvidenceRef", label: "game transfer-policy confirmation" }
]);

function normalizeEvidenceReference(value) {
    return String(value || "").trim().replace(/[\r\n\t]+/g, " ").slice(0, 180);
}

function evaluateListingApproval(checks = {}) {
    const missing = [];
    for (const field of REVIEW_FIELDS) {
        if (checks[field.flag] !== true) missing.push(field.label + " check");
        if (normalizeEvidenceReference(checks[field.reference]).length < 5) {
            missing.push(field.label + " evidence reference");
        }
    }
    return { allowed: missing.length === 0, missing };
}

module.exports = { REVIEW_FIELDS, normalizeEvidenceReference, evaluateListingApproval };
