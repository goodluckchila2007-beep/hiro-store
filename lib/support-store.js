"use strict";

function ensureSupportSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS support_conversations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      order_id TEXT,
      status TEXT NOT NULL DEFAULT 'Open' CHECK(status IN ('Open', 'Resolved')),
      refund_status TEXT NOT NULL DEFAULT 'Not Requested',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (order_id) REFERENCES orders(order_id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS support_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id INTEGER NOT NULL,
      sender_role TEXT NOT NULL CHECK(sender_role IN ('customer', 'admin')),
      sender_name TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (conversation_id) REFERENCES support_conversations(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_support_conversations_user_updated
      ON support_conversations(user_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_support_conversations_status_updated
      ON support_conversations(status, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_support_messages_conversation_created
      ON support_messages(conversation_id, created_at ASC, id ASC);
  `);
}

module.exports = { ensureSupportSchema };
