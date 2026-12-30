"use strict";
const { createGameAccountTransaction } = require("./game-account-transactions");
function mountBuyerEnquiryRoutes(app, db, requireAdmin, getSetting = () => "") {
 const cols=db.prepare("PRAGMA table_info(game_account_enquiries)").all().map(x=>x.name);
 for(const [n,d] of [["admin_reply","TEXT"],["responded_at","TEXT"],["product_id","INTEGER"]]) if(!cols.includes(n)) db.exec("ALTER TABLE game_account_enquiries ADD COLUMN "+n+" "+d);
 app.get("/api/admin/buyer-enquiries",requireAdmin,(req,res)=>{
  try{
   const rows=db.prepare(`SELECT e.id,e.listing_id AS listingId,e.product_id AS productId,e.message,e.status,e.created_at AS createdAt,e.updated_at AS updatedAt,e.admin_reply AS adminReply,e.responded_at AS respondedAt,l.public_ref AS publicRef,l.title AS listingTitle,l.game,l.account_region AS accountRegion,l.asking_price_ngn AS askingPriceNgn,p.title AS skuTitle,p.offer_id AS skuCode,b.id AS buyerId,b.name AS buyerName,b.email AS buyerEmail,b.phone AS buyerPhone FROM game_account_enquiries e JOIN game_account_listings l ON l.id=e.listing_id JOIN users b ON b.id=e.buyer_user_id LEFT JOIN products p ON p.id=e.product_id ORDER BY CASE WHEN e.status='new' THEN 0 WHEN e.status='contacted' THEN 1 ELSE 2 END,e.created_at ASC LIMIT 300`).all();
   const slaMinutes=Math.max(5,Math.min(240,Number(getSetting("buyer_enquiry_sla_minutes","15"))||15)),now=Date.now();
   return res.json({success:true,slaMinutes,enquiries:rows.map(x=>{const ageMinutes=Math.max(0,Math.floor((now-Date.parse(x.createdAt))/60000));return {...x,ageMinutes,responseDueAt:new Date(Date.parse(x.createdAt)+slaMinutes*60000).toISOString(),slaState:x.status==="closed"||x.respondedAt?"responded":ageMinutes>=slaMinutes?"overdue":"within_sla"};})});
  }catch(e){console.error("Buyer enquiry queue error:",e.message);return res.status(500).json({success:false,message:"Unable to load buyer enquiries."});}
 });
 app.patch("/api/admin/buyer-enquiries/:id",requireAdmin,(req,res)=>{
  try{
   const id=Number(req.params.id),row=Number.isSafeInteger(id)&&id>0?db.prepare("SELECT * FROM game_account_enquiries WHERE id=?").get(id):null;
   if(!row)return res.status(404).json({success:false,message:"Enquiry not found."});
   const status=req.body?.status==null?row.status:String(req.body.status).trim().toLowerCase();
   if(!["new","contacted","closed"].includes(status))return res.status(400).json({success:false,message:"Invalid enquiry status."});
   const reply=req.body?.reply==null?row.admin_reply:String(req.body.reply).trim().slice(0,2000);
   const productId=req.body?.productId===undefined?row.product_id:(req.body.productId==null||req.body.productId===""?null:Number(req.body.productId));
   if(productId!=null&&(!Number.isSafeInteger(productId)||productId<1||!db.prepare("SELECT id FROM products WHERE id=?").get(productId)))return res.status(400).json({success:false,message:"Choose a valid catalogue SKU."});
   const now=new Date().toISOString(),respondedAt=reply&&reply!==row.admin_reply?now:row.responded_at;
   db.prepare("UPDATE game_account_enquiries SET status=?,admin_reply=?,responded_at=?,product_id=?,updated_at=? WHERE id=?").run(status,reply||null,respondedAt,productId,now,id);
   return res.json({success:true,message:"Enquiry updated.",respondedAt});
  }catch(e){console.error("Buyer enquiry update error:",e.message);return res.status(500).json({success:false,message:"Unable to update this enquiry."});}
 });
 app.post("/api/admin/buyer-enquiries/:id/reserve-offer",requireAdmin,(req,res)=>{
  try{
   const id=Number(req.params.id),e=id>0?db.prepare("SELECT e.*,l.status AS listing_status FROM game_account_enquiries e JOIN game_account_listings l ON l.id=e.listing_id WHERE e.id=?").get(id):null;
   if(!e)return res.status(404).json({success:false,message:"Enquiry not found."});
   if(e.status==="closed")return res.status(409).json({success:false,message:"This enquiry is already closed."});
   if(getSetting("account_sale_company_bank_confirmed","false")!=="true")return res.status(503).json({success:false,message:"Confirm HIRO STORE's company bank details before creating a reserved offer."});
   const companyBank={bankName:getSetting("account_sale_company_bank_name",""),accountName:getSetting("account_sale_company_account_name",""),accountNumber:getSetting("account_sale_company_account_number","")};
   if(!companyBank.bankName||!companyBank.accountName||!companyBank.accountNumber)return res.status(503).json({success:false,message:"Company bank details are incomplete. No offer was created."});
   const created=createGameAccountTransaction(db,{listingId:Number(e.listing_id),buyerId:Number(e.buyer_user_id),companyBank,expiryHours:Number(getSetting("account_transaction_expiry_hours","24"))||24});
   if(!created.ok)return res.status(created.status||409).json({success:false,message:created.message});
   const now=new Date().toISOString();
   db.prepare("UPDATE game_account_enquiries SET status='contacted',updated_at=? WHERE id=?").run(now,id);
   db.prepare("UPDATE game_account_transaction_events SET actor_user_id=?,actor_role='admin',action='reserved_offer_created',details=? WHERE transaction_id=? AND action='transaction_created'").run(req.session.userId,JSON.stringify({source:"buyer_enquiry",enquiryId:id,listingId:e.listing_id,salePriceNgn:created.salePriceNgn}),created.id);
   return res.status(201).json({success:true,message:"Reserved offer created. The listing is reserved and the buyer can continue through the existing secure bank-transfer flow.",transaction:{id:created.id,publicRef:created.publicRef,status:created.status,salePriceNgn:created.salePriceNgn}});
  }catch(e){console.error("Reserved offer creation error:",e.message);return res.status(500).json({success:false,message:"Unable to create a reserved offer."});}
 });
}
module.exports={mountBuyerEnquiryRoutes};
