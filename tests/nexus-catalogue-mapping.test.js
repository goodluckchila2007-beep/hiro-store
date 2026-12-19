"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
  SOURCE_CATEGORY_TO_DESTINATION,
  getSourceCategoryId,
  isExplicitlyPurchasable,
  analyzeNexusCatalogue
} = require("../lib/nexus-catalogue-mapping");

const products = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "mlbb-products-mapping.json"), "utf8"));

test("production MLBB mapping has 340 unique structurally mapped products", () => {
  const report = analyzeNexusCatalogue(products);
  assert.equal(report.total, 340);
  assert.equal(report.uniqueIds, 340);
  assert.deepEqual(report.duplicateIds, []);
  assert.equal(report.positiveUsdPrices, 340);
  assert.equal(report.sourceCategoryCount, 33);
  assert.equal(report.destinationCount, 13);
  assert.deepEqual(report.unmappedCategories, []);
  assert.deepEqual(report.unmappedProductIds, []);
  assert.deepEqual(report.availability, { available: 0, unavailable: 0, unknown: 340 });
  assert.deepEqual(report.releaseStatus, { released: 1, blocked: 1, unknown: 338 });
  assert.equal(products.filter(product => product.countryPolicy == null).length, 340);
  assert.equal(products.filter(product => product.regionRestriction == null).length, 340);
});

test("all source categories map to an explicit storefront destination", () => {
  const sourceCategories = new Set(products.map(product => getSourceCategoryId(product.id)));
  assert.equal(sourceCategories.size, 33);
  for (const sourceCategory of sourceCategories) {
    assert.ok(SOURCE_CATEGORY_TO_DESTINATION[sourceCategory], "Missing destination for " + sourceCategory);
  }
});

test("direct top-ups and code products remain distinct fulfilment paths", () => {
  const report = analyzeNexusCatalogue(products);
  assert.equal(report.delivery.standardPlayerServer, 324);
  assert.equal(report.delivery.separateFulfilment, 16);
  assert.equal(report.amountTypes.one, 338);
  assert.equal(report.amountTypes.multiple, 2);
});

test("unknown availability or release status is never treated as saleable", () => {
  const product = { available: null, metadata: null };
  const approval = { regionConfirmed: true, fulfilmentConfirmed: true, retailPriceNgn: 1000 };
  assert.equal(isExplicitlyPurchasable(product, approval), false);
  assert.equal(isExplicitlyPurchasable({ available: true, metadata: { isReleased: false } }, approval), false);
  assert.equal(isExplicitlyPurchasable({ available: true, metadata: { isReleased: true } }, approval), true);
});

test("a product needs region, fulfilment and positive NGN price approvals before activation", () => {
  const product = { available: true, metadata: { isReleased: true } };
  assert.equal(isExplicitlyPurchasable(product, { regionConfirmed: true, fulfilmentConfirmed: true, retailPriceNgn: 1000 }), true);
  assert.equal(isExplicitlyPurchasable(product, { regionConfirmed: false, fulfilmentConfirmed: true, retailPriceNgn: 1000 }), false);
  assert.equal(isExplicitlyPurchasable(product, { regionConfirmed: true, fulfilmentConfirmed: false, retailPriceNgn: 1000 }), false);
  assert.equal(isExplicitlyPurchasable(product, { regionConfirmed: true, fulfilmentConfirmed: true, retailPriceNgn: 0 }), false);
});


test("MLBB mapping excludes Mobile Legends: Adventure products and categories", () => {
  assert.ok(products.every(product => String(product.id || "").startsWith("mlbb:")));
  assert.equal(products.filter(product =>
    /mobile legends:\s*adventure|adventure/i.test([product.id, product.name, product.categoryId].join(" "))
  ).length, 0);
  assert.ok(Object.keys(SOURCE_CATEGORY_TO_DESTINATION).every(categoryId => categoryId.startsWith("mlbb:")));
  assert.ok(Object.values(SOURCE_CATEGORY_TO_DESTINATION).every(destinationId => !/adventure/i.test(destinationId)));
});
