"use strict";

function ensureCapitalManagementSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS capital_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entry_type TEXT NOT NULL CHECK(entry_type IN ('investment','expense')),
      currency TEXT NOT NULL CHECK(currency IN ('NGN','USD')),
      amount REAL NOT NULL CHECK(amount > 0),
      exchange_rate REAL NOT NULL CHECK(exchange_rate > 0),
      amount_ngn INTEGER NOT NULL CHECK(amount_ngn > 0),
      note TEXT NOT NULL,
      actor_user_id INTEGER,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_capital_entries_created ON capital_entries(created_at DESC, id DESC);
  `);
}

function createCapitalEntry(db, { entryType, currency, amount, exchangeRate, note, actorUserId, now = new Date().toISOString() }) {
  if (!["investment", "expense"].includes(entryType)) return { ok: false, status: 400, message: "Choose investment or expense." };
  if (!["NGN", "USD"].includes(currency)) return { ok: false, status: 400, message: "Choose NGN or USD." };
  const cleanAmount = Number(amount);
  const rate = currency === "NGN" ? 1 : Number(exchangeRate);
  if (!Number.isFinite(cleanAmount) || cleanAmount <= 0 || cleanAmount > 100000000000) return { ok: false, status: 400, message: "Enter a valid amount greater than zero." };
  if (!Number.isFinite(rate) || rate <= 0 || rate > 100000) return { ok: false, status: 400, message: "Enter the exchange rate used for this USD entry." };
  const amountNgn = Math.round(cleanAmount * rate);
  if (!Number.isSafeInteger(amountNgn) || amountNgn <= 0) return { ok: false, status: 400, message: "The converted NGN amount is outside the supported range." };
  const cleanNote = String(note || "").trim().slice(0, 500);
  if (cleanNote.length < 3) return { ok: false, status: 400, message: "Add a short note describing this entry." };
  const result = db.prepare(`INSERT INTO capital_entries
    (entry_type, currency, amount, exchange_rate, amount_ngn, note, actor_user_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(entryType, currency, cleanAmount, rate, amountNgn, cleanNote, actorUserId || null, now);
  return { ok: true, id: Number(result.lastInsertRowid), amountNgn };
}

function getCapitalManagementSummary(db) {
  const entries = db.prepare(`SELECT id, entry_type AS entryType, currency, amount,
      exchange_rate AS exchangeRate, amount_ngn AS amountNgn, note, created_at AS createdAt
    FROM capital_entries ORDER BY created_at DESC, id DESC LIMIT 500`).all();
  const investedCapitalNgn = Number(db.prepare("SELECT COALESCE(SUM(amount_ngn),0) AS total FROM capital_entries WHERE entry_type = 'investment'").get().total || 0);
  const expensesNgn = Number(db.prepare("SELECT COALESCE(SUM(amount_ngn),0) AS total FROM capital_entries WHERE entry_type = 'expense'").get().total || 0);
  const revenueNgn = Number(db.prepare(`SELECT COALESCE(SUM(amount_charged / 100.0),0) AS total FROM orders
    WHERE paid_at IS NOT NULL AND status NOT IN ('Refunded','Cancelled','Failed')`).get().total || 0);
  const supplierCostRow = db.prepare(`SELECT
      COALESCE(SUM(oi.supplier_cost_ngn * oi.quantity),0) AS total,
      SUM(CASE WHEN COALESCE(oi.supplier_price_usd,0) > 0 THEN 1 ELSE 0 END) AS expected_items,
      SUM(CASE WHEN COALESCE(oi.supplier_price_usd,0) > 0 AND COALESCE(oi.supplier_cost_ngn,0) > 0 THEN 1 ELSE 0 END) AS costed_items,
      SUM(CASE WHEN COALESCE(oi.supplier_price_usd,0) > 0 AND COALESCE(oi.supplier_cost_ngn,0) <= 0 THEN 1 ELSE 0 END) AS uncosted_items
    FROM order_items oi JOIN orders o ON o.order_id = oi.order_id
    WHERE o.paid_at IS NOT NULL AND o.status NOT IN ('Refunded','Cancelled','Failed')`).get();
  const supplierCostsNgn = Number(supplierCostRow.total || 0);
  const expectedSupplierItems = Number(supplierCostRow.expected_items || 0);
  const costedSupplierItems = Number(supplierCostRow.costed_items || 0);
  const uncostedSupplierItems = Number(supplierCostRow.uncosted_items || 0);
  const profitReliable = uncostedSupplierItems === 0;
  const grossProfitNgn = profitReliable ? revenueNgn - supplierCostsNgn : null;
  return {
    entries,
    totals: {
      investedCapitalNgn, revenueNgn, supplierCostsNgn, expensesNgn,
      expectedSupplierItems, costedSupplierItems, uncostedSupplierItems,
      supplierCostCoveragePercent: expectedSupplierItems > 0 ? Number(((costedSupplierItems / expectedSupplierItems) * 100).toFixed(2)) : 100,
      profitReliable, grossProfitNgn,
      netProfitNgn: profitReliable ? grossProfitNgn - expensesNgn : null,
      capitalPositionNgn: profitReliable ? investedCapitalNgn + revenueNgn - supplierCostsNgn - expensesNgn : null
    }
  };
}

module.exports = { ensureCapitalManagementSchema, createCapitalEntry, getCapitalManagementSummary };
