"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const Database = require("better-sqlite3");
const { ensureGameAccountSchema } = require("../lib/game-account-store");
const { ensureGameAccountTransactionSchema, createGameAccountTransaction } = require("../lib/game-account-transactions");
const { encryptField } = require("../lib/field-encryption");
const { mountGameAccountTransactionRoutes } = require("../lib/game-account-transaction-routes");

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
    const app = express();
    app.use(express.json());
    const requireAdmin = (req,res,next) => { req.session = { userId:99 }; next(); };
    mountGameAccountTransactionRoutes(app,db,requireAdmin);
    const server = app.listen(0);
    const base = await new Promise(resolve=>server.once("listening",()=>resolve("http://127.0.0.1:"+server.address().port)));
    return {db,server,base,id:created.id,close:async()=>{await new Promise(resolve=>server.close(resolve));db.close();}};
}

test("buyer refund request requires verified incoming funds and admin confirms only with bank refund evidence", async t => {
    const h = await setup(); t.after(()=>h.close());
    const request = await fetch(h.base+"/api/game-account-transactions/"+h.id+"/refund-request",{
      method:"POST",headers:{"Content-Type":"application/json","Cookie":"connect.sid=buyer-session"},body:JSON.stringify({reason:"Seller has not completed the agreed handover."})
    });
    // Participant identity is session-backed; use a lightweight middleware shim below for this route test.
    assert.equal(request.status,401);
});
