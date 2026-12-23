"use strict";

const {
  SOURCE_CATEGORY_TO_DESTINATION,
  getSourceCategoryId,
  analyzeNexusCatalogue
} = require("./nexus-catalogue-mapping");

const EXPECTED_PRODUCT_COUNT = 340;

function ensureNexusCatalogueSchema(db) {
  const columns = new Set(db.prepare("PRAGMA table_info(products)").all().map(column => column.name));
  const additions = {
    nexus_product_id: "TEXT",
    nexus_source_category_id: "TEXT",
    nexus_amount_type_json: "TEXT",
    nexus_delivery_data_json: "TEXT",
    nexus_country_policy_json: "TEXT",
    nexus_region_restriction_json: "TEXT",
    nexus_metadata_json: "TEXT",
    nexus_source_json: "TEXT",
    nexus_available: "INTEGER",
    nexus_is_released: "INTEGER",
    nexus_supplier_availability_confirmed: "INTEGER NOT NULL DEFAULT 0",
    nexus_release_confirmed: "INTEGER NOT NULL DEFAULT 0",
    nexus_region_confirmed: "INTEGER NOT NULL DEFAULT 0",
    nexus_fulfilment_confirmed: "INTEGER NOT NULL DEFAULT 0",
    nexus_confirmation_note: "TEXT",
    nexus_source_updated_at: "TEXT"
  };

  for (const [column, definition] of Object.entries(additions)) {
    if (!columns.has(column)) db.exec(`ALTER TABLE products ADD COLUMN ${column} ${definition}`);
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS nexus_catalogue_audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_row_id INTEGER NOT NULL,
      actor_user_id INTEGER,
      action TEXT NOT NULL,
      details_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY(product_row_id) REFERENCES products(id)
    )
  `);
}

function json(value) {
  return value === undefined ? null : JSON.stringify(value);
}

function sourceBoolean(value) {
  return value === true ? 1 : value === false ? 0 : null;
}

function validateSnapshot(products) {
  const summary = analyzeNexusCatalogue(products);
  if (
    summary.total !== EXPECTED_PRODUCT_COUNT ||
    summary.uniqueIds !== EXPECTED_PRODUCT_COUNT ||
    summary.duplicateIds.length ||
    summary.positiveUsdPrices !== EXPECTED_PRODUCT_COUNT ||
    summary.sourceCategoryCount !== 33 ||
    summary.destinationCount !== 13 ||
    summary.unmappedProductIds.length ||
    summary.unmappedCategories.length
  ) {
    throw new Error("Nexus snapshot failed structural validation; no products were imported.");
  }
  return summary;
}

function importNexusSnapshot(db, products, now = new Date().toISOString()) {
  const summary = validateSnapshot(products);
  const insert = db.prepare(`
    INSERT INTO products (
      category_id, offer_id, title, supplier_price_usd, retail_price_usd,
      retail_price_ngn, available, created_at, updated_at, supplier_note,
      region_restriction, nexus_product_id, nexus_source_category_id,
      nexus_amount_type_json, nexus_delivery_data_json, nexus_country_policy_json,
      nexus_region_restriction_json, nexus_metadata_json, nexus_source_json,
      nexus_available, nexus_is_released, nexus_supplier_availability_confirmed,
      nexus_release_confirmed, nexus_region_confirmed, nexus_fulfilment_confirmed,
      nexus_confirmation_note, nexus_source_updated_at
    ) VALUES (
      @destinationId, @productId, @name, @priceUSD, 0,
      0, 0, @now, @now, 'Nexus snapshot imported; admin approval required',
      @regionRestriction, @productId, @sourceCategoryId,
      @amountType, @deliveryData, @countryPolicy, @regionRestrictionJson,
      @metadata, @sourceJson, @available, @isReleased, 0,
      @releaseConfirmed, 0, 0, @availabilityNote, @now
    )
    ON CONFLICT(category_id, offer_id) DO UPDATE SET
      title = excluded.title,
      supplier_price_usd = excluded.supplier_price_usd,
      supplier_note = excluded.supplier_note,
      region_restriction = excluded.region_restriction,
      nexus_product_id = excluded.nexus_product_id,
      nexus_source_category_id = excluded.nexus_source_category_id,
      nexus_amount_type_json = excluded.nexus_amount_type_json,
      nexus_delivery_data_json = excluded.nexus_delivery_data_json,
      nexus_country_policy_json = excluded.nexus_country_policy_json,
      nexus_region_restriction_json = excluded.nexus_region_restriction_json,
      nexus_metadata_json = excluded.nexus_metadata_json,
      nexus_source_json = excluded.nexus_source_json,
      nexus_available = excluded.nexus_available,
      nexus_is_released = excluded.nexus_is_released,
      nexus_supplier_availability_confirmed = CASE
        WHEN products.nexus_available IS excluded.nexus_available
          THEN products.nexus_supplier_availability_confirmed
        ELSE 0
      END,
      nexus_release_confirmed = CASE
        WHEN products.nexus_is_released IS excluded.nexus_is_released
          THEN products.nexus_release_confirmed
        ELSE 0
      END,
      nexus_region_confirmed = CASE
        WHEN products.nexus_country_policy_json IS excluded.nexus_country_policy_json
          AND products.nexus_region_restriction_json IS excluded.nexus_region_restriction_json
          THEN products.nexus_region_confirmed
        ELSE 0
      END,
      nexus_fulfilment_confirmed = CASE
        WHEN products.nexus_amount_type_json IS excluded.nexus_amount_type_json
          AND products.nexus_delivery_data_json IS excluded.nexus_delivery_data_json
          THEN products.nexus_fulfilment_confirmed
        ELSE 0
      END,
      nexus_confirmation_note = CASE
        WHEN products.nexus_available IS excluded.nexus_available
          AND products.nexus_is_released IS excluded.nexus_is_released
          AND products.nexus_country_policy_json IS excluded.nexus_country_policy_json
          AND products.nexus_region_restriction_json IS excluded.nexus_region_restriction_json
          AND products.nexus_amount_type_json IS excluded.nexus_amount_type_json
          AND products.nexus_delivery_data_json IS excluded.nexus_delivery_data_json
          THEN products.nexus_confirmation_note
        ELSE NULL
      END,
      available = CASE
        WHEN excluded.nexus_is_released = 0
          OR products.nexus_available IS NOT excluded.nexus_available
          OR products.nexus_is_released IS NOT excluded.nexus_is_released
          OR products.nexus_country_policy_json IS NOT excluded.nexus_country_policy_json
          OR products.nexus_region_restriction_json IS NOT excluded.nexus_region_restriction_json
          OR products.nexus_amount_type_json IS NOT excluded.nexus_amount_type_json
          OR products.nexus_delivery_data_json IS NOT excluded.nexus_delivery_data_json
          THEN 0
        ELSE products.available
      END,
      nexus_source_updated_at = excluded.nexus_source_updated_at,
      updated_at = excluded.updated_at
  `);

  const write = db.transaction(() => {
    for (const product of products) {
      const sourceCategoryId = getSourceCategoryId(product.id);
      const destinationId = SOURCE_CATEGORY_TO_DESTINATION[sourceCategoryId];
      const fields = Array.isArray(product.deliveryData) ? product.deliveryData : [];
      // Supplier release metadata is not an Admin approval. Every new offer
      // requires an explicit, evidence-backed release confirmation.
      const releaseConfirmed = 0;
      insert.run({
        destinationId,
        productId: product.id,
        name: String(product.name),
        priceUSD: Number(product.priceUSD),
        now,
        regionRestriction: product.regionRestriction == null ? null : json(product.regionRestriction),
        sourceCategoryId,
        amountType: json(product.amountType),
        deliveryData: json(fields),
        countryPolicy: json(product.countryPolicy),
        regionRestrictionJson: json(product.regionRestriction),
        metadata: json(product.metadata),
        sourceJson: json(product),
        available: sourceBoolean(product.available),
        isReleased: sourceBoolean(product.metadata?.isReleased),
        releaseConfirmed,
        availabilityNote: "Awaiting admin confirmation against current supplier availability evidence."
      });
    }
  });
  write();
  return { ...summary, imported: products.length };
}


function syncNexusMetadata(db, { metadataProducts = [], catalogProducts = [], statusProducts = [], now = new Date().toISOString() } = {}) {
  const metadataRows = Array.isArray(metadataProducts) ? metadataProducts : [];
  const catalogRows = Array.isArray(catalogProducts) ? catalogProducts : [];
  const statusRows = Array.isArray(statusProducts) ? statusProducts :
    Array.isArray(statusProducts?.products) ? statusProducts.products :
    Array.isArray(statusProducts?.items) ? statusProducts.items : [];
  const idOf = row => String(row?.productId || row?.id || "").trim();
  const metadataById = new Map(metadataRows.map(row => [idOf(row), row?.metadata && typeof row.metadata === "object" ? row.metadata : row]).filter(([id]) => id));
  const catalogById = new Map(catalogRows.map(row => [idOf(row), row]).filter(([id]) => id));
  const statusById = new Map(statusRows.map(row => [idOf(row), row?.status]).filter(([id]) => id));
  const rows = db.prepare("SELECT id, nexus_product_id, nexus_available, nexus_country_policy_json, nexus_metadata_json FROM products WHERE nexus_product_id IS NOT NULL").all();
  const update = db.prepare(`
    UPDATE products SET
      nexus_country_policy_json = ?,
      nexus_region_restriction_json = NULL,
      nexus_metadata_json = ?,
      nexus_source_json = ?,
      nexus_available = ?,
      nexus_is_released = ?,
      nexus_supplier_availability_confirmed = CASE WHEN nexus_available IS ? THEN nexus_supplier_availability_confirmed ELSE 0 END,
      nexus_region_confirmed = CASE WHEN nexus_country_policy_json IS ? AND nexus_metadata_json IS ? THEN nexus_region_confirmed ELSE 0 END,
      available = CASE
        WHEN ? IS NOT 1 OR nexus_available IS NOT ? OR nexus_country_policy_json IS NOT ? OR nexus_metadata_json IS NOT ?
          THEN 0 ELSE available END,
      nexus_source_updated_at = ?,
      updated_at = ?
    WHERE id = ?
  `);
  const write = db.transaction(() => {
    let updated = 0, missingMetadata = 0, unknownStatus = 0, unavailable = 0;
    for (const row of rows) {
      const id = String(row.nexus_product_id);
      const metadata = metadataById.get(id) || null;
      const catalogProduct = catalogById.get(id) || null;
      const status = String(catalogProduct?.status || statusById.get(id) || "").toLowerCase();
      const availability = status === "available" ? 1 : status ? 0 : null;
      const countryPolicy = metadata?.countryPolicy && typeof metadata.countryPolicy === "object" ? json(metadata.countryPolicy) : null;
      const regionHint = metadata?.region && typeof metadata.region === "object" ? metadata.region : null;
      const fullMetadata = metadata ? { ...metadata, region: regionHint } : null;
      const released = typeof metadata?.isReleased === "boolean" ? sourceBoolean(metadata.isReleased) : null;
      const source = catalogProduct ? { ...catalogProduct, metadata: fullMetadata } : { id, metadata: fullMetadata, status: status || null };
      const policyJson = countryPolicy;
      const metadataJson = json(fullMetadata);
      update.run(
        policyJson, metadataJson, json(source), availability, released,
        availability, policyJson, metadataJson,
        availability, availability, policyJson, metadataJson,
        now, now, row.id
      );
      updated += 1;
      if (!metadata || !countryPolicy) missingMetadata += 1;
      if (!status) unknownStatus += 1;
      else if (status !== "available") unavailable += 1;
    }
    return { updated, missingMetadata, unknownStatus, unavailable, metadataProducts: metadataRows.length, catalogProducts: catalogRows.length, statusProducts: statusRows.length };
  });
  return write();
}

function canActivateProduct(product) {
  const evidenceNote = String(product.nexus_confirmation_note || "").trim();
  return Number(product.retail_price_ngn) > 0 &&
    product.nexus_available === 1 &&
    Number(product.nexus_supplier_availability_confirmed) === 1 &&
    Number(product.nexus_release_confirmed) === 1 &&
    Number(product.nexus_region_confirmed) === 1 &&
    Number(product.nexus_fulfilment_confirmed) === 1 &&
    evidenceNote.length >= 10;
}

function updateNexusProduct(db, {
  id, actorUserId, retailPriceNgn, enabled,
  supplierAvailabilityConfirmed, releaseConfirmed, regionConfirmed, fulfilmentConfirmed,
  confirmationNote
}) {
  const product = db.prepare("SELECT * FROM products WHERE id = ? AND nexus_product_id IS NOT NULL").get(id);
  if (!product) return { error: "Nexus product not found.", status: 404 };
  const next = { ...product };
  if (retailPriceNgn !== undefined) {
    const price = Number(retailPriceNgn);
    if (!Number.isSafeInteger(price) || price < 0) return { error: "Retail price must be a whole NGN amount of zero or more.", status: 400 };
    next.retail_price_ngn = price;
  }
  const confirmationUpdates = [
    ["nexus_supplier_availability_confirmed", supplierAvailabilityConfirmed],
    ["nexus_release_confirmed", releaseConfirmed],
    ["nexus_region_confirmed", regionConfirmed],
    ["nexus_fulfilment_confirmed", fulfilmentConfirmed]
  ].filter(([, value]) => typeof value === "boolean");
  if (confirmationUpdates.length) {
    const note = String(confirmationNote || "").trim().slice(0, 1000);
    if (confirmationUpdates.some(([, value]) => value === true) && note.length < 10) {
      return { error: "Add an evidence note of at least 10 characters before confirming supplier availability, release, region or fulfilment.", status: 400 };
    }
    for (const [column, value] of confirmationUpdates) next[column] = value ? 1 : 0;
    next.nexus_confirmation_note = note || null;
  }

  const shouldEnable = enabled === true;
  if (shouldEnable && !canActivateProduct(next)) {
    const missing = [];
    if (Number(next.retail_price_ngn) <= 0) missing.push("a retail price");
    if (next.nexus_available === 0) missing.push("supplier availability (Nexus reports unavailable)");
    if (Number(next.nexus_supplier_availability_confirmed) !== 1) missing.push("supplier availability evidence");
    if (Number(next.nexus_region_confirmed) !== 1) missing.push("region compatibility evidence");
    if (Number(next.nexus_fulfilment_confirmed) !== 1) missing.push("fulfilment evidence");
    if (String(next.nexus_confirmation_note || "").trim().length < 10) missing.push("an evidence note");
    return { error: "Cannot activate this product until " + missing.join(" and ") + " is confirmed by Nexus.", status: 409 };
  }
  const now = new Date().toISOString();
  const canRemainEnabled = canActivateProduct(next);
  const nextEnabled = enabled === false ? 0 : shouldEnable ? 1 : (Number(product.available) === 1 && canRemainEnabled ? 1 : 0);
  const details = {
    retailPriceNgn: { from: product.retail_price_ngn, to: next.retail_price_ngn },
    enabled: { from: Boolean(product.available), to: Boolean(nextEnabled) },
    confirmations: Object.fromEntries(confirmationUpdates.map(([column]) => [column, { from: product[column], to: next[column] }])),
    confirmationNote: confirmationUpdates.length ? next.nexus_confirmation_note : undefined
  };
  const transaction = db.transaction(() => {
    db.prepare(`UPDATE products SET retail_price_ngn = ?, available = ?,
      nexus_supplier_availability_confirmed = ?, nexus_release_confirmed = ?,
      nexus_region_confirmed = ?, nexus_fulfilment_confirmed = ?,
      nexus_confirmation_note = ?, updated_at = ? WHERE id = ?`)
      .run(next.retail_price_ngn, nextEnabled, next.nexus_supplier_availability_confirmed,
        next.nexus_release_confirmed, next.nexus_region_confirmed, next.nexus_fulfilment_confirmed,
        next.nexus_confirmation_note, now, id);
    db.prepare(`INSERT INTO nexus_catalogue_audit (product_row_id, actor_user_id, action, details_json, created_at) VALUES (?, ?, ?, ?, ?)`)
      .run(id, actorUserId || null, enabled === true ? "product_activated" : enabled === false ? "product_disabled" : "product_pricing_updated", JSON.stringify(details), now);
  });
  transaction();
  return { product: db.prepare("SELECT * FROM products WHERE id = ?").get(id), details };
}

module.exports = {
  EXPECTED_PRODUCT_COUNT,
  ensureNexusCatalogueSchema,
  syncNexusMetadata,
  validateSnapshot,
  importNexusSnapshot,
  canActivateProduct,
  updateNexusProduct
};
