"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const Database = require("better-sqlite3");
const { ensureGameAccountSchema } = require("../lib/game-account-store");
const { ensureGameAccountTransactionSchema, createGameAccountTransaction } = require("../lib/game-account-transactions");
const { encryptField } = require("../lib/field-encryption");
const { mountGameAccountTransactionRoutes } = require("../lib/game-account-transaction-routes");
const { getWalletSummary } = require("../lib/wallet-ledger");

process.env.SELLER_BANK_ENCRYPTION_KEY = Buffer.alloc(32, 13).toString("base64");

async function setup() {
    const db = new Database(":memory:");
    db.exec("CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, email TEXT, phone TEXT, role TEXT, email_verified INTEGER);");
    db.exec("INSERT INTO users VALUES (1,'Seller','seller@example.test','08000000001','customer',1),(2,'Buyer','buyer@example.test','08000000002','customer',1),(99,'Admin','admin@example.test','08000000003','admin',1);");
    ensureGameAccountSchema(db);
    ensureGameAccountTransactionSchema(db);
    db.prepare(`INSERT INTO game_account_listings
      (id,public_ref,seller_user_id,game,title,description,asking_price_ngn,seller_phone,ownership_evidence,
       seller_bank_name,seller_bank_account_name,seller_bank_account_number,status,created_at,updated_at)
      VALUES (1,'HIRO-ACC-000001',1,'MLBB','Rare account','Details',100000,'08000000001','Ownership evidence',
       ?,?,?, 'approved','2026-12-20T00:00:00.000Z','2026-12-20T00:00:00.000Z')`)
      .run(encryptField("Example Bank"),encryptField("Seller"),encryptField("0123456789"));
    const created = createGameAccountTransaction(db,{listingId:1,buyerId:2,companyBank:{bankName:"HIRO Bank",accountName:"HIRO STORE",accountNumber:"1234567890"},now:"2026-12-20T00:00:00.000Z"});
    assert.equal(created.ok,true);
    db.prepare(`UPDATE game_account_transactions SET status='funds_confirmed',payment_verified_by=99,
      payment_verified_at='2026-12-20T00:10:00.000Z',bank_credit_reference='MP-12345',
      payment_verification_note='Matched the incoming transfer in the bank statement.' WHERE id=?`).run(created.id);
    db.prepare("INSERT INTO game_account_escrow_rooms (transaction_id,room_status,created_at) VALUES (?, 'open', ?)").run(created.id,"2026-12-20T00:10:00.000Z");
    const app = express();
    app.use(express.json());
    app.use((req,res,next)=>{req.session={userId:Number(req.headers["x-user-id"]||0)};next();});
    const requireAdmin = (req,res,next) => { req.session = { userId:99 }; next(); };
    mountGameAccountTransactionRoutes(app,db,requireAdmin);
    const server = app.listen(0);
    const base = await new Promise(resolve=>server.once("listening",()=>resolve("http://127.0.0.1:"+server.address().port)));
    return {db,server,base,id:created.id,close:async()=>{await new Promise(resolve=>server.close(resolve));db.close();}};
}


function proofPng() {
    const sig = Buffer.from([137,80,78,71,13,10,26,10]);
    const chunk = (type, data = Buffer.alloc(0)) => {
        const head = Buffer.alloc(8); head.writeUInt32BE(data.length,0); head.write(type,4,4,"ascii");
        return Buffer.concat([head,data,Buffer.alloc(4)]);
    };
    return Buffer.concat([sig,chunk("IHDR",Buffer.alloc(13)),chunk("IDAT",Buffer.from([1,2,3])),chunk("IEND")]);
}
async function uploadSellerProof(h) {
    return fetch(h.base+"/api/game-account-transactions/"+h.id+"/proofs",{
      method:"POST",headers:{"x-user-id":"1","Content-Type":"image/png","x-proof-type":"handover"},body:proofPng()
    });
}

test("buyer refund request requires verified funds and Master Admin credits Hiro Balance", async t => {
    const h = await setup(); t.after(()=>h.close());
    const request = await fetch(h.base+"/api/game-account-transactions/"+h.id+"/refund-request",{
      method:"POST",headers:{"Content-Type":"application/json","x-user-id":"2"},body:JSON.stringify({reason:"Seller has not completed the agreed handover."})
    });
    assert.equal(request.status,200);
    assert.equal(h.db.prepare("SELECT refund_status FROM game_account_transactions WHERE id=?").get(h.id).refund_status,"requested");
    const handoverPaused = await fetch(h.base+"/api/game-account-transactions/"+h.id+"/handover-complete",{
      method:"POST",headers:{"x-user-id":"1"}
    });
    assert.equal(handoverPaused.status,409);

    const confirmed = await fetch(h.base+"/api/admin/game-account-transactions/"+h.id,{
      method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"confirm_refund",refundNote:"Approved full refund credit to the buyer's Hiro Balance."})
    });
    assert.equal(confirmed.status,200);
    const row = h.db.prepare("SELECT status,platform_fee_ngn,seller_payout_ngn,refund_reference FROM game_account_transactions WHERE id=?").get(h.id);
    assert.equal(row.status,"refunded");
    assert.equal(row.platform_fee_ngn,0);
    assert.equal(row.seller_payout_ngn,0);
    assert.equal(row.refund_reference,"HIRO-BALANCE:HIRO-TXN-0000001");
    assert.deepEqual(getWalletSummary(h.db,2),{availableNgn:100000,escrowLockedNgn:0});
    assert.equal(h.db.prepare("SELECT status FROM game_account_listings WHERE id=1").get().status,"approved");
    const event = h.db.prepare("SELECT details FROM game_account_transaction_events WHERE action='confirm_refund'").get();
    assert.ok(event);
});


test("admin rejection clears the refund hold with an audit trail before seller handover resumes", async t => {
    const h = await setup(); t.after(()=>h.close());
    const request = await fetch(h.base+"/api/game-account-transactions/"+h.id+"/refund-request",{
      method:"POST",headers:{"Content-Type":"application/json","x-user-id":"2"},body:JSON.stringify({reason:"I need the order paused while we resolve a mismatch."})
    });
    assert.equal(request.status,200);
    const rejected = await fetch(h.base+"/api/admin/game-account-transactions/"+h.id,{
      method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"reject_refund",rejectionNote:"Reviewed the request and confirmed no refund is due."})
    });
    assert.equal(rejected.status,200);
    assert.equal(h.db.prepare("SELECT refund_status FROM game_account_transactions WHERE id=?").get(h.id).refund_status,"rejected");
    const proof = await uploadSellerProof(h);
    assert.equal(proof.status,201);
    const handover = await fetch(h.base+"/api/game-account-transactions/"+h.id+"/handover-complete",{
      method:"POST",headers:{"x-user-id":"1"}
    });
    assert.equal(handover.status,200);
    const event = h.db.prepare("SELECT details FROM game_account_transaction_events WHERE action='reject_refund'").get();
    assert.match(event.details,/no refund is due/);
});
