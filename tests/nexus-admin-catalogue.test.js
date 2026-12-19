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

function approveForRefreshTest(db, productId) {
  db.prepare(`
    UPDATE products SET retail_price_ngn = 999, available = 1,
      nexus_release_confirmed = 1, nexus_region_confirmed = 1,
      nexus_fulfilment_confirmed = 1,
      nexus_confirmation_note = 'Previously reviewed against supplier evidence'
    WHERE nexus_product_id = ?
  `).run(productId);
}

test("Nexus production snapshot validates all 340 unique mapped products", () => {
  const report = validateSnapshot(products);
  assert.equal(report.total, 340);
  assert.equal(report.uniqueIds, 340);
  assert.equal(report.positiveUsdPrices, 340);
  assert.equal(report.unmappedProductIds.length, 0);
});

test("startup safety check disables previously active Nexus products missing approval evidence", () => {
  const db = createDb();
  importNexusSnapshot(db, products);
  const source = products.find(item => item.metadata?.isReleased === true);
  const product = db.prepare("SELECT * FROM products WHERE nexus_product_id = ?").get(source.id);
  db.prepare("UPDATE products SET available = 1 WHERE id = ?").run(product.id);
  ensureNexusCatalogueSchema(db);
  const after = db.prepare("SELECT available FROM products WHERE id = ?").get(product.id);
  assert.equal(after.available, 0);
  db.close();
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
  assert.equal(product.nexus_release_confirmed, 0);
  assert.equal(JSON.parse(product.nexus_delivery_data_json)[0].id, "player_id");

  const releasedSource = products.find(item => item.metadata?.isReleased === true);
  const releasedRow = db.prepare("SELECT * FROM products WHERE nexus_product_id = ?").get(releasedSource.id);
  assert.equal(releasedRow.nexus_is_released, 1);
  assert.equal(releasedRow.nexus_release_confirmed, 0);
  db.close();
});

test("unchanged supplier requirements preserve manual price and existing approvals on refresh", () => {
  const db = createDb();
  importNexusSnapshot(db, products, "2026-12-18T00:00:00.000Z");
  const source = products.find(item => item.metadata?.isReleased === true);
  const product = db.prepare("SELECT * FROM products WHERE nexus_product_id = ?").get(source.id);
  approveForRefreshTest(db, source.id);

  const refreshed = products.map(item => item.id === source.id ? { ...item, priceUSD: item.priceUSD + 0.01 } : item);
  importNexusSnapshot(db, refreshed, "2026-12-19T00:00:00.000Z");
  const afterRefresh = db.prepare("SELECT * FROM products WHERE id = ?").get(product.id);

  assert.equal(afterRefresh.supplier_price_usd, source.priceUSD + 0.01);
  assert.equal(afterRefresh.retail_price_ngn, 999);
  assert.equal(afterRefresh.available, 1);
  assert.equal(afterRefresh.nexus_release_confirmed, 1);
  assert.equal(afterRefresh.nexus_region_confirmed, 1);
  assert.equal(afterRefresh.nexus_fulfilment_confirmed, 1);
  assert.equal(afterRefresh.nexus_confirmation_note, "Previously reviewed against supplier evidence");
  db.close();
});

test("region policy changes reset region approval, clear evidence and disable the product", () => {
  const db = createDb();
  importNexusSnapshot(db, products);
  const source = products.find(item => item.metadata?.isReleased === true);
  approveForRefreshTest(db, source.id);

  const refreshed = products.map(item => {
    if (item.id !== source.id) return item;
    const prior = item.regionRestriction && typeof item.regionRestriction === "object" && !Array.isArray(item.regionRestriction)
      ? item.regionRestriction
      : {};
    return { ...item, regionRestriction: { ...prior, __refreshTest: "changed" } };
  });
  importNexusSnapshot(db, refreshed);

  const afterRefresh = db.prepare("SELECT * FROM products WHERE nexus_product_id = ?").get(source.id);
  assert.equal(afterRefresh.available, 0);
  assert.equal(afterRefresh.nexus_region_confirmed, 0);
  assert.equal(afterRefresh.nexus_fulfilment_confirmed, 1);
  assert.equal(afterRefresh.nexus_release_confirmed, 1);
  assert.equal(afterRefresh.nexus_confirmation_note, null);
  db.close();
});

test("country policy changes also reset region approval and disable the product", () => {
  const db = createDb();
  importNexusSnapshot(db, products);
  const source = products.find(item => item.metadata?.isReleased === true);
  approveForRefreshTest(db, source.id);

  const refreshed = products.map(item => item.id === source.id
    ? { ...item, countryPolicy: { allowedCountries: ["NG"], __refreshTest: true } }
    : item);
  importNexusSnapshot(db, refreshed);

  const afterRefresh = db.prepare("SELECT * FROM products WHERE nexus_product_id = ?").get(source.id);
  assert.equal(afterRefresh.available, 0);
  assert.equal(afterRefresh.nexus_region_confirmed, 0);
  assert.equal(afterRefresh.nexus_fulfilment_confirmed, 1);
  assert.equal(afterRefresh.nexus_release_confirmed, 1);
  assert.equal(afterRefresh.nexus_confirmation_note, null);
  db.close();
});

