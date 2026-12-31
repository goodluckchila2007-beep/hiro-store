"use strict";
function ensureStaffAccountSalesSchema(db){
 db.exec(`CREATE TABLE IF NOT EXISTS staff_account_sale_attributions(
  transaction_id INTEGER PRIMARY KEY,operations_staff_user_id INTEGER,marketing_staff_user_id INTEGER,
  set_by INTEGER NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,
  FOREIGN KEY(transaction_id) REFERENCES game_account_transactions(id),
  FOREIGN KEY(operations_staff_user_id) REFERENCES users(id),FOREIGN KEY(marketing_staff_user_id) REFERENCES users(id));
 CREATE TABLE IF NOT EXISTS staff_account_commissions(
  id INTEGER PRIMARY KEY AUTOINCREMENT,transaction_id INTEGER NOT NULL,staff_user_id INTEGER NOT NULL,
  role_key TEXT NOT NULL CHECK(role_key IN ('operations_support','marketing_growth')),
  platform_fee_ngn INTEGER NOT NULL CHECK(platform_fee_ngn>=0),rate_bps INTEGER NOT NULL CHECK(rate_bps BETWEEN 0 AND 10000),
  commission_ngn INTEGER NOT NULL CHECK(commission_ngn>=0),status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','available','reversed')),
  hold_until TEXT NOT NULL,reversed_reason TEXT,created_at TEXT NOT NULL,
  UNIQUE(transaction_id,staff_user_id),FOREIGN KEY(transaction_id) REFERENCES game_account_transactions(id),
  FOREIGN KEY(staff_user_id) REFERENCES users(id));
 CREATE INDEX IF NOT EXISTS idx_staff_account_commissions_staff_status ON staff_account_commissions(staff_user_id,status,hold_until);`);
}
function recordStaffAccountSaleCommissions(db,transactionId,stamp=new Date().toISOString()){
 if(!db.prepare("SELECT name FROM sqlite_master WHERE type=? AND name=?").get("table","game_account_transactions"))return{created:0,reason:"account_sales_unavailable"};
 ensureStaffAccountSalesSchema(db);
 const sale=db.prepare("SELECT id,status,platform_fee_ngn,refund_status,payout_released_at,payout_hold_active FROM game_account_transactions WHERE id=?").get(Number(transactionId));
 if(!sale||sale.status!=="completed"||!sale.payout_released_at||Number(sale.payout_hold_active||0)===1||["requested","completed"].includes(String(sale.refund_status||"none")))return{created:0,reason:"sale_not_eligible"};
 const attribution=db.prepare("SELECT operations_staff_user_id,marketing_staff_user_id FROM staff_account_sale_attributions WHERE transaction_id=?").get(Number(transactionId));
 if(!attribution)return{created:0,reason:"not_attributed"};
 const assignments=[["operations_support",attribution.operations_staff_user_id],["marketing_growth",attribution.marketing_staff_user_id]].filter(x=>x[1]!=null);
 const people=assignments.map(([role,id])=>{const p=db.prepare("SELECT role_key,status,account_gain_rate_bps FROM staff_profiles WHERE user_id=?").get(id);if(!p||p.status!=="active"||p.role_key!==role)throw new Error("Account-sale attribution must point to one active member of the matching role.");return{role,id:Number(id),rate:Number(p.account_gain_rate_bps??500)};});
 if(people.reduce((n,p)=>n+p.rate,0)>10000)throw new Error("Combined account-sale shares exceed 100% of the platform fee.");
 const fee=Number(sale.platform_fee_ngn||0);if(!Number.isSafeInteger(fee)||fee<0)return{created:0,reason:"invalid_platform_fee"};if(fee===0)return{created:0,reason:"platform_fee_not_positive"};
 const releaseBase=Date.parse(sale.payout_released_at),holdUntil=new Date((Number.isFinite(releaseBase)?releaseBase:Date.parse(stamp))+7*86400000).toISOString();
 let created=0;
 for(const p of people){if(p.rate<=0)continue;const amount=Math.floor(fee*p.rate/10000);created+=db.prepare("INSERT OR IGNORE INTO staff_account_commissions(transaction_id,staff_user_id,role_key,platform_fee_ngn,rate_bps,commission_ngn,status,hold_until,created_at) VALUES(?,?,?,?,?,?,'pending',?,?)").run(Number(transactionId),p.id,p.role,fee,p.rate,amount,holdUntil,stamp).changes;}
 return{created,platformFeeNgn:fee,holdUntil};
}
function releaseMaturedAccountCommissions(db,stamp=new Date().toISOString()){
 if(!db.prepare("SELECT name FROM sqlite_master WHERE type=? AND name=?").get("table","game_account_transactions"))return{released:0,reversed:0};
 ensureStaffAccountSalesSchema(db);
 const tx=db.transaction(()=>{
  db.prepare(`UPDATE staff_account_commissions SET status='pending',hold_until=?
   WHERE status='available' AND transaction_id IN
   (SELECT id FROM game_account_transactions WHERE refund_status='requested' OR payout_hold_active=1)`).run(new Date(Date.parse(stamp)+7*86400000).toISOString());
  const reversed=db.prepare(`UPDATE staff_account_commissions SET status='reversed',reversed_reason='Account sale refunded or platform fee reversed.'
   WHERE status IN ('pending','available') AND transaction_id IN
   (SELECT id FROM game_account_transactions WHERE status='refunded' OR refund_status='completed' OR platform_fee_ngn<=0)`).run().changes;
  const released=db.prepare(`UPDATE staff_account_commissions SET status='available'
   WHERE status='pending' AND hold_until<=? AND transaction_id IN
   (SELECT id FROM game_account_transactions WHERE status='completed' AND payout_released_at IS NOT NULL AND payout_hold_active=0 AND refund_status IN ('none','rejected'))`).run(stamp).changes;
  return{released,reversed};
 });return tx();
}
module.exports={ensureStaffAccountSalesSchema,recordStaffAccountSaleCommissions,releaseMaturedAccountCommissions};
