"use strict";

const crypto = require("node:crypto");

function encryptionKey(secret = process.env.SESSION_SECRET || "hiro-store-dev-secret") {
  const material = Buffer.from(String(secret), "utf8");
  if (material.length < 16) throw new Error("SESSION_SECRET must contain at least 16 characters to protect seller payout details.");
  return Buffer.from(crypto.hkdfSync("sha256", material, Buffer.from("hiro-store-pii-salt-v1"), Buffer.from("seller-bank-details"), 32));
}

function encryptSensitiveField(value, secret) {
  if (value === null || value === undefined || value === "") return value;
  const text = String(value);
  if (text.startsWith("enc:v1:")) return text;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey(secret), iv);
  const ciphertext = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["enc:v1", iv.toString("base64url"), tag.toString("base64url"), ciphertext.toString("base64url")].join(":");
}

function decryptSensitiveField(value, secret) {
  if (value === null || value === undefined || value === "") return value;
  const text = String(value);
  if (!text.startsWith("enc:v1:")) return text;
  const parts = text.split(":");
  if (parts.length !== 5) throw new Error("Encrypted seller payout data has an invalid format.");
  const [, version, ivText, tagText, ciphertextText] = parts;
  if (version !== "v1") throw new Error("Encrypted seller payout data uses an unsupported version.");
  const decipher = crypto.createDecipheriv("aes-256-gcm", encryptionKey(secret), Buffer.from(ivText, "base64url"));
  decipher.setAuthTag(Buffer.from(tagText, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(ciphertextText, "base64url")), decipher.final()]).toString("utf8");
}

function migrateLegacySellerBankDetails(db, secret) {
  const migrations = [
    { table: "game_account_listings", columns: ["seller_bank_name", "seller_bank_account_name", "seller_bank_account_number"] },
    { table: "game_account_transactions", columns: ["seller_bank_name", "seller_bank_account_name", "seller_bank_account_number"] }
  ];
  let migrated = 0;
  for (const migration of migrations) {
    const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(migration.table);
    if (!exists) continue;
    const available = new Set(db.prepare("PRAGMA table_info(" + migration.table + ")").all().map(row => row.name));
    const columns = migration.columns.filter(column => available.has(column));
    if (!columns.length) continue;
    const rows = db.prepare("SELECT rowid AS _rowid, " + columns.join(", ") + " FROM " + migration.table).all();
    for (const row of rows) {
      const updates = [], values = [];
      for (const column of columns) {
        const value = row[column];
        if (value && !String(value).startsWith("enc:v1:")) {
          updates.push(column + " = ?");
          values.push(encryptSensitiveField(value, secret));
        }
      }
      if (updates.length) {
        db.prepare("UPDATE " + migration.table + " SET " + updates.join(", ") + " WHERE rowid = ?").run(...values, row._rowid);
        migrated += updates.length;
      }
    }
  }
  return migrated;
}

module.exports = { encryptSensitiveField, decryptSensitiveField, migrateLegacySellerBankDetails };
