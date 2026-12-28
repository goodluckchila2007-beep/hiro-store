"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const Database = require("better-sqlite3");
const { ensureNexusOrderSchema } = require("../lib/nexus-order-store");
const { createNexusAutoFulfillment, stableExternalId } = require("../lib/nexus-auto-fulfillment");

function setup() {
    const db = new Database(":memory:");
    db.exec(`
      CREATE TABLE orders (order_id TEXT PRIMARY KEY, status TEXT, paid_at TEXT);
      CREATE TABLE monnify_transactions (order_id TEXT, status TEXT, currency TEXT DEFAULT 'NGN', amount_ngn INTEGER DEFAULT 2500);
      CREATE TABLE order_items (id INTEGER PRIMARY KEY, order_id TEXT, title TEXT, quantity INTEGER, category_id TEXT, offer_id TEXT, player_region TEXT, player_fields_json TEXT, fulfillment_status TEXT, fulfillment_error TEXT);
      CREATE TABLE products (category_id TEXT, offer_id TEXT, nexus_product_id TEXT, nexus_available INTEGER, nexus_is_released INTEGER, nexus_supplier_availability_confirmed INTEGER, nexus_release_confirmed INTEGER, nexus_region_confirmed INTEGER, nexus_fulfilment_confirmed INTEGER, nexus_confirmation_note TEXT, nexus_amount_type_json TEXT, nexus_delivery_data_json TEXT, nexus_country_policy_json TEXT, nexus_region_restriction_json TEXT);
      INSERT INTO orders VALUES ('HS-1','Paid','2026-12-20T00:00:00.000Z');
      INSERT INTO monnify_transactions VALUES ('HS-1','PAID','NGN',2500);
      INSERT INTO order_items VALUES (1,'HS-1','3 Diamonds',1,'mlbb:diamonds-indonesia','3','ID','{"player_id":"123456789","server":"1234"}','Pending',NULL);
      INSERT INTO products VALUES ('mlbb:diamonds-indonesia','3','mlbb:diamonds-indonesia:3',1,1,1,1,1,1,'Verified supplier region and fulfilment evidence.','{"type":"one"}','[{"id":"player_id","required":true},{"id":"server","required":true}]','{"kind":"allow","countries":["ID"]}',NULL);
    `);
    ensureNexusOrderSchema(db);
    return db;
}

test("automatic Nexus fulfilment is locked off unless both server and admin gates are enabled", async () => {
    process.env.NEXUS_AUTO_FULFILLMENT_ALLOW_PRODUCTION = "false";
    const db = setup();
    const processor = createNexusAutoFulfillment({ db, getSetting: () => "1", clientFactory: () => { throw new Error("must not call"); } });
    const result = await processor.processPaidOrder("HS-1");
    assert.equal(result.reason, "fulfilment_locked_off");
    db.close();
});

test("automatic fulfilment refuses any non-production Nexus host", async () => {
    process.env.NEXUS_AUTO_FULFILLMENT_ALLOW_PRODUCTION = "true";
    const db = setup();
    const processor = createNexusAutoFulfillment({ db, getSetting: () => "1", clientFactory: () => ({ baseUrl: "https://nexus-sandbox.amadeustech.dev", async createOrder() { throw new Error("must not call"); } }) });
    await assert.rejects(processor.processPaidOrder("HS-1"), /production endpoint/);
    db.close();
});

test("automatic fulfilment submits only after verified payment and persists a stable idempotency key", async () => {
    process.env.NEXUS_AUTO_FULFILLMENT_ALLOW_PRODUCTION = "true";
    const db = setup();
    let calls = 0;
    const processor = createNexusAutoFulfillment({
      db, getSetting: () => "1",
      clientFactory: () => ({
        baseUrl: "https://nexus.amadeustech.dev",
        async createOrder(payload) {
          calls += 1;
          return { id: "N-1", externalId: payload.externalId, status: "pending", updatedAt: "2026-12-20T00:01:00.000Z" };
        }
      })
    });
    const first = await processor.processPaidOrder("HS-1");
    assert.equal(first.submitted, 1);
    assert.equal(calls, 1);
    const saved = db.prepare("SELECT external_id, submission_state FROM supplier_orders WHERE order_item_id=1").get();
    assert.equal(saved.external_id, stableExternalId("HS-1", 1));
    assert.equal(saved.submission_state, "submitted");
    const second = await processor.processPaidOrder("HS-1");
    assert.equal(second.alreadySubmitted, 1);
    assert.equal(calls, 1);
    db.close();
});


