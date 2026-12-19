"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
    normalizeNexusPlayerCheckResponse,
    normalizeNexusPlayerCheckError
} = require("../lib/nexus-player-check-response");

test("verified response returns a bounded player name and confirmed state", () => {
    const result = normalizeNexusPlayerCheckResponse({
        status: "verified",
        username: "Verified Player",
        region: "ID"
    });
    assert.equal(result.checkStatus, "verified");
    assert.equal(result.verified, true);
    assert.equal(result.playerName, "Verified Player");
    assert.equal(result.region, "ID");
});

test("not-found response is an explicit failed account match", () => {
    const result = normalizeNexusPlayerCheckResponse({ status: "not_found" });
    assert.equal(result.checkStatus, "not_found");
    assert.equal(result.verified, false);
    assert.match(result.message, /could not find/i);
});

test("not-verified and check-failed responses remain inconclusive, not false negatives", () => {
    for (const status of ["not_verified", "check_failed"]) {
        const result = normalizeNexusPlayerCheckResponse({ status });
        assert.equal(result.checkStatus, status);
        assert.equal(result.verified, null);
    }
});

test("nested and unknown response shapes are handled safely", () => {
    assert.equal(normalizeNexusPlayerCheckResponse({ data: { status: "verified" } }).checkStatus, "verified");
    const unknown = normalizeNexusPlayerCheckResponse({ status: "unexpected" });
    assert.equal(unknown.checkStatus, "unknown");
    assert.equal(unknown.verified, null);
});

test("unsupported products return a safe non-blocking response", () => {
    const result = normalizeNexusPlayerCheckError({ status: 422 });
    assert.equal(result.httpStatus, 200);
    assert.equal(result.body.checkStatus, "unsupported");
    assert.equal(result.body.verified, null);
});

test("missing credentials and network failures return generic safe errors", () => {
    const missing = normalizeNexusPlayerCheckError(new Error("NEXUS_PRODUCTION_SHOP_TOKEN is required."));
    assert.equal(missing.body.errorCode, "NEXUS_CONFIG_MISSING");
    const network = normalizeNexusPlayerCheckError(new Error("Could not reach Nexus. Check the connection and retry."));
    assert.equal(network.httpStatus, 502);
    assert.equal(network.body.errorCode, "NEXUS_PLAYER_CHECK_FAILED");
    assert.doesNotMatch(JSON.stringify(network.body), /player_id|server|token/i);
});
