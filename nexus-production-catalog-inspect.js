"use strict";

require("dotenv").config({ path: require("node:path").join(__dirname, ".env") });

const { NexusProductionReadOnlyClient, PRODUCTION_BASE_URL } = require("./lib/nexus-production-readonly");

function asArray(value) {
    return Array.isArray(value) ? value : [];
}

function isMlbb(value) {
    return /mobile legends|\bmlbb\b/i.test(String(value || ""));
}

function summarizeCatalog(catalog) {
    const games = asArray(catalog?.games);
    const categories = asArray(catalog?.categories);
    const products = asArray(catalog?.products);
    const mlbbGames = games.filter(game =>
        isMlbb(game.name || game.title) || /^mlbb$/i.test(String(game.id || ""))
    );
    const mlbbGameIds = new Set(mlbbGames.map(game => String(game.id)));
    const mlbbCategories = categories.filter(category => {
        const gameName = category.gameName || category.game?.name || "";
        const gameId = category.gameId || category.game?.id || "";
        return isMlbb(gameName) || /^mlbb:/i.test(String(category.id || "")) ||
            mlbbGameIds.has(String(gameId));
    });
    const categoryIds = new Set(mlbbCategories.map(category => String(category.id)));
    const mlbbProducts = products.filter(product => {
        const categoryId = String(product.categoryId || product.category?.id || "");
        return /^mlbb:/i.test(String(product.id || "")) ||
            categoryIds.has(categoryId) ||
            isMlbb(product.gameName || product.game?.name || product.name);
    });

    return {
        environment: PRODUCTION_BASE_URL,
        accessMode: "read-only",
        fetchedAt: new Date().toISOString(),
        counts: {
            games: games.length,
            categories: categories.length,
            products: products.length,
            mlbbGames: mlbbGames.length,
            mlbbCategories: mlbbCategories.length,
            mlbbProducts: mlbbProducts.length
        },
        mlbbGames,
        mlbbCategories,
        mlbbProducts: mlbbProducts.map(product => ({
            id: product.id,
            name: product.name || product.title,
            price: product.price,
            currency: product.currency || "USD (confirm with Nexus response/account settings)",
            categoryId: product.categoryId || product.category?.id || null,
            amountType: product.amountType ?? null,
            deliveryData: product.deliveryData ?? null,
            countryPolicy: product.countryPolicy ?? null,
            regionRestriction: product.regionRestriction ?? null,
            available: product.available ?? product.isAvailable ?? null,
            metadata: product.metadata ?? null
        }))
    };
}

async function main() {
    const client = new NexusProductionReadOnlyClient();
    const catalog = await client.getCatalog();
    const report = summarizeCatalog(catalog);
    console.log(JSON.stringify(report, null, 2));
    if (report.counts.mlbbProducts === 0) {
        console.error("No MLBB products were identified. Do not substitute test fixtures or guess product IDs.");
        process.exitCode = 2;
    }
}

main().catch(error => {
    console.error(JSON.stringify({
        environment: PRODUCTION_BASE_URL,
        accessMode: "read-only",
        status: error.status || null,
        errorCode: error.errorCode || null,
        message: error.message || error.name || "Catalogue inspection failed."
    }, null, 2));
    process.exitCode = 1;
});
