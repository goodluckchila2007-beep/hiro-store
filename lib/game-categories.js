"use strict";

const PLAYER_SERVER_FIELDS = Object.freeze([
  Object.freeze({ key: "player_id", label: "Player ID", required: true }),
  Object.freeze({ key: "server_id", label: "Zone / Server ID", required: true })
]);

const CATEGORY_ROWS = [
  ["mobile_legends_global", "Mobile Legends Global", "GLOBAL", true],
  ["mobile_legends_philippines", "Mobile Legends Philippines", "PH", true],
  ["mobile_legends_indonesia", "Mobile Legends Indonesia", "ID", false],
  ["mobile_legends_malaysia", "Mobile Legends Malaysia", "MY", false],
  ["mobile_legends_sgmy", "Mobile Legends SGMY", "SGMY", false],
  ["mobile_legends_singapore", "Mobile Legends Singapore", "SG", false],
  ["mobile_legends_brazil", "Mobile Legends Brazil", "BR", false],
  ["mobile_legends_russia", "Mobile Legends Russia", "RU", false],
  ["mobile_legends_turkey", "Mobile Legends Turkey", "TR", false],
  ["mobile_legends_united_states", "Mobile Legends United States", "US", false],
  ["mobile_legends_vietnam", "Mobile Legends Vietnam", "VN", false],
  ["mobile_legends_code_products", "Mobile Legends Code Products", "CODE", false],
  ["mobile_legends_unassigned", "Mobile Legends — Region Unconfirmed", "CHECK", false]
];

const CATEGORIES = new Map(CATEGORY_ROWS.map(([id, name, region, purchaseEnabled]) => {
  const supportsPlayerDetails = !["mobile_legends_code_products", "mobile_legends_unassigned"].includes(id);
  return [id, Object.freeze({
    id,
    game: "Mobile Legends",
    name,
    region,
    purchaseEnabled,
    fields: supportsPlayerDetails ? PLAYER_SERVER_FIELDS : Object.freeze([])
  })];
}));

function getCategory(categoryId) {
  if (typeof categoryId !== "string") return null;
  return CATEGORIES.get(categoryId.trim()) || null;
}

function normalizePlayerFields(categoryId, input) {
  const category = getCategory(categoryId);
  if (!category) throw new Error("Choose a valid game region.");
  if (!category.fields.length) {
    throw new Error("This catalogue destination does not accept Player ID / Server ID details.");
  }
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Enter valid game account details.");
  }

  const allowed = new Set(category.fields.map(field => field.key));
  const unexpected = Object.keys(input).filter(key => !allowed.has(key));
  if (unexpected.length) throw new Error("Unexpected game account fields were supplied.");

  const normalized = {};
  for (const field of category.fields) {
    const value = String(input[field.key] ?? "").trim();
    if (field.required && !value) throw new Error(field.label + " is required.");
    if (value.length > 120) throw new Error(field.label + " must be 120 characters or fewer.");
    if (value) normalized[field.key] = value;
  }
  return normalized;
}

module.exports = { CATEGORIES, getCategory, normalizePlayerFields };
