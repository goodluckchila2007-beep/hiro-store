"use strict";

function parseJson(value) {
    if (value && typeof value === "object") return value;
    if (typeof value !== "string" || !value.trim()) return null;
    try { return JSON.parse(value); } catch { return null; }
}

const REGION_ALIASES = Object.freeze({
    indonesia: "id", philippines: "ph", singapore: "sg", malaysia: "my",
    vietnam: "vn", thailand: "th", brazil: "br", turkey: "tr",
    russia: "ru", "united-states": "us", usa: "us", "united-kingdom": "gb",
    uk: "gb", "south-korea": "kr", korea: "kr", global: "global"
});

function normalizeRegion(value) {
    const region = String(value || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    return region ? (REGION_ALIASES[region] || region) : null;
}

function listFrom(value) {
    if (Array.isArray(value)) return value.map(normalizeRegion).filter(Boolean);
    if (typeof value === "string") return value.split(/[,;|]/).map(normalizeRegion).filter(Boolean);
    return [];
}

function firstList(object, keys) {
    for (const key of keys) {
        if (Object.prototype.hasOwnProperty.call(object, key)) {
            const list = listFrom(object[key]);
            if (list.length) return list;
        }
    }
    return [];
}

function evaluateNexusRegionCompatibility(product, accountRegion) {
    const region = normalizeRegion(accountRegion);
    if (!region) return { allowed: false, status: "missing_region", reason: "Customer account region was not supplied." };

    const countryPolicy = parseJson(product?.nexus_country_policy_json ?? product?.countryPolicy);
    const restriction = parseJson(product?.nexus_region_restriction_json ?? product?.regionRestriction);
    if (!countryPolicy && !restriction) {
        return { allowed: false, status: "unknown_policy", reason: "Nexus has not supplied a confirmed country or region policy for this product." };
    }

    const sources = [countryPolicy, restriction].filter(value => value && typeof value === "object");
    let allowList = [];
    let denyList = [];
    for (const source of sources) {
        if (Array.isArray(source) || typeof source === "string") {
            const list = listFrom(source);
            if (source === countryPolicy) {
                if (list.length) allowList = allowList.length ? allowList.filter(item => list.includes(item)) : list;
            } else {
                denyList.push(...list);
            }
            continue;
        }
        const sourceAllowList = firstList(source, ["allowedCountries", "allowed_countries", "allowedRegions", "allowed_regions", "allow", "countries", "regions"]);
        if (sourceAllowList.length) {
            allowList = allowList.length ? allowList.filter(item => sourceAllowList.includes(item)) : sourceAllowList;
        }
        denyList.push(...firstList(source, ["blockedCountries", "blocked_countries", "excludedCountries", "excluded_countries", "blockedRegions", "blocked_regions", "deny", "restrictedCountries", "restricted_countries"]));
    }

    if (denyList.includes(region)) return { allowed: false, status: "region_blocked", reason: "This Nexus product is restricted in the selected account region." };
    if (allowList.length && allowList.includes(region)) return { allowed: true, status: "allowed", region };
    if (allowList.length) return { allowed: false, status: "region_not_allowed", reason: "This Nexus product is not approved for the selected account region." };
    return { allowed: false, status: "unknown_policy", reason: "The supplier region policy could not be interpreted safely; this product remains locked." };
}

module.exports = { normalizeRegion, evaluateNexusRegionCompatibility };
