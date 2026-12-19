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
      @metadata, @sourceJson, @available, @isReleased, 1,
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
      nexus_supplier_availability_confirmed = excluded.nexus_supplier_availability_confirmed,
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
        WHEN products.nexus_is_released IS excluded.nexus_is_released
          AND products.nexus_country_policy_json IS excluded.nexus_country_policy_json
          AND products.nexus_region_restriction_json IS excluded.nexus_region_restriction_json
          AND products.nexus_amount_type_json IS excluded.nexus_amount_type_json
          AND products.nexus_delivery_data_json IS excluded.nexus_delivery_data_json
          THEN products.nexus_confirmation_note
        ELSE NULL
      END,
      available = CASE
        WHEN excluded.nexus_available = 0
          OR excluded.nexus_is_released = 0
          OR products.nexus_available IS NOT excluded.nexus_available
          OR products.nexus_is_released IS NOT excluded.nexus_is_released
          OR products.nexus_country_policy_json IS NOT excluded.nexus_country_policy_json
          OR products.nexus_region_restriction_json IS NOT excluded.nexus_region_restriction_json
          OR products.nexus_amount_type_json IS NOT excluded.nexus_amount_type_json
          OR products.nexus_delivery_data_json IS NOT excluded.nexus_delivery_data_json
          OR products.nexus_release_confirmed <> 1
          OR products.nexus_region_confirmed <> 1
          OR products.nexus_fulfilment_confirmed <> 1
          OR length(trim(coalesce(products.nexus_confirmation_note, ''))) < 5
          OR excluded.category_id IN ('mobile_legends_code_products', 'mobile_legends_unassigned')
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
        availabilityNote: "Supplier developer confirmed catalogue availability; source API availability field is preserved separately."
      });
    }
  });
  write();
  return { ...summary, imported: products.length };
}

