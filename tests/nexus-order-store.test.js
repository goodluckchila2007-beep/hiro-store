"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const Database = require("better-sqlite3");
const {
    ensureNexusOrderSchema,
    recordSupplierOrder,
    recordNexusWebhook,
    normalizeNexusOrderResponse,
    applyNexusOrderSnapshot,
    recordSupplierExchange
} = require("../lib/nexus-order-store");

function setup() {
    const db = new Database(":memory:");
    ensureNexusOrderSchema(db);
    db.exec("CREATE TABLE order_items (id INTEGER PRIMARY KEY, fulfillment_status TEXT, fulfillment_error TEXT)");
    db.prepare("INSERT INTO order_items (id, fulfillment_status) VALUES (1, 'Processing')").run();
    const hash = crypto.createHash("sha256").update("request-without-persisting-secrets").digest("hex");
    recordSupplierOrder(db, {
        internalOrderId: "hiro-100",
        orderItemId: 1,
        externalId: "hiro-100-item-1",
        productId: "test-product",
        amount: 1,
        requestPayloadHash: hash
    });
    return { db, hash };
}

function webhook(status, updatedAt, overrides = {}) {
    return {
        event: "statusChange",
        order: {
            id: "nexus-1",
            externalId: "hiro-100-item-1",
            status,
            updatedAt,
            ...overrides
        }
    };
}

test("creates durable supplier-order and webhook tables without storing delivery secrets", () => {
    const { db } = setup();
    const columns = db.prepare("PRAGMA table_info(supplier_orders)").all().map(row => row.name);
    assert.ok(columns.includes("request_payload_hash"));
    assert.ok(!columns.includes("delivery_data"));
    assert.ok(!columns.includes("deliveryData"));
    assert.ok(db.prepare("SELECT count(*) AS n FROM supplier_orders").get().n === 1);
    db.close();
});

test("applies a matching signed-event payload once and ignores duplicate delivery", () => {
    const { db } = setup();
    const event = webhook("completed", "2026-12-17T10:00:00.000Z");
    const payloadHash = crypto.createHash("sha256").update(JSON.stringify(event)).digest("hex");
    const first = recordNexusWebhook(db, { event, payloadHash });
    const duplicate = recordNexusWebhook(db, { event, payloadHash });
    assert.equal(first.applied, true);
    assert.equal(duplicate.duplicate, true);
    assert.equal(db.prepare("SELECT supplier_status FROM supplier_orders").get().supplier_status, "completed");
    assert.equal(db.prepare("SELECT fulfillment_status FROM order_items WHERE id = 1").get().fulfillment_status, "Completed");
    assert.equal(db.prepare("SELECT count(*) AS n FROM supplier_webhook_events").get().n, 1);
    db.close();
});

test("does not allow older pending webhook to overwrite completed status", () => {
    const { db } = setup();
    const hash = value => crypto.createHash("sha256").update(value).digest("hex");
    recordNexusWebhook(db, {
        event: webhook("completed", "2026-12-17T10:00:00.000Z"),
        payloadHash: hash("completed")
    });
    const older = recordNexusWebhook(db, {
        event: webhook("pending", "2026-12-17T09:59:00.000Z"),
        payloadHash: hash("pending")
    });
    assert.equal(older.stale, true);
    assert.equal(db.prepare("SELECT supplier_status FROM supplier_orders").get().supplier_status, "completed");
    db.close();
});

test("terminal webhook releases only the matching recovery lock", () => {
    const { db, hash } = setup();
    db.exec("CREATE TABLE admin_order_recovery_locks (order_item_id INTEGER PRIMARY KEY, external_id TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL)");
    db.prepare("INSERT INTO admin_order_recovery_locks (order_item_id, external_id, created_at) VALUES (1, ?, ?)").run("hiro-100-item-1", "2026-12-17T09:00:00.000Z");
    const event = webhook("failed", "2026-12-17T10:00:00.000Z");
    const payloadHash = crypto.createHash("sha256").update(JSON.stringify(event)).digest("hex");
    recordNexusWebhook(db, { event, payloadHash });
    assert.equal(db.prepare("SELECT count(*) AS n FROM admin_order_recovery_locks").get().n, 0);
    db.close();
});

test("persists unmatched events for later reconciliation", () => {
    const { db } = setup();
    const event = webhook("failed", "2026-12-17T10:00:00.000Z");
    event.order.externalId = "not-yet-linked";
    const payloadHash = crypto.createHash("sha256").update("unmatched").digest("hex");
    const result = recordNexusWebhook(db, { event, payloadHash });
    assert.equal(result.matched, false);
    assert.equal(db.prepare("SELECT processing_status FROM supplier_webhook_events").get().processing_status, "unmatched");
    db.close();
});

