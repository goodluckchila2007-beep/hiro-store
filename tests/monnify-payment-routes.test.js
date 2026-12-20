"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const Database = require("better-sqlite3");
const express = require("express");
const { createMonnifyPaymentRoutes } = require("../lib/monnify-payment-routes");
const { createPlayerVerificationToken } = require("../lib/player-verification");

function setup(options = {}) {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, email TEXT, phone TEXT);
    CREATE TABLE products (
      id INTEGER PRIMARY KEY, category_id TEXT, offer_id TEXT, title TEXT,
      retail_price_ngn INTEGER, available INTEGER, supplier_price_usd REAL, nexus_amount_type_json TEXT,
      nexus_product_id TEXT, nexus_available INTEGER, nexus_is_released INTEGER, nexus_supplier_availability_confirmed INTEGER,
      nexus_release_confirmed INTEGER, nexus_region_confirmed INTEGER,
      nexus_fulfilment_confirmed INTEGER, nexus_delivery_data_json TEXT
    );
    CREATE TABLE orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT, order_id TEXT UNIQUE, reference TEXT UNIQUE,
      email TEXT, phone TEXT, amount INTEGER, order_total INTEGER, amount_charged INTEGER,
      currency TEXT, status TEXT, paid_at TEXT, created_at TEXT, user_id INTEGER,
      subtotal_ngn INTEGER, discount_ngn INTEGER, coupon_id INTEGER, coupon_code TEXT,
      coins_redeemed INTEGER, coins_discount_ngn INTEGER
    );
    CREATE TABLE order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT, order_id TEXT, title TEXT, price INTEGER,
      quantity INTEGER, player_id TEXT, server_id TEXT, supplier_price_usd REAL, supplier_cost_ngn INTEGER,
      fulfillment_status TEXT, offer_id TEXT, category_id TEXT, player_name TEXT,
      player_region TEXT, player_fields_json TEXT
    );
    CREATE TABLE store_settings (key TEXT PRIMARY KEY, value TEXT);
    INSERT INTO store_settings VALUES ('max_quantity','20'), ('nexus_usd_ngn_rate','1500');
    CREATE TABLE coupon_redemptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, coupon_id INTEGER, user_id INTEGER, order_id TEXT UNIQUE,
      discount_ngn INTEGER, status TEXT, created_at TEXT, updated_at TEXT
    );
    CREATE TABLE coin_reservations (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, order_id TEXT UNIQUE,
      coins INTEGER, discount_ngn INTEGER, status TEXT, created_at TEXT, updated_at TEXT
    );
  `);
  db.prepare("INSERT INTO users VALUES (1, 'Test Buyer', 'buyer@example.com', '08000000000')").run();
  db.prepare(`INSERT INTO products (
    id, category_id, offer_id, title, retail_price_ngn, available, supplier_price_usd, nexus_amount_type_json,
    nexus_product_id, nexus_available, nexus_is_released, nexus_supplier_availability_confirmed, nexus_release_confirmed,
    nexus_region_confirmed, nexus_fulfilment_confirmed, nexus_delivery_data_json
  ) VALUES (1, 'mobile_legends_global', 'mlbb:test:pack', 'Test Diamonds', 2500, 1, 1.25, '{"type":"one"}',
    'mlbb:test:pack', 1, 1, 1, 1, 1, 1, '[{"id":"player_id","label":"User ID","required":true},{"id":"server","label":"Server ID","required":true}]')`).run();

  let verification = options.verification || { paymentStatus: "PENDING", amountPaid: 0, currencyCode: "NGN", transactionReference: "MNFY-TEST-1" };
  let initializedRedirectUrl = "";
  let commitCount = 0;
  let fulfillmentCount = 0;
  const client = {
    async initializeTransaction(input) {
      initializedRedirectUrl = input.redirectUrl;
      assert.equal(input.amount, 2500);
      assert.equal(input.customerEmail, "buyer@example.com");
      return { checkoutUrl: "https://checkout.monnify.com/test-session", transactionReference: "MNFY-TEST-1" };
    },
    async verifyTransaction() { return verification; }
  };
  const app = express();
  app.use(express.json({ verify(req, res, buffer) {
    if (req.originalUrl.startsWith("/api/webhooks/monnify/")) req.rawBody = Buffer.from(buffer);
  }}));
  const requireLogin = (req, res, next) => { req.session = { userId: 1 }; next(); };
  const requireAdmin = (req, res, next) => { req.session = { userId: 1 }; next(); };
  const routes = createMonnifyPaymentRoutes({
    app, db, requireLogin, requireAdmin,
    frontendOrigin: "http://localhost:3001",
    clientFactory: options.clientFactory || (() => client),
    isStorefrontInMaintenance: options.isStorefrontInMaintenance || (() => false),
    createReference: () => "HIRO-TEST-000001",
    commitCheckoutRewards: () => { commitCount++; },
    onPaymentVerified: options.onPaymentVerified || (async () => { fulfillmentCount++; }),
    onSideEffectError: () => {}
  });
  const server = app.listen(0);
  const base = new Promise(resolve => server.once("listening", () => resolve("http://127.0.0.1:" + server.address().port)));
  return {
    db, server, base, setVerification(value) { verification = value; },
    get commitCount() { return commitCount; },
    get fulfillmentCount() { return fulfillmentCount; },
    get initializedRedirectUrl() { return initializedRedirectUrl; },
    reconcilePendingPayments(limit) { return routes.reconcilePendingPayments(limit); },
    async close() { await new Promise(resolve => server.close(resolve)); db.close(); }
  };
}

async function initialize(base, overrides = {}) {
  return fetch(base + "/api/checkout/monnify/initialize", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      items: [{ categoryId: "mobile_legends_global", offerId: "mlbb:test:pack", qty: 1,
        playerFields: { player_id: "123456789", server: "1234" } }],
      ...overrides
    })
  });
}

test("maintenance mode blocks Monnify checkout before creating an order", async t => {
  const h = setup({ isStorefrontInMaintenance: () => true }); t.after(() => h.close());
  const response = await initialize(await h.base);
  assert.equal(response.status, 503);
  assert.equal(h.db.prepare("SELECT COUNT(*) AS n FROM orders").get().n, 0);
});

test("server-side maximum quantity rejects oversized checkout requests", async t => {
  const h = setup(); t.after(() => h.close());
  const response = await initialize(await h.base, { items: [{ categoryId: "mobile_legends_global", offerId: "mlbb:test:pack", qty: 21,
    playerFields: { player_id: "123456789", server: "1234" } }] });
  assert.equal(response.status, 400);
  assert.equal(h.db.prepare("SELECT COUNT(*) AS n FROM orders").get().n, 0);
});

test("initializes sandbox checkout from server-side product pricing and stores a pending order", async t => {
  const h = setup(); t.after(() => h.close());
  const response = await initialize(await h.base, { items: [{ categoryId: "mobile_legends_global", offerId: "mlbb:test:pack", qty: 1, price: 1, playerFields: { player_id: "123456789", server: "1234" } }] });
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.success, true);
  assert.equal(data.amountNgn, 2500);
  assert.equal(data.checkoutUrl, "https://checkout.monnify.com/test-session");
  const redirectUrl = new URL(h.initializedRedirectUrl);
  assert.equal(redirectUrl.pathname, "/payment/return");
  assert.equal(redirectUrl.search, "");
  const order = h.db.prepare("SELECT * FROM orders WHERE order_id = ?").get(data.orderId);
  assert.equal(order.status, "Pending");
  assert.equal(order.amount_charged, 0);
  assert.equal(order.order_total, 2500);
  const payment = h.db.prepare("SELECT * FROM monnify_transactions WHERE payment_reference = ?").get(data.paymentReference);
  assert.equal(payment.status, "PENDING");
  assert.equal(payment.amount_ngn, 2500);
  assert.equal(h.db.prepare("SELECT supplier_cost_ngn FROM order_items WHERE order_id = ?").get(data.orderId).supplier_cost_ngn, 1875);
});

test("failed Monnify initialization cancels the pending order and never marks it paid", async t => {
  const h = setup({ clientFactory: () => { throw new Error("missing sandbox credentials"); } }); t.after(() => h.close());
  const response = await initialize(await h.base);
  const data = await response.json();
  assert.equal(response.status, 503);
  assert.equal(data.success, false);
  assert.equal(h.db.prepare("SELECT status FROM orders").get().status, "Cancelled");
  assert.equal(h.db.prepare("SELECT status FROM monnify_transactions").get().status, "INITIALIZATION_FAILED");
});

test("keeps uncertain Monnify initialization pending and automatically reconciles it", async t => {
  const client = {
    async initializeTransaction() {
      const error = new Error("Network timeout after Monnify may have accepted the request");
      error.details = { cause: "timeout" };
      throw error;
    },
    async verifyTransaction() {
      return { paymentStatus: "PAID", amountPaid: 2500, currencyCode: "NGN", transactionReference: "MNFY-TEST-1" };
    }
  };
  const h = setup({ clientFactory: () => client }); t.after(() => h.close());
  const base = await h.base;
  const response = await initialize(base);
  assert.equal(response.status, 502);
  assert.equal(h.db.prepare("SELECT status FROM orders").get().status, "Pending");
  assert.equal(h.db.prepare("SELECT status FROM monnify_transactions").get().status, "INITIALIZATION_FAILED");

  const summary = await h.reconcilePendingPayments(20);
  assert.deepEqual(summary, { checked: 1, paid: 1, errors: 0 });
  assert.equal(h.db.prepare("SELECT status FROM monnify_transactions").get().status, "PAID");
  assert.equal(h.db.prepare("SELECT status FROM orders").get().status, "Paid");
  assert.equal(h.db.prepare("SELECT amount_charged FROM orders").get().amount_charged, 250000);
});

test("unknown Monnify verification responses remain eligible for automatic recovery", async t => {
  const h = setup(); t.after(() => h.close());
  const base = await h.base;
  await initialize(base);
  h.setVerification({ paymentStatus: "UNKNOWN", amountPaid: 0, currencyCode: "NGN" });
  const first = await h.reconcilePendingPayments(20);
  assert.deepEqual(first, { checked: 1, paid: 0, errors: 0 });
  assert.equal(h.db.prepare("SELECT status FROM monnify_transactions").get().status, "PENDING");
  assert.ok(h.db.prepare("SELECT last_verified_at FROM monnify_transactions").get().last_verified_at);

  h.setVerification({ paymentStatus: "PAID", amountPaid: 2500, currencyCode: "NGN", transactionReference: "MNFY-TEST-1" });
  const second = await h.reconcilePendingPayments(20);
  assert.equal(second.paid, 1);
  assert.equal(h.db.prepare("SELECT status FROM monnify_transactions").get().status, "PAID");
  assert.equal(h.db.prepare("SELECT status FROM orders").get().status, "Paid");
});

test("rejects missing required player fields before creating an order", async t => {
  const h = setup(); t.after(() => h.close());
  const response = await initialize(await h.base, { items: [{ categoryId: "mobile_legends_global", offerId: "mlbb:test:pack", qty: 1, playerFields: { player_id: "123456789" } }] });
  assert.equal(response.status, 400);
  assert.equal(h.db.prepare("SELECT COUNT(*) AS n FROM orders").get().n, 0);
});

test("regional Nexus checkout requires a current token bound to exact player fields and region", async t => {
  const h = setup(); t.after(() => h.close());
  h.db.prepare(`INSERT INTO products (
    id, category_id, offer_id, title, retail_price_ngn, available, supplier_price_usd, nexus_amount_type_json,
    nexus_product_id, nexus_available, nexus_is_released, nexus_supplier_availability_confirmed, nexus_release_confirmed,
    nexus_region_confirmed, nexus_fulfilment_confirmed, nexus_delivery_data_json
  ) VALUES (2, 'mobile_legends_indonesia', 'mlbb:diamonds-indonesia:3', 'Indonesia Diamonds', 2500, 1, 1.5, '{"type":"one"}',
    'mlbb:diamonds-indonesia:3', 1, 1, 1, 1, 1, 1, '[{"id":"player_id","required":true},{"id":"server","required":true}]')`).run();
  const base = await h.base;
  const item = { categoryId: "mobile_legends_indonesia", offerId: "mlbb:diamonds-indonesia:3", qty: 1,
    playerFields: { player_id: "123456789", server_id: "1234" } };
  const tokenDeliveryData = { player_id: item.playerFields.player_id, server: item.playerFields.server_id };
  const missing = await initialize(base, { items: [item] });
  assert.equal(missing.status, 409);
  assert.equal(h.db.prepare("SELECT COUNT(*) AS n FROM orders").get().n, 0);

  const secret = process.env.SESSION_SECRET || "hiro-store-dev-secret";
  const wrongRegionToken = createPlayerVerificationToken({ productId: item.offerId, categoryId: item.categoryId,
    deliveryData: tokenDeliveryData, region: "Philippines", secret });
  const wrongRegion = await initialize(base, { items: [{ ...item, playerVerificationToken: wrongRegionToken }] });
  assert.equal(wrongRegion.status, 409);

  const validToken = createPlayerVerificationToken({ productId: item.offerId, categoryId: item.categoryId,
    deliveryData: tokenDeliveryData, region: "Indonesia", secret });
  const valid = await initialize(base, { items: [{ ...item, playerVerificationToken: validToken }] });
  assert.equal(valid.status, 200);
  assert.equal((await valid.json()).success, true);
});

test("checkout stores NGN supplier-cost snapshots for non-Nexus USD-priced items too", async t => {
  const h = setup(); t.after(() => h.close());
  h.db.prepare("UPDATE products SET nexus_product_id = NULL WHERE id = 1").run();
  const base = await h.base;
  const response = await initialize(base);
  assert.equal(response.status, 200);
  const item = h.db.prepare("SELECT supplier_price_usd, supplier_cost_ngn FROM order_items").get();
  assert.equal(item.supplier_price_usd, 1.25);
  assert.equal(item.supplier_cost_ngn, 1875);
});

test("rejects invalid numeric account fields and quantities for fixed-pack products", async t => {
  const h = setup(); t.after(() => h.close());
  const base = await h.base;
  const badId = await initialize(base, { items: [{ categoryId: "mobile_legends_global", offerId: "mlbb:test:pack", qty: 1, playerFields: { player_id: "abc123", server: "1234" } }] });
  assert.equal(badId.status, 400);
  const badQuantity = await initialize(base, { items: [{ categoryId: "mobile_legends_global", offerId: "mlbb:test:pack", qty: 2, playerFields: { player_id: "123456789", server: "1234" } }] });
  assert.equal(badQuantity.status, 400);
  assert.equal(h.db.prepare("SELECT COUNT(*) AS n FROM orders").get().n, 0);
});

test("does not mark an underpaid PAID response as paid", async t => {
  const h = setup(); t.after(() => h.close());
  const base = await h.base;
  const init = await (await initialize(base)).json();
  h.setVerification({ paymentStatus: "PAID", amountPaid: 2499, currencyCode: "NGN", transactionReference: "MNFY-TEST-1" });
  const response = await fetch(base + "/api/payments/monnify/verify?paymentReference=" + encodeURIComponent(init.paymentReference));
  const data = await response.json();
  assert.equal(data.paymentStatus, "AMOUNT_MISMATCH");
  assert.equal(data.paid, false);
  assert.equal(h.db.prepare("SELECT status FROM orders WHERE order_id = ?").get(init.orderId).status, "Pending");
  assert.equal(h.commitCount, 0);
});

test("marks an exact verified NGN payment paid once, even when verification is repeated", async t => {
  const h = setup(); t.after(() => h.close());
  const base = await h.base;
  const init = await (await initialize(base)).json();
  h.setVerification({ paymentStatus: "PAID", amountPaid: 2500, currencyCode: "NGN", transactionReference: "MNFY-TEST-1", paymentMethod: "ACCOUNT_TRANSFER" });
  const url = base + "/api/payments/monnify/verify?paymentReference=" + encodeURIComponent(init.paymentReference);
  const first = await (await fetch(url)).json();
  const second = await (await fetch(url)).json();
  assert.equal(first.paid, true);
  assert.equal(second.paid, true);
  assert.equal(h.db.prepare("SELECT status FROM orders WHERE order_id = ?").get(init.orderId).status, "Paid");
  assert.equal(h.db.prepare("SELECT amount_charged FROM orders WHERE order_id = ?").get(init.orderId).amount_charged, 250000);
  assert.equal(h.commitCount, 1);
  assert.equal(h.fulfillmentCount, 2);
});

test("Admin re-verification restores a previously paid order that was incorrectly cancelled", async t => {
  const h = setup(); t.after(() => h.close());
  const base = await h.base;
  const init = await (await initialize(base)).json();
  h.setVerification({ paymentStatus: "PAID", amountPaid: 2500, currencyCode: "NGN", transactionReference: "MNFY-TEST-1" });
  let response = await fetch(base + "/api/payments/monnify/verify?paymentReference=" + encodeURIComponent(init.paymentReference));
  assert.equal(response.status, 200);
  h.db.prepare("UPDATE orders SET status = 'Cancelled', paid_at = NULL, amount_charged = 0 WHERE order_id = ?").run(init.orderId);
  response = await fetch(base + "/api/payments/monnify/verify?paymentReference=" + encodeURIComponent(init.paymentReference));
  assert.equal(response.status, 200);
  const order = h.db.prepare("SELECT status, paid_at, amount_charged FROM orders WHERE order_id = ?").get(init.orderId);
  assert.equal(order.status, "Paid");
  assert.ok(order.paid_at);
  assert.equal(order.amount_charged, 250000);
});

test("verified payment remains successful when Nexus fulfilment throws", async t => {
  const h = setup({ onPaymentVerified: async () => { throw new Error("Nexus unavailable"); } }); t.after(() => h.close());
  const base = await h.base;
  const init = await (await initialize(base)).json();
  h.setVerification({ paymentStatus: "PAID", amountPaid: 2500, currencyCode: "NGN", transactionReference: "MNFY-TEST-1" });
  const response = await fetch(base + "/api/payments/monnify/verify?paymentReference=" + encodeURIComponent(init.paymentReference));
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.paid, true);
  assert.equal(data.paymentStatus, "PAID");
  assert.equal(data.fulfilmentPending, true);
  assert.equal(h.db.prepare("SELECT status FROM orders WHERE order_id = ?").get(init.orderId).status, "Paid");
});

test("webhook verifies with Monnify server API and safely acknowledges duplicate events", async t => {
  const oldSecret = process.env.MONNIFY_WEBHOOK_PATH_SECRET;
  const oldUnsigned = process.env.MONNIFY_ALLOW_UNSIGNED_SANDBOX_WEBHOOKS;
  const oldNodeEnv = process.env.NODE_ENV;
  process.env.MONNIFY_WEBHOOK_PATH_SECRET = "test-path-secret";
  process.env.MONNIFY_ALLOW_UNSIGNED_SANDBOX_WEBHOOKS = "true";
  process.env.NODE_ENV = "test";
  const h = setup(); t.after(async () => {
    await h.close();
    if (oldSecret === undefined) delete process.env.MONNIFY_WEBHOOK_PATH_SECRET; else process.env.MONNIFY_WEBHOOK_PATH_SECRET = oldSecret;
    if (oldUnsigned === undefined) delete process.env.MONNIFY_ALLOW_UNSIGNED_SANDBOX_WEBHOOKS; else process.env.MONNIFY_ALLOW_UNSIGNED_SANDBOX_WEBHOOKS = oldUnsigned;
    if (oldNodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = oldNodeEnv;
  });
  const base = await h.base;
  const init = await (await initialize(base)).json();
  h.setVerification({ paymentStatus: "PAID", amountPaid: 2500, currencyCode: "NGN", transactionReference: "MNFY-TEST-1" });
  const payload = JSON.stringify({ eventType: "SUCCESSFUL_TRANSACTION", eventData: { paymentReference: init.paymentReference, paymentStatus: "PAID" } });
  const send = () => fetch(base + "/api/webhooks/monnify/test-path-secret", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: payload
  });
  const first = await (await send()).json();
  const duplicate = await (await send()).json();
  assert.equal(first.paid, true);
  assert.equal(duplicate.duplicate, true);
  assert.equal(h.commitCount, 1);
});

test("scheduled reconciliation confirms paid orders without a customer browser return", async t => {
  const h = setup(); t.after(() => h.close());
  const init = await (await initialize(await h.base)).json();
  h.setVerification({ paymentStatus: "PAID", amountPaid: 2500, currencyCode: "NGN", transactionReference: "MNFY-TEST-1" });
  const summary = await h.reconcilePendingPayments(20);
  assert.equal(summary.checked, 1);
  assert.equal(summary.paid, 1);
  assert.equal(h.db.prepare("SELECT status FROM orders WHERE order_id = ?").get(init.orderId).status, "Paid");
  assert.equal(h.fulfillmentCount, 1);
});

test("admin can manually reconcile a payment by its reference", async t => {
  const h = setup(); t.after(() => h.close());
  const init = await (await initialize(await h.base)).json();
  h.setVerification({ paymentStatus: "PAID", amountPaid: 2500, currencyCode: "NGN", transactionReference: "MNFY-TEST-1" });
  const response = await fetch(await h.base + "/api/admin/payments/" + encodeURIComponent(init.paymentReference) + "/reconcile", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.paid, true);
  assert.equal(h.db.prepare("SELECT status FROM orders WHERE order_id = ?").get(init.orderId).status, "Paid");
});

test("Admin payment report returns only recorded payment metadata", async t => {
  const h = setup(); t.after(() => h.close());
  const base = await h.base;
  await initialize(base);
  const response = await fetch(base + "/api/admin/payments");
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.payments.length, 1);
  assert.equal(data.payments[0].amountNgn, 2500);
  assert.equal(data.payments[0].customerEmail, "buyer@example.com");
  assert.equal("secretKey" in data.payments[0], false);
});
