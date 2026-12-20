"use strict";

const CATEGORIES = Object.freeze([
    "capital_injection", "sales_receipt", "supplier_payment", "operating_expense",
    "seller_payout", "customer_refund", "marketing", "fees", "other"
]);

function ensureCapitalSchema(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS capital_ledger_entries (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            entry_ref TEXT NOT NULL UNIQUE,
            direction TEXT NOT NULL CHECK(direction IN ('inflow','outflow')),
            category TEXT NOT NULL,
            amount_ngn INTEGER NOT NULL CHECK(amount_ngn > 0),
            description TEXT NOT NULL,
            reference TEXT,
            occurred_at TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'posted' CHECK(status IN ('posted','reversed')),
            created_by INTEGER NOT NULL,
            created_at TEXT NOT NULL,
            reversed_by INTEGER,
            reversed_at TEXT,
            reversal_note TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_capital_entries_date ON capital_ledger_entries(status, occurred_at DESC);
        CREATE INDEX IF NOT EXISTS idx_capital_entries_category ON capital_ledger_entries(category, status);
    `);
}

function createCapitalEntry(db, input, options = {}) {
    const direction = String(input?.direction || "").trim();
    const category = String(input?.category || "").trim();
    const amount = Number(input?.amountNgn);
    const description = String(input?.description || "").trim().slice(0, 500);
    const reference = String(input?.reference || "").trim().slice(0, 120) || null;
    const occurredAt = String(input?.occurredAt || options.now || new Date().toISOString());
    const actorUserId = Number(input?.actorUserId);
    if (!["inflow", "outflow"].includes(direction)) return { ok: false, status: 400, message: "Choose inflow or outflow." };
    if (!CATEGORIES.includes(category)) return { ok: false, status: 400, message: "Choose a supported capital category." };
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > 100000000000) return { ok: false, status: 400, message: "Enter a valid positive NGN amount." };
    if (description.length < 5) return { ok: false, status: 400, message: "Add a description of at least 5 characters." };
    if (!Number.isSafeInteger(actorUserId) || actorUserId < 1) return { ok: false, status: 400, message: "Administrator identity is required." };
    if (!Number.isFinite(Date.parse(occurredAt))) return { ok: false, status: 400, message: "Enter a valid transaction date." };
    const now = options.now || new Date().toISOString();
    const ref = "CAP-" + require("node:crypto").randomBytes(8).toString("hex").toUpperCase();
    const result = db.prepare(`
        INSERT INTO capital_ledger_entries
            (entry_ref,direction,category,amount_ngn,description,reference,occurred_at,status,created_by,created_at)
        VALUES (?,?,?,?,?,?,?,'posted',?,?)
    `).run(ref, direction, category, amount, description, reference, occurredAt, actorUserId, now);
    return { ok: true, id: Number(result.lastInsertRowid), entryRef: ref };
}

function reverseCapitalEntry(db, id, actorUserId, note, options = {}) {
    const entryId = Number(id), actor = Number(actorUserId), reason = String(note || "").trim().slice(0, 500);
    if (!Number.isSafeInteger(entryId) || entryId < 1 || !Number.isSafeInteger(actor) || actor < 1 || reason.length < 10) {
        return { ok: false, status: 400, message: "A valid entry, admin identity and reversal reason of at least 10 characters are required." };
    }
    const now = options.now || new Date().toISOString();
    const changed = db.prepare(`
        UPDATE capital_ledger_entries SET status='reversed', reversed_by=?, reversed_at=?, reversal_note=?
        WHERE id=? AND status='posted'
    `).run(actor, now, reason, entryId);
    if (!changed.changes) return { ok: false, status: 409, message: "Entry not found or already reversed." };
    return { ok: true };
}

function getCapitalSummary(db) {
    const totals = db.prepare(`
        SELECT
          COALESCE(SUM(CASE WHEN direction='inflow' THEN amount_ngn ELSE 0 END),0) AS inflow,
          COALESCE(SUM(CASE WHEN direction='outflow' THEN amount_ngn ELSE 0 END),0) AS outflow,
          COUNT(*) AS entries
        FROM capital_ledger_entries WHERE status='posted'
    `).get();
    const entries = db.prepare(`
        SELECT id, entry_ref AS entryRef, direction, category, amount_ngn AS amountNgn,
               description, reference, occurred_at AS occurredAt, status, created_at AS createdAt
        FROM capital_ledger_entries ORDER BY occurred_at DESC, id DESC LIMIT 250
    `).all();
    const system = db.prepare(`
        SELECT COALESCE(SUM(CASE WHEN status='Paid' THEN amount_charged ELSE 0 END),0) AS monnifyPaidKobo,
               COUNT(CASE WHEN status='Paid' THEN 1 END) AS paidOrders
        FROM orders
    `).get();
    const accountSales = db.prepare(`
        SELECT COALESCE(SUM(CASE WHEN status NOT IN ('refunded','cancelled') AND payment_verified_at IS NOT NULL THEN sale_price_ngn ELSE 0 END),0) AS verifiedAccountReceipts,
               COALESCE(SUM(CASE WHEN status='payout_released' THEN seller_payout_ngn ELSE 0 END),0) AS releasedSellerPayouts,
               COALESCE(SUM(CASE WHEN status='refunded' THEN sale_price_ngn ELSE 0 END),0) AS recordedRefunds
        FROM game_account_transactions
    `).get();
    const inflow = Number(totals.inflow || 0), outflow = Number(totals.outflow || 0);
    return {
        ledger: { inflowNgn: inflow, outflowNgn: outflow, netNgn: inflow - outflow, entries: Number(totals.entries || 0) },
        systemActivity: {
            monnifyPaidNgn: Math.round(Number(system?.monnifyPaidKobo || 0) / 100),
            paidOrders: Number(system?.paidOrders || 0),
            verifiedAccountReceiptsNgn: Number(accountSales?.verifiedAccountReceipts || 0),
            releasedSellerPayoutsNgn: Number(accountSales?.releasedSellerPayouts || 0),
            recordedRefundsNgn: Number(accountSales?.recordedRefunds || 0)
        },
        entries
    };
}

module.exports = { CATEGORIES, ensureCapitalSchema, createCapitalEntry, reverseCapitalEntry, getCapitalSummary };
