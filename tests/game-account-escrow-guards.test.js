"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { hasOffPlatformContact, canOpenDispute } = require("../lib/game-account-transaction-routes");

test("escrow chat blocks off-platform contact details and external links", () => {
    for (const message of [
        "Message me at buyer@example.com",
        "Call me +234 801 234 5678",
        "My WhatsApp is wa.me/2348012345678",
        "Contact my Telegram @seller_account",
        "Use https://example.com to continue"
    ]) assert.equal(hasOffPlatformContact(message), true, message);
});

test("escrow chat allows ordinary handover coordination", () => {
    for (const message of [
        "I have sent the bind release proof in the upload slot.",
        "Please check the account profile and confirm when you can log in.",
        "The account has 42 skins and is currently Mythic rank."
    ]) assert.equal(hasOffPlatformContact(message), false, message);
});

test("pending admin release can be disputed before payout", () => {
    assert.equal(canOpenDispute("pending_admin_release"), true);
});
