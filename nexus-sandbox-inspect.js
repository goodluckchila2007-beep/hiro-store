"use strict";

require("dotenv").config({ path: require("node:path").join(__dirname, ".env") });
const { NexusClient } = require("./lib/nexus-client");

function list(value) {
    return Array.isArray(value) ? value : [];
}

async function main() {
    const nexus = new NexusClient();
    const [catalog, balance] = await Promise.all([
        nexus.getCatalog({ includeMetadata: true, language: "en" }),
        nexus.getBalance()
    ]);

    const games = list(catalog.games);
    const categories = list(catalog.categories);
    const products = list(catalog.products);
    const mobileGames = games.filter(game => /mobile legends|mlbb/i.test(String(game.name || game.title || "")));
    const mobileGameIds = new Set(mobileGames.map(game => String(game.id)));
    const mobileCategories = categories.filter(category => {
        const gameName = String(category.gameName || category.game?.name || "");
        const gameId = String(category.gameId || category.game?.id || "");
        return /mobile legends|mlbb/i.test(gameName) || mobileGameIds.has(gameId);
    });
    const mobileCategoryIds = new Set(mobileCategories.map(category => String(category.id)));
    const mobileProducts = products.filter(product => {
        const categoryId = String(product.categoryId || "");
        const matchingCategory = mobileCategoryIds.has(categoryId) ||
            mobileCategories.some(category => String(product.id || "").startsWith(String(category.id)));
        const matchingName = /mobile legends|mlbb/i.test(String(product.gameName || product.name || ""));
        return matchingCategory || matchingName;
    });

    const output = {
        environment: process.env.NEXUS_BASE_URL || "https://nexus-sandbox.amadeustech.dev",
        balance,
        matchingGames: mobileGames,
        matchingCategories: mobileCategories,
        matchingProducts: mobileProducts.map(product => ({
            id: product.id,
            name: product.name,
            price: product.price,
            type: product.type,
            platform: product.platform ?? null,
            categoryId: product.categoryId || mobileCategories.find(category => String(product.id || "").startsWith(String(category.id)))?.id || null,
            amountType: product.amountType,
            deliveryData: product.deliveryData,
            haveInstruction: product.haveInstruction,
            metadata: product.metadata ?? null
        })),
        catalogueCounts: {
            games: games.length,
            categories: categories.length,
            products: products.length
        }
    };

    console.log(JSON.stringify(output, null, 2));
}

main().catch(error => {
    console.error("Nexus sandbox inspection failed:", error.errorCode || error.message || error.name);
    process.exitCode = 1;
});
