"use strict";

const crypto = require("node:crypto");

const SUPPLIER_STATUSES = new Set(["pending", "completed", "failed", "partially_completed"]);
const TERMINAL_STATUSES = new Set(["completed", "failed", "partially_completed"]);

function ensureNexusOrderSchema(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS supplier_orders (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            internal_order_id TEXT,
            order_item_id INTEGER,
            provider TEXT NOT NULL DEFAULT 'nexus',
            external_id TEXT NOT NULL UNIQUE,
            nexus_order_id TEXT UNIQUE,
            product_id TEXT NOT NULL,
            amount REAL NOT NULL,
            max_total_price REAL,
            request_payload_hash TEXT NOT NULL,
            request_payload_json TEXT,
            response_payload_json TEXT,
            submission_state TEXT NOT NULL DEFAULT 'prepared',
            last_attempt_at TEXT,
            supplier_status TEXT NOT NULL DEFAULT 'pending'
                CHECK (supplier_status IN ('pending','completed','failed','partially_completed')),
            error_code TEXT,
            supplier_updated_at TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_supplier_orders_internal_order
            ON supplier_orders(internal_order_id);
        CREATE INDEX IF NOT EXISTS idx_supplier_orders_status
            ON supplier_orders(supplier_status, updated_at);

        CREATE TABLE IF NOT EXISTS supplier_webhook_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            provider TEXT NOT NULL DEFAULT 'nexus',
            event_key TEXT NOT NULL UNIQUE,
            event_type TEXT NOT NULL,
            nexus_order_id TEXT NOT NULL,
            external_id TEXT,
            supplier_status TEXT NOT NULL
                CHECK (supplier_status IN ('pending','completed','failed','partially_completed')),
            error_code TEXT,
            supplier_updated_at TEXT NOT NULL,
            payload_hash TEXT NOT NULL,
            payload_json TEXT,
            processing_status TEXT NOT NULL DEFAULT 'received'
                CHECK (processing_status IN ('received','applied','unmatched','stale','duplicate')),
            received_at TEXT NOT NULL,
            processed_at TEXT
        );

        CREATE INDEX IF NOT EXISTS idx_supplier_webhook_order
            ON supplier_webhook_events(nexus_order_id, supplier_updated_at);
        CREATE INDEX IF NOT EXISTS idx_supplier_webhook_processing
            ON supplier_webhook_events(processing_status, received_at);
    `);
    const columns = new Set(db.prepare("PRAGMA table_info(supplier_orders)").all().map(column => column.name));
    if (!columns.has("submission_state")) db.exec("ALTER TABLE supplier_orders ADD COLUMN submission_state TEXT NOT NULL DEFAULT 'prepared'");
    if (!columns.has("last_attempt_at")) db.exec("ALTER TABLE supplier_orders ADD COLUMN last_attempt_at TEXT");
    if (!columns.has("request_payload_json")) db.exec("ALTER TABLE supplier_orders ADD COLUMN request_payload_json TEXT");
    if (!columns.has("response_payload_json")) db.exec("ALTER TABLE supplier_orders ADD COLUMN response_payload_json TEXT");
    const eventColumns = new Set(db.prepare("PRAGMA table_info(supplier_webhook_events)").all().map(column => column.name));
    if (!eventColumns.has("payload_json")) db.exec("ALTER TABLE supplier_webhook_events ADD COLUMN payload_json TEXT");
}

const REDACTED = "[REDACTED]";
const SENSITIVE_KEY = /authorization|token|secret|password|api[-_]?key|signature|credential|cookie|private[-_]?key/i;
function redactPayload(value, key = "", depth = 0) {
    if (SENSITIVE_KEY.test(key)) return REDACTED;
    if (depth > 12) return "[TRUNCATED]";
    if (Array.isArray(value)) return value.slice(0, 200).map(item => redactPayload(item, "", depth + 1));
    if (value && typeof value === "object") {
        const output = {};
        for (const [childKey, childValue] of Object.entries(value).slice(0, 200)) output[childKey] = redactPayload(childValue, childKey, depth + 1);
        return output;
    }
    if (typeof value === "string") return value.length > 12000 ? value.slice(0, 12000) + "[TRUNCATED]" : value;
    return value;
}
function safePayloadJson(value) {
    if (value === undefined) return null;
    try { return JSON.stringify(redactPayload(value)); } catch { return JSON.stringify({ unavailable: true }); }
}
function recordSupplierExchange(db, externalId, input = {}) {
    const requestJson = safePayloadJson(input.request);
    const responseJson = safePayloadJson(input.response);
    const stamp = input.at || new Date().toISOString();
    return db.prepare("UPDATE supplier_orders SET request_payload_json = COALESCE(?, request_payload_json), response_payload_json = COALESCE(?, response_payload_json), updated_at = ? WHERE external_id = ?")
        .run(requestJson, responseJson, stamp, String(externalId));
}

function validStatus(status) {
    return typeof status === "string" && SUPPLIER_STATUSES.has(status);
}

function syncLatestItemFulfillment(db, supplierOrder, status, errorCode) {
    if (!supplierOrder?.order_item_id) return false;
    const itemTable = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'order_items'").get();
    if (!itemTable) return false;
    const latest = db.prepare("SELECT id FROM supplier_orders WHERE order_item_id = ? ORDER BY created_at DESC, id DESC LIMIT 1")
        .get(supplierOrder.order_item_id);
    if (!latest || Number(latest.id) !== Number(supplierOrder.id)) return false;
    const fulfillmentStatus = status === "completed" ? "Completed" :
        status === "failed" ? "Failed" :
        status === "partially_completed" ? "Partially Completed" : "Processing";
    db.prepare("UPDATE order_items SET fulfillment_status = ?, fulfillment_error = ? WHERE id = ?")
        .run(fulfillmentStatus, status === "failed" ? (errorCode || "Supplier reported failure.") : null, supplierOrder.order_item_id);
    if (status === "completed") {
        const itemColumns = new Set(db.prepare("PRAGMA table_info(order_items)").all().map(column => column.name));
        const hasOrdersTable = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='orders'").get();
        const orderId = itemColumns.has("order_id") && hasOrdersTable
            ? db.prepare("SELECT order_id FROM order_items WHERE id = ?").get(supplierOrder.order_item_id)?.order_id
            : null;
        if (orderId) {
            const order = db.prepare("SELECT status FROM orders WHERE order_id = ?").get(orderId);
            const state = db.prepare("SELECT COUNT(*) AS total, SUM(CASE WHEN fulfillment_status = 'Completed' THEN 1 ELSE 0 END) AS completed FROM order_items WHERE order_id = ?").get(orderId);
            if (order?.status === "Paid" && Number(state?.total || 0) > 0 && Number(state.completed || 0) === Number(state.total)) {
                const { recordCommissionsForCompletedOrder } = require("./staff-portal-core");
                recordCommissionsForCompletedOrder(db, orderId);
            }
        }
    }
    return true;
}

function releaseRecoveryLockIfTerminal(db, supplierOrder, status) {
    if (!supplierOrder?.order_item_id || status === "pending") return false;
    const lockTable = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'admin_order_recovery_locks'").get();
    if (!lockTable) return false;
    return db.prepare("DELETE FROM admin_order_recovery_locks WHERE order_item_id = ? AND external_id = ?")
        .run(supplierOrder.order_item_id, supplierOrder.external_id).changes > 0;
}

function makeEventKey(orderId, status, updatedAt) {
    return crypto.createHash("sha256")
        .update([String(orderId), status, updatedAt].join("|"))
        .digest("hex");
}

function recordSupplierOrder(db, input) {
    if (!input || typeof input !== "object") throw new TypeError("Supplier order data is required.");
    const externalId = String(input.externalId || "").trim();
    const productId = String(input.productId || "").trim();
    const amount = Number(input.amount);
    const payloadHash = String(input.requestPayloadHash || "").trim();
    if (!externalId || !productId || !Number.isFinite(amount) || amount <= 0 || !/^[a-f0-9]{64}$/i.test(payloadHash)) {
        throw new TypeError("Supplier order requires externalId, productId, positive amount and a SHA-256 request payload hash.");
    }
    const now = input.createdAt || new Date().toISOString();
    const result = db.prepare(`
        INSERT INTO supplier_orders
            (internal_order_id, order_item_id, external_id, nexus_order_id,
             product_id, amount, max_total_price, request_payload_hash,
             supplier_status, error_code, supplier_updated_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
        input.internalOrderId || null,
        input.orderItemId || null,
        externalId,
        input.nexusOrderId || null,
        productId,
        amount,
        input.maxTotalPrice ?? null,
        payloadHash,
        validStatus(input.status) ? input.status : "pending",
        input.errorCode || null,
        input.supplierUpdatedAt || null,
        now,
        now
    );
    return db.prepare("SELECT * FROM supplier_orders WHERE id = ?").get(result.lastInsertRowid);
}

