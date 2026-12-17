"use strict";

require("dotenv").config({ path: require("node:path").join(__dirname, ".env") });
const { NexusClient } = require("./lib/nexus-client");

function list(value) {
    return Array.isArray(value) ? value : [];
}

function errorSummary(error) {
    return {
        status: error.status || null,
        errorCode: error.errorCode || null,
        message: error.message || error.name || "Unknown error"
    };
}

function isMobileLegends(value) {
    return /mobile legends|\bmlbb\b/i.test(String(value || ""));
}

async function main() {
    const nexus = new NexusClient();
    let catalog = null;
    let balance = null;
    let catalogError = null;
    let balanceError = null;

    // Keep these requests independent so a balance issue cannot hide a valid catalogue.
    try {
        catalog = await nexus.getCatalog({ includeMetadata: true, language: "en" });
    } catch (error) {
        catalogError = errorSummary(error);
    }

    try {
        balance = await nexus.getBalance();
    } catch (error) {
        balanceError = errorSummary(error);
    }

    const games = list(catalog?.games);
    const categories = list(catalog?.categories);
    const products = list(catalog?.products);
    const mobileGames = games.filter(game => isMobileLegends(game.name || game.title));
    const mobileGameIds = new Set(mobileGames.map(game => String(game.id)));
    const mobileCategories = categories.filter(category => {
        const gameName = category.gameName || category.game?.name;
        const gameId = category.gameId || category.game?.id;
        return isMobileLegends(gameName) || mobileGameIds.has(String(gameId || ""));
    });
    const mobileCategoryIds = new Set(mobileCategories.map(category => String(category.id)));
    const mobileProducts = products.filter(product => {
        const categoryId = String(product.categoryId || "");
        const matchingCategory = mobileCategoryIds.has(categoryId) ||
            mobileCategories.some(category => String(product.id || "").startsWith(String(category.id)));
        return matchingCategory || isMobileLegends(product.gameName || product.name);
    });

    const fixtureGames = games.filter(game => /^(test-1|test-2)$/i.test(String(game.id || "")));
    const fixtureOnlyCatalogue = games.length > 0 &&
        fixtureGames.length === games.length &&
        mobileGames.length === 0;

    const output = {
        environment: process.env.NEXUS_BASE_URL || "https://nexus-sandbox.amadeustech.dev",
        catalogueStatus: catalogError ? "error" : "success",
        catalogueError: catalogError,
        balanceStatus: balanceError ? "error" : "success",
        balance,
        balanceError,
        catalogueCounts: {
            games: games.length,
            categories: categories.length,
            products: products.length
        },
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
        sandboxFixtures: fixtureOnlyCatalogue ? {
            detected: true,
            games: fixtureGames.map(game => ({ id: game.id, name: game.name || game.title })),
            deterministicTopupExample: products.find(product =>
                String(product.id || "") === "test-1:det-topup:p1"
            ) ? {
                id: "test-1:det-topup:p1",
                note: "Nexus deterministic test fixture; not a real MLBB product."
            } : null,
            note: "This sandbox catalogue currently contains test fixtures only. No MLBB Global or Philippines products were returned."
        } : {
            detected: fixtureGames.length > 0,
            games: fixtureGames.map(game => ({ id: game.id, name: game.name || game.title }))
        }
    };

    console.log(JSON.stringify(output, null, 2));

    if (catalogError) process.exitCode = 1;
}

main().catch(error => {
    console.error("Nexus sandbox inspection failed:", errorSummary(error));
    process.exitCode = 1;
});
