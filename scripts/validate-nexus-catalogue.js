"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { analyzeNexusCatalogue } = require("../lib/nexus-catalogue-mapping");

const mappingPath = path.join(__dirname, "..", "mlbb-products-mapping.json");
const products = JSON.parse(fs.readFileSync(mappingPath, "utf8"));
const report = analyzeNexusCatalogue(products);

console.log(JSON.stringify(report, null, 2));

const hasStructuralErrors =
  report.total !== 340 ||
  report.uniqueIds !== report.total ||
  report.duplicateIds.length > 0 ||
  report.positiveUsdPrices !== report.total ||
  report.unmappedProductIds.length > 0 ||
  report.unmappedCategories.length > 0;

if (hasStructuralErrors) {
  console.error("Nexus catalogue preflight failed. No products were imported or activated.");
  process.exitCode = 1;
} else {
  console.log("\nStructural preflight passed. This does not approve products for sale.");
}