function recordNexusWebhook(db, input) {
    const event = input?.event;
    const order = event?.order;
    const eventType = event?.event;
    const orderId = order?.id === undefined || order?.id === null ? "" : String(order.id);
    const status = order?.status;
    const updatedAt = order?.updatedAt;
    const externalId = order?.externalId ? String(order.externalId) : null;
    const errorCode = order?.errorCode || event?.errorCode || null;

    if (eventType !== "statusChange") throw new TypeError("Unsupported Nexus webhook event.");
    if (!orderId || !validStatus(status)) throw new TypeError("Nexus webhook order ID or status is invalid.");
    if (typeof updatedAt !== "string" || !Number.isFinite(Date.parse(updatedAt))) {
        throw new TypeError("Nexus webhook order.updatedAt must be a valid timestamp.");
    }
    if (!/^[a-f0-9]{64}$/i.test(String(input.payloadHash || ""))) {
        throw new TypeError("A SHA-256 webhook payload hash is required.");
    }

    const now = input.receivedAt || new Date().toISOString();
    const eventKey = makeEventKey(orderId, status, updatedAt);
    const tx = db.transaction(() => {
        const inserted = db.prepare(`
            INSERT OR IGNORE INTO supplier_webhook_events
                (event_key, event_type, nexus_order_id, external_id, supplier_status,
                 error_code, supplier_updated_at, payload_hash, payload_json, processing_status, received_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'received', ?)
        `).run(eventKey, eventType, orderId, externalId, status, errorCode, updatedAt, input.payloadHash, safePayloadJson(event), now);

        if (!inserted.changes) {
            return { duplicate: true, applied: false, matched: true, eventKey };
        }

        const supplierOrder = db.prepare(`
            SELECT * FROM supplier_orders
            WHERE nexus_order_id = ? OR external_id = ?
            ORDER BY CASE WHEN nexus_order_id = ? THEN 0 ELSE 1 END
            LIMIT 1
        `).get(orderId, externalId || "", orderId);

        if (!supplierOrder) {
            db.prepare("UPDATE supplier_webhook_events SET processing_status = 'unmatched', processed_at = ? WHERE event_key = ?")
                .run(now, eventKey);
            return { duplicate: false, applied: false, matched: false, eventKey };
        }

        const existingTime = supplierOrder.supplier_updated_at ? Date.parse(supplierOrder.supplier_updated_at) : -Infinity;
        const incomingTime = Date.parse(updatedAt);
        const terminalAlready = TERMINAL_STATUSES.has(supplierOrder.supplier_status);
        const stale = incomingTime < existingTime ||
            (terminalAlready && status !== supplierOrder.supplier_status);

        if (stale) {
            db.prepare("UPDATE supplier_webhook_events SET processing_status = 'stale', processed_at = ? WHERE event_key = ?")
                .run(now, eventKey);
            return { duplicate: false, applied: false, matched: true, stale: true, eventKey };
        }

        db.prepare(`
            UPDATE supplier_orders
            SET nexus_order_id = COALESCE(nexus_order_id, ?),
                supplier_status = ?,
                error_code = ?,
                supplier_updated_at = ?,
                updated_at = ?
            WHERE id = ?
        `).run(orderId, status, errorCode, updatedAt, now, supplierOrder.id);
        syncLatestItemFulfillment(db, supplierOrder, status, errorCode);
        releaseRecoveryLockIfTerminal(db, supplierOrder, status);

        db.prepare("UPDATE supplier_webhook_events SET processing_status = 'applied', processed_at = ? WHERE event_key = ?")
            .run(now, eventKey);

        return { duplicate: false, applied: true, matched: true, eventKey };
    });

    return tx();
}

