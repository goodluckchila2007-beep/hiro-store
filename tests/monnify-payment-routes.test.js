"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const Database = require("better-sqlite3");
const express = require("express");
const { createMonnifyPaymentRoutes, resolveCheckoutCategoryIds } = require("../lib/monnify-payment-routes");

function setup(options = {}) {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, email TEXT, phone TEXT);
    CREATE TABLE products (
      id INTEGER PRIMARY KEY, category_id TEXT, offer_id TEXT, title TEXT,
      retail_price_ngn INTEGER, available INTEGER, supplier_price_usd REAL, nexus_amount_type_json TEXT,
      nexus_product_id TEXT, nexus_supplier_availability_confirmed INTEGER,
      nexus_release_confirmed INTEGER, nexus_region_confirmed INTEGER,
      nexus_fulfilment_confirmed INTEGER, nexus_delivery_data_json TEXT,
      nexus_available INTEGER, nexus_is_released INTEGER, nexus_confirmation_note TEXT, nexus_country_policy_json TEXT, nexus_region_restriction_json TEXT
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
      quantity INTEGER, player_id TEXT, server_id TEXT, supplier_price_usd REAL,
      fulfillment_status TEXT, offer_id TEXT, category_id TEXT, player_name TEXT,
      player_region TEXT, player_fields_json TEXT
    );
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
    nexus_product_id, nexus_supplier_availability_confirmed, nexus_release_confirmed,
    nexus_region_confirmed, nexus_fulfilment_confirmed, nexus_delivery_data_json,
    nexus_available, nexus_is_released, nexus_confirmation_note
  ) VALUES (1, 'mobile_legends_global', 'mlbb:test:pack', 'Test Diamonds', 2500, 1, 1.25, '{"type":"one"}',
    'mlbb:test:pack', 1, 1, 1, 1, '[{"id":"player_id","label":"User ID","required":true},{"id":"server","label":"Server ID","required":true}]',
    1, 0, 'Supplier availability, region and fulfilment evidence reviewed.')`).run();
  db.prepare("UPDATE products SET nexus_country_policy_json = '{\"kind\":\"allow\",\"countries\":[\"ID\"]}' WHERE id = 1").run();

  let verification = options.verification || { paymentStatus: "PENDING", amountPaid: 0, currencyCode: "NGN", transactionReference: "MNFY-TEST-1" };
  let initializedRedirectUrl = "";
  let commitCount = 0;
  let paymentConfirmedCount = 0;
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
  createMonnifyPaymentRoutes({
    app, db, requireLogin, requireAdmin,
    getUsdNgnRate: options.getUsdNgnRate || (() => null),
    frontendOrigin: "http://localhost:3001",
    clientFactory: options.clientFactory || (() => client),
    createReference: () => "HIRO-TEST-000001",
    commitCheckoutRewards: () => { commitCount++; },
    onPaymentConfirmed: async () => { paymentConfirmedCount++; }
  });
  const server = app.listen(0);
  const base = new Promise(resolve => server.once("listening", () => resolve("http://127.0.0.1:" + server.address().port)));
  return {
    db, server, base, setVerification(value) { verification = value; },
    get commitCount() { return commitCount; },
    get paymentConfirmedCount() { return paymentConfirmedCount; },
    get initializedRedirectUrl() { return initializedRedirectUrl; },
    async close() { await new Promise(resolve => server.close(resolve)); db.close(); }
  };
}

async function initialize(base, overrides = {}) {
  const body = {
    items: [{ categoryId: "mobile_legends_global", offerId: "mlbb:test:pack", qty: 1,
      playerFields: { player_id: "123456789", server: "1234" } }],
    ...overrides
  };
  body.items = (body.items || []).map(item => ({ accountRegion: "ID", ...item }));
  return fetch(base + "/api/checkout/monnify/initialize", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
}

test("initializes sandbox checkout from server-side product pricing and stores a pending order", async t => {
  const h = setup({ getUsdNgnRate: () => 1500 }); t.after(() => h.close());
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
  const item = h.db.prepare("SELECT supplier_price_usd, supplier_cost_ngn, supplier_fx_rate FROM order_items WHERE order_id = ?").get(data.orderId);
  assert.equal(item.supplier_price_usd, 1.25);
  assert.equal(item.supplier_cost_ngn, 1875);
  assert.equal(item.supplier_fx_rate, 1500);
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

test("rejects missing required player fields before creating an order", async t => {
  const h = setup(); t.after(() => h.close());
  const response = await initialize(await h.base, { items: [{ categoryId: "mobile_legends_global", offerId: "mlbb:test:pack", qty: 1, playerFields: { player_id: "123456789" } }] });
  assert.equal(response.status, 400);
  assert.equal(h.db.prepare("SELECT COUNT(*) AS n FROM orders").get().n, 0);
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

test("admin can reconcile the exact order and receives its authoritative Monnify status", async t => {
  const h = setup(); t.after(() => h.close());
  const base = await h.base;
  const init = await (await initialize(base)).json();
  h.setVerification({ paymentStatus: "PAID", amountPaid: 2500, currencyCode: "NGN", transactionReference: "MNFY-TEST-1" });
  const response = await fetch(base + "/api/admin/orders/" + init.orderId + "/monnify/reconcile", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: "{}"
  });
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.orderId, init.orderId);
  assert.equal(data.paymentStatus, "PAID");
  assert.equal(data.expectedAmountNgn, 2500);
  assert.equal(data.amountPaid, 2500);
  assert.equal(data.paid, true);
  assert.equal(h.db.prepare("SELECT status FROM orders WHERE order_id = ?").get(init.orderId).status, "Paid");
});

test("admin reconciliation recovers a paid order when the buyer never returns to the browser", async t => {
  const h = setup(); t.after(() => h.close());
  const base = await h.base;
  const init = await (await initialize(base)).json();
  h.setVerification({ paymentStatus: "PAID", amountPaid: 2500, currencyCode: "NGN", transactionReference: "MNFY-TEST-1" });
  const response = await fetch(base + "/api/admin/payments/monnify/reconcile", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ limit: 10 })
  });
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(data.summary, { skipped: false, checked: 1, paid: 1, failed: 0, unresolved: 0, errors: 0 });
  assert.equal(h.db.prepare("SELECT status FROM orders WHERE order_id = ?").get(init.orderId).status, "Paid");
  assert.equal(h.commitCount, 1);
});

test("admin reconciliation leaves an unresolved Monnify payment pending", async t => {
  const h = setup(); t.after(() => h.close());
  const base = await h.base;
  const init = await (await initialize(base)).json();
  const response = await fetch(base + "/api/admin/payments/monnify/reconcile", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ limit: 10 })
  });
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.summary.checked, 1);
  assert.equal(data.summary.unresolved, 1);
  assert.equal(h.db.prepare("SELECT status FROM orders WHERE order_id = ?").get(init.orderId).status, "Pending");
  assert.equal(h.commitCount, 0);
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

test("leaves supplier NGN cost explicitly uncosted when no configured FX rate exists", async t => {
  const h = setup(); t.after(() => h.close());
  const response = await initialize(await h.base);
  const data = await response.json();
  assert.equal(response.status, 200);
  const item = h.db.prepare("SELECT supplier_price_usd, supplier_cost_ngn, supplier_fx_rate FROM order_items WHERE order_id = ?").get(data.orderId);
  assert.equal(item.supplier_price_usd, 1.25);
  assert.equal(item.supplier_cost_ngn, 0);
  assert.equal(item.supplier_fx_rate, null);
});


test("checkout rejects a player region that is not in the supplier allowlist", async t => {
  const h = setup(); t.after(() => h.close());
  const response = await initialize(await h.base, { items: [{ categoryId: "mobile_legends_global", offerId: "mlbb:test:pack", qty: 1, accountRegion: "PH", playerFields: { player_id: "123456789", server: "1234" } }] });
  const data = await response.json();
  assert.equal(response.status, 409);
  assert.equal(data.code, "country_not_allowed");
  assert.equal(h.db.prepare("SELECT COUNT(*) AS n FROM orders").get().n, 0);
});

test("checkout rejects a Nexus product with unknown supplier region policy", async t => {
  const h = setup(); t.after(() => h.close());
  h.db.prepare("UPDATE products SET nexus_country_policy_json = NULL WHERE id = 1").run();
  const response = await initialize(await h.base);
  const data = await response.json();
  assert.equal(response.status, 409);
  assert.equal(data.code, "unknown_policy");
  assert.equal(h.db.prepare("SELECT COUNT(*) AS n FROM orders").get().n, 0);
});


test("verified payment triggers automatic fulfilment hook once, not on repeated verification", async t => {
  const h = setup(); t.after(() => h.close());
  const base = await h.base;
  const init = await (await initialize(base)).json();
  h.setVerification({ paymentStatus: "PAID", amountPaid: 2500, currencyCode: "NGN", transactionReference: "MNFY-TEST-1" });
  const url = base + "/api/payments/monnify/verify?paymentReference=" + encodeURIComponent(init.paymentReference);
  await fetch(url);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.paymentConfirmedCount, 1);
  await fetch(url);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.paymentConfirmedCount, 1);
});


test("Singapore and Malaysia storefront group resolves to all supplier category destinations", () => {
  assert.deepEqual(resolveCheckoutCategoryIds("mobile_legends_singapore_malaysia"), [
    "mobile_legends_malaysia", "mobile_legends_sgmy", "mobile_legends_singapore"
  ]);
  assert.deepEqual(resolveCheckoutCategoryIds("mobile_legends_global"), ["mobile_legends_global"]);
});
