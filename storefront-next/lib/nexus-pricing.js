"use strict";

function calculateSupplierCostNgn(priceUsd, usdNgnRate) {
    const usd = Number(priceUsd);
    const rate = Number(usdNgnRate);
    if (!Number.isFinite(usd) || usd < 0 || !Number.isFinite(rate) || rate <= 0) return null;
    return Math.round(usd * rate);
}

function calculateGrossMarginNgn(retailPriceNgn, supplierCostNgn) {
    const retail = Number(retailPriceNgn);
    const cost = Number(supplierCostNgn);
    if (!Number.isFinite(retail) || !Number.isFinite(cost)) return null;
    return Math.round(retail) - Math.round(cost);
}

module.exports = { calculateSupplierCostNgn, calculateGrossMarginNgn };
