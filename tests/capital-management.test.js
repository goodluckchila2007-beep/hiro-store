"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const Database = require("better-sqlite3");
const { ensureCapitalSchema, createCapitalEntry, reverseCapitalEntry, getCapitalSummary } = require("../lib/capital-management");

test("capital ledger records inflows and outflows and calculates net position", () => {
    const db = new Database(":memory:");
    db.exec("CREATE TABLE orders (status TEXT, amount_charged INTEGER); CREATE TABLE game_account_transactions (status TEXT, payment_verified_at TEXT, sale_price_ngn INTEGER, seller_payout_ngn INTEGER);");
    ensureCapitalSchema(db);
    assert.equal(createCapitalEntry(db, { direction:"inflow",category:"capital_injection",amountNgn:500000,description:"Owner funding",actorUserId:1 }).ok, true);
    assert.equal(createCapitalEntry(db, { direction:"outflow",category:"operating_expense",amountNgn:75000,description:"Monthly operations",actorUserId:1 }).ok, true);
    const summary = getCapitalSummary(db);
    assert.equal(summary.ledger.inflowNgn, 500000);
    assert.equal(summary.ledger.outflowNgn, 75000);
    assert.equal(summary.ledger.netNgn, 425000);
    db.close();
});

test("capital entries cannot be silently deleted and require a reasoned reversal", () => {
    const db = new Database(":memory:");
    db.exec("CREATE TABLE orders (status TEXT, amount_charged INTEGER); CREATE TABLE game_account_transactions (status TEXT, payment_verified_at TEXT, sale_price_ngn INTEGER, seller_payout_ngn INTEGER);");
    ensureCapitalSchema(db);
    const created = createCapitalEntry(db, { direction:"outflow",category:"fees",amountNgn:2500,description:"Payment gateway fee",actorUserId:1 });
    assert.equal(reverseCapitalEntry(db, created.id, 1, "Duplicate entry created by mistake").ok, true);
    assert.equal(reverseCapitalEntry(db, created.id, 1, "Another reversal attempt").status, 409);
    assert.equal(getCapitalSummary(db).ledger.outflowNgn, 0);
    assert.equal(getCapitalSummary(db).entries[0].status, "reversed");
    db.close();
});
