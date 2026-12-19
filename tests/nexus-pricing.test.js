"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
    calculateSupplierCostNgn,
    calculateGrossMarginNgn
} = require("../storefront-next/lib/nexus-pricing");

test("converts exact Nexus USD supplier prices using the supplied NGN exchange rate", () => {
    assert.equal(calculateSupplierCostNgn(1.25, 1600), 2000);
    assert.equal(calculateSupplierCostNgn(0.06763602251407129, 1600), 108);
});

test("rejects invalid USD prices and exchange rates instead of inventing a cost", () => {
    assert.equal(calculateSupplierCostNgn(1, 0), null);
    assert.equal(calculateSupplierCostNgn(1, -1), null);
    assert.equal(calculateSupplierCostNgn("not-a-price", 1600), null);
    assert.equal(calculateSupplierCostNgn(-0.01, 1600), null);
});

test("calculates estimated gross margin from retail price minus rounded supplier cost", () => {
    assert.equal(calculateGrossMarginNgn(250, 108), 142);
    assert.equal(calculateGrossMarginNgn(100, 125), -25);
    assert.equal(calculateGrossMarginNgn("bad", 125), null);
});
