"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Database = require("better-sqlite3");
const {
  validateSnapshot,
  ensureNexusCatalogueSchema,
  importNexusSnapshot,
  canActivateProduct,
  updateNexusProduct
} = require("../lib/nexus-admin-catalogue");

const products = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "mlbb-products-mapping.json"), "utf8"));

function createDb() {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category_id TEXT NOT NULL,
      offer_id TEXT NOT NULL,
      title TEXT NOT NULL,
      supplier_price_usd REAL NOT NULL DEFAULT 0,
      retail_price_usd REAL NOT NULL DEFAULT 0,
      retail_price_ngn INTEGER NOT NULL DEFAULT 0,
      available INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      supplier_note TEXT,
      region_restriction TEXT,
      UNIQUE(category_id, offer_id)
    )
  `);
  ensureNexusCatalogueSchema(db);
  return db;
}

test("Nexus production snapshot validates all 340 unique mapped products", () => {
  const report = validateSnapshot(products);
  assert.equal(report.total, 340);
  assert.equal(report.uniqueIds, 340);
  assert.equal(report.positiveUsdPrices, 340);
  assert.equal(report.unmappedProductIds.length, 0);
});

test("Nexus snapshot import is disabled by default and preserves source data", () => {
  const db = createDb();
  const report = importNexusSnapshot(db, products, "2026-12-18T00:00:00.000Z");
  assert.equal(report.imported, 340);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM products WHERE nexus_product_id IS NOT NULL").get().count, 340);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM products WHERE available = 1 AND nexus_product_id IS NOT NULL").get().count, 0);

  const product = db.prepare("SELECT * FROM products WHERE nexus_product_id = ?").get("mlbb:diamonds-indonesia:3");
  assert.equal(product.offer_id, "mlbb:diamonds-indonesia:3");
  assert.equal(product.supplier_price_usd, 0.06763602251407129);
  assert.equal(product.nexus_available, null);
  assert.equal(product.nexus_supplier_availability_confirmed, 1);
  assert.equal(JSON.parse(product.nexus_delivery_data_json)[0].id, "player_id");

  db.prepare("UPDATE products SET retail_price_ngn = 999, available = 0 WHERE id = ?").run(product.id);
  const refreshed = products.map(item => item.id === product.nexus_product_id ? { ...item, priceUSD: 0.08 } : item);
  importNexusSnapshot(db, refreshed, "2026-12-19T00:00:00.000Z");
  const afterRefresh = db.prepare("SELECT * FROM products WHERE id = ?").get(product.id);
  assert.equal(afterRefresh.supplier_price_usd, 0.08);
  assert.equal(afterRefresh.retail_price_ngn, 999);
  assert.equal(afterRefresh.available, 0);
  db.close();
});

test("a Nexus product cannot activate until every approval and pricing gate passes", () => {
  const base = {
    retail_price_ngn: 500,
    nexus_supplier_availability_confirmed: 1,
    nexus_is_released: null,
    nexus_release_confirmed: 1,
    nexus_region_confirmed: 1,
    nexus_fulfilment_confirmed: 1
  };
  assert.equal(canActivateProduct(base), true);
  assert.equal(canActivateProduct({ ...base, nexus_region_confirmed: 0 }), false);
  assert.equal(canActivateProduct({ ...base, nexus_fulfilment_confirmed: 0 }), false);
  assert.equal(canActivateProduct({ ...base, nexus_release_confirmed: 0 }), false);
  assert.equal(canActivateProduct({ ...base, nexus_is_released: 0 }), false);
  assert.equal(canActivateProduct({ ...base, retail_price_ngn: 0 }), false);
});

test("admin confirmations require an evidence note and activation is audited", () => {
  const db = createDb();
  importNexusSnapshot(db, products);
  const product = db.prepare("SELECT * FROM products WHERE nexus_product_id = ?").get("mlbb:diamonds-indonesia:3");
  const missingNote = updateNexusProduct(db, {
    id: product.id, actorUserId: 7, retailPriceNgn: 500,
    regionConfirmed: true, fulfilmentConfirmed: true, releaseConfirmed: true
  });
  assert.equal(missingNote.status, 400);

  const updated = updateNexusProduct(db, {
    id: product.id, actorUserId: 7, retailPriceNgn: 500,
    regionConfirmed: true, fulfilmentConfirmed: true, releaseConfirmed: true,
    confirmationNote: "Confirmed with Nexus support for this exact offer."
  });
  assert.equal(updated.product.available, 0);
  const activated = updateNexusProduct(db, { id: product.id, actorUserId: 7, enabled: true });
  assert.equal(activated.product.available, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM nexus_catalogue_audit WHERE product_row_id = ?").get(product.id).count, 2);
  db.close();
});

test("Nexus explicitly unreleased products cannot be manually overridden", () => {
  const db = createDb();
  importNexusSnapshot(db, products);
  const source = products.find(item => item.metadata?.isReleased === false);
  const product = db.prepare("SELECT * FROM products WHERE nexus_product_id = ?").get(source.id);
  const result = updateNexusProduct(db, {
    id: product.id, actorUserId: 7, releaseConfirmed: true,
    confirmationNote: "Attempted override of explicit source block."
  });
  assert.equal(result.status, 409);
  db.close();
});
