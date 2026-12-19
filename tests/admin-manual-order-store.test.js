"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const Database = require("better-sqlite3");
const { ensureAdminManualOrderSchema, makeAdminOrderId, createManualOrderIntent, updateManualOrderSubmission, listManualOrders } = require("../lib/admin-manual-order-store");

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
