"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const Database = require("better-sqlite3");
const { ensureGameAccountSchema } = require("../lib/game-account-store");
const { ensureGameAccountTransactionSchema } = require("../lib/game-account-transactions");
const { mountGameAccountVaultRoutes, resolveVaultKey } = require("../lib/game-account-vault");

process.env.GAME_ACCOUNT_CREDENTIALS_KEY = Buffer.alloc(32, 44).toString("base64");

async function setup(t) {
    const db = new Database(":memory:");
    db.exec("CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT); INSERT INTO users VALUES (99, 'Admin');");
    ensureGameAccountSchema(db);
    ensureGameAccountTransactionSchema(db);
    db.prepare(`INSERT INTO game_account_listings
      (id, public_ref, seller_user_id, game, title, description, asking_price_ngn, seller_phone, ownership_evidence, status, created_at, updated_at)
      VALUES (1, 'HIRO-ACC-000001', 99, 'MLBB', 'Test listing', 'Description', 50000, '08000000000', 'Ownership proof', 'reserved', '2026-12-30', '2026-12-30')`).run();
    const app = express();
    app.use(express.json());
    app.use((req,res,next)=>{req.session={userId:99};next();});
    const requireAdmin = (req,res,next)=>next();
    mountGameAccountVaultRoutes(app,db,requireAdmin);
    const server=app.listen(0);
    const base=await new Promise(resolve=>server.once("listening",()=>resolve("http://127.0.0.1:"+server.address().port)));
    t.after(async()=>{await new Promise(resolve=>server.close(resolve));db.close();});
    return {db,base};
}

test("credential vault encrypts secrets at rest and audits every authorised reveal", async t => {
    const h=await setup(t);
    assert.equal(resolveVaultKey().length,32);
    const saved=await fetch(h.base+"/api/admin/game-account-listings/1/vault",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({
      credentials:{loginIdentifier:"player@example.test",password:"secret-password",recoveryEmail:"recover@example.test",recoveryPhone:"+2348000000000",recoveryMetadata:"backup codes"},
      reason:"Securely store verified account handover data."
    })});
    assert.equal(saved.status,200);
    const row=h.db.prepare("SELECT encrypted_payload FROM game_account_credential_vault WHERE listing_id=1").get();
    assert.ok(row.encrypted_payload.startsWith("hiro-vault:v1:"));
    assert.equal(row.encrypted_payload.includes("secret-password"),false);
    const denied=await fetch(h.base+"/api/admin/game-account-listings/1/vault/reveal",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({purpose:"handover",transactionId:88,reason:"Prepare buyer account handover."})});
    assert.equal(denied.status,409);
    const revealed=await fetch(h.base+"/api/admin/game-account-listings/1/vault/reveal",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({purpose:"audit",reason:"Investigate a seller credential dispute."})});
    assert.equal(revealed.status,200);
    const data=await revealed.json();
    assert.equal(data.credentials.password,"secret-password");
    assert.equal(h.db.prepare("SELECT COUNT(*) AS n FROM game_account_credential_vault_events WHERE action='vault_revealed'").get().n,1);
});
