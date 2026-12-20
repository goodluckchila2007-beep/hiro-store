"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { evaluateNexusRegionCompatibility } = require("../lib/nexus-region-policy");

test("region policy fails closed when supplier evidence is missing or unrecognised", () => {
    assert.equal(evaluateNexusRegionCompatibility({}, "ID").status, "unknown_policy");
    assert.equal(evaluateNexusRegionCompatibility({ countryPolicy: { something: ["ID"] } }, "ID").status, "unknown_policy");
    assert.equal(evaluateNexusRegionCompatibility({ countryPolicy: { allowedCountries: ["ID"] } }, "").status, "missing_region");
});

test("explicit supplier allow and deny lists are enforced", () => {
    const product = { countryPolicy: { allowedCountries: ["ID", "PH"] }, regionRestriction: { blockedCountries: ["PH"] } };
    assert.equal(evaluateNexusRegionCompatibility(product, "ID").allowed, true);
    assert.equal(evaluateNexusRegionCompatibility(product, "PH").status, "region_blocked");
    assert.equal(evaluateNexusRegionCompatibility(product, "SG").status, "region_not_allowed");
});


test("raw regionRestriction arrays are treated as restrictions, never as allowlists", () => {
    assert.equal(evaluateNexusRegionCompatibility({ regionRestriction: ["ID"] }, "ID").status, "region_blocked");
    assert.equal(evaluateNexusRegionCompatibility({ regionRestriction: ["ID"] }, "PH").status, "unknown_policy");
});