function normalizeNexusOrderResponse(response, externalId) {
    const candidates = Array.isArray(response) ? response : Array.isArray(response?.orders) ? response.orders : [response];
    const matches = candidates.filter(item =>
        item && typeof item === "object" &&
        (!externalId || String(item.externalId || "") === String(externalId))
    );
    if (matches.length !== 1) {
        throw new Error(matches.length ? "Nexus returned multiple matching orders." : "No matching Nexus order was found.");
    }
    const order = matches[0];
    if (order.id === undefined || !validStatus(order.status) ||
        typeof order.updatedAt !== "string" || !Number.isFinite(Date.parse(order.updatedAt))) {
        throw new Error("Nexus returned an invalid order status response.");
    }
    return order;
}

function applyNexusOrderSnapshot(db, externalId, response, options = {}) {
    const order = normalizeNexusOrderResponse(response, externalId);
    const now = options.receivedAt || new Date().toISOString();
    const supplierOrder = db.prepare("SELECT * FROM supplier_orders WHERE external_id = ?").get(String(externalId));
    if (!supplierOrder) return { matched: false, applied: false, order };

    const existingTime = supplierOrder.supplier_updated_at ? Date.parse(supplierOrder.supplier_updated_at) : -Infinity;
    const incomingTime = Date.parse(order.updatedAt);
    const terminalAlready = TERMINAL_STATUSES.has(supplierOrder.supplier_status);
    if (incomingTime < existingTime || (terminalAlready && order.status !== supplierOrder.supplier_status)) {
        return { matched: true, applied: false, stale: true, order };
    }

    db.prepare(`
        UPDATE supplier_orders
        SET nexus_order_id = COALESCE(nexus_order_id, ?),
            supplier_status = ?, error_code = ?, supplier_updated_at = ?, updated_at = ?
        WHERE id = ?
    `).run(String(order.id), order.status, order.errorCode || null, order.updatedAt, now, supplierOrder.id);
    syncLatestItemFulfillment(db, supplierOrder, order.status, order.errorCode || null);
    releaseRecoveryLockIfTerminal(db, supplierOrder, order.status);
    return { matched: true, applied: true, order };
}

module.exports = {
    SUPPLIER_STATUSES,
    TERMINAL_STATUSES,
    syncLatestItemFulfillment,
    releaseRecoveryLockIfTerminal,
    ensureNexusOrderSchema,
    recordSupplierOrder,
    recordNexusWebhook,
    normalizeNexusOrderResponse,
    applyNexusOrderSnapshot,
    makeEventKey,
    redactPayload,
    safePayloadJson,
    recordSupplierExchange
};
