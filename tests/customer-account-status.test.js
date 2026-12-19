"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const Database = require("better-sqlite3");
const { setCustomerAccountStatus } = require("../lib/customer-account-status");

function createDb() {
    const db = new Database(":memory:");
    db.exec(`
        CREATE TABLE users (
            id INTEGER PRIMARY KEY,
            role TEXT NOT NULL,
            account_status TEXT NOT NULL DEFAULT 'active',
            account_status_reason TEXT,
            account_status_updated_at TEXT,
            account_status_updated_by INTEGER
        );
        CREATE TABLE customer_admin_audit (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            admin_id INTEGER,
            admin_email TEXT,
            action TEXT NOT NULL,
            details TEXT,
            created_at TEXT NOT NULL
        );
        INSERT INTO users (id, role) VALUES (1, 'customer'), (2, 'admin');
    `);
    return db;
}

test("customer suspension is reversible and both transitions are audited", () => {
    const db = createDb();
    const admin = { adminId: 2, adminEmail: "admin@example.test" };

    const suspended = setCustomerAccountStatus(db, {
        userId: 1, status: "suspended",
        reason: "Repeated payment abuse confirmed by support.",
        now: "2026-12-19T12:00:00.000Z", ...admin
    });
    assert.equal(suspended.previousStatus, "active");
    assert.equal(suspended.status, "suspended");
    assert.equal(db.prepare("SELECT account_status FROM users WHERE id = 1").get().account_status, "suspended");

    const active = setCustomerAccountStatus(db, {
        userId: 1, status: "active",
        reason: "Issue resolved after support review.",
        now: "2026-12-19T13:00:00.000Z", ...admin
    });
    assert.equal(active.previousStatus, "suspended");
    assert.equal(active.status, "active");
    assert.equal(db.prepare("SELECT account_status FROM users WHERE id = 1").get().account_status, "active");

    const audit = db.prepare("SELECT action, details FROM customer_admin_audit ORDER BY id").all();
    assert.deepEqual(audit.map(row => row.action), ["customer_suspended", "customer_reactivated"]);
    assert.equal(JSON.parse(audit[0].details).reason, "Repeated payment abuse confirmed by support.");
    assert.equal(JSON.parse(audit[1].details).reason, "Issue resolved after support review.");
    db.close();
});

test("account status changes require a reason and valid status", () => {
    const db = createDb();
    assert.throws(() => setCustomerAccountStatus(db, {
        userId: 1, status: "suspended", reason: "short", adminId: 2
    }), /10–500 characters/);
    assert.throws(() => setCustomerAccountStatus(db, {
        userId: 1, status: "deleted", reason: "A valid reason for this change.", adminId: 2
    }), /active or suspended/);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM customer_admin_audit").get().count, 0);
    db.close();
});

test("only customer accounts can be suspended or reactivated", () => {
    const db = createDb();
    assert.throws(() => setCustomerAccountStatus(db, {
        userId: 2, status: "suspended",
        reason: "This is not a customer account.", adminId: 2
    }), /Customer not found/);
    assert.equal(db.prepare("SELECT account_status FROM users WHERE id = 2").get().account_status, "active");
    db.close();
});