test("normalizes both object and array order lookup responses", () => {
    const order = { id: "nexus-1", externalId: "hiro-100-item-1", status: "completed", updatedAt: "2026-12-17T10:00:00.000Z" };
    assert.deepEqual(normalizeNexusOrderResponse(order, order.externalId), order);
    assert.deepEqual(normalizeNexusOrderResponse([order], order.externalId), order);
    assert.throws(() => normalizeNexusOrderResponse([], order.externalId), /No matching/);
});

test("applies a polled order snapshot to a known supplier order", () => {
    const { db } = setup();
    const order = { id: "nexus-1", externalId: "hiro-100-item-1", status: "completed", updatedAt: "2026-12-17T10:00:00.000Z" };
    const result = applyNexusOrderSnapshot(db, order.externalId, [order]);
    assert.equal(result.applied, true);
    assert.equal(db.prepare("SELECT supplier_status FROM supplier_orders").get().supplier_status, "completed");
    db.close();
});


test("an older supplier attempt cannot overwrite the latest attempt's item status", () => {
    const { db, hash } = setup();
    recordSupplierOrder(db, {
        internalOrderId: "hiro-100", orderItemId: 1, externalId: "hiro-100-item-2",
        productId: "test-product", amount: 1, requestPayloadHash: hash,
        createdAt: "2099-12-18T10:00:00.000Z"
    });
    const event = webhook("failed", "2026-12-19T10:00:00.000Z");
    const payloadHash = crypto.createHash("sha256").update("old-attempt-failed").digest("hex");
    const result = recordNexusWebhook(db, { event, payloadHash });
    assert.equal(result.applied, true);
    assert.equal(db.prepare("SELECT fulfillment_status FROM order_items WHERE id = 1").get().fulfillment_status, "Processing");
    db.close();
});

test("late pending create response cannot overwrite a completed webhook", () => {
    const { db } = setup();
    const event = webhook("completed", "2026-12-17T10:00:00.000Z");
    const payloadHash = crypto.createHash("sha256").update(JSON.stringify(event)).digest("hex");
    recordNexusWebhook(db, { event, payloadHash });
    const lateCreateResponse = {
        id: "nexus-1", externalId: "hiro-100-item-1",
        status: "pending", updatedAt: "2026-12-17T10:01:00.000Z"
    };
    const result = applyNexusOrderSnapshot(db, lateCreateResponse.externalId, lateCreateResponse);
    assert.equal(result.applied, false);
    assert.equal(result.stale, true);
    assert.equal(db.prepare("SELECT supplier_status FROM supplier_orders").get().supplier_status, "completed");
    assert.equal(db.prepare("SELECT fulfillment_status FROM order_items WHERE id = 1").get().fulfillment_status, "Completed");
    db.close();
});

test("rejects malformed or unsupported webhook events", () => {
    const { db } = setup();
    const payloadHash = crypto.createHash("sha256").update("bad").digest("hex");
    assert.throws(() => recordNexusWebhook(db, { event: { event: "other", order: {} }, payloadHash }), /Unsupported/);
    assert.throws(() => recordNexusWebhook(db, { event: webhook("unknown", "2026-12-17T10:00:00.000Z"), payloadHash }), /invalid/);
    db.close();
});

test("stores redacted supplier request, response and webhook payloads for audit", () => {
    const { db, hash } = setup();
    const request = { product: "sku-1", deliveryData: { player_id: "12345" }, authorization: "Bearer private", apiToken: "private-token" };
    const response = { order: { id: "nexus-1", status: "pending" }, access_token: "private-response-token" };
    recordSupplierExchange(db, "hiro-100-item-1", { request, response });
    const saved = db.prepare("SELECT request_payload_json, response_payload_json FROM supplier_orders").get();
    assert.match(saved.request_payload_json, /12345/);
    assert.match(saved.request_payload_json, /REDACTED/);
    assert.doesNotMatch(saved.request_payload_json, /Bearer private|private-token/);
    assert.doesNotMatch(saved.response_payload_json, /private-response-token/);
    const event = webhook("completed", "2026-12-17T10:00:00.000Z", { apiSecret: "callback-secret" });
    const payloadHash = crypto.createHash("sha256").update(JSON.stringify(event)).digest("hex");
    recordNexusWebhook(db, { event, payloadHash });
    const callback = db.prepare("SELECT payload_json FROM supplier_webhook_events").get();
    assert.match(callback.payload_json, /REDACTED/);
    assert.doesNotMatch(callback.payload_json, /callback-secret/);
    db.close();
});
