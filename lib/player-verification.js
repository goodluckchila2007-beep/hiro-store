"use strict";

const crypto = require("node:crypto");

const REGION_ALIASES = Object.freeze({
  id: "indonesia", indo: "indonesia",
  ph: "philippines",
  sg: "singapore",
  my: "malaysia",
  th: "thailand",
  vn: "vietnam",
  br: "brazil",
  ru: "russia",
  tr: "turkey",
  sgmy: "sgmy",
  singaporemalaysia: "sgmy",
  singaporeandmalaysia: "sgmy",
  us: "unitedstates",
  usa: "unitedstates",
  uk: "unitedkingdom",
  global: "global"
});

function normalizeRegion(value) {
  const normalized = String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  return REGION_ALIASES[normalized] || normalized;
}

function expectedRegionFromCategory(categoryId) {
  const prefix = "mobile_legends_";
  const value = String(categoryId || "").toLowerCase();
  if (!value.startsWith(prefix)) return null;
  const suffix = value.slice(prefix.length);
  return suffix ? normalizeRegion(suffix) : null;
}

function requiresRegionalVerification(categoryId) {
  const expected = expectedRegionFromCategory(categoryId);
  return Boolean(expected && expected !== "global");
}

function isRegionCompatible(categoryId, actualRegion) {
  const expected = expectedRegionFromCategory(categoryId);
  if (!expected || expected === "global") return true;
  if (!String(actualRegion || "").trim()) return false;
  const actual = normalizeRegion(actualRegion);
  if (expected === "sgmy") return ["sgmy", "singapore", "malaysia"].includes(actual);
  return actual === expected;
}

function deliveryDataHash(deliveryData) {
  const normalized = Object.fromEntries(Object.entries(deliveryData || {})
    .map(([key, value]) => [String(key), String(value).trim()])
    .filter(([, value]) => value.length > 0)
    .sort(([left], [right]) => left.localeCompare(right)));
  return crypto.createHash("sha256").update(JSON.stringify(normalized)).digest("hex");
}

function signingSecret(secret) {
  const value = String(secret || process.env.SESSION_SECRET || "");
  if (value.length < 16) throw new Error("A strong SESSION_SECRET is required to sign player-verification tokens.");
  return value;
}

function createPlayerVerificationToken({ productId, categoryId, deliveryData, region, secret, now = Date.now(), ttlMs = 10 * 60 * 1000 }) {
  const payload = {
    productId: String(productId),
    categoryId: String(categoryId),
    deliveryDataHash: deliveryDataHash(deliveryData),
    region: String(region || ""),
    expiresAt: Number(now) + Number(ttlMs)
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = crypto.createHmac("sha256", signingSecret(secret)).update(encoded).digest("base64url");
  return encoded + "." + signature;
}

function verifyPlayerVerificationToken(token, { productId, categoryId, deliveryData, secret, now = Date.now() }) {
  if (typeof token !== "string" || token.length > 2048) return { valid: false, reason: "missing_or_invalid" };
  const [encoded, signature, extra] = token.split(".");
  if (!encoded || !signature || extra) return { valid: false, reason: "malformed" };
  const expected = crypto.createHmac("sha256", signingSecret(secret)).update(encoded).digest();
  let supplied;
  try { supplied = Buffer.from(signature, "base64url"); } catch { return { valid: false, reason: "signature" }; }
  if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) return { valid: false, reason: "signature" };
  let payload;
  try { payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")); } catch { return { valid: false, reason: "payload" }; }
  if (Number(payload.expiresAt) <= Number(now)) return { valid: false, reason: "expired" };
  if (String(payload.productId) !== String(productId) || String(payload.categoryId) !== String(categoryId)) return { valid: false, reason: "product_mismatch" };
  if (payload.deliveryDataHash !== deliveryDataHash(deliveryData)) return { valid: false, reason: "player_details_changed" };
  if (!isRegionCompatible(categoryId, payload.region)) return { valid: false, reason: "region_mismatch" };
  return { valid: true, region: payload.region };
}

module.exports = {
  normalizeRegion,
  expectedRegionFromCategory,
  requiresRegionalVerification,
  isRegionCompatible,
  deliveryDataHash,
  createPlayerVerificationToken,
  verifyPlayerVerificationToken
};
