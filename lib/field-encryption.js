"use strict";

const crypto = require("node:crypto");
const PREFIX = "enc:v1:";

function resolveKey(value = process.env.SELLER_BANK_ENCRYPTION_KEY) {
    if (!value) return null;
    const raw = String(value).trim();
    let key;
    if (/^[a-f0-9]{64}$/i.test(raw)) key = Buffer.from(raw, "hex");
    else key = Buffer.from(raw, "base64");
    if (key.length !== 32) throw new Error("SELLER_BANK_ENCRYPTION_KEY must encode exactly 32 random bytes (base64 or 64-character hex).");
    return key;
}

function encryptField(value, key = resolveKey()) {
    if (value === null || value === undefined || String(value) === "") return null;
    if (!key) throw new Error("Seller bank-detail encryption is not configured.");
    const text = String(value);
    if (text.startsWith(PREFIX)) return text;
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
    const encrypted = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return PREFIX + Buffer.concat([iv, tag, encrypted]).toString("base64");
}

function decryptField(value, key = resolveKey()) {
    if (value === null || value === undefined || value === "") return null;
    const text = String(value);
    if (!text.startsWith(PREFIX) || !key) return null;
    try {
        const payload = Buffer.from(text.slice(PREFIX.length), "base64");
        if (payload.length < 29) return null;
        const iv = payload.subarray(0, 12);
        const tag = payload.subarray(12, 28);
        const data = payload.subarray(28);
        const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
        decipher.setAuthTag(tag);
        return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
    } catch {
        return null;
    }
}

function migrateSellerBankDetails(db, key = resolveKey()) {
    if (!key) return { migrated: 0, skipped: true };
    let migrated = 0;
    const tables = [
        ["game_account_listings", ["seller_bank_name", "seller_bank_account_name", "seller_bank_account_number"]],
        ["game_account_transactions", ["seller_bank_name", "seller_bank_account_name", "seller_bank_account_number"]]
    ];
    for (const [table, columns] of tables) {
        const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table);
        if (!exists) continue;
        const available = new Set(db.prepare("PRAGMA table_info(" + table + ")").all().map(row => row.name));
        if (!columns.every(column => available.has(column))) continue;
        const rows = db.prepare("SELECT rowid AS __rowid, " + columns.join(", ") + " FROM " + table).all();
        const update = db.prepare("UPDATE " + table + " SET " + columns.map(column => column + " = ?").join(", ") + " WHERE rowid = ?");
        for (const row of rows) {
            const values = columns.map(column => {
                const current = row[column];
                if (current === null || current === undefined || String(current).startsWith(PREFIX)) return current;
                return encryptField(current, key);
            });
            if (values.some((value, index) => value !== row[columns[index]])) {
                const result = update.run(...values, row.__rowid);
                if (result.changes > 0) migrated += 1;
            }
        }
    }
    return { migrated, skipped: false };
}

module.exports = { PREFIX, resolveKey, encryptField, decryptField, migrateSellerBankDetails };
