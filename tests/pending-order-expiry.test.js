"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const Database = require("better-sqlite3");
const { expireOldPendingOrders } = require("../lib/pending-order-expiry");

function makeDb() {
    const db = new Database(":memory:");
    db.exec(`
        CREATE TABLE orders (
            order_id TEXT PRIMARY KEY,
            status TEXT NOT NULL,
            paid_at TEXT,
            amount_charged INTEGER DEFAULT 0,
            created_at TEXT NOT NULL
        );
        CREATE TABLE monnify_transactions (
            order_id TEXT NOT NULL,
            status TEXT NOT NULL
        );
    `);
    const addOrder = db.prepare("INSERT INTO orders (order_id,status,paid_at,amount_charged,created_at) VALUES (?, 'Pending', NULL, 0, '2000-01-01T00:00:00.000Z')");
    addOrder.run("NO-PAYMENT");
    addOrder.run("MONNIFY-PENDING");
    addOrder.run("MONNIFY-PAID");
    addOrder.run("MONNIFY-FAILED");
    db.prepare("INSERT INTO monnify_transactions (order_id,status) VALUES (?,?)").run("MONNIFY-PENDING","PENDING");
    db.prepare("INSERT INTO monnify_transactions (order_id,status) VALUES (?,?)").run("MONNIFY-PAID","PAID");
    db.prepare("INSERT INTO monnify_transactions (order_id,status) VALUES (?,?)").run("MONNIFY-FAILED","FAILED");
    return db;
}

test("expiry cancels only old unpaid orders without an unresolved Monnify payment", () => {
    const db = makeDb();
    const reversed = [];
    const result = expireOldPendingOrders({
        db,
        getSetting: () => "24",
        reverseOrderRewards: (orderId) => reversed.push(orderId),
        logger: { info() {}, error() {} }
    });
    assert.equal(result.expired, 2);
    assert.deepEqual(new Set(result.orderIds), new Set(["NO-PAYMENT", "MONNIFY-FAILED"]));
    assert.equal(db.prepare("SELECT status FROM orders WHERE order_id = 'MONNIFY-PENDING'").get().status, "Pending");
    assert.equal(db.prepare("SELECT status FROM orders WHERE order_id = 'MONNIFY-PAID'").get().status, "Pending");
    assert.deepEqual(new Set(reversed), new Set(["NO-PAYMENT", "MONNIFY-FAILED"]));
    db.close();
});

test("expiry does not cancel an unresolved amount-mismatch payment", () => {
    const db = makeDb();
    db.prepare("INSERT INTO orders (order_id,status,paid_at,amount_charged,created_at) VALUES ('AMOUNT-MISMATCH','Pending',NULL,0,'2000-01-01T00:00:00.000Z')").run();
    db.prepare("INSERT INTO monnify_transactions (order_id,status) VALUES ('AMOUNT-MISMATCH','AMOUNT_MISMATCH')").run();
    const result = expireOldPendingOrders({
        db, getSetting: () => "24", logger: { info() {}, error() {} }
    });
    assert.equal(result.orderIds.includes("AMOUNT-MISMATCH"), false);
    assert.equal(db.prepare("SELECT status FROM orders WHERE order_id = 'AMOUNT-MISMATCH'").get().status, "Pending");
    db.close();
});
