"use strict";

const now=()=>new Date().toISOString();
const clean=(v,n=500)=>String(v??"").trim().slice(0,n);
const exists=(db,name)=>Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));
const cols=(db,name)=>exists(db,name)?new Set(db.prepare("PRAGMA table_info("+name+")").all().map(x=>x.name)):new Set();
function ensureStaffWorkspaceSchema(db){
 db.exec(`CREATE TABLE IF NOT EXISTS staff_campaign_drafts(
  id INTEGER PRIMARY KEY AUTOINCREMENT,staff_user_id INTEGER NOT NULL,campaign_name TEXT NOT NULL,channel TEXT NOT NULL,
  objective TEXT NOT NULL,audience TEXT NOT NULL,draft_copy TEXT NOT NULL,coupon_code TEXT,status TEXT NOT NULL DEFAULT 'pending_review'
  CHECK(status IN ('pending_review','approved','rejected')),admin_response TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,
  reviewed_by INTEGER,reviewed_at TEXT,FOREIGN KEY(staff_user_id) REFERENCES users(id));
 CREATE INDEX IF NOT EXISTS idx_staff_campaign_drafts_owner ON staff_campaign_drafts(staff_user_id,created_at DESC);`);
}
function installStaffWorkspaces({app,db,requireAdmin}){
 ensureStaffWorkspaceSchema(db);
 const staffOnly=(role)=> (req,res,next)=>{
  const id=Number(req.session?.userId||0);if(!id)return res.status(401).json({success:false,message:"Please sign in."});
  const user=db.prepare("SELECT id,name,role FROM users WHERE id=?").get(id);
  const p=user?.role==="staff"?db.prepare("SELECT role_key,status,session_version,agreement_signed_version,force_password_reset FROM staff_profiles WHERE user_id=?").get(id):null;
  if(!p||p.status!=="active")return res.status(403).json({success:false,message:"Active staff access is required."});
  if(Number(req.session.staffSessionVersion||0)!==Number(p.session_version||1)){req.session.destroy(()=>{});return res.status(401).json({success:false,sessionRevoked:true,message:"Your session was revoked."});}
  const a=db.prepare("SELECT version FROM staff_agreement_templates ORDER BY version DESC LIMIT 1").get();
  if(a&&Number(p.agreement_signed_version||0)<Number(a.version))return res.status(403).json({success:false,agreementRequired:true,message:"Sign the latest team agreement first."});
  if(Number(p.force_password_reset||0))return res.status(403).json({success:false,passwordResetRequired:true,message:"Change your temporary password first."});
  if(role&&p.role_key!==role)return res.status(403).json({success:false,message:"This workspace is not available for your role."});
  req.workspaceStaff={id:user.id,name:user.name,roleKey:p.role_key};next();
 };
 const audit=(req,target,action,details={})=>{
  if(!exists(db,"staff_audit_log"))return;
  const c=cols(db,"staff_audit_log");
  if(c.has("ip_address"))db.prepare("INSERT INTO staff_audit_log(actor_user_id,target_user_id,action,details_json,created_at,ip_address,user_agent) VALUES(?,?,?,?,?,?,?)").run(req.workspaceStaff.id,target||null,action,JSON.stringify(details),now(),String(req.ip||"").slice(0,100),String(req.get?.("user-agent")||"").slice(0,300));
  else db.prepare("INSERT INTO staff_audit_log(actor_user_id,target_user_id,action,details_json,created_at) VALUES(?,?,?,?,?)").run(req.workspaceStaff.id,target||null,action,JSON.stringify(details),now());
 };
 app.get("/api/staff/workspace/operations",staffOnly("operations_support"),(req,res)=>{
  const orderColumns=cols(db,"orders"),itemColumns=cols(db,"order_items");
  let orders=[];
  if(orderColumns.has("order_id")&&itemColumns.has("order_id")){
   orders=db.prepare(`SELECT o.order_id,o.status,o.paid_at,o.created_at,COUNT(i.id) item_count,
    GROUP_CONCAT(COALESCE(i.title,'Store item'), ' · ') items,
    SUM(CASE WHEN COALESCE(i.fulfillment_status,'Pending') NOT IN ('Completed','completed') THEN 1 ELSE 0 END) open_items
    FROM orders o LEFT JOIN order_items i ON i.order_id=o.order_id
    WHERE o.status IN ('Paid','processing','Processing','partially_fulfilled','Refunded')
    GROUP BY o.order_id ORDER BY COALESCE(o.paid_at,o.created_at) DESC LIMIT 40`).all().map(x=>({orderId:x.order_id,status:x.status,paidAt:x.paid_at||null,createdAt:x.created_at||null,itemCount:Number(x.item_count||0),items:x.items||"",openItems:Number(x.open_items||0)}));
  }
  let support=[];
  if(exists(db,"support_conversations")&&exists(db,"support_messages")){
   support=db.prepare(`SELECT c.id,c.order_id,c.status,c.refund_status,c.updated_at,u.name customer_name,
    (SELECT m.message FROM support_messages m WHERE m.conversation_id=c.id ORDER BY m.created_at DESC,m.id DESC LIMIT 1) last_message,
    (SELECT m.created_at FROM support_messages m WHERE m.conversation_id=c.id ORDER BY m.created_at DESC,m.id DESC LIMIT 1) last_message_at
    FROM support_conversations c JOIN users u ON u.id=c.user_id
    WHERE c.status<>'Resolved' ORDER BY c.updated_at DESC LIMIT 40`).all().map(x=>({id:Number(x.id),orderId:x.order_id||null,status:x.status,refundStatus:x.refund_status,customerName:x.customer_name,lastMessage:x.last_message||"",updatedAt:x.last_message_at||x.updated_at}));
  }
  let listings=[];
  if(exists(db,"game_account_listings")){
   listings=db.prepare(`SELECT id,public_ref,game,title,status,created_at,ownership_evidence,identity_verified,ownership_verified,transfer_policy_confirmed
    FROM game_account_listings WHERE status IN ('pending','under_review','changes_requested') ORDER BY created_at LIMIT 40`).all().map(x=>({id:Number(x.id),reference:String(x.public_ref||"").slice(-6),game:x.game,title:x.title,status:x.status,createdAt:x.created_at,evidenceSubmitted:Boolean(x.ownership_evidence),identityVerified:Boolean(x.identity_verified),ownershipVerified:Boolean(x.ownership_verified),transferPolicyConfirmed:Boolean(x.transfer_policy_confirmed)}));
  }
  let escrow=[];
  if(exists(db,"game_account_transactions")){
   escrow=db.prepare(`SELECT id,public_ref,game,listing_title,status,sale_price_ngn,refund_status,created_at,dispute_reason
    FROM game_account_transactions WHERE status NOT IN ('completed','cancelled','refunded') ORDER BY created_at DESC LIMIT 40`).all().map(x=>({id:Number(x.id),reference:String(x.public_ref||"").slice(-6),game:x.game,title:x.listing_title,status:x.status,salePriceNgn:Number(x.sale_price_ngn||0),refundStatus:x.refund_status,createdAt:x.created_at,disputed:x.status==="disputed"||Boolean(x.dispute_reason)}));
  }
  res.json({success:true,workspace:"operations_support",orders,support,listings,escrow,permissions:{canReplyToSupport:true,canApproveListings:false,canVerifyPayments:false,canReleaseEscrow:false,canAccessBankDetails:false}});
 });
 app.post("/api/staff/workspace/operations/support/:conversationId/reply",staffOnly("operations_support"),(req,res)=>{
  const id=Number(req.params.conversationId),message=clean(req.body?.message,2000);
  if(!Number.isSafeInteger(id)||id<1||message.length<2)return res.status(400).json({success:false,message:"Enter a valid support reply."});
  const conversation=db.prepare("SELECT id,status FROM support_conversations WHERE id=?").get(id);
  if(!conversation)return res.status(404).json({success:false,message:"Support conversation not found."});
  if(conversation.status==="Resolved")return res.status(409).json({success:false,message:"This conversation is already resolved."});
  const stamp=now();const tx=db.transaction(()=>{
   db.prepare("INSERT INTO support_messages(conversation_id,sender_role,sender_name,message,created_at) VALUES(?,'admin',?,?,?)").run(id,req.workspaceStaff.name,message,stamp);
   db.prepare("UPDATE support_conversations SET updated_at=? WHERE id=?").run(stamp,id);
   audit(req,null,"staff_support_reply_sent",{conversationId:id});
  });tx();res.status(201).json({success:true,message:"Reply sent."});
 });
 app.post("/api/staff/workspace/operations/escrow/:transactionId/flag",staffOnly("operations_support"),(req,res)=>{
  const id=Number(req.params.transactionId),reason=clean(req.body?.reason,1500);
  if(!Number.isSafeInteger(id)||id<1||reason.length<10)return res.status(400).json({success:false,message:"Provide at least 10 characters describing the concern."});
  const tx=db.prepare("SELECT id,public_ref,status FROM game_account_transactions WHERE id=?").get(id);
  if(!tx)return res.status(404).json({success:false,message:"Escrow transaction not found."});
  const result=db.prepare("INSERT INTO staff_reports(staff_user_id,category,priority,title,description,created_at,updated_at) VALUES(?,'order','urgent',?,?,?,?)").run(req.workspaceStaff.id,"Escrow review requested · "+String(tx.public_ref||"").slice(-6),reason+"\n\nTransaction status: "+tx.status,now(),now());
  audit(req,null,"staff_escrow_flagged",{transactionId:id,reportId:Number(result.lastInsertRowid)});
  res.status(201).json({success:true,message:"Concern sent to Master Admin. No escrow or payout state was changed."});
 });
 app.get("/api/staff/workspace/marketing",staffOnly("marketing_growth"),(req,res)=>{
  const drafts=db.prepare("SELECT id,campaign_name,channel,objective,audience,draft_copy,coupon_code,status,admin_response,created_at,updated_at FROM staff_campaign_drafts WHERE staff_user_id=? ORDER BY created_at DESC LIMIT 100").all(req.workspaceStaff.id);
  const attribution=drafts.filter(x=>x.coupon_code&&exists(db,"coupons")&&exists(db,"coupon_redemptions")).map(x=>{
   const row=db.prepare(`SELECT COUNT(*) redemptions,COALESCE(SUM(CASE WHEN r.status='used' THEN 1 ELSE 0 END),0) used,COALESCE(SUM(CASE WHEN r.status='used' THEN r.discount_ngn ELSE 0 END),0) discount_ngn FROM coupons c LEFT JOIN coupon_redemptions r ON r.coupon_id=c.id WHERE UPPER(c.code)=UPPER(?)`).get(x.coupon_code);
   return{campaignId:Number(x.id),couponCode:x.coupon_code,redemptions:Number(row.redemptions||0),usedRedemptions:Number(row.used||0),discountNgn:Number(row.discount_ngn||0)};
  });
  res.json({success:true,workspace:"marketing_growth",drafts:drafts.map(x=>({id:Number(x.id),campaignName:x.campaign_name,channel:x.channel,objective:x.objective,audience:x.audience,draftCopy:x.draft_copy,couponCode:x.coupon_code,status:x.status,adminResponse:x.admin_response,createdAt:x.created_at,updatedAt:x.updated_at})),attribution,attributionNote:"Counts reflect existing coupon redemptions for the campaign code only. Link clicks and uncoded sales are not tracked here."});
 });
 app.post("/api/staff/workspace/marketing/campaigns",staffOnly("marketing_growth"),(req,res)=>{
  const name=clean(req.body?.campaignName,120),channel=clean(req.body?.channel,40),objective=clean(req.body?.objective,500),audience=clean(req.body?.audience,500),copy=clean(req.body?.draftCopy,5000),coupon=clean(req.body?.couponCode,32).toUpperCase();
  if(name.length<3||!["social","email","community","influencer","other"].includes(channel)||objective.length<10||audience.length<5||copy.length<20||copy.length>5000||coupon&&!/^[A-Z0-9_-]{3,32}$/.test(coupon))return res.status(400).json({success:false,message:"Complete the campaign details and draft copy. Coupon code is optional."});
  const id=db.prepare("INSERT INTO staff_campaign_drafts(staff_user_id,campaign_name,channel,objective,audience,draft_copy,coupon_code,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)").run(req.workspaceStaff.id,name,channel,objective,audience,copy,coupon||null,now(),now()).lastInsertRowid;
  audit(req,null,"staff_campaign_draft_submitted",{campaignId:Number(id),channel});
  res.status(201).json({success:true,campaignId:Number(id),message:"Campaign draft sent to Master Admin for review. It is not published or activated."});
 });
 app.get("/api/admin/staff/campaign-drafts",requireAdmin,(req,res)=>{
  const drafts=db.prepare("SELECT d.*,u.name staff_name,p.role_title FROM staff_campaign_drafts d JOIN users u ON u.id=d.staff_user_id JOIN staff_profiles p ON p.user_id=u.id ORDER BY CASE d.status WHEN 'pending_review' THEN 0 ELSE 1 END,d.created_at DESC LIMIT 300").all();
  res.json({success:true,drafts:drafts.map(x=>({id:Number(x.id),staffUserId:Number(x.staff_user_id),staffName:x.staff_name,roleTitle:x.role_title,campaignName:x.campaign_name,channel:x.channel,objective:x.objective,audience:x.audience,draftCopy:x.draft_copy,couponCode:x.coupon_code,status:x.status,adminResponse:x.admin_response,createdAt:x.created_at}))});
 });
 app.patch("/api/admin/staff/campaign-drafts/:draftId",requireAdmin,(req,res)=>{
  const id=Number(req.params.draftId),status=clean(req.body?.status,20),response=clean(req.body?.adminResponse,1500);
  if(!Number.isSafeInteger(id)||id<1||!["approved","rejected"].includes(status)||response.length<5)return res.status(400).json({success:false,message:"Choose approve/reject and provide a review note."});
  const row=db.prepare("SELECT id,staff_user_id,status FROM staff_campaign_drafts WHERE id=?").get(id);
  if(!row)return res.status(404).json({success:false,message:"Campaign draft not found."});
  if(row.status!=="pending_review")return res.status(409).json({success:false,message:"Only pending drafts can be reviewed."});
  db.prepare("UPDATE staff_campaign_drafts SET status=?,admin_response=?,reviewed_by=?,reviewed_at=?,updated_at=? WHERE id=? AND status='pending_review'").run(status,response,req.session.userId,now(),now(),id);
  if(exists(db,"staff_audit_log"))db.prepare("INSERT INTO staff_audit_log(actor_user_id,target_user_id,action,details_json,created_at) VALUES(?,?,?,?,?)").run(req.session.userId,row.staff_user_id,"staff_campaign_draft_reviewed",JSON.stringify({campaignId:id,status}),now());
  res.json({success:true,message:"Campaign draft review saved. Publishing remains a separate Admin action."});
 });
}
module.exports={ensureStaffWorkspaceSchema,installStaffWorkspaces};
