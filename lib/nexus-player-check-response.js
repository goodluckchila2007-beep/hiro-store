"use strict";

const STATUS_MESSAGES = Object.freeze({
    verified: "Nexus found this game account. Confirm the username before continuing.",
    not_verified: "Nexus can only check the ID format for this game. Double-check your details; you may continue.",
    not_found: "Nexus could not find this account. Check the User ID and Server ID before continuing.",
    check_failed: "Nexus could not complete the check right now. This does not mean the account is invalid; you may retry or continue."
});

function normalizeNexusPlayerCheckResponse(verification) {
    const data = verification?.data && typeof verification.data === "object" ? verification.data : verification;
    const status = String(data?.status || "").toLowerCase();
    if (!Object.prototype.hasOwnProperty.call(STATUS_MESSAGES, status)) {
        return {
            success: true,
            checkStatus: "unknown",
            verified: null,
            playerName: null,
            message: "Nexus returned an unrecognized verification status. Please retry or contact support."
        };
    }

    return {
        success: true,
        checkStatus: status,
        verified: status === "verified" ? true : status === "not_found" ? false : null,
        playerName: typeof data?.username === "string" ? data.username.slice(0, 100) : null,
        region: data?.region ?? null,
        message: STATUS_MESSAGES[status]
    };
}

function normalizeNexusPlayerCheckError(error) {
    if (Number(error?.status) === 422) {
        return {
            httpStatus: 200,
            body: {
                success: true,
                checkStatus: "unsupported",
                verified: null,
                playerName: null,
                message: "Nexus does not support automatic account checks for this product. Double-check your details; you may continue."
            }
        };
    }

    const missingToken = String(error?.message || "").includes("NEXUS_PRODUCTION_SHOP_TOKEN");
    const unsafeBaseUrl = String(error?.message || "").includes("sandbox-locked");
    return {
        httpStatus: 502,
        body: {
            success: false,
            errorCode: missingToken ? "NEXUS_CONFIG_MISSING" : unsafeBaseUrl ? "NEXUS_SANDBOX_URL_REQUIRED" : error?.errorCode || "NEXUS_PLAYER_CHECK_FAILED",
            message: missingToken
                ? "Nexus production Shop credentials are not configured on the backend. Please contact support."
                : unsafeBaseUrl
                    ? "Player verification is restricted to the configured Nexus production endpoint."
                    : "Player verification is temporarily unavailable. Please try again shortly."
        }
    };
}

module.exports = { normalizeNexusPlayerCheckResponse, normalizeNexusPlayerCheckError };
