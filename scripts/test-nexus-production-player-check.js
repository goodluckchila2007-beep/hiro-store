"use strict";

const path = require("node:path");
const readline = require("node:readline/promises");
const { stdin, stdout } = require("node:process");

require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

const { createNexusProductionPlayerCheckClient } = require("../lib/nexus-production-player-check");

function safeStatus(result) {
    const data = result?.data && typeof result.data === "object" ? result.data : result;
    const status = String(data?.status || "").toLowerCase();
    const allowed = new Set(["verified", "not_verified", "not_found", "check_failed"]);
    return {
        status: allowed.has(status) ? status : "unknown",
        playerNameReturned: typeof data?.username === "string" && Boolean(data.username.trim()),
        regionReturned: data?.region !== undefined && data?.region !== null
    };
}

async function main() {
    if (!process.env.NEXUS_PRODUCTION_SHOP_TOKEN) {
        throw new Error("NEXUS_PRODUCTION_SHOP_TOKEN is missing from the local .env file.");
    }

    const rl = readline.createInterface({ input: stdin, output: stdout });
    try {
        const productId = (await rl.question("Standard MLBB product ID [mlbb:diamonds-global:5532]: ")).trim()
            || "mlbb:diamonds-global:5532";
        if (!/^mlbb:(?!.*(?:code|unassigned))[^:]+:[^:]+$/i.test(productId)) {
            throw new Error("Use a standard MLBB product ID with Player ID and Server fields; code/unassigned products are not supported by this check.");
        }

        const playerId = (await rl.question("Player ID (input will not be printed in the result): ")).trim();
        const serverId = (await rl.question("Server ID (input will not be printed in the result): ")).trim();
        if (!playerId || !serverId) throw new Error("Both Player ID and Server ID are required.");

        const client = createNexusProductionPlayerCheckClient();
        const result = await client.checkPlayer(productId, {
            player_id: playerId,
            server: serverId
        });
        const summary = safeStatus(result);
        console.log(JSON.stringify({
            environment: "https://nexus.amadeustech.dev",
            accessMode: "production-player-check-only",
            productId,
            ...summary
        }, null, 2));
        if (summary.status === "unknown") process.exitCode = 2;
    } finally {
        rl.close();
    }
}

main().catch(error => {
    const status = Number(error?.status) || null;
    const safeMessages = new Set([
        "NEXUS_PRODUCTION_SHOP_TOKEN is missing from the local .env file.",
        "Both Player ID and Server ID are required.",
        "Use a standard MLBB product ID with Player ID and Server fields; code/unassigned products are not supported by this check."
    ]);
    const result = {
        environment: "https://nexus.amadeustech.dev",
        accessMode: "production-player-check-only",
        outcome: status === 422 ? "unsupported" : "unavailable",
        httpStatus: status,
        errorCode: error?.errorCode || null,
        cause: error?.details?.cause || null,
        message: safeMessages.has(error?.message)
            ? error.message
            : status
                ? "Nexus returned an HTTP error. Review the status and error code; request details are intentionally not printed."
                : "Production Player ID check could not complete. Check the local connection and retry."
    };
    console.error(JSON.stringify(result, null, 2));
    process.exitCode = 1;
});