function parseDeliveryFields(product) {
  if (Array.isArray(product?.nexus_delivery_data_json)) return product.nexus_delivery_data_json;
  if (Array.isArray(product?.deliveryData)) return product.deliveryData;
  if (typeof product?.nexus_delivery_data_json === "string") {
    try {
      const parsed = JSON.parse(product.nexus_delivery_data_json);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function getActivationBlockReason(product) {
  if (!product || typeof product !== "object") return "Nexus product details are missing.";
  if (Number(product.retail_price_ngn) <= 0) return "Enter a retail price greater than zero before activating this product.";
  if (Number(product.nexus_supplier_availability_confirmed) !== 1) return "Supplier availability must be confirmed before activation.";
  if (product.nexus_available !== null && product.nexus_available !== undefined && Number(product.nexus_available) === 0) {
    return "Nexus currently marks this offer as unavailable.";
  }
  if (product.nexus_is_released !== null && product.nexus_is_released !== undefined && Number(product.nexus_is_released) === 0) {
    return "This Nexus offer is marked as unreleased by the supplier.";
  }
  if (Number(product.nexus_release_confirmed) !== 1) return "Confirm the supplier release status with evidence before activation.";
  if (Number(product.nexus_region_confirmed) !== 1) return "Confirm the exact account-region policy with evidence before activation.";
  if (Number(product.nexus_fulfilment_confirmed) !== 1) return "Confirm the product's fulfilment requirements with evidence before activation.";
  if (String(product.nexus_confirmation_note || "").trim().length < 5) {
    return "Add an evidence note of at least 5 characters before activation.";
  }
  if (["mobile_legends_code_products", "mobile_legends_unassigned"].includes(product.category_id)) {
    return "Code and region-unconfirmed products remain locked until their separate workflow or region is confirmed.";
  }
  const fields = parseDeliveryFields(product);
  const playerId = fields.find(field => field?.id === "player_id");
  const serverId = fields.find(field => field?.id === "server");
  if (!playerId?.required || !serverId?.required) {
    return "Only standard products with required Player ID and Server ID fields can be activated in this top-up flow.";
  }
  return null;
}

function canActivateProduct(product) {
  return getActivationBlockReason(product) === null;
}

function estimateSupplierCostNgn(priceUsd, usdNgnRate) {
  const price = Number(priceUsd);
  const rate = Number(usdNgnRate);
  if (!Number.isFinite(price) || price < 0 || !Number.isFinite(rate) || rate <= 0) return null;
  const estimate = price * rate;
  return Number.isFinite(estimate) ? Math.round(estimate) : null;
}

function updateNexusProduct(db, {
  id,
  actorUserId,
  retailPriceNgn,
  enabled,
  releaseConfirmed,
  regionConfirmed,
  fulfilmentConfirmed,
  confirmationNote
}) {
  const product = db.prepare("SELECT * FROM products WHERE id = ? AND nexus_product_id IS NOT NULL").get(id);
  if (!product) return { error: "Nexus product not found.", status: 404 };

  const next = { ...product };
  if (retailPriceNgn !== undefined) {
    const price = Number(retailPriceNgn);
    if (!Number.isSafeInteger(price) || price < 0) {
      return { error: "Retail price must be a whole NGN amount of zero or more.", status: 400 };
    }
    next.retail_price_ngn = price;
  }

  if (enabled !== undefined && typeof enabled !== "boolean") {
    return { error: "Product activation must be a true or false value.", status: 400 };
  }

  const approvalInputs = {
    releaseConfirmed: "nexus_release_confirmed",
    regionConfirmed: "nexus_region_confirmed",
    fulfilmentConfirmed: "nexus_fulfilment_confirmed"
  };
  const approvalChanges = {};
  const approvalValues = { releaseConfirmed, regionConfirmed, fulfilmentConfirmed };
  for (const [input, column] of Object.entries(approvalInputs)) {
    const value = approvalValues[input];
    if (value !== undefined) {
      if (typeof value !== "boolean") return { error: "Catalogue approval values must be true or false.", status: 400 };
      approvalChanges[column] = value ? 1 : 0;
      next[column] = value ? 1 : 0;
    }
  }

  if (confirmationNote !== undefined) {
    if (typeof confirmationNote !== "string" || confirmationNote.trim().length < 5 || confirmationNote.length > 1000) {
      return { error: "Enter an evidence note between 5 and 1000 characters.", status: 400 };
    }
    next.nexus_confirmation_note = confirmationNote.trim();
  } else if (Object.keys(approvalChanges).length) {
    return { error: "An evidence note is required whenever catalogue approvals change.", status: 400 };
  }

  if (next.nexus_is_released !== null && next.nexus_is_released !== undefined &&
      Number(next.nexus_is_released) === 0 && approvalChanges.nexus_release_confirmed === 1) {
    return { error: "An Admin confirmation cannot override the supplier's explicit unreleased status.", status: 409 };
  }

  const blockReason = getActivationBlockReason(next);
  if (enabled === true && blockReason) return { error: blockReason, status: 409 };

  let nextAvailable = enabled === true ? 1 : enabled === false ? 0 : Number(product.available) === 1 ? 1 : 0;
  if (nextAvailable === 1 && blockReason) nextAvailable = 0;

  const now = new Date().toISOString();
  const details = {
    retailPriceNgn: { from: product.retail_price_ngn, to: next.retail_price_ngn },
    enabled: { from: Boolean(product.available), to: Boolean(nextAvailable) },
    approvals: {
      releaseConfirmed: { from: Number(product.nexus_release_confirmed) === 1, to: Number(next.nexus_release_confirmed) === 1 },
      regionConfirmed: { from: Number(product.nexus_region_confirmed) === 1, to: Number(next.nexus_region_confirmed) === 1 },
      fulfilmentConfirmed: { from: Number(product.nexus_fulfilment_confirmed) === 1, to: Number(next.nexus_fulfilment_confirmed) === 1 }
    },
    confirmationNote: { from: product.nexus_confirmation_note || null, to: next.nexus_confirmation_note || null }
  };

  const approvalChanged = Object.keys(approvalChanges).some(column => Number(product[column]) !== approvalChanges[column]);
  const action = enabled === true && nextAvailable === 1
    ? "product_activated"
    : enabled === false || (Number(product.available) === 1 && nextAvailable === 0)
      ? "product_disabled"
      : approvalChanged
        ? "product_approval_updated"
        : "product_pricing_updated";

  const transaction = db.transaction(() => {
    db.prepare(`UPDATE products SET
      retail_price_ngn = ?, available = ?, nexus_release_confirmed = ?,
      nexus_region_confirmed = ?, nexus_fulfilment_confirmed = ?,
      nexus_confirmation_note = ?, updated_at = ?
      WHERE id = ?`)
      .run(
        next.retail_price_ngn,
        nextAvailable,
        next.nexus_release_confirmed,
        next.nexus_region_confirmed,
        next.nexus_fulfilment_confirmed,
        next.nexus_confirmation_note,
        now,
        id
      );
    db.prepare(`
      INSERT INTO nexus_catalogue_audit (product_row_id, actor_user_id, action, details_json, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(id, actorUserId || null, action, JSON.stringify(details), now);
  });
  transaction();

  return { product: db.prepare("SELECT * FROM products WHERE id = ?").get(id), details };
}

module.exports = {
  EXPECTED_PRODUCT_COUNT,
  ensureNexusCatalogueSchema,
  validateSnapshot,
  importNexusSnapshot,
  canActivateProduct,
  getActivationBlockReason,
  estimateSupplierCostNgn,
  updateNexusProduct
};
