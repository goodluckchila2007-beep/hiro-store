"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const Database = require("better-sqlite3");
const { ensureWalletSchema, getWalletSummary, postWalletEntry, transferWalletBucket, listWalletTransactions } = require("../lib/wallet-ledger");

function setup() {
  const db = new Database(":memory:");
  db.exec("CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT); INSERT INTO users VALUES (1,'Customer');");
  ensureWalletSchema(db);
  return db;
}

test("wallet ledger credits deposits idempotently and rejects duplicate credits", () => {
  const db = setup();
  const entry = { userId: 1, eventType: "deposit", bucket: "available", amountNgn: 50000, idempotencyKey: "monnify-deposit-123", description: "Verified Monnify deposit", reference: "MM-123" };
  assert.equal(postWalletEntry(db, entry).duplicate, false);
  assert.equal(postWalletEntry(db, entry).duplicate, true);
  assert.throws(() => postWalletEntry(db, { ...entry, amountNgn: 60000 }), /different movement/);
  assert.deepEqual(getWalletSummary(db, 1), { availableNgn: 50000, escrowLockedNgn: 0 });
  db.close();
});

test("escrow locks and releases move balances atomically without changing total funds", () => {
  const db = setup();
  postWalletEntry(db, { userId: 1, eventType: "deposit", bucket: "available", amountNgn: 100000, idempotencyKey: "deposit-100000", description: "Verified wallet deposit" });
  const locked = transferWalletBucket(db, { userId: 1, amountNgn: 30000, fromBucket: "available", toBucket: "escrow", eventType: "escrow_lock", idempotencyKey: "escrow-lock-001", description: "Marketplace escrow lock" });
  assert.equal(locked.ok, true);
  assert.deepEqual(getWalletSummary(db, 1), { availableNgn: 70000, escrowLockedNgn: 30000 });
  assert.equal(transferWalletBucket(db, { userId: 1, amountNgn: 30000, fromBucket: "available", toBucket: "escrow", eventType: "escrow_lock", idempotencyKey: "escrow-lock-001", description: "Marketplace escrow lock" }).duplicate, true);
  transferWalletBucket(db, { userId: 1, amountNgn: 10000, fromBucket: "escrow", toBucket: "available", eventType: "escrow_release", idempotencyKey: "escrow-release-001", description: "Escrow release" });
  assert.deepEqual(getWalletSummary(db, 1), { availableNgn: 80000, escrowLockedNgn: 20000 });
  db.close();
});

test("wallet cannot be overdrawn and ledger entries cannot be edited or deleted", () => {
  const db = setup();
  assert.throws(() => postWalletEntry(db, { userId: 1, eventType: "purchase_debit", bucket: "available", amountNgn: -1, idempotencyKey: "debit-too-much", description: "Attempted debit" }), /Insufficient available/);
  postWalletEntry(db, { userId: 1, eventType: "deposit", bucket: "available", amountNgn: 1000, idempotencyKey: "deposit-1000", description: "Verified deposit" });
  const row = db.prepare("SELECT id FROM customer_wallet_ledger").get();
  assert.throws(() => db.prepare("UPDATE customer_wallet_ledger SET amount_ngn=5000 WHERE id=?").run(row.id), /immutable/);
  assert.throws(() => db.prepare("DELETE FROM customer_wallet_ledger WHERE id=?").run(row.id), /immutable/);
  db.close();
});

test("wallet history filters by event type and date", () => {
  const db = setup();
  postWalletEntry(db, { userId: 1, eventType: "deposit", bucket: "available", amountNgn: 1000, idempotencyKey: "deposit-history-1", description: "Deposit", createdAt: "2026-12-01T10:00:00.000Z" });
  postWalletEntry(db, { userId: 1, eventType: "refund_credit", bucket: "available", amountNgn: 250, idempotencyKey: "refund-history-1", description: "Refund", createdAt: "2026-12-05T10:00:00.000Z" });
  const rows = listWalletTransactions(db, 1, { from: "2026-12-05", to: "2026-12-05" });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].event_type, "refund_credit");
  db.close();
});
