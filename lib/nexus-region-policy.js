"use strict";

function parseJson(value) {
    if (value && typeof value === "object") return value;
    if (typeof value !== "string" || !value.trim()) return null;
    try { return JSON.parse(value); } catch { return null; }
}

const COUNTRY_ALIASES = Object.freeze({
    nigeria: "ng", indonesia: "id", philippines: "ph", singapore: "sg",
    malaysia: "my", vietnam: "vn", thailand: "th", brazil: "br",
    turkey: "tr", russia: "ru", "united-states": "us", usa: "us",
    "united-kingdom": "gb", uk: "gb", "south-korea": "kr", korea: "kr"
});

const COUNTRY_TO_STOREFRONT_REGION = Object.freeze({
    ng: "global",
    id: "indonesia",
    ph: "philippines",
    sg: "singapore-malaysia",
    my: "singapore-malaysia",
    br: "brazil",
    tr: "turkey",
    ru: "russia",
    us: "united-states",
    vn: "vietnam"
});

const CATEGORY_TO_STOREFRONT_REGION = Object.freeze({
    "mlbb:topup": "global",
    "mlbb:diamonds-global": "global",
    "mlbb:pass-global": "global",
    "mlbb:diamonds-philippines": "philippines",
    "mlbb:packs-philippines": "philippines",
    "mlbb:pass-philippines": "philippines",
    "mlbb:pass-and-membership-philippines": "philippines",
    "mlbb:other-philippines": "philippines",
    "mlbb:diamonds-indonesia": "indonesia",
    "mlbb:packs-indonesia": "indonesia",
    "mlbb:pass-indonesia": "indonesia",
    "mlbb:pass-and-membership-indonesia": "indonesia",
    "mlbb:other-indonesia": "indonesia",
    "mlbb:diamonds-malaysia": "singapore-malaysia",
    "mlbb:pass-malaysia": "singapore-malaysia",
    "mlbb:diamonds-sgmy": "singapore-malaysia",
    "mlbb:packs-sgmy": "singapore-malaysia",
    "mlbb:pass-sgmy": "singapore-malaysia",
    "mlbb:pass-and-membership-sgmy": "singapore-malaysia",
    "mlbb:diamonds-singapore": "singapore-malaysia",
    "mlbb:diamonds-brazil": "brazil",
    "mlbb:diamonds-russia": "russia",
    "mlbb:pass-russia": "russia",
    "mlbb:diamonds-turkey": "turkey",
    "mlbb:packs-turkey": "turkey",
    "mlbb:pass-turkey": "turkey",
    "mlbb:pass-and-membership-turkey": "turkey",
    "mlbb:diamonds-united-states": "united-states",
    "mlbb:pass-united-states": "united-states",
    "mlbb:diamonds-vietnam": "vietnam"
});

const REGION_LABELS = Object.freeze({
    global: "Global",
    indonesia: "Indonesia",
    philippines: "Philippines",
    "singapore-malaysia": "Singapore / Malaysia",
    brazil: "Brazil",
    turkey: "Turkey",
    russia: "Russia",
    "united-states": "United States",
    vietnam: "Vietnam"
});

function normalizeCountry(value) {
    const normalized = String(value || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    if (!normalized) return null;
    if (/^[a-z]{2}$/.test(normalized)) return normalized;
    return COUNTRY_ALIASES[normalized] || null;
}

function getStorefrontRegionForCountry(country) {
    const code = normalizeCountry(country);
    const id = code ? COUNTRY_TO_STOREFRONT_REGION[code] : null;
    return id ? { id, label: REGION_LABELS[id] } : null;
}

function getStorefrontRegionForProduct(product) {
    const category = String(
        product?.sourceCategoryId ||
        product?.nexus_source_category_id ||
        product?.categoryId ||
        product?.category_id ||
        ""
    ).trim().toLowerCase();
    let id = CATEGORY_TO_STOREFRONT_REGION[category] || null;
    if (!id) {
        const productId = String(product?.productId || product?.nexus_product_id || product?.id || "").toLowerCase();
        const match = productId.match(/^mlbb:(?:diamonds|packs|pass|pass-and-membership|other)-(global|philippines|indonesia|malaysia|sgmy|singapore|brazil|russia|turkey|united-states|vietnam)(?::|$)/);
        if (match) {
            const region = match[1];
            id = region === "sgmy" || region === "singapore" || region === "malaysia" ? "singapore-malaysia" : region;
        }
        if (!id) {
            const hint = product?.metadata?.region || product?.region;
            if (hint?.global === true) id = "global";
            else if (hint?.label) {
                const label = String(hint.label).toLowerCase().replace(/[^a-z0-9]+/g, "-");
                id = label === "singapore" || label === "malaysia" || label === "sgmy" ? "singapore-malaysia" :
                    (REGION_LABELS[label] ? label : null);
            }
        }
    }
    return id ? { id, label: REGION_LABELS[id] } : null;
}

function evaluateNexusRegionCompatibility(product, accountCountry) {
    const country = normalizeCountry(accountCountry);
    if (!country) return { allowed: false, status: "missing_region", reason: "Customer account country was not supplied or could not be recognised." };

    const countryPolicy = parseJson(product?.nexus_country_policy_json ?? product?.countryPolicy);
    if (!countryPolicy || typeof countryPolicy !== "object" || Array.isArray(countryPolicy)) {
        // When Nexus has no per-product countryPolicy, use the supplier category/name
        // only as a regional grouping. It is eligible only after an Admin explicitly
        // confirms that region for this product; it is never treated as worldwide.
        const productRegion = getStorefrontRegionForProduct(product);
        const accountRegion = getStorefrontRegionForCountry(country);
        if (productRegion && accountRegion && productRegion.id === accountRegion.id &&
            Number(product?.nexus_region_confirmed) === 1) {
            return { allowed: true, status: "allowed", country, policy: "admin-confirmed-region", storefrontRegion: productRegion.id };
        }
        return { allowed: false, status: "unknown_policy", reason: "Nexus has no country policy for this product. Its category region must be confirmed by Admin before checkout." };
    }

    const kind = String(countryPolicy.kind || "").toLowerCase();
    if (kind === "worldwide") return { allowed: true, status: "allowed", country, policy: "worldwide" };

    const countries = Array.isArray(countryPolicy.countries)
        ? countryPolicy.countries.map(normalizeCountry).filter(Boolean)
        : [];
    if (kind === "allow") {
        if (!countries.length) return { allowed: false, status: "unknown_policy", reason: "Nexus supplied an empty or invalid country allow-list." };
        return countries.includes(country)
            ? { allowed: true, status: "allowed", country, policy: "allow" }
            : { allowed: false, status: "country_not_allowed", reason: "This Nexus product is not approved for the selected account country." };
    }
    if (kind === "deny") {
        if (!countries.length) return { allowed: false, status: "unknown_policy", reason: "Nexus supplied an empty or invalid country deny-list." };
        return countries.includes(country)
            ? { allowed: false, status: "country_blocked", reason: "This Nexus product is restricted in the selected account country." }
            : { allowed: true, status: "allowed", country, policy: "deny" };
    }

    // regionRestriction is not part of the Nexus v3 contract; never use it to
    // infer eligibility. Category/name grouping is display-only, not permission.
    return { allowed: false, status: "unknown_policy", reason: "Nexus country policy is missing or unrecognised; this product remains locked pending confirmation." };
}

module.exports = {
    normalizeCountry,
    normalizeRegion: normalizeCountry,
    getStorefrontRegionForCountry,
    getStorefrontRegionForProduct,
    evaluateNexusRegionCompatibility
};
