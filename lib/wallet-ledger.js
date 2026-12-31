"use strict";

const ALLOWED_EVENTS = new Set(["deposit", "escrow_lock", "escrow_release", "escrow_refund", "purchase_debit", "seller_payout", "refund_credit", "admin_credit", "admin_debit"]);

function ensureWalletSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS customer_wallet_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      event_type TEXT NOT NULL,
      bucket TEXT NOT NULL CHECK(bucket IN ('available','escrow')),
      amount_ngn INTEGER NOT NULL CHECK(amount_ngn != 0),
      idempotency_key TEXT NOT NULL UNIQUE,
      reference TEXT,
      description TEXT NOT NULL,
      metadata_json TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY(user_id) REFERENCES users(id)
    );
    CREATE INDEX IF NOT EXISTS idx_wallet_ledger_user_created ON customer_wallet_ledger(user_id, created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_wallet_ledger_user_bucket ON customer_wallet_ledger(user_id, bucket, id);
    CREATE TRIGGER IF NOT EXISTS wallet_ledger_no_update
      BEFORE UPDATE ON customer_wallet_ledger BEGIN SELECT RAISE(ABORT, 'Wallet ledger entries are immutable'); END;
    CREATE TRIGGER IF NOT EXISTS wallet_ledger_no_delete
      BEFORE DELETE ON customer_wallet_ledger BEGIN SELECT RAISE(ABORT, 'Wallet ledger entries are immutable'); END;
  `);
}

function getWalletSummary(db, userId) {
  const row = db.prepare(`SELECT
    COALESCE(SUM(CASE WHEN bucket='available' THEN amount_ngn ELSE 0 END),0) AS available_ngn,
    COALESCE(SUM(CASE WHEN bucket='escrow' THEN amount_ngn ELSE 0 END),0) AS escrow_locked_ngn
    FROM customer_wallet_ledger WHERE user_id=?`).get(Number(userId));
  return { availableNgn: Number(row.available_ngn), escrowLockedNgn: Number(row.escrow_locked_ngn) };
}

function postWalletEntry(db, entry) {
  const userId = Number(entry.userId);
  const amount = Number(entry.amountNgn);
  const bucket = String(entry.bucket || "available");
  const eventType = String(entry.eventType || "");
  const key = String(entry.idempotencyKey || "").trim();
  const description = String(entry.description || "").trim();
  if (!Number.isSafeInteger(userId) || userId < 1) throw new Error("A valid wallet owner is required.");
  if (!Number.isSafeInteger(amount) || amount === 0) throw new Error("Wallet movement must be a non-zero whole NGN amount.");
  if (!["available", "escrow"].includes(bucket)) throw new Error("Invalid wallet balance bucket.");
  if (!ALLOWED_EVENTS.has(eventType)) throw new Error("Unsupported wallet event.");
  if (key.length < 8 || key.length > 180) throw new Error("A stable idempotency key is required.");
  if (description.length < 3 || description.length > 240) throw new Error("A clear wallet description is required.");
  const timestamp = String(entry.createdAt || new Date().toISOString());
  return db.transaction(() => {
    const duplicate = db.prepare("SELECT id,user_id,event_type,bucket,amount_ngn FROM customer_wallet_ledger WHERE idempotency_key=?").get(key);
    if (duplicate) {
      if (Number(duplicate.user_id) !== userId || duplicate.event_type !== eventType || duplicate.bucket !== bucket || Number(duplicate.amount_ngn) !== amount) {
        throw new Error("Wallet idempotency key was already used for a different movement.");
      }
      return { ok: true, duplicate: true, id: duplicate.id };
    }
    if (amount < 0) {
      const balance = db.prepare("SELECT COALESCE(SUM(amount_ngn),0) AS balance FROM customer_wallet_ledger WHERE user_id=? AND bucket=?").get(userId, bucket).balance;
      if (Number(balance) < Math.abs(amount)) throw new Error(bucket === "escrow" ? "Insufficient locked escrow balance." : "Insufficient available wallet balance.");
    }
    const result = db.prepare(`INSERT INTO customer_wallet_ledger
      (user_id,event_type,bucket,amount_ngn,idempotency_key,reference,description,metadata_json,created_at)
      VALUES (?,?,?,?,?,?,?,?,?)`).run(userId,eventType,bucket,amount,key,entry.reference ? String(entry.reference).slice(0,160) : null,description,entry.metadata ? JSON.stringify(entry.metadata) : null,timestamp);
    return { ok: true, duplicate: false, id: Number(result.lastInsertRowid) };
  })();
}

function transferWalletBucket(db, { userId, amountNgn, fromBucket, toBucket, eventType, idempotencyKey, reference, description, createdAt }) {
  const amount = Number(amountNgn);
  if (!Number.isSafeInteger(amount) || amount < 1) throw new Error("Transfer amount must be a positive whole NGN amount.");
  if (!["available", "escrow"].includes(fromBucket) || !["available", "escrow"].includes(toBucket) || fromBucket === toBucket) throw new Error("Invalid wallet bucket transfer.");
  const base = String(idempotencyKey || "").trim();
  if (base.length < 8) throw new Error("A stable idempotency key is required.");
  return db.transaction(() => {
    const existing = db.prepare("SELECT id FROM customer_wallet_ledger WHERE idempotency_key IN (?,?) ORDER BY id LIMIT 1").get(base + ":out", base + ":in");
    if (existing) return { ok: true, duplicate: true, id: existing.id };
    const timestamp = createdAt || new Date().toISOString();
    postWalletEntry(db, { userId, eventType, bucket: fromBucket, amountNgn: -amount, idempotencyKey: base + ":out", reference, description: description + " (out)", createdAt: timestamp });
    postWalletEntry(db, { userId, eventType, bucket: toBucket, amountNgn: amount, idempotencyKey: base + ":in", reference, description: description + " (in)", createdAt: timestamp });
    return { ok: true, duplicate: false };
  })();
}

function listWalletTransactions(db, userId, { eventType = "", from = "", to = "", limit = 50 } = {}) {
  const safeLimit = Math.max(1, Math.min(100, Number.parseInt(limit, 10) || 50));
  const clauses = ["user_id = ?"];
  const params = [Number(userId)];
  if (eventType && ALLOWED_EVENTS.has(eventType)) { clauses.push("event_type = ?"); params.push(eventType); }
  if (from) { const value = String(from).slice(0, 30); clauses.push("created_at >= ?"); params.push(/^\\d{4}-\\d{2}-\\d{2}$/.test(value) ? value + "T00:00:00.000Z" : value); }
  if (to) { const value = String(to).slice(0, 30); clauses.push("created_at <= ?"); params.push(/^\\d{4}-\\d{2}-\\d{2}$/.test(value) ? value + "T23:59:59.999Z" : value); }
  params.push(safeLimit);
  return db.prepare(`SELECT id,event_type,bucket,amount_ngn,reference,description,created_at FROM customer_wallet_ledger WHERE ${clauses.join(" AND ")} ORDER BY created_at DESC,id DESC LIMIT ?`).all(...params);
}

module.exports = { ALLOWED_EVENTS, ensureWalletSchema, getWalletSummary, postWalletEntry, transferWalletBucket, listWalletTransactions };