test("delivery requirement changes reset fulfilment approval, clear evidence and disable the product", () => {
  const db = createDb();
  importNexusSnapshot(db, products);
  const source = products.find(item => item.metadata?.isReleased === true);
  approveForRefreshTest(db, source.id);

  const refreshed = products.map(item => {
    if (item.id !== source.id) return item;
    const fields = Array.isArray(item.deliveryData) ? item.deliveryData : [];
    return {
      ...item,
      deliveryData: [...fields, {
        id: "__refresh_test_field",
        label: "Refresh test field",
        type: "text",
        required: false
      }]
    };
  });
  importNexusSnapshot(db, refreshed);

  const afterRefresh = db.prepare("SELECT * FROM products WHERE nexus_product_id = ?").get(source.id);
  assert.equal(afterRefresh.available, 0);
  assert.equal(afterRefresh.nexus_region_confirmed, 1);
  assert.equal(afterRefresh.nexus_fulfilment_confirmed, 0);
  assert.equal(afterRefresh.nexus_release_confirmed, 1);
  assert.equal(afterRefresh.nexus_confirmation_note, null);
  db.close();
});

test("source release status changes reset release approval and disable the product", () => {
  const db = createDb();
  importNexusSnapshot(db, products);
  const source = products.find(item => item.metadata?.isReleased === true);
  approveForRefreshTest(db, source.id);

  const refreshed = products.map(item => item.id === source.id
    ? { ...item, metadata: { ...item.metadata, isReleased: false } }
    : item);
  importNexusSnapshot(db, refreshed);

  const afterRefresh = db.prepare("SELECT * FROM products WHERE nexus_product_id = ?").get(source.id);
  assert.equal(afterRefresh.nexus_is_released, 0);
  assert.equal(afterRefresh.nexus_release_confirmed, 0);
  assert.equal(afterRefresh.available, 0);
  assert.equal(afterRefresh.nexus_confirmation_note, null);
  db.close();
});

test("Nexus activation requires supplier availability, release, region and fulfilment approval with evidence", () => {
  const base = {
    retail_price_ngn: 500,
    nexus_supplier_availability_confirmed: 1,
    nexus_available: null,
    nexus_is_released: null,
    nexus_release_confirmed: 0,
    nexus_region_confirmed: 0,
    nexus_fulfilment_confirmed: 0,
    nexus_confirmation_note: ""
  };
  assert.equal(canActivateProduct(base), false);
  const approved = {
    ...base,
    nexus_release_confirmed: 1,
    nexus_region_confirmed: 1,
    nexus_fulfilment_confirmed: 1,
    nexus_confirmation_note: "Supplier release, region and delivery reviewed"
  };
  assert.equal(canActivateProduct(approved), true);
  assert.equal(canActivateProduct({ ...approved, nexus_available: 0 }), false);
  assert.equal(canActivateProduct({ ...approved, nexus_is_released: 0 }), false);
  assert.equal(canActivateProduct({ ...approved, nexus_supplier_availability_confirmed: 0 }), false);
  assert.equal(canActivateProduct({ ...approved, nexus_region_confirmed: 0 }), false);
  assert.equal(canActivateProduct({ ...approved, nexus_fulfilment_confirmed: 0 }), false);
  assert.equal(canActivateProduct({ ...approved, nexus_confirmation_note: "" }), false);
  assert.equal(canActivateProduct({ ...approved, retail_price_ngn: 0 }), false);
});

test("Admin cannot activate a Nexus product with missing release, region or fulfilment approvals", () => {
  const db = createDb();
  importNexusSnapshot(db, products);
  const source = products.find(item => item.metadata?.isReleased === true);
  const product = db.prepare("SELECT * FROM products WHERE nexus_product_id = ?").get(source.id);
  const result = updateNexusProduct(db, { id: product.id, actorUserId: 7, retailPriceNgn: 500, enabled: true });
  assert.equal(result.status, 409);
  assert.equal(db.prepare("SELECT available FROM products WHERE id = ?").get(product.id).available, 0);
  db.close();
});

test("Admin can save retail price and activate only after approvals are already recorded", () => {
  const db = createDb();
  importNexusSnapshot(db, products);
  const source = products.find(item => item.metadata?.isReleased === true);
  const product = db.prepare("SELECT * FROM products WHERE nexus_product_id = ?").get(source.id);
  approveForRefreshTest(db, source.id);
  const updated = updateNexusProduct(db, { id: product.id, actorUserId: 7, retailPriceNgn: 1550, enabled: true });
  assert.equal(updated.product.available, 1);
  assert.equal(updated.product.retail_price_ngn, 1550);
  assert.equal(updated.product.nexus_region_confirmed, 0);
  assert.equal(updated.product.nexus_fulfilment_confirmed, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM nexus_catalogue_audit WHERE product_row_id = ?").get(product.id).count, 1);
  db.close();
});

test("Nexus explicitly unreleased products remain blocked from activation", () => {
  const db = createDb();
  importNexusSnapshot(db, products);
  const source = products.find(item => item.metadata?.isReleased === false);
  const product = db.prepare("SELECT * FROM products WHERE nexus_product_id = ?").get(source.id);
  const result = updateNexusProduct(db, { id: product.id, actorUserId: 7, retailPriceNgn: 500, enabled: true });
  assert.equal(result.status, 409);
  db.close();
});
