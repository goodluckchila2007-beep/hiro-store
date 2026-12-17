"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { CATEGORIES, getCategory, normalizePlayerFields } = require("../lib/game-categories");

test("all 13 storefront MLBB destinations are known to the backend", () => {
  assert.equal(CATEGORIES.size, 13);
  assert.ok(getCategory("mobile_legends_global"));
  assert.ok(getCategory("mobile_legends_philippines"));
  assert.ok(getCategory("mobile_legends_indonesia"));
  assert.ok(getCategory("mobile_legends_malaysia"));
  assert.ok(getCategory("mobile_legends_sgmy"));
  assert.ok(getCategory("mobile_legends_singapore"));
  assert.ok(getCategory("mobile_legends_brazil"));
  assert.ok(getCategory("mobile_legends_russia"));
  assert.ok(getCategory("mobile_legends_turkey"));
  assert.ok(getCategory("mobile_legends_united_states"));
  assert.ok(getCategory("mobile_legends_vietnam"));
  assert.ok(getCategory("mobile_legends_code_products"));
  assert.ok(getCategory("mobile_legends_unassigned"));
  assert.equal(getCategory("unknown-region"), null);
});

test("normalizes the required player and server account fields", () => {
  assert.deepEqual(
    normalizePlayerFields("mobile_legends_global", { player_id: " 123456 ", server_id: " 1234 " }),
    { player_id: "123456", server_id: "1234" }
  );
});

test("rejects missing, oversized and unexpected account fields", () => {
  assert.throws(() => normalizePlayerFields("mobile_legends_global", { player_id: "123" }), /Server ID is required/);
  assert.throws(() => normalizePlayerFields("mobile_legends_global", { player_id: "x".repeat(121), server_id: "1" }), /120 characters/);
  assert.throws(() => normalizePlayerFields("mobile_legends_global", { player_id: "1", server_id: "2", password: "secret" }), /Unexpected/);
});

test("code and unassigned catalogue destinations cannot collect player/server details", () => {
  assert.deepEqual(getCategory("mobile_legends_code_products").fields, []);
  assert.deepEqual(getCategory("mobile_legends_unassigned").fields, []);
  assert.throws(() => normalizePlayerFields("mobile_legends_code_products", {}), /does not accept/);
  assert.throws(() => normalizePlayerFields("mobile_legends_unassigned", {}), /does not accept/);
});