test("unknown supplier submission outcome is never blindly retried", async () => {
    process.env.NEXUS_AUTO_FULFILLMENT_ALLOW_PRODUCTION = "true";
    const db = setup();
    let calls = 0;
    const processor = createNexusAutoFulfillment({
      db, getSetting: () => "1",
      clientFactory: () => ({
        baseUrl: "https://nexus.amadeustech.dev",
        async createOrder() { calls += 1; throw new Error("network timeout"); }
      })
    });
    const first = await processor.processPaidOrder("HS-1");
    assert.equal(first.unknown, 1);
    const second = await processor.processPaidOrder("HS-1");
    assert.equal(second.alreadySubmitted, 1);
    assert.equal(calls, 1);
    assert.equal(db.prepare("SELECT submission_state FROM supplier_orders WHERE order_item_id=1").get().submission_state, "unknown");
    db.close();
});


test("owner-controlled Nexus test can submit one verified paid item while global automatic fulfilment stays locked", async () => {
    process.env.NEXUS_AUTO_FULFILLMENT_ALLOW_PRODUCTION = "false";
    const db = setup();
    let calls = 0;
    const processor = createNexusAutoFulfillment({
      db, getSetting: () => "0",
      clientFactory: () => ({
        baseUrl: "https://nexus.amadeustech.dev",
        async createOrder(payload) {
          calls += 1;
          return { id: "N-CONTROLLED-1", externalId: payload.externalId, status: "pending", updatedAt: "2026-12-20T00:02:00.000Z" };
        }
      })
    });
    const result = await processor.processPaidOrder("HS-1", { controlledTest: true });
    assert.equal(result.submitted, 1);
    assert.equal(result.controlledTest, true);
    assert.equal(calls, 1);
    assert.equal(db.prepare("SELECT submission_state FROM supplier_orders WHERE order_item_id=1").get().submission_state, "submitted");
    const repeated = await processor.processPaidOrder("HS-1", { controlledTest: true });
    assert.equal(repeated.skipped, true);
    assert.equal(repeated.reason, "supplier_submission_already_exists");
    assert.equal(calls, 1);
    db.close();
});

test("controlled Nexus test refuses multiple items or quantities above one", async () => {
    process.env.NEXUS_AUTO_FULFILLMENT_ALLOW_PRODUCTION = "false";
    const db = setup();
    db.prepare("UPDATE order_items SET quantity = 2 WHERE id = 1").run();
    let calls = 0;
    const processor = createNexusAutoFulfillment({
      db, getSetting: () => "0",
      clientFactory: () => { calls += 1; throw new Error("must not call"); }
    });
    const result = await processor.processPaidOrder("HS-1", { controlledTest: true });
    assert.equal(result.skipped, true);
    assert.equal(result.reason, "controlled_test_requires_one_nexus_item_quantity_one");
    assert.equal(calls, 0);
    db.close();
});

test("automatic fulfilment does not run for an order without verified Monnify payment", async () => {
    process.env.NEXUS_AUTO_FULFILLMENT_ALLOW_PRODUCTION = "true";
    const db = setup();
    db.prepare("UPDATE monnify_transactions SET status='PENDING' WHERE order_id='HS-1'").run();
    let calls = 0;
    const processor = createNexusAutoFulfillment({ db, getSetting: () => "1", clientFactory: () => { calls++; throw new Error("must not call"); } });
    const result = await processor.processPaidOrder("HS-1");
    assert.equal(result.reason, "payment_record_not_verified");
    assert.equal(calls, 0);
    db.close();
});
