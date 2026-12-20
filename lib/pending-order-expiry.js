"use strict";

function expireOldPendingOrders({ db, getSetting, reverseOrderRewards = () => {}, logger = console }) {
    try {
        const configuredHours = Number(getSetting("pending_order_expiry_hours", "24"));
        const safeExpiryHours = Number.isFinite(configuredHours) && configuredHours >= 1 && configuredHours <= 168
            ? configuredHours : 24;

        const eligibleWhere = `
            status = 'Pending'
            AND paid_at IS NULL
            AND COALESCE(amount_charged, 0) = 0
            AND NOT EXISTS (
                SELECT 1 FROM monnify_transactions mp
                WHERE mp.order_id = orders.order_id
                  AND mp.status NOT IN ('INITIALIZATION_FAILED', 'FAILED', 'EXPIRED', 'REVERSED')
            )
            AND datetime(created_at) <= datetime('now', '-' || ? || ' hours')
        `;
        const expiredOrderIds = db.prepare(`SELECT order_id FROM orders WHERE ${eligibleWhere}`)
            .all(safeExpiryHours).map(row => row.order_id);
        const result = db.prepare(`UPDATE orders SET status = 'Cancelled' WHERE ${eligibleWhere}`)
            .run(safeExpiryHours);

        for (const orderId of expiredOrderIds) reverseOrderRewards(orderId, "Unpaid checkout expired");
        if (result.changes > 0) {
            logger.info(`Expired ${result.changes} safely unpaid pending order(s) older than ${safeExpiryHours} hour(s).`);
        }
        return { expired: result.changes, orderIds: expiredOrderIds, expiryHours: safeExpiryHours };
    } catch (error) {
        logger.error("Pending-order expiry failed:", error.message);
        return { expired: 0, error: true };
    }
}

module.exports = { expireOldPendingOrders };
