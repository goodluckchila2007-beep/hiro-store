"use strict";

const CSRF_EXEMPT_PREFIXES = Object.freeze([
  "/api/webhooks/nexus/",
  "/api/webhooks/monnify/",
  "/csrf-token",
  "/verify-email",
  "/resend-verification"
]);

function isCsrfExemptPath(path) {
  const value = String(path || "");
  return CSRF_EXEMPT_PREFIXES.some(prefix => value.startsWith(prefix));
}

module.exports = { CSRF_EXEMPT_PREFIXES, isCsrfExemptPath };
