"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const Database = require("better-sqlite3");
const { getOrderPaymentStatus } = require("../lib/payment-status");

test("order payment status is read from Monnify attempts, not fulfilment status", () => {
    const db = new Database(":memory:");
    db.exec("CREATE TABLE monnify_transactions (id INTEGER PRIMARY KEY, order_id TEXT, status TEXT, created_at TEXT);");
    db.prepare("INSERT INTO monnify_transactions VALUES (1, 'ORDER-1', 'PAID', '2026-12-19T10:00:00.000Z')").run();
    assert.equal(getOrderPaymentStatus(db, "ORDER-1", "2026-12-19T10:00:00.000Z"), "Paid");
    db.close();
});

test("pending and mismatch states remain distinct from paid", () => {
    const db = new Database(":memory:");
    db.exec("CREATE TABLE monnify_transactions (id INTEGER PRIMARY KEY, order_id TEXT, status TEXT, created_at TEXT);");
    db.prepare("INSERT INTO monnify_transactions VALUES (1, 'ORDER-P', 'PENDING', '2026-12-19T10:00:00.000Z'), (2, 'ORDER-M', 'AMOUNT_MISMATCH', '2026-12-19T10:00:00.000Z'), (3, 'ORDER-R', 'REVERSED', '2026-12-19T10:00:00.000Z')").run();
    assert.equal(getOrderPaymentStatus(db, "ORDER-P", null), "Pending");
    assert.equal(getOrderPaymentStatus(db, "ORDER-M", null), "Amount mismatch · needs review");
    assert.equal(getOrderPaymentStatus(db, "ORDER-R", null), "Reversed");
    assert.equal(getOrderPaymentStatus(db, "ORDER-NONE", null), "Unconfirmed");
    assert.equal(getOrderPaymentStatus(db, "ORDER-LEGACY", "2026-12-19T10:00:00.000Z"), "Paid");
    db.close();
});
