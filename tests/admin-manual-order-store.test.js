"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const Database = require("better-sqlite3");
const { ensureAdminManualOrderSchema, makeAdminOrderId, createManualOrderIntent, updateManualOrderSubmission, listManualOrders } = require("../lib/admin-manual-order-store");


test("adds identity columns to an existing manual-order database", () => {
    const db = new Database(":memory:");
    db.exec(`
        CREATE TABLE admin_manual_orders (
            id INTEGER PRIMARY KEY AUTOINCREMENT, order_id TEXT NOT NULL UNIQUE,
            order_type TEXT NOT NULL, purpose TEXT NOT NULL, product_id TEXT NOT NULL,
            amount REAL NOT NULL, delivery_data_json TEXT NOT NULL, external_id TEXT NOT NULL UNIQUE,
            nexus_order_id TEXT, supplier_status TEXT NOT NULL DEFAULT 'submitting',
            error_code TEXT, created_by INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
    `);
    ensureAdminManualOrderSchema(db);
    const columns = db.prepare("PRAGMA table_info(admin_manual_orders)").all().map(column => column.name);
    assert.ok(columns.includes("account_nickname"));
    assert.ok(columns.includes("account_country"));
    db.close();
});

test("manual admin orders use a separate ID namespace and retain an audit trail", () => {
    const db = new Database(":memory:");
    ensureAdminManualOrderSchema(db);
    const id = makeAdminOrderId(new Date("2026-12-19T12:00:00.000Z"));
    assert.match(id, /^HS-ADM-20261219-[A-F0-9]{6}$/);
    const intent = createManualOrderIntent(db, {
        orderId: id, externalId: "hiro-admin-test-1", orderType: "admin_personal",
        purpose: "Admin test purchase", productId: "mlbb:test", amount: 1,
        deliveryData: { player_id: "123", server: "456" }, accountNickname: "Test Player", accountCountry: "Indonesia", createdBy: 1
    });
    updateManualOrderSubmission(db, { orderId: id, actorUserId: 1, status: "pending", nexusOrderId: "N-1" });
    const [row] = listManualOrders(db);
    assert.equal(row.orderId, intent.orderId);
    assert.equal(row.orderType, "admin_personal");
    assert.equal(row.nexusOrderId, "N-1");
    assert.equal(row.accountNickname, "Test Player");
    assert.equal(row.accountCountry, "Indonesia");
    assert.equal(row.deliveryData, undefined);
    assert.equal(JSON.parse(db.prepare("SELECT delivery_data_json FROM admin_manual_orders WHERE order_id = ?").get(id).delivery_data_json).player_id, "123");
    db.close();
});
