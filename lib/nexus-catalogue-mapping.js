"use strict";

const SOURCE_CATEGORY_TO_DESTINATION = Object.freeze({
  "mlbb:topup": "mobile_legends_global",
  "mlbb:diamonds-global-code": "mobile_legends_code_products",
  "mlbb:diamonds-sea-code": "mobile_legends_code_products",
  "mlbb:diamonds-indonesia-code": "mobile_legends_code_products",
  "mlbb:diamonds-global": "mobile_legends_global",
  "mlbb:pass-global": "mobile_legends_global",
  "mlbb:diamonds-philippines": "mobile_legends_philippines",
  "mlbb:packs-philippines": "mobile_legends_philippines",
  "mlbb:pass-philippines": "mobile_legends_philippines",
  "mlbb:pass-and-membership-philippines": "mobile_legends_philippines",
  "mlbb:other-philippines": "mobile_legends_philippines",
  "mlbb:diamonds-indonesia": "mobile_legends_indonesia",
  "mlbb:packs-indonesia": "mobile_legends_indonesia",
  "mlbb:pass-indonesia": "mobile_legends_indonesia",
  "mlbb:pass-and-membership-indonesia": "mobile_legends_indonesia",
  "mlbb:other-indonesia": "mobile_legends_indonesia",
  "mlbb:diamonds-malaysia": "mobile_legends_malaysia",
  "mlbb:pass-malaysia": "mobile_legends_malaysia",
  "mlbb:diamonds-sgmy": "mobile_legends_sgmy",
  "mlbb:packs-sgmy": "mobile_legends_sgmy",
  "mlbb:pass-sgmy": "mobile_legends_sgmy",
  "mlbb:pass-and-membership-sgmy": "mobile_legends_sgmy",
  "mlbb:diamonds-singapore": "mobile_legends_singapore",
  "mlbb:diamonds-brazil": "mobile_legends_brazil",
  "mlbb:diamonds-russia": "mobile_legends_russia",
  "mlbb:pass-russia": "mobile_legends_russia",
  "mlbb:diamonds-turkey": "mobile_legends_turkey",
  "mlbb:packs-turkey": "mobile_legends_turkey",
  "mlbb:pass-turkey": "mobile_legends_turkey",
  "mlbb:pass-and-membership-turkey": "mobile_legends_turkey",
  "mlbb:diamonds-united-states": "mobile_legends_united_states",
  "mlbb:pass-united-states": "mobile_legends_united_states",
  "mlbb:diamonds-vietnam": "mobile_legends_vietnam",
  "mlbb:diamonds-code": "mobile_legends_code_products",
  "mlbb:diamonds-ru-code": "mobile_legends_code_products",
  "mlbb:diamonds": "mobile_legends_unassigned",
  "mlbb:pass": "mobile_legends_unassigned"
});

function getSourceCategoryId(productId) {
  if (typeof productId !== "string") return null;
  const separator = productId.lastIndexOf(":");
  if (separator <= 0 || separator === productId.length - 1) return null;
  return productId.slice(0, separator);
}

function isExplicitlyPurchasable(product, approval = {}) {
  if (!product || typeof product !== "object") return false;
  // Nexus says product status is the availability source of truth. isReleased
  // is optional metadata and must not independently hide an otherwise available offer.
  const status = String(product.status || "").toLowerCase();
  const available = product.available === true || status === "available" || status === "degraded";
  return available &&
    approval.regionConfirmed === true &&
    approval.fulfilmentConfirmed === true &&
    Number.isSafeInteger(approval.retailPriceNgn) &&
    approval.retailPriceNgn > 0;
}

function analyzeNexusCatalogue(products) {
  if (!Array.isArray(products)) throw new TypeError("Nexus catalogue mapping must be an array.");

  const ids = new Set();
  const duplicateIds = [];
  const sourceCategories = new Set();
  const destinations = new Set();
  const unmappedCategories = new Set();
  const byDestination = {};
  const summary = {
    total: products.length,
    uniqueIds: 0,
    duplicateIds,
    positiveUsdPrices: 0,
    delivery: { standardPlayerServer: 0, separateFulfilment: 0, other: 0 },
    amountTypes: {},
    availability: { available: 0, unavailable: 0, unknown: 0 },
    releaseStatus: { released: 0, blocked: 0, unknown: 0 },
    policyEvidence: 0,
    unmappedProductIds: [],
    sourceCategoryCount: 0,
    destinationCount: 0,
    byDestination
  };

  for (const product of products) {
    const id = typeof product?.id === "string" ? product.id : "";
    if (!id) {
      summary.unmappedProductIds.push(null);
    } else if (ids.has(id)) {
      duplicateIds.push(id);
    } else {
      ids.add(id);
    }

    const sourceCategoryId = getSourceCategoryId(id);
    if (sourceCategoryId) sourceCategories.add(sourceCategoryId);
    const destinationId = SOURCE_CATEGORY_TO_DESTINATION[sourceCategoryId];
    if (!destinationId) {
      if (sourceCategoryId) unmappedCategories.add(sourceCategoryId);
      summary.unmappedProductIds.push(id || null);
    } else {
      destinations.add(destinationId);
      byDestination[destinationId] = (byDestination[destinationId] || 0) + 1;
    }

    if (Number.isFinite(product?.priceUSD) && product.priceUSD > 0) summary.positiveUsdPrices += 1;

    const fields = Array.isArray(product?.deliveryData) ? product.deliveryData : [];
    const fieldIds = fields.map(field => field?.id);
    if (fieldIds.includes("player_id") && fieldIds.includes("server")) {
      summary.delivery.standardPlayerServer += 1;
    } else if (fields.length === 0) {
      summary.delivery.separateFulfilment += 1;
    } else {
      summary.delivery.other += 1;
    }

    const amountType = product?.amountType?.type || "unknown";
    summary.amountTypes[amountType] = (summary.amountTypes[amountType] || 0) + 1;

    if (product?.available === true) summary.availability.available += 1;
    else if (product?.available === false) summary.availability.unavailable += 1;
    else summary.availability.unknown += 1;

    if (product?.metadata?.isReleased === true) summary.releaseStatus.released += 1;
    else if (product?.metadata?.isReleased === false) summary.releaseStatus.blocked += 1;
    else summary.releaseStatus.unknown += 1;

    if (product?.countryPolicy != null ||
        product?.regionRestriction != null ||
        product?.metadata?.region != null ||
        product?.metadata?.countryPolicyKind != null) {
      summary.policyEvidence += 1;
    }
  }

  summary.uniqueIds = ids.size;
  summary.sourceCategoryCount = sourceCategories.size;
  summary.destinationCount = destinations.size;
  summary.unmappedCategories = [...unmappedCategories].sort();
  return summary;
}

module.exports = {
  SOURCE_CATEGORY_TO_DESTINATION,
  getSourceCategoryId,
  isExplicitlyPurchasable,
  analyzeNexusCatalogue
};
