"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
    normalizeCountry,
    getStorefrontRegionForCountry,
    getStorefrontRegionForProduct,
    evaluateNexusRegionCompatibility
} = require("../lib/nexus-region-policy");

test("Nigeria is grouped under Global in the storefront", () => {
    assert.equal(normalizeCountry("Nigeria"), "ng");
    assert.deepEqual(getStorefrontRegionForCountry("NG"), { id: "global", label: "Global" });
});

test("regional storefront groups are simple and combine Singapore with Malaysia", () => {
    assert.equal(getStorefrontRegionForCountry("ID").id, "indonesia");
    assert.equal(getStorefrontRegionForCountry("PH").id, "philippines");
    assert.equal(getStorefrontRegionForCountry("SG").id, "singapore-malaysia");
    assert.equal(getStorefrontRegionForCountry("MY").id, "singapore-malaysia");
    assert.equal(getStorefrontRegionForProduct({ sourceCategoryId: "mlbb:pass-global" }).id, "global");
    assert.equal(getStorefrontRegionForProduct({ id: "mlbb:diamonds-turkey:123" }).id, "turkey");
});

test("Nexus countryPolicy worldwide, allow and deny rules are authoritative", () => {
    assert.equal(evaluateNexusRegionCompatibility({ countryPolicy: { kind: "worldwide" } }, "NG").allowed, true);
    assert.equal(evaluateNexusRegionCompatibility({ countryPolicy: { kind: "allow", countries: ["ID"] } }, "ID").allowed, true);
    assert.equal(evaluateNexusRegionCompatibility({ countryPolicy: { kind: "allow", countries: ["ID"] } }, "NG").status, "country_not_allowed");
    assert.equal(evaluateNexusRegionCompatibility({ countryPolicy: { kind: "deny", countries: ["ID"] } }, "ID").status, "country_blocked");
    assert.equal(evaluateNexusRegionCompatibility({ countryPolicy: { kind: "deny", countries: ["ID"] } }, "NG").allowed, true);
});

test("missing policy uses category grouping only after explicit Admin region confirmation", () => {
    const globalPass = { nexus_source_category_id: "mlbb:pass-global", nexus_region_confirmed: 1 };
    assert.equal(evaluateNexusRegionCompatibility(globalPass, "NG").allowed, true);
    assert.equal(evaluateNexusRegionCompatibility({ ...globalPass, nexus_region_confirmed: 0 }, "NG").status, "unknown_policy");
    assert.equal(evaluateNexusRegionCompatibility({ ...globalPass, nexus_region_confirmed: 1 }, "ID").status, "unknown_policy");
    assert.equal(evaluateNexusRegionCompatibility({ regionRestriction: ["NG"] }, "NG").status, "unknown_policy");
    assert.equal(evaluateNexusRegionCompatibility({ countryPolicy: { kind: "unrecognised", countries: ["NG"] } }, "NG").status, "unknown_policy");
});

test("invalid account country fails closed", () => {
    assert.equal(evaluateNexusRegionCompatibility({ countryPolicy: { kind: "worldwide" } }, "").status, "missing_region");
});
