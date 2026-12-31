"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const Database=require("better-sqlite3");
const {ensureStaffPortalSchema,recordCommissionsForCompletedOrder,recalculatePendingCommissionsForOrder,releaseMaturedCommissions}=require("../lib/staff-portal-core");
function fixture(){
 const db=new Database(":memory:");
 db.exec(`
 CREATE TABLE users(id INTEGER PRIMARY KEY,name TEXT,email TEXT,role TEXT);
 CREATE TABLE staff_profiles(user_id INTEGER PRIMARY KEY,role_title TEXT,status TEXT DEFAULT 'active',profit_share_weight_bps INTEGER DEFAULT 0,created_by INTEGER,created_at TEXT,updated_at TEXT);
 CREATE TABLE staff_tasks(id INTEGER PRIMARY KEY,assigned_to INTEGER,title TEXT,status TEXT,bonus_ngn INTEGER);
 CREATE TABLE orders(order_id TEXT PRIMARY KEY,status TEXT,amount_charged INTEGER,discount_ngn INTEGER DEFAULT 0,coins_discount_ngn INTEGER DEFAULT 0,paid_at TEXT);
 CREATE TABLE order_items(id INTEGER PRIMARY KEY,order_id TEXT,category_id TEXT,quantity INTEGER,price INTEGER DEFAULT 0,supplier_cost_ngn INTEGER,fulfillment_status TEXT);
 CREATE TABLE staff_audit_log(id INTEGER PRIMARY KEY,actor_user_id INTEGER,target_user_id INTEGER,action TEXT,details_json TEXT,created_at TEXT);
 `);
 db.prepare("INSERT INTO users(id,name,email,role) VALUES(1,'Test Staff','staff@example.com','staff')").run();
 db.prepare("INSERT INTO staff_profiles(user_id,role_title,status,created_by,created_at,updated_at) VALUES(1,'Operations / Fulfillment Lead','active',1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)").run();
 ensureStaffPortalSchema(db);
 db.prepare("UPDATE staff_profiles SET commission_rate_bps=2000,commission_scope='all' WHERE user_id=1").run();
 db.prepare("INSERT INTO orders(order_id,status,amount_charged,discount_ngn,coins_discount_ngn,paid_at) VALUES('ord-1','Paid',1000000,300,0,CURRENT_TIMESTAMP)").run();
 db.prepare("INSERT INTO order_items(order_id,category_id,quantity,supplier_cost_ngn,fulfillment_status) VALUES('ord-1','mobile_legends_global',1,7000,'Completed')").run();
 return db;
}
test("completed paid order creates an idempotent pending commission snapshot",()=>{
 const db=fixture();
 const result=recordCommissionsForCompletedOrder(db,"ord-1");
 assert.equal(result.created,1);
 assert.equal(result.netProfitNgn,3000);
 assert.equal(result.feeConfirmed,false);
 assert.equal(recordCommissionsForCompletedOrder(db,"ord-1").created,0);
 const row=db.prepare("SELECT * FROM team_commissions WHERE order_id='ord-1'").get();
 assert.equal(row.commission_amount_ngn,600);
 assert.equal(row.status,"pending");
 assert.equal(row.fee_confirmed,0);
 db.close();
});
test("top-up commission deducts provider cost, payment fee, promotion discount and refund",()=>{
 const db=fixture();
 db.prepare("UPDATE orders SET amount_charged=970000,monnify_fee_ngn=200,refund_amount_ngn=100 WHERE order_id='ord-1'").run();
 db.prepare("UPDATE order_items SET price=10000 WHERE order_id='ord-1'").run();
 const result=recordCommissionsForCompletedOrder(db,"ord-1");
 assert.equal(result.netProfitNgn,2400);
 const row=db.prepare("SELECT net_profit_ngn,commission_amount_ngn,fee_confirmed FROM team_commissions WHERE order_id='ord-1'").get();
 assert.equal(row.net_profit_ngn,2400);assert.equal(row.commission_amount_ngn,480);assert.equal(row.fee_confirmed,1);
 db.close();
});
test("category-scoped top-up commission uses only that category's eligible net profit",()=>{
 const db=fixture();
 db.prepare("INSERT INTO users(id,name,email,role) VALUES(2,'Growth','growth@example.com','staff')").run();
 db.prepare("INSERT INTO staff_profiles(user_id,role_title,status,created_by,created_at,updated_at,commission_rate_bps,commission_scope) VALUES(2,'Marketing & Growth','active',1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,1000,'category_two')").run();
 db.prepare("UPDATE orders SET amount_charged=970000,monnify_fee_ngn=200,refund_amount_ngn=100 WHERE order_id='ord-1'").run();
 db.prepare("UPDATE order_items SET price=6000 WHERE order_id='ord-1'").run();
 db.prepare("INSERT INTO order_items(order_id,category_id,quantity,price,supplier_cost_ngn,fulfillment_status) VALUES('ord-1','category_two',1,4000,1000,'Completed')").run();
 const result=recordCommissionsForCompletedOrder(db,"ord-1");
 assert.equal(result.created,2);
 const row=db.prepare("SELECT net_profit_ngn,commission_amount_ngn FROM team_commissions WHERE staff_user_id=2 AND order_id='ord-1'").get();
 assert.equal(row.net_profit_ngn,2760);assert.equal(row.commission_amount_ngn,276);
 db.close();
});
test("Monnify fee reconciliation preserves category-scoped eligible profit",()=>{
 const db=fixture();
 db.prepare("INSERT INTO users(id,name,email,role) VALUES(2,'Growth','growth@example.com','staff')").run();
 db.prepare("INSERT INTO staff_profiles(user_id,role_title,status,created_by,created_at,updated_at,commission_rate_bps,commission_scope) VALUES(2,'Marketing & Growth','active',1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,1000,'category_two')").run();
 db.prepare("UPDATE orders SET amount_charged=970000,refund_amount_ngn=100 WHERE order_id='ord-1'").run();
 db.prepare("UPDATE order_items SET price=6000 WHERE order_id='ord-1'").run();
 db.prepare("INSERT INTO order_items(order_id,category_id,quantity,price,supplier_cost_ngn,fulfillment_status) VALUES('ord-1','category_two',1,4000,1000,'Completed')").run();
 recordCommissionsForCompletedOrder(db,"ord-1");
 db.prepare("UPDATE orders SET monnify_fee_ngn=200 WHERE order_id='ord-1'").run();
 const result=recalculatePendingCommissionsForOrder(db,"ord-1");
 assert.equal(result.updated,2);
 const all=db.prepare("SELECT net_profit_ngn FROM team_commissions WHERE staff_user_id=1 AND order_id='ord-1'").get();
 const scoped=db.prepare("SELECT net_profit_ngn,commission_amount_ngn FROM team_commissions WHERE staff_user_id=2 AND order_id='ord-1'").get();
 assert.equal(all.net_profit_ngn,1400);assert.equal(scoped.net_profit_ngn,2760);assert.equal(scoped.commission_amount_ngn,276);
 db.close();
});
test("commission releases only after hold and fee confirmation",()=>{
 const db=fixture();
 recordCommissionsForCompletedOrder(db,"ord-1");
 db.prepare("UPDATE team_commissions SET fee_confirmed=1,monnify_fee_ngn=150,net_profit_ngn=2850,commission_amount_ngn=570,hold_until='2000-01-01T00:00:00.000Z' WHERE order_id='ord-1'").run();
 assert.equal(releaseMaturedCommissions(db),1);
 assert.equal(db.prepare("SELECT status FROM team_commissions WHERE order_id='ord-1'").get().status,"available");
 db.close();
});
test("refund reverses pending and available commission entries",()=>{
 const db=fixture();
 recordCommissionsForCompletedOrder(db,"ord-1");
 db.prepare("UPDATE team_commissions SET status='available',fee_confirmed=1 WHERE order_id='ord-1'").run();
 db.prepare("UPDATE orders SET status='Refunded' WHERE order_id='ord-1'").run();
 releaseMaturedCommissions(db);
 const row=db.prepare("SELECT status,reversed_reason FROM team_commissions WHERE order_id='ord-1'").get();
 assert.equal(row.status,"reversed");
 assert.match(row.reversed_reason,/refunded/i);
 db.close();
});
test("approved task bonus ledger is unique per task",()=>{
 const db=fixture();
 db.prepare("INSERT INTO staff_tasks(id,assigned_to,title,status,bonus_ngn) VALUES(10,1,'Review listing','completed',2500)").run();
 const insert=db.prepare("INSERT OR IGNORE INTO staff_bonus_ledger(task_id,staff_user_id,amount_ngn,created_by,created_at) VALUES(?,?,?,?,?)");
 assert.equal(insert.run(10,1,2500,1,new Date().toISOString()).changes,1);
 assert.equal(insert.run(10,1,2500,1,new Date().toISOString()).changes,0);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM staff_bonus_ledger").get().n,1);
 db.close();
});
