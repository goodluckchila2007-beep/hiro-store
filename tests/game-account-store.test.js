"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const Database = require("better-sqlite3");
const { ensureGameAccountSchema, listPublicGameAccountListings, getGameAccountListingPhoto, getGameAccountListingPhotoForAdmin, createGameAccountEnquiry } = require("../lib/game-account-store");

function setup() {
    const db = new Database(":memory:");
    db.exec("CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL); INSERT INTO users VALUES (1, 'Seller'), (2, 'Buyer');");
    ensureGameAccountSchema(db);
    return db;
}

test("seller listings stay private until approved and public projection omits private seller data", () => {
    const db = setup();
    const now = "2026-12-17T12:00:00.000Z";
    db.prepare("INSERT INTO game_account_listings (public_ref, seller_user_id, game, title, description, asking_price_ngn, seller_phone, ownership_evidence, seller_declaration, status, created_at, updated_at) VALUES ('HIRO-ACC-000001', 1, 'Game X', 'Rare account', 'Details', 50000, '+2348000000000', 'Seller can show ownership', 1, 'pending', ?, ?)").run(now, now);
    assert.equal(listPublicGameAccountListings(db).length, 0);
    db.prepare("UPDATE game_account_listings SET status = 'approved' WHERE id = 1").run();
    const [publicListing] = listPublicGameAccountListings(db);
    assert.equal(publicListing.publicRef, "HIRO-ACC-000001");
    assert.equal(publicListing.askingPriceNgn, 50000);
    assert.equal(Object.hasOwn(publicListing, "seller_phone"), false);
    assert.equal(Object.hasOwn(publicListing, "sellerPhone"), false);
    assert.equal(Object.hasOwn(publicListing, "ownership_evidence"), false);
    db.close();
});

test("approved account listings expose skin, rank, region and photo metadata", () => {
    const db = setup();
    const now = "2026-12-17T12:00:00.000Z";
    db.prepare("INSERT INTO game_account_listings (public_ref, seller_user_id, game, title, description, asking_price_ngn, seller_phone, ownership_evidence, seller_declaration, status, skin_count, highest_rank, account_region, created_at, updated_at) VALUES (?, 1, ?, ?, ?, ?, ?, ?, 1, 'approved', ?, ?, ?, ?, ?)")
        .run("HIRO-ACC-000009", "MLBB", "High-skin account", "Details", 75000, "+2348000000000", "Private evidence", 430, "Mythical Immortal", "Philippines", now, now);
    const photo = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
    db.prepare("INSERT INTO game_account_listing_photos (listing_id, mime_type, image_data, sort_order, created_at) VALUES (1, 'image/png', ?, 0, ?)").run(photo, now);
    const [listing] = listPublicGameAccountListings(db);
    assert.equal(listing.skinCount, 430);
    assert.equal(listing.highestRank, "Mythical Immortal");
    assert.equal(listing.accountRegion, "Philippines");
    assert.equal(listing.photos.length, 1);
    assert.equal(getGameAccountListingPhoto(db, 1, listing.photos[0].id).imageData.equals(photo), true);
    assert.equal(getGameAccountListingPhoto(db, 1, 999), null);
    assert.equal(Object.hasOwn(listing, "seller_phone"), false);
    db.close();
});

test("pending listing photos are private but available to authorised admin lookup", () => {
    const db = setup();
    const now = "2026-12-17T12:00:00.000Z";
    const result = db.prepare("INSERT INTO game_account_listings (public_ref, seller_user_id, game, title, description, asking_price_ngn, seller_phone, ownership_evidence, seller_declaration, status, created_at, updated_at) VALUES (?, 1, ?, ?, ?, ?, ?, ?, 1, 'pending', ?, ?)")
        .run("HIRO-ACC-000010", "MLBB", "Pending account", "Private", 50000, "+2348000000000", "Evidence", now, now);
    const photo = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
    const photoId = Number(db.prepare("INSERT INTO game_account_listing_photos (listing_id, mime_type, image_data, sort_order, created_at) VALUES (?, 'image/png', ?, 0, ?)").run(result.lastInsertRowid, photo, now).lastInsertRowid);
    assert.equal(getGameAccountListingPhoto(db, result.lastInsertRowid, photoId), null);
    assert.equal(getGameAccountListingPhotoForAdmin(db, result.lastInsertRowid, photoId).imageData.equals(photo), true);
    db.close();
});

test("buyer enquiries require an approved listing and cannot be sent by its seller", () => {
    const db = setup();
    const now = "2026-12-17T12:00:00.000Z";
    db.prepare("INSERT INTO game_account_listings (public_ref, seller_user_id, game, title, description, asking_price_ngn, seller_phone, ownership_evidence, seller_declaration, status, created_at, updated_at) VALUES ('HIRO-ACC-000002', 1, 'Game X', 'Rare account', 'Details', 50000, '+2348000000000', 'Seller can show ownership', 1, 'pending', ?, ?)").run(now, now);
    assert.equal(createGameAccountEnquiry(db, { listingId: 1, buyerId: 2, message: "Interested" }).status, 404);
    db.prepare("UPDATE game_account_listings SET status = 'approved' WHERE id = 1").run();
    assert.equal(createGameAccountEnquiry(db, { listingId: 1, buyerId: 1, message: "Interested" }).status, 409);
    assert.equal(createGameAccountEnquiry(db, { listingId: 1, buyerId: 2, message: "No" }).status, 400);
    const result = createGameAccountEnquiry(db, { listingId: 1, buyerId: 2, message: "Is this account still available?", now });
    assert.equal(result.ok, true);
    assert.equal(db.prepare("SELECT status FROM game_account_enquiries WHERE id = ?").get(result.id).status, "new");
    db.close();
});

test("marketplace schema adds review evidence columns to an older database", () => {
    const db = new Database(":memory:");
    db.exec("CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL); CREATE TABLE game_account_listings (id INTEGER PRIMARY KEY, seller_user_id INTEGER NOT NULL, game TEXT NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL, asking_price_ngn INTEGER NOT NULL, seller_phone TEXT NOT NULL, ownership_evidence TEXT NOT NULL, seller_declaration INTEGER NOT NULL DEFAULT 0, identity_verified INTEGER NOT NULL DEFAULT 0, ownership_verified INTEGER NOT NULL DEFAULT 0, transfer_policy_confirmed INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'pending', review_reason TEXT, reviewed_by INTEGER, reviewed_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);");
    ensureGameAccountSchema(db);
    const columns = db.prepare("PRAGMA table_info(game_account_listings)").all().map(column => column.name);
    assert.ok(columns.includes("identity_evidence_ref"));
    assert.ok(columns.includes("ownership_evidence_ref"));
    assert.ok(columns.includes("transfer_policy_evidence_ref"));
    db.close();
});
