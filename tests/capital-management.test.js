"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const Database = require("better-sqlite3");
const { ensureCapitalManagementSchema, createCapitalEntry, getCapitalManagementSummary } = require("../lib/capital-management");

test("capital entries preserve the exchange rate used and convert USD to NGN", () => {
  const db = new Database(":memory:");
  db.exec("CREATE TABLE orders (order_id TEXT PRIMARY KEY, amount_charged INTEGER, paid_at TEXT, status TEXT); CREATE TABLE order_items (id INTEGER PRIMARY KEY, order_id TEXT, supplier_price_usd REAL, supplier_cost_ngn INTEGER, quantity INTEGER);");
  ensureCapitalManagementSchema(db);
  const investment = createCapitalEntry(db, { entryType: "investment", currency: "USD", amount: 100, exchangeRate: 1500, note: "Initial capital", actorUserId: 1 });
  const expense = createCapitalEntry(db, { entryType: "expense", currency: "NGN", amount: 10000, note: "Business expense", actorUserId: 1 });
  assert.equal(investment.ok, true);
  assert.equal(investment.amountNgn, 150000);
  assert.equal(expense.amountNgn, 10000);
  const summary = getCapitalManagementSummary(db);
  assert.equal(summary.totals.investedCapitalNgn, 150000);
  assert.equal(summary.totals.expensesNgn, 10000);
  assert.equal(summary.entries.length, 2);
  assert.equal(summary.entries.find(entry => entry.currency === "USD").exchangeRate, 1500);
  db.close();
});

test("capital ledger rejects missing USD exchange rates and invalid entries", () => {
  const db = new Database(":memory:");
  db.exec("CREATE TABLE orders (order_id TEXT PRIMARY KEY, amount_charged INTEGER, paid_at TEXT, status TEXT); CREATE TABLE order_items (id INTEGER PRIMARY KEY, order_id TEXT, supplier_price_usd REAL, supplier_cost_ngn INTEGER, quantity INTEGER);");
  ensureCapitalManagementSchema(db);
  assert.equal(createCapitalEntry(db, { entryType: "investment", currency: "USD", amount: 100, exchangeRate: 0, note: "capital" }).ok, false);
  assert.equal(createCapitalEntry(db, { entryType: "other", currency: "NGN", amount: 100, note: "capital" }).ok, false);
  assert.equal(createCapitalEntry(db, { entryType: "expense", currency: "NGN", amount: -1, note: "expense" }).ok, false);
  db.close();
});

test("capital profit and cash position use confirmed paid revenue and recorded NGN supplier costs", () => {
  const db = new Database(":memory:");
  ensureCapitalManagementSchema(db);
  db.exec(`
    CREATE TABLE orders (order_id TEXT PRIMARY KEY, amount_charged INTEGER, paid_at TEXT, status TEXT);
    CREATE TABLE order_items (id INTEGER PRIMARY KEY, order_id TEXT, supplier_price_usd REAL, supplier_cost_ngn INTEGER, quantity INTEGER);
    INSERT INTO orders VALUES ('paid-1', 500000, '2026-12-19T10:00:00.000Z', 'Processing');
    INSERT INTO orders VALUES ('refunded-1', 200000, '2026-12-19T10:00:00.000Z', 'Refunded');
    INSERT INTO order_items VALUES (1, 'paid-1', 1.25, 1000, 2);
    INSERT INTO order_items VALUES (2, 'refunded-1', 1.25, 1000, 1);
  `);
  createCapitalEntry(db, { entryType: "investment", currency: "NGN", amount: 100000, note: "Initial investment" });
  createCapitalEntry(db, { entryType: "expense", currency: "NGN", amount: 5000, note: "Operating expense" });
  const totals = getCapitalManagementSummary(db).totals;
  assert.equal(totals.revenueNgn, 5000);
  assert.equal(totals.supplierCostsNgn, 2000);
  assert.equal(totals.grossProfitNgn, 3000);
  assert.equal(totals.netProfitNgn, -2000);
  assert.equal(totals.capitalPositionNgn, 98000);
  db.close();
});

test("capital profit is withheld when a paid supplier item has no NGN cost snapshot", () => {
  const db = new Database(":memory:");
  ensureCapitalManagementSchema(db);
  db.exec(`
    CREATE TABLE orders (order_id TEXT PRIMARY KEY, amount_charged INTEGER, paid_at TEXT, status TEXT);
    CREATE TABLE order_items (id INTEGER PRIMARY KEY, order_id TEXT, supplier_price_usd REAL, supplier_cost_ngn INTEGER, quantity INTEGER);
    INSERT INTO orders VALUES ('paid-unknown-cost', 500000, '2026-12-19T10:00:00.000Z', 'Processing');
    INSERT INTO order_items VALUES (1, 'paid-unknown-cost', 1.25, 0, 1);
  `);
  const totals = getCapitalManagementSummary(db).totals;
  assert.equal(totals.profitReliable, false);
  assert.equal(totals.uncostedSupplierItems, 1);
  assert.equal(totals.grossProfitNgn, null);
  assert.equal(totals.netProfitNgn, null);
  assert.equal(totals.capitalPositionNgn, null);
  db.close();
});
