"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  requiresRegionalVerification, isRegionCompatible,
  createPlayerVerificationToken, verifyPlayerVerificationToken
} = require("../lib/player-verification");

const secret = "test-session-secret-with-enough-entropy";
const fields = { player_id: "123456789", server: "1234" };

test("regional categories require exact normalized player-region compatibility", () => {
  assert.equal(requiresRegionalVerification("mobile_legends_indonesia"), true);
  assert.equal(requiresRegionalVerification("mobile_legends_global"), false);
  assert.equal(isRegionCompatible("mobile_legends_indonesia", "Indonesia"), true);
  assert.equal(isRegionCompatible("mobile_legends_indonesia", "ID"), true);
  assert.equal(isRegionCompatible("mobile_legends_indonesia", "Philippines"), false);
  assert.equal(isRegionCompatible("mobile_legends_indonesia", ""), false);
  assert.equal(isRegionCompatible("mobile_legends_global", ""), true);
  assert.equal(isRegionCompatible("mobile_legends_russia", "RU"), true);
  assert.equal(isRegionCompatible("mobile_legends_turkey", "TR"), true);
  assert.equal(isRegionCompatible("mobile_legends_sgmy", "Singapore"), true);
  assert.equal(isRegionCompatible("mobile_legends_sgmy", "Malaysia"), true);
  assert.equal(isRegionCompatible("mobile_legends_sgmy", "Philippines"), false);
  assert.equal(isRegionCompatible("mobile_legends_united_states", "USA"), true);
});

test("player verification token is bound to product, category and exact player details", () => {
  const token = createPlayerVerificationToken({
    productId: "mlbb:diamonds-indonesia:5",
    categoryId: "mobile_legends_indonesia",
    deliveryData: fields,
    region: "Indonesia",
    secret,
    now: 1000,
    ttlMs: 60000
  });
  assert.equal(verifyPlayerVerificationToken(token, {
    productId: "mlbb:diamonds-indonesia:5", categoryId: "mobile_legends_indonesia",
    deliveryData: fields, secret, now: 2000
  }).valid, true);
  assert.equal(verifyPlayerVerificationToken(token, {
    productId: "mlbb:diamonds-indonesia:5", categoryId: "mobile_legends_indonesia",
    deliveryData: { ...fields, player_id: "999999999" }, secret, now: 2000
  }).reason, "player_details_changed");
  assert.equal(verifyPlayerVerificationToken(token, {
    productId: "mlbb:diamonds-philippines:5", categoryId: "mobile_legends_indonesia",
    deliveryData: fields, secret, now: 2000
  }).reason, "product_mismatch");
  assert.equal(verifyPlayerVerificationToken(token, {
    productId: "mlbb:diamonds-indonesia:5", categoryId: "mobile_legends_indonesia",
    deliveryData: fields, secret, now: 62000
  }).reason, "expired");
});

test("tampered or wrong-region tokens are rejected", () => {
  const token = createPlayerVerificationToken({
    productId: "mlbb:diamonds-indonesia:5",
    categoryId: "mobile_legends_indonesia",
    deliveryData: fields,
    region: "Indonesia",
    secret,
    now: 1000
  });
  const [payload, signature] = token.split(".");
  const changed = payload.slice(0, -2) + "aa." + signature;
  assert.equal(verifyPlayerVerificationToken(changed, {
    productId: "mlbb:diamonds-indonesia:5", categoryId: "mobile_legends_indonesia",
    deliveryData: fields, secret, now: 2000
  }).valid, false);
  const wrongRegionToken = createPlayerVerificationToken({
    productId: "mlbb:diamonds-indonesia:5",
    categoryId: "mobile_legends_indonesia",
    deliveryData: fields,
    region: "Philippines",
    secret,
    now: 1000
  });
  assert.equal(verifyPlayerVerificationToken(wrongRegionToken, {
    productId: "mlbb:diamonds-indonesia:5", categoryId: "mobile_legends_indonesia",
    deliveryData: fields, secret, now: 2000
  }).reason, "region_mismatch");
});
