"use strict";

const crypto = require("node:crypto");
const { recordSupplierOrder, applyNexusOrderSnapshot, recordSupplierExchange } = require("./nexus-order-store");
const { evaluateNexusRegionCompatibility, normalizeRegion } = require("./nexus-region-policy");

function parseJson(value, fallback) {
    try { return value == null ? fallback : JSON.parse(value); } catch { return fallback; }
}

function stableExternalId(orderId, itemId) {
    const digest = crypto.createHash("sha256").update(String(orderId) + ":" + String(itemId)).digest("hex").slice(0, 28).toUpperCase();
    return "HIRO-" + digest;
}

function createNexusAutoFulfillment(options = {}) {
    const { db, getSetting = () => "0", clientFactory, logger = console } = options;
    if (!db || typeof clientFactory !== "function") throw new TypeError("Database and production Nexus client factory are required.");

    async function processPaidOrder(orderId, options = {}) {
        const controlledTest = options?.controlledTest === true;
        const order = db.prepare("SELECT order_id, status, paid_at FROM orders WHERE order_id = ?").get(String(orderId));
        if (!order || order.status !== "Paid" || !order.paid_at) return { skipped: true, reason: "payment_not_verified", submitted: 0, blocked: 0 };
        const verifiedPayment = db.prepare("SELECT 1 FROM monnify_transactions WHERE order_id = ? AND status = 'PAID' AND currency = 'NGN' AND amount_ngn > 0 LIMIT 1").get(String(orderId));
        if (!verifiedPayment) return { skipped: true, reason: "payment_record_not_verified", submitted: 0, blocked: 0 };
        if (!controlledTest && (String(process.env.NEXUS_AUTO_FULFILLMENT_ALLOW_PRODUCTION || "").toLowerCase() !== "true" ||
            String(getSetting("auto_fulfillment_enabled", "0")) !== "1")) {
            return { skipped: true, reason: "fulfilment_locked_off", submitted: 0, blocked: 0 };
        }

        const items = db.prepare(`
            SELECT oi.*, p.nexus_product_id, p.nexus_available, p.nexus_is_released,
                   p.nexus_supplier_availability_confirmed, p.nexus_release_confirmed,
                   p.nexus_region_confirmed, p.nexus_fulfilment_confirmed, p.nexus_confirmation_note,
                   p.nexus_amount_type_json, p.nexus_delivery_data_json,
                   p.nexus_country_policy_json, p.nexus_region_restriction_json
            FROM order_items oi
            LEFT JOIN products p ON p.category_id = oi.category_id AND p.offer_id = oi.offer_id
            WHERE oi.order_id = ?
            ORDER BY oi.id ASC
        `).all(String(orderId));

        if (controlledTest) {
            if (items.length !== 1 || Number(items[0]?.quantity) !== 1 || !items[0]?.nexus_product_id) {
                return { skipped: true, reason: "controlled_test_requires_one_nexus_item_quantity_one", submitted: 0, blocked: 0 };
            }
            const prior = db.prepare("SELECT id FROM supplier_orders WHERE order_item_id = ? LIMIT 1").get(items[0].id);
            if (prior) return { skipped: true, reason: "supplier_submission_already_exists", submitted: 0, blocked: 0 };
        }

        const nexus = clientFactory();
        const host = new URL(nexus.baseUrl).hostname;
        if (host !== "nexus.amadeustech.dev") throw new Error("Automatic fulfilment is restricted to the Nexus production endpoint.");

        const summary = { skipped: false, controlledTest, submitted: 0, blocked: 0, alreadySubmitted: 0, unknown: 0, failed: 0 };
        for (const item of items) {
            if (!item.nexus_product_id) continue;
            const existing = db.prepare("SELECT * FROM supplier_orders WHERE order_item_id = ? ORDER BY id DESC LIMIT 1").get(item.id);
            if (existing) {
                summary.alreadySubmitted += 1;
                if (existing.submission_state === "unknown" || existing.submission_state === "submitting") summary.unknown += 1;
                continue;
            }

            const blocked = item.nexus_available !== 1 ||
                Number(item.nexus_supplier_availability_confirmed) !== 1 ||
                Number(item.nexus_region_confirmed) !== 1 ||
                Number(item.nexus_fulfilment_confirmed) !== 1 ||
                String(item.nexus_confirmation_note || "").trim().length < 10;
            const region = normalizeRegion(item.player_region);
            const compatibility = evaluateNexusRegionCompatibility(item, region);
            if (blocked || !compatibility.allowed) {
                db.prepare("UPDATE order_items SET fulfillment_status = 'Blocked', fulfillment_error = ? WHERE id = ?")
                    .run(blocked ? "Nexus product approval is incomplete." : compatibility.reason, item.id);
                summary.blocked += 1;
                continue;
            }

            const deliveryData = parseJson(item.player_fields_json, null);
            const schema = parseJson(item.nexus_delivery_data_json, []);
            const amountType = parseJson(item.nexus_amount_type_json, {});
            if (!deliveryData || !Array.isArray(schema) || !schema.length ||
                schema.some(field => field?.required && !String(deliveryData[field.id] || "").trim()) ||
                Object.keys(deliveryData).some(key => !schema.some(field => field?.id === key)) ||
                (amountType?.type === "one" && Number(item.quantity) !== 1) ||
                (amountType?.type === "multiple" && (Number(item.quantity) < Number(amountType.min || 1) ||
                    (Number(item.quantity) - Number(amountType.min || 1)) % Number(amountType.step || 1) !== 0))) {
                db.prepare("UPDATE order_items SET fulfillment_status = 'Blocked', fulfillment_error = ? WHERE id = ?")
                    .run("Stored delivery fields or supplier quantity rules do not match the approved product schema.", item.id);
                summary.blocked += 1;
                continue;
            }

            const externalId = stableExternalId(order.order_id, item.id);
            const payload = { product: item.nexus_product_id, externalId, amount: Number(item.quantity), deliveryData, allowSplit: false };
            const requestHash = crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex");
            const createdAt = new Date().toISOString();
            db.transaction(() => {
                recordSupplierOrder(db, {
                    internalOrderId: order.order_id, orderItemId: item.id, externalId,
                    productId: item.nexus_product_id, amount: Number(item.quantity),
                    requestPayloadHash: requestHash, status: "pending", createdAt
                });
                db.prepare("UPDATE supplier_orders SET submission_state = 'submitting', last_attempt_at = ?, updated_at = ? WHERE external_id = ?")
                    .run(createdAt, createdAt, externalId);
                db.prepare("UPDATE order_items SET fulfillment_status = 'Processing', fulfillment_error = NULL WHERE id = ?").run(item.id);
            })();

            try {
                const response = await nexus.createOrder(payload);
                recordSupplierExchange(db, externalId, { request: payload, response });
                const supplier = response?.order && typeof response.order === "object" ? response.order : response;
                if (supplier?.id == null) throw new Error("Nexus response did not include a supplier order ID.");
                applyNexusOrderSnapshot(db, externalId, { ...supplier, externalId, updatedAt: supplier.updatedAt || new Date().toISOString() });
                db.prepare("UPDATE supplier_orders SET submission_state = 'submitted', updated_at = ? WHERE external_id = ?")
                    .run(new Date().toISOString(), externalId);
                summary.submitted += 1;
            } catch (error) {
                recordSupplierExchange(db, externalId, { request: payload, response: { error: error.errorCode || error.message || "Supplier request failed", status: error.status || null, cause: error.details?.cause || null } });
                const uncertain = !error.status || Number(error.status) >= 500 || error.details?.cause === "timeout" || error.details?.cause === "network";
                const stamp = new Date().toISOString();
                db.prepare("UPDATE supplier_orders SET submission_state = ?, error_code = ?, updated_at = ? WHERE external_id = ?")
                    .run(uncertain ? "unknown" : "rejected", error.errorCode || (uncertain ? "SUBMISSION_UNKNOWN" : "SUPPLIER_REJECTED"), stamp, externalId);
                if (!uncertain) {
                    db.prepare("UPDATE supplier_orders SET supplier_status = 'failed' WHERE external_id = ?").run(externalId);
                    db.prepare("UPDATE order_items SET fulfillment_status = 'Failed', fulfillment_error = ? WHERE id = ?")
                        .run(error.errorCode || "SUPPLIER_REJECTED", item.id);
                    summary.failed += 1;
                } else {
                    db.prepare("UPDATE order_items SET fulfillment_status = 'Processing', fulfillment_error = 'Supplier outcome unknown; reconcile the existing external ID before any retry.' WHERE id = ?")
                        .run(item.id);
                    summary.unknown += 1;
                }
                logger.warn("Nexus automatic fulfilment attempt did not complete.", { orderId: order.order_id, orderItemId: item.id, uncertain });
            }
        }
        return summary;
    }

    return { processPaidOrder };
}

module.exports = { stableExternalId, createNexusAutoFulfillment };
