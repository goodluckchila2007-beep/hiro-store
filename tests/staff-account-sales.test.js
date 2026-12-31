"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const Database=require("better-sqlite3");
const {ensureStaffAccountSalesSchema,recordStaffAccountSaleCommissions,releaseMaturedAccountCommissions}=require("../lib/staff-account-sales");
function fixture(){
 const db=new Database(":memory:");
 db.exec(`CREATE TABLE users(id INTEGER PRIMARY KEY,name TEXT);
 CREATE TABLE staff_profiles(user_id INTEGER PRIMARY KEY,role_key TEXT,status TEXT,account_gain_rate_bps INTEGER DEFAULT 500);
 CREATE TABLE game_account_transactions(id INTEGER PRIMARY KEY,public_ref TEXT,status TEXT,platform_fee_ngn INTEGER,refund_status TEXT,payout_released_at TEXT,payout_hold_active INTEGER DEFAULT 0);`);
 db.prepare("INSERT INTO users VALUES(1,'Ops'),(2,'Growth')").run();
 db.prepare("INSERT INTO staff_profiles VALUES(1,'operations_support','active',500),(2,'marketing_growth','active',500)").run();
 db.prepare("INSERT INTO game_account_transactions VALUES(10,'ACC-10','completed',10000,'none','2026-12-01T00:00:00.000Z',0)").run();
 ensureStaffAccountSalesSchema(db);
 db.prepare("INSERT INTO staff_account_sale_attributions(transaction_id,operations_staff_user_id,marketing_staff_user_id,set_by,created_at,updated_at) VALUES(10,1,2,99,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)").run();
 return db;
}
test("account sale attribution creates idempotent 5% shares from the platform fee",()=>{
 const db=fixture();
 const result=recordStaffAccountSaleCommissions(db,10,"2026-12-01T00:00:00.000Z");
 assert.equal(result.created,2);
 assert.equal(db.prepare("SELECT SUM(commission_ngn) n FROM staff_account_commissions").get().n,1000);
 assert.equal(recordStaffAccountSaleCommissions(db,10,"2026-12-01T00:00:00.000Z").created,0);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM staff_account_commissions").get().n,2);
 db.close();
});
test("account sale commission stays pending until hold expires and payout is not frozen",()=>{
 const db=fixture();recordStaffAccountSaleCommissions(db,10,"2026-12-01T00:00:00.000Z");
 assert.deepEqual(releaseMaturedAccountCommissions(db,"2026-12-05T00:00:00.000Z"),{released:0,reversed:0});
 db.prepare("UPDATE staff_account_commissions SET hold_until='2026-12-02T00:00:00.000Z'").run();
 assert.deepEqual(releaseMaturedAccountCommissions(db,"2026-12-10T00:00:00.000Z"),{released:2,reversed:0});
 db.close();
});
test("completed account refund reverses pending and available shares",()=>{
 const db=fixture();recordStaffAccountSaleCommissions(db,10,"2026-12-01T00:00:00.000Z");
 db.prepare("UPDATE game_account_transactions SET status='refunded',refund_status='completed',platform_fee_ngn=0 WHERE id=10").run();
 assert.deepEqual(releaseMaturedAccountCommissions(db,"2026-12-10T00:00:00.000Z"),{released:0,reversed:2});
 assert.equal(db.prepare("SELECT COUNT(*) n FROM staff_account_commissions WHERE status='reversed'").get().n,2);
 db.close();
});
test("refund request freezes previously available account-sale shares until the review hold expires",()=>{
 const db=fixture();recordStaffAccountSaleCommissions(db,10,"2026-12-01T00:00:00.000Z");
 db.prepare("UPDATE staff_account_commissions SET status='available',hold_until='2026-12-02T00:00:00.000Z'").run();
 db.prepare("UPDATE game_account_transactions SET refund_status='requested' WHERE id=10").run();
 assert.deepEqual(releaseMaturedAccountCommissions(db,"2026-12-10T00:00:00.000Z"),{released:0,reversed:0});
 assert.equal(db.prepare("SELECT COUNT(*) n FROM staff_account_commissions WHERE status='pending'").get().n,2);
 db.prepare("UPDATE game_account_transactions SET refund_status='rejected' WHERE id=10").run();
 assert.deepEqual(releaseMaturedAccountCommissions(db,"2026-12-12T00:00:00.000Z"),{released:0,reversed:0});
 assert.deepEqual(releaseMaturedAccountCommissions(db,"2026-12-20T00:00:00.000Z"),{released:2,reversed:0});
 db.close();
});
test("combined role rates cannot exceed the platform fee",()=>{
 const db=fixture();db.prepare("UPDATE staff_profiles SET account_gain_rate_bps=6000 WHERE user_id=2").run();
 assert.throws(()=>recordStaffAccountSaleCommissions(db,10),/exceed 100%/);
 db.close();
});
test("sale without explicit staff attribution earns no team commission",()=>{
 const db=fixture();db.prepare("DELETE FROM staff_account_sale_attributions WHERE transaction_id=10").run();
 assert.equal(recordStaffAccountSaleCommissions(db,10).created,0);
 db.close();
});
