"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { isCsrfExemptPath } = require("../lib/csrf-policy");

test("Monnify webhook endpoint is exempt from browser CSRF tokens", () => {
  assert.equal(isCsrfExemptPath("/api/webhooks/monnify/private-path-secret"), true);
  assert.equal(isCsrfExemptPath("/api/webhooks/nexus"), false);
  assert.equal(isCsrfExemptPath("/api/checkout/monnify/initialize"), false);
  assert.equal(isCsrfExemptPath("/api/admin/payments"), false);
});
