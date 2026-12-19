"use strict";

const crypto = require("node:crypto");

function ensureAdminManualOrderSchema(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS admin_manual_orders (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            order_id TEXT NOT NULL UNIQUE,
            order_type TEXT NOT NULL CHECK (order_type IN ('admin_personal','admin_customer_assisted')),
            purpose TEXT NOT NULL,
            product_id TEXT NOT NULL,
            amount REAL NOT NULL,
            delivery_data_json TEXT NOT NULL,
            account_nickname TEXT,
            account_country TEXT,
            external_id TEXT NOT NULL UNIQUE,
            nexus_order_id TEXT,
            supplier_status TEXT NOT NULL DEFAULT 'submitting',
            error_code TEXT,
            created_by INTEGER NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_admin_manual_orders_created ON admin_manual_orders(created_at DESC);
        CREATE TABLE IF NOT EXISTS admin_manual_order_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            order_id TEXT NOT NULL,
            actor_user_id INTEGER NOT NULL,
            action TEXT NOT NULL,
            note TEXT,
            created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_admin_manual_order_events_order ON admin_manual_order_events(order_id, created_at);
    `);
    const columns = new Set(db.prepare("PRAGMA table_info(admin_manual_orders)").all().map(column => column.name));
    if (!columns.has("account_nickname")) db.exec("ALTER TABLE admin_manual_orders ADD COLUMN account_nickname TEXT");
    if (!columns.has("account_country")) db.exec("ALTER TABLE admin_manual_orders ADD COLUMN account_country TEXT");
}

function makeAdminOrderId(now = new Date()) {
    const day = now.toISOString().slice(0, 10).replace(/-/g, "");
    return "HS-ADM-" + day + "-" + crypto.randomBytes(3).toString("hex").toUpperCase();
}

function makeExternalId() {
    return "hiro-admin-" + crypto.randomUUID();
}

function createManualOrderIntent(db, input) {
    const orderId = input.orderId || makeAdminOrderId();
    const externalId = input.externalId || makeExternalId();
    const now = input.now || new Date().toISOString();
    const insert = db.transaction(() => {
        db.prepare(`
            INSERT INTO admin_manual_orders
                (order_id, order_type, purpose, product_id, amount, delivery_data_json,
                 account_nickname, account_country, external_id, supplier_status, created_by, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'submitting', ?, ?, ?)
        `).run(orderId, input.orderType, input.purpose, input.productId, input.amount,
            JSON.stringify(input.deliveryData), input.accountNickname || null, input.accountCountry || null, externalId, input.createdBy, now, now);
        db.prepare(`
            INSERT INTO admin_manual_order_events (order_id, actor_user_id, action, note, created_at)
            VALUES (?, ?, 'submission_started', ?, ?)
        `).run(orderId, input.createdBy, "Sandbox Nexus submission intent recorded before network request.", now);
    });
    insert();
    return { orderId, externalId, createdAt: now };
}

function updateManualOrderSubmission(db, input) {
    const now = input.now || new Date().toISOString();
    const updated = db.prepare(`
        UPDATE admin_manual_orders
        SET nexus_order_id = COALESCE(?, nexus_order_id),
            supplier_status = ?, error_code = ?, updated_at = ?
        WHERE order_id = ?
    `).run(input.nexusOrderId || null, input.status, input.errorCode || null, now, input.orderId);
    if (!updated.changes) throw new Error("Manual admin order was not found.");
    db.prepare(`
        INSERT INTO admin_manual_order_events (order_id, actor_user_id, action, note, created_at)
        VALUES (?, ?, ?, ?, ?)
    `).run(input.orderId, input.actorUserId, input.action || "submission_updated", input.note || null, now);
}

function listManualOrders(db) {
    return db.prepare(`
        SELECT order_id AS orderId, order_type AS orderType, purpose, product_id AS productId,
            amount, account_nickname AS accountNickname, account_country AS accountCountry,
            external_id AS externalId, nexus_order_id AS nexusOrderId, supplier_status AS supplierStatus, error_code AS errorCode,
            created_at AS createdAt, updated_at AS updatedAt
        FROM admin_manual_orders ORDER BY created_at DESC LIMIT 200
    `).all();
}

module.exports = {
    ensureAdminManualOrderSchema,
    makeAdminOrderId,
    makeExternalId,
    createManualOrderIntent,
    updateManualOrderSubmission,
    listManualOrders
};
