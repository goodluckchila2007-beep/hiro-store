"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const Database = require("better-sqlite3");
const { installCodeManagement } = require("../lib/code-management");

function setup() {
  const db = new Database(":memory:");
  db.exec(`
    PRAGMA foreign_keys=ON;
    CREATE TABLE users(id INTEGER PRIMARY KEY,name TEXT,email TEXT,role TEXT);
    INSERT INTO users(id,name,email,role) VALUES
      (1,'Owner','owner@example.test','admin'),
      (2,'Customer','customer@example.test','customer'),
      (3,'Second Admin','admin2@example.test','admin');
  `);
  const routes = new Map();
  const app = {
    get: (path,...handlers)=>routes.set("GET "+path,handlers),
    post: (path,...handlers)=>routes.set("POST "+path,handlers),
    patch: (path,...handlers)=>routes.set("PATCH "+path,handlers)
  };
  const requireAdmin = (req,res,next)=>next();
  installCodeManagement({app,db,requireAdmin,getCategory:id=>id==="mobile_legends_global"?{id}:null,ownerUserId:1});
  function call(method,path,sessionUserId,body={},params={}) {
    const handlers=routes.get(method+" "+path);
    assert.ok(handlers,"Missing route "+method+" "+path);
    const res={statusCode:200,body:null,status(code){this.statusCode=code;return this;},json(value){this.body=value;return this;}};
    const req={session:{userId:sessionUserId},body,params};
    let index=0;
    const next=()=>{const handler=handlers[index++];if(handler)handler(req,res,next);};
    next();
    return res;
  }
  return {db,call};
}

test("owner assigns unique uppercase referral codes to every admin and reset preserves history",()=>{
  const {db,call}=setup();
  const assigned=call("POST","/api/admin/referral-codes/assign-all",1);
  assert.equal(assigned.body.success,true);
  const first=call("GET","/api/admin/referral-codes",1).body.admins;
  assert.equal(first.length,2);
  assert.ok(first.every(item=>/^[A-Z]{10}$/.test(item.code)));
  assert.equal(new Set(first.map(item=>item.code)).size,2);
  const previous=first.find(item=>item.userId===3).code;
  const reset=call("POST","/api/admin/referral-codes/:userId/reset",1,{}, {userId:"3"});
  assert.equal(reset.body.success,true);
  assert.match(reset.body.code,/^[A-Z]{10}$/);
  assert.notEqual(reset.body.code,previous);
  const history=db.prepare("SELECT code,active FROM admin_referral_codes WHERE user_id=3 ORDER BY id").all();
  assert.equal(history.length,2);
  assert.equal(history[0].active,0);
  assert.equal(history[1].active,1);
  db.close();
});

test("giveaway creates one unique code per winner and a code can only be claimed once",()=>{
  const {db,call}=setup();
  const created=call("POST","/api/admin/giveaways",1,{
    title:"Weekly MLBB Giveaway",gameCategoryId:"mobile_legends_global",
    diamondAmount:23,winnerCount:5
  });
  assert.equal(created.statusCode,201);
  assert.equal(created.body.codes.length,5);
  const codes=created.body.codes.map(item=>item.code);
  assert.equal(new Set(codes).size,5);
  assert.ok(codes.every(code=>/^[A-Z]{10}$/.test(code)));

  const claim=call("POST","/api/giveaways/redeem",2,{code:codes[0],playerId:"12345678",serverId:"1234"});
  assert.equal(claim.statusCode,200);
  assert.equal(claim.body.prize.diamonds,23);
  const repeated=call("POST","/api/giveaways/redeem",2,{code:codes[0],playerId:"12345678",serverId:"1234"});
  assert.equal(repeated.statusCode,409);
  const secondCodeSameCustomer=call("POST","/api/giveaways/redeem",2,{code:codes[1],playerId:"87654321",serverId:"5678"});
  assert.equal(secondCodeSameCustomer.statusCode,409);

  const codeId=created.body.codes[0].id;
  const fulfilled=call("PATCH","/api/admin/giveaway-codes/:id/fulfil",1,{}, {id:String(codeId)});
  assert.equal(fulfilled.body.success,true);
  const status=db.prepare("SELECT redemption_status FROM diamond_giveaway_codes WHERE id=?").get(codeId);
  assert.equal(status.redemption_status,"fulfilled");
  db.close();
});

test("non-owner administrators cannot manage referral or giveaway codes",()=>{
  const {db,call}=setup();
  const response=call("GET","/api/admin/giveaways",3);
  assert.equal(response.statusCode,403);
  assert.equal(response.body.success,false);
  db.close();
});
