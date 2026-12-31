"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { summarizeAccountTransactions } = require("../lib/game-account-payout-accounting");
const { sanitizeImage } = require("../lib/escrow-proof-storage");

function pngChunk(type, data = Buffer.alloc(0)) {
    const header = Buffer.alloc(8);
    header.writeUInt32BE(data.length, 0);
    header.write(type, 4, 4, "ascii");
    return Buffer.concat([header, data, Buffer.alloc(4)]);
}

test("escrow proof sanitizer strips PNG text metadata and preserves image chunks", () => {
    const signature = Buffer.from([137,80,78,71,13,10,26,10]);
    const ihdr = pngChunk("IHDR", Buffer.alloc(13));
    const text = pngChunk("tEXt", Buffer.from("GPS=private"));
    const idat = pngChunk("IDAT", Buffer.from([1,2,3]));
    const iend = pngChunk("IEND");
    const sanitized = sanitizeImage(Buffer.concat([signature,ihdr,text,idat,iend]), "image/png");
    assert.equal(sanitized.includes(Buffer.from("GPS=private")), false);
    assert.equal(sanitized.includes(Buffer.from("IHDR")), true);
    assert.equal(sanitized.includes(Buffer.from("IDAT")), true);
    assert.equal(sanitized.includes(Buffer.from("IEND")), true);
});

test("escrow proof sanitizer rejects unsupported and malformed image types", () => {
    assert.throws(() => sanitizeImage(Buffer.from("not an image"), "image/gif"), /Only JPEG, PNG and WebP/);
    assert.throws(() => sanitizeImage(Buffer.from("not a png"), "image/png"), /Invalid PNG/);
});

test("marketplace fee is recognized only after manual bank payout completion", () => {
    const result = summarizeAccountTransactions([
        { status: "awaiting_manual_payout", sale_price_ngn: 100000, platform_fee_ngn: 10000, seller_payout_ngn: 90000, refund_status: "none" },
        { status: "disputed", sale_price_ngn: 50000, platform_fee_ngn: 5000, seller_payout_ngn: 45000, refund_status: "none", payout_hold_active: 1 },
        { status: "completed", sale_price_ngn: 100000, platform_fee_ngn: 10000, seller_payout_ngn: 90000, refund_status: "none" },
        { status: "refunded", sale_price_ngn: 20000, platform_fee_ngn: 0, seller_payout_ngn: 0, refund_status: "completed", payout_hold_active: 1 }
    ]);
    assert.equal(result.sellerPendingNgn, 135000);
    assert.equal(result.escrowLockedNgn, 150000);
    assert.equal(result.availableSellerNgn, 0);
    assert.equal(result.platformFeeAccruedNgn, 10000);
    assert.equal(result.payoutHoldCount, 1);
    assert.equal(result.payoutHoldNgn, 45000);
});
