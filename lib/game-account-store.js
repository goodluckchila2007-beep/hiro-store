"use strict";

function ensureGameAccountSchema(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS game_account_listings (
            id INTEGER PRIMARY KEY AUTOINCREMENT, public_ref TEXT UNIQUE,
            seller_user_id INTEGER NOT NULL, game TEXT NOT NULL, title TEXT NOT NULL,
            description TEXT NOT NULL, asking_price_ngn INTEGER NOT NULL CHECK(asking_price_ngn > 0),
            seller_phone TEXT NOT NULL, ownership_evidence TEXT NOT NULL,
            seller_declaration INTEGER NOT NULL DEFAULT 0, identity_verified INTEGER NOT NULL DEFAULT 0,
            ownership_verified INTEGER NOT NULL DEFAULT 0, transfer_policy_confirmed INTEGER NOT NULL DEFAULT 0,
            status TEXT NOT NULL DEFAULT 'pending', review_reason TEXT, reviewed_by INTEGER,
            reviewed_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
            FOREIGN KEY(seller_user_id) REFERENCES users(id)
        );
        CREATE INDEX IF NOT EXISTS idx_game_account_listings_status ON game_account_listings(status, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_game_account_listings_seller ON game_account_listings(seller_user_id, created_at DESC);
        CREATE TABLE IF NOT EXISTS game_account_listing_photos (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            listing_id INTEGER NOT NULL,
            mime_type TEXT NOT NULL CHECK(mime_type IN ('image/jpeg','image/png','image/webp')),
            image_data BLOB NOT NULL,
            sort_order INTEGER NOT NULL,
            created_at TEXT NOT NULL,
            FOREIGN KEY(listing_id) REFERENCES game_account_listings(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_game_account_listing_photos_listing ON game_account_listing_photos(listing_id, sort_order);
        CREATE TABLE IF NOT EXISTS game_account_enquiries (
            id INTEGER PRIMARY KEY AUTOINCREMENT, listing_id INTEGER NOT NULL, buyer_user_id INTEGER NOT NULL,
            message TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'new', created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
            FOREIGN KEY(listing_id) REFERENCES game_account_listings(id),
            FOREIGN KEY(buyer_user_id) REFERENCES users(id)
        );
        CREATE INDEX IF NOT EXISTS idx_game_account_enquiries_status ON game_account_enquiries(status, created_at DESC);
        CREATE TABLE IF NOT EXISTS game_account_listing_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT, listing_id INTEGER NOT NULL,
            actor_user_id INTEGER, actor_role TEXT NOT NULL, action TEXT NOT NULL,
            reason TEXT, created_at TEXT NOT NULL,
            FOREIGN KEY(listing_id) REFERENCES game_account_listings(id)
        );
    `);

    const columns = db.prepare("PRAGMA table_info(game_account_listings)").all().map(column => column.name);
    for (const [column, definition] of [
        ["identity_evidence_ref", "TEXT"],
        ["ownership_evidence_ref", "TEXT"],
        ["transfer_policy_evidence_ref", "TEXT"],
        ["skin_count", "INTEGER"],
        ["highest_rank", "TEXT"],
        ["account_region", "TEXT"]
    ]) {
        if (!columns.includes(column)) db.exec("ALTER TABLE game_account_listings ADD COLUMN " + column + " " + definition);
    }
}

function listPublicGameAccountListings(db) {
    const rows = db.prepare("SELECT id, public_ref AS publicRef, game, title, description, asking_price_ngn AS askingPriceNgn, skin_count AS skinCount, highest_rank AS highestRank, account_region AS accountRegion, created_at AS createdAt FROM game_account_listings WHERE status = 'approved' ORDER BY created_at DESC LIMIT 100").all();
    const photos = db.prepare("SELECT id, mime_type AS mimeType FROM game_account_listing_photos WHERE listing_id = ? ORDER BY sort_order ASC, id ASC");
    return rows.map(row => ({ ...row, photos: photos.all(row.id) }));
}

function getGameAccountListingPhoto(db, listingId, photoId) {
    return db.prepare("SELECT p.id, p.mime_type AS mimeType, p.image_data AS imageData FROM game_account_listing_photos p JOIN game_account_listings l ON l.id = p.listing_id WHERE p.id = ? AND p.listing_id = ? AND l.status = 'approved'").get(photoId, listingId) || null;
}

function getGameAccountListingPhotoForAdmin(db, listingId, photoId) {
    return db.prepare("SELECT p.id, p.mime_type AS mimeType, p.image_data AS imageData FROM game_account_listing_photos p JOIN game_account_listings l ON l.id = p.listing_id WHERE p.id = ? AND p.listing_id = ?").get(photoId, listingId) || null;
}

function createGameAccountEnquiry(db, { listingId, buyerId, message, now = new Date().toISOString() }) {
    const listing = db.prepare("SELECT id, seller_user_id, status FROM game_account_listings WHERE id = ?").get(listingId);
    if (!listing || listing.status !== "approved") return { ok: false, status: 404, message: "This listing is not available for enquiries." };
    if (Number(listing.seller_user_id) === Number(buyerId)) return { ok: false, status: 409, message: "You cannot enquire about your own listing." };
    const cleanMessage = String(message || "").trim().slice(0, 2000);
    if (cleanMessage.length < 5) return { ok: false, status: 400, message: "Please enter an enquiry of at least 5 characters." };
    const result = db.prepare("INSERT INTO game_account_enquiries (listing_id, buyer_user_id, message, status, created_at, updated_at) VALUES (?, ?, ?, 'new', ?, ?)").run(listingId, buyerId, cleanMessage, now, now);
    return { ok: true, id: Number(result.lastInsertRowid), listingId, buyerId, message: cleanMessage, createdAt: now };
}

module.exports = { ensureGameAccountSchema, listPublicGameAccountListings, getGameAccountListingPhoto, getGameAccountListingPhotoForAdmin, createGameAccountEnquiry };
