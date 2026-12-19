"use strict";

const VALID_STATUSES = new Set(["active", "suspended"]);

function setCustomerAccountStatus(db, {
    userId,
    status,
    reason,
    adminId,
    adminEmail,
    now = new Date().toISOString()
}) {
    const id = Number(userId);
    const nextStatus = String(status || "").trim().toLowerCase();
    const auditReason = String(reason || "").trim();

    if (!Number.isSafeInteger(id) || id < 1) {
        throw new Error("A valid customer ID is required.");
    }
    if (!VALID_STATUSES.has(nextStatus)) {
        throw new Error("Account status must be active or suspended.");
    }
    if (auditReason.length < 10 || auditReason.length > 500) {
        throw new Error("A reason of 10–500 characters is required.");
    }

    const update = db.transaction(() => {
        const customer = db.prepare(
            "SELECT id, role, account_status FROM users WHERE id = ?"
        ).get(id);

        if (!customer || customer.role !== "customer") {
            throw new Error("Customer not found.");
        }

        const currentStatus = customer.account_status || "active";
        if (currentStatus === nextStatus) {
            throw new Error(nextStatus === "suspended"
                ? "This customer is already suspended."
                : "This customer account is already active.");
        }

        db.prepare(`
            UPDATE users
            SET account_status = ?,
                account_status_reason = ?,
                account_status_updated_at = ?,
                account_status_updated_by = ?
            WHERE id = ? AND role = 'customer'
        `).run(nextStatus, auditReason, now, adminId || null, id);

        db.prepare(`
            INSERT INTO customer_admin_audit
                (user_id, admin_id, admin_email, action, details, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
        `).run(
            id,
            adminId || null,
            adminEmail || null,
            nextStatus === "suspended" ? "customer_suspended" : "customer_reactivated",
            JSON.stringify({ reason: auditReason, previousStatus: currentStatus, status: nextStatus }),
            now
        );

        return { id, previousStatus: currentStatus, status: nextStatus, reason: auditReason, updatedAt: now };
    });

    return update();
}

module.exports = { setCustomerAccountStatus };
