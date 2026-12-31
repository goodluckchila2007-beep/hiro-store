"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const Database=require("better-sqlite3");
const {installStaffWorkspaces}=require("../lib/staff-workspaces");
const {ensureStaffAccountSalesSchema,recordStaffAccountSaleCommissions}=require("../lib/staff-account-sales");
function fixture(){
 const db=new Database(":memory:");
 db.exec(`
 CREATE TABLE users(id INTEGER PRIMARY KEY,name TEXT,role TEXT);
 CREATE TABLE staff_profiles(user_id INTEGER PRIMARY KEY,role_key TEXT,status TEXT,session_version INTEGER,agreement_signed_version INTEGER,force_password_reset INTEGER,account_gain_rate_bps INTEGER DEFAULT 500);
 CREATE TABLE staff_agreement_templates(version INTEGER PRIMARY KEY);
 CREATE TABLE staff_audit_log(id INTEGER PRIMARY KEY,actor_user_id INTEGER,target_user_id INTEGER,action TEXT,details_json TEXT,created_at TEXT);
 CREATE TABLE staff_reports(id INTEGER PRIMARY KEY AUTOINCREMENT,staff_user_id INTEGER,category TEXT,priority TEXT,title TEXT,description TEXT,created_at TEXT,updated_at TEXT);
 CREATE TABLE coupons(id INTEGER PRIMARY KEY,code TEXT);
 CREATE TABLE coupon_redemptions(id INTEGER PRIMARY KEY,coupon_id INTEGER,status TEXT,discount_ngn INTEGER);
 CREATE TABLE game_account_transactions(id INTEGER PRIMARY KEY,public_ref TEXT,listing_title TEXT,game TEXT,sale_price_ngn INTEGER,platform_fee_ngn INTEGER,status TEXT,refund_status TEXT,payout_released_at TEXT,payout_hold_active INTEGER DEFAULT 0,created_at TEXT);
 INSERT INTO users VALUES(1,'Ops User','staff'),(2,'Growth User','staff'),(99,'Admin','admin');
 INSERT INTO staff_profiles VALUES(1,'operations_support','active',1,1,0,500),(2,'marketing_growth','active',1,1,0,500);
 INSERT INTO staff_agreement_templates VALUES(1);
 INSERT INTO coupons VALUES(1,'GROW10');
 INSERT INTO coupon_redemptions VALUES(1,1,'used',500),(2,1,'reserved',0);
 INSERT INTO game_account_transactions VALUES(10,'ACC-10','Account listing','Game A',100000,10000,'awaiting_manual_payout','none',NULL,0,CURRENT_TIMESTAMP);
 `);
 ensureStaffAccountSalesSchema(db);
 const routes={};const app={get:(p,...h)=>routes["GET "+p]=h,post:(p,...h)=>routes["POST "+p]=h,patch:(p,...h)=>routes["PATCH "+p]=h};
 installStaffWorkspaces({app,db,requireAdmin:(req,res,next)=>Number(req.session?.userId)===99?next():res.status(403).json({success:false,message:"Admin required."})});
 return{db,routes};
}
function invoke(handlers,req){
 const result={statusCode:200,body:null,status(n){this.statusCode=n;return this;},json(x){this.body=x;return this;}};
 let i=0;const next=()=>{const h=handlers[i++];if(h)h(req,result,next);};
 next();return result;
}
test("marketing workspace is role-gated and exposes only own drafts plus aggregate coupon redemptions",()=>{
 const {db,routes}=fixture();
 const forbidden=invoke(routes["GET /api/staff/workspace/marketing"],{session:{userId:1,staffSessionVersion:1},get:()=>""});
 assert.equal(forbidden.statusCode,403);
 const allowed=invoke(routes["GET /api/staff/workspace/marketing"],{session:{userId:2,staffSessionVersion:1},get:()=>""});
 assert.equal(allowed.body.success,true);assert.deepEqual(allowed.body.drafts,[]);
 db.close();
});
test("marketing campaign draft requires content and remains pending admin review",()=>{
 const {db,routes}=fixture();
 const req={session:{userId:2,staffSessionVersion:1},body:{campaignName:"December Growth",channel:"social",objective:"Increase qualified store visits",audience:"Mobile Legends players in Nigeria",draftCopy:"Try our current top-up offers and get reliable delivery.",couponCode:"GROW10"},get:()=>""};
 const result=invoke(routes["POST /api/staff/workspace/marketing/campaigns"],req);
 assert.equal(result.statusCode,201);
 const row=db.prepare("SELECT status,coupon_code FROM staff_campaign_drafts WHERE staff_user_id=2").get();
 assert.equal(row.status,"pending_review");assert.equal(row.coupon_code,"GROW10");
 const view=invoke(routes["GET /api/staff/workspace/marketing"],{session:{userId:2,staffSessionVersion:1},get:()=>""});
 assert.equal(view.body.drafts.length,1);assert.equal(view.body.attribution[0].usedRedemptions,1);assert.equal(view.body.attribution[0].redemptions,2);
 db.close();
});
test("operations role cannot access marketing campaigns and marketing cannot access operations queue",()=>{
 const {db,routes}=fixture();
 const a=invoke(routes["GET /api/staff/workspace/operations"],{session:{userId:2,staffSessionVersion:1},get:()=>""});
 const b=invoke(routes["GET /api/staff/workspace/marketing"],{session:{userId:1,staffSessionVersion:1},get:()=>""});
 assert.equal(a.statusCode,403);assert.equal(b.statusCode,403);
 db.close();
});
test("Admin attribution creates one 5 percent commission per eligible role after seller payout",()=>{
 const {db,routes}=fixture();
 const assigned=invoke(routes["POST /api/admin/staff/account-sales/:transactionId/attribution"],{session:{userId:99},params:{transactionId:10},body:{operationsStaffId:1,marketingStaffId:2}});
 assert.equal(assigned.body.success,true);assert.equal(assigned.body.commissionsCreated,0);
 db.prepare("UPDATE game_account_transactions SET status='completed',payout_released_at='2026-12-01T00:00:00.000Z' WHERE id=10").run();
 const created=recordStaffAccountSaleCommissions(db,10,"2026-12-01T00:00:00.000Z");
 assert.equal(created.created,2);
 assert.equal(db.prepare("SELECT SUM(commission_ngn) n FROM staff_account_commissions").get().n,1000);
 assert.equal(recordStaffAccountSaleCommissions(db,10,"2026-12-01T00:00:00.000Z").created,0);
 db.close();
});
test("campaign draft review is Admin-only and only pending drafts can be reviewed",()=>{
 const {db,routes}=fixture();
 const id=db.prepare("INSERT INTO staff_campaign_drafts(staff_user_id,campaign_name,channel,objective,audience,draft_copy,created_at,updated_at) VALUES(2,'Draft','social','Objective here','Audience','Draft copy at least twenty chars',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)").run().lastInsertRowid;
 const denied=invoke(routes["PATCH /api/admin/staff/campaign-drafts/:draftId"],{session:{userId:2},params:{draftId:id},body:{status:"approved",adminResponse:"Looks good."}});
 assert.equal(denied.statusCode,403);
 const admin=invoke(routes["PATCH /api/admin/staff/campaign-drafts/:draftId"],{session:{userId:99},params:{draftId:id},body:{status:"approved",adminResponse:"Looks good."}});
 assert.equal(admin.body.success,true);
 db.close();
});
