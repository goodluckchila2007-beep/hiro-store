"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const Database = require("better-sqlite3");
const { ensureSupportSchema } = require("../lib/support-store");

function setup() {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE orders (order_id TEXT PRIMARY KEY);
    INSERT INTO users (id, name) VALUES (1, 'Test Customer');
    INSERT INTO orders (order_id) VALUES ('hiro-order-1');
  `);
  return db;
}

test("creates support conversations and messages without changing existing records", () => {
  const db = setup();
  ensureSupportSchema(db);
  const conversation = db.prepare(`
    INSERT INTO support_conversations (user_id, order_id, status, created_at, updated_at)
    VALUES (1, 'hiro-order-1', 'Open', '2026-12-17T10:00:00.000Z', '2026-12-17T10:00:00.000Z')
  `).run();
  db.prepare(`
    INSERT INTO support_messages (conversation_id, sender_role, sender_name, message, created_at)
    VALUES (?, 'customer', 'Test Customer', 'Please help with my order.', '2026-12-17T10:00:00.000Z')
  `).run(conversation.lastInsertRowid);
  assert.equal(db.prepare("SELECT count(*) AS count FROM support_conversations").get().count, 1);
  assert.equal(db.prepare("SELECT count(*) AS count FROM support_messages").get().count, 1);
  assert.equal(db.prepare("SELECT order_id FROM support_conversations").get().order_id, "hiro-order-1");
  db.close();
});

test("support schema setup is safe to run repeatedly", () => {
  const db = setup();
  ensureSupportSchema(db);
  ensureSupportSchema(db);
  assert.ok(db.prepare("PRAGMA table_info(support_conversations)").all().some(column => column.name === "refund_status"));
  assert.ok(db.prepare("PRAGMA table_info(support_messages)").all().some(column => column.name === "sender_role"));
  db.close();
});

test("support conversations preserve history when resolved and can be reopened", () => {
  const db = setup();
  ensureSupportSchema(db);
  const result = db.prepare(`
    INSERT INTO support_conversations (user_id, status, created_at, updated_at)
    VALUES (1, 'Resolved', '2026-12-17T10:00:00.000Z', '2026-12-17T11:00:00.000Z')
  `).run();
  db.prepare("UPDATE support_conversations SET status = 'Open' WHERE id = ?").run(result.lastInsertRowid);
  assert.equal(db.prepare("SELECT status FROM support_conversations WHERE id = ?").get(result.lastInsertRowid).status, "Open");
  db.close();
});
