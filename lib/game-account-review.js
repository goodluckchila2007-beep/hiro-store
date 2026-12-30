"use strict";

const REVIEW_FIELDS = Object.freeze([
    { flag: "identityVerified", reference: "identityEvidenceRef", label: "identity/KYC verification" },
    { flag: "ownershipVerified", reference: "ownershipEvidenceRef", label: "account ownership verification" },
    { flag: "transferPolicyConfirmed", reference: "transferPolicyEvidenceRef", label: "game transfer-policy confirmation" },
    { flag: "rankVerified", reference: "rankEvidenceRef", label: "rank checklist verification" },
    { flag: "skinsVerified", reference: "skinEvidenceRef", label: "skin checklist verification" },
    { flag: "screenshotsVerified", reference: "screenshotEvidenceRef", label: "screenshot evidence review" }
]);

function normalizeEvidenceReference(value) {
    return String(value || "").trim().replace(/\\s+/g, " ").slice(0, 180);
}

function evaluateListingApproval(checks = {}) {
    const missing = [];
    for (const field of REVIEW_FIELDS) {
        if (checks[field.flag] !== true) missing.push(field.label + " check");
        const reference = normalizeEvidenceReference(checks[field.reference]);
        if (reference.length < 5) {
            missing.push(field.label + " evidence reference");
        } else if (field.reference === "transferPolicyEvidenceRef" && !/^https:\/\//i.test(reference)) {
            missing.push("official HTTPS game transfer-policy URL");
        }
    }
    return { allowed: missing.length === 0, missing };
}

module.exports = { REVIEW_FIELDS, normalizeEvidenceReference, evaluateListingApproval };
