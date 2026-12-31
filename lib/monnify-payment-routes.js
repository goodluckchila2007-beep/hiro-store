"use strict";

const crypto = require("node:crypto");
const rateLimit = require("express-rate-limit");
const { MonnifyClient, isVerifiedMonnifyPayment, verifyMonnifyWebhook } = require("./monnify-client");
const { normalizeRegion, evaluateNexusRegionCompatibility } = require("./nexus-region-policy");
const { postWalletEntry } = require("./wallet-ledger");

const MAX_LINES = 20;
const MAX_QUANTITY = 20;

function resolveCheckoutCategoryIds(categoryId) {
  return categoryId === "mobile_legends_singapore_malaysia"
    ? ["mobile_legends_malaysia", "mobile_legends_sgmy", "mobile_legends_singapore"]
    : [categoryId];
}

function ensureMonnifyPaymentSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS monnify_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id TEXT NOT NULL,
      payment_reference TEXT NOT NULL UNIQUE,
      transaction_reference TEXT UNIQUE,
      amount_ngn INTEGER NOT NULL,
      currency TEXT NOT NULL DEFAULT 'NGN',
      status TEXT NOT NULL DEFAULT 'INITIALIZING',
      checkout_url TEXT,
      payment_method TEXT,
      paid_at TEXT,
      last_verified_at TEXT,
      last_webhook_hash TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY(order_id) REFERENCES orders(order_id)
    );
    CREATE INDEX IF NOT EXISTS idx_monnify_transactions_order ON monnify_transactions(order_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_monnify_transactions_status ON monnify_transactions(status, created_at DESC);
    CREATE TABLE IF NOT EXISTS monnify_webhook_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      payload_hash TEXT NOT NULL UNIQUE,
      event_type TEXT NOT NULL,
      payment_reference TEXT,
      received_at TEXT NOT NULL,
      processed_at TEXT
    );
    CREATE TABLE IF NOT EXISTS monnify_payment_risk_flags (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      payment_reference TEXT NOT NULL,
      flag_type TEXT NOT NULL,
      external_reference TEXT,
      details TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(payment_reference, flag_type, external_reference)
    );
  `);
  const paymentColumns = new Set(db.prepare("PRAGMA table_info(monnify_transactions)").all().map(column => column.name));
  if (!paymentColumns.has("amount_paid_ngn")) db.exec("ALTER TABLE monnify_transactions ADD COLUMN amount_paid_ngn REAL");
  if (!paymentColumns.has("fee_ngn")) db.exec("ALTER TABLE monnify_transactions ADD COLUMN fee_ngn REAL");
  if (!paymentColumns.has("settlement_amount_ngn")) db.exec("ALTER TABLE monnify_transactions ADD COLUMN settlement_amount_ngn REAL");
  const itemColumns = new Set(db.prepare("PRAGMA table_info(order_items)").all().map(column => column.name));
  if (!itemColumns.has("supplier_cost_ngn")) db.exec("ALTER TABLE order_items ADD COLUMN supplier_cost_ngn INTEGER NOT NULL DEFAULT 0");
  if (!itemColumns.has("supplier_fx_rate")) db.exec("ALTER TABLE order_items ADD COLUMN supplier_fx_rate REAL");
}

function safeJson(value, fallback) {
  try { return JSON.parse(value); } catch { return fallback; }
}

function createMonnifyPaymentRoutes(options) {
  const {
    app, db, requireLogin, requireAdmin,
    evaluateCheckoutRewards = ({ subtotalNgn }) => ({ coupon: null, couponDiscount: 0, coinRedemption: { coins: 0, discountNgn: 0 }, payableNgn: subtotalNgn }),
    commitCheckoutRewards = () => {},
    reverseCheckoutRewards = () => {},
    frontendOrigin = process.env.FRONTEND_ORIGIN || "http://localhost:3001",
    clientFactory = () => new MonnifyClient(),
    getUsdNgnRate = () => null,
    onPaymentConfirmed = async () => {},
    getMaxQuantity = () => MAX_QUANTITY,
    isMaintenanceMode = () => false,
    now = () => new Date().toISOString(),
    createReference = () => "HIRO-" + crypto.randomBytes(16).toString("hex").toUpperCase()
  } = options;

  ensureMonnifyPaymentSchema(db);
  const checkoutLimiter = rateLimit({ windowMs: 10 * 60 * 1000, max: 10, standardHeaders: true, legacyHeaders: false });

  function getClient() {
    try { return clientFactory(); }
    catch (error) {
      const wrapped = new Error("Monnify sandbox credentials are not configured on the server.");
      wrapped.code = "MONNIFY_CONFIG_MISSING";
      throw wrapped;
    }
  }

  function releaseReservations(orderId) {
    const timestamp = now();
    db.transaction(() => {
      db.prepare("UPDATE coupon_redemptions SET status = 'released', updated_at = ? WHERE order_id = ? AND status = 'reserved'").run(timestamp, orderId);
      db.prepare("UPDATE coin_reservations SET status = 'released', updated_at = ? WHERE order_id = ? AND status = 'reserved'").run(timestamp, orderId);
    })();
  }

  let reconciliationInProgress = false;

  async function reconcilePendingPayments({ limit = 50 } = {}) {
    if (reconciliationInProgress) return { skipped: true, checked: 0, paid: 0, failed: 0, unresolved: 0 };
    reconciliationInProgress = true;
    const summary = { skipped: false, checked: 0, paid: 0, failed: 0, unresolved: 0, errors: 0 };
    try {
      const safeLimit = Math.max(1, Math.min(50, Number.parseInt(limit, 10) || 50));
      const pending = db.prepare(`SELECT p.* FROM monnify_transactions p
        INNER JOIN orders o ON o.order_id = p.order_id
        WHERE p.status IN ('PENDING','INITIALIZING','UNKNOWN','AMOUNT_MISMATCH')
          AND o.status = 'Pending'
        ORDER BY COALESCE(p.last_verified_at, p.created_at) ASC
        LIMIT ?`).all(safeLimit);
      if (!pending.length) return summary;
      const client = getClient();
      for (const payment of pending) {
        summary.checked += 1;
        try {
          const verification = await client.verifyTransaction({ paymentReference: payment.payment_reference });
          const result = recordVerifiedPayment(payment, verification);
          if (result.paid) summary.paid += 1;
          else if (["FAILED", "EXPIRED", "REVERSED"].includes(result.status)) summary.failed += 1;
          else summary.unresolved += 1;
        } catch {
          summary.errors += 1;
        }
      }
      return summary;
    } finally {
      reconciliationInProgress = false;
    }
  }

  function recordVerifiedPayment(payment, verification) {
    const paid = isVerifiedMonnifyPayment(verification, payment.amount_ngn);
    const status = String(verification?.paymentStatus || "UNKNOWN").toUpperCase();
    const timestamp = now();
    const amountPaid = verification?.amountPaid == null ? NaN : Number(verification.amountPaid);
    const feeValue = verification?.fee ?? verification?.transactionFee;
    const providerFee = feeValue == null ? NaN : Number(feeValue);
    const settlementAmount = verification?.settlementAmount == null ? NaN : Number(verification.settlementAmount);
    db.prepare(`UPDATE monnify_transactions SET
      amount_paid_ngn = COALESCE(?, amount_paid_ngn),
      fee_ngn = COALESCE(?, fee_ngn),
      settlement_amount_ngn = COALESCE(?, settlement_amount_ngn),
      last_verified_at = ?, updated_at = ?
      WHERE payment_reference = ?`).run(
        Number.isFinite(amountPaid) ? amountPaid : null,
        Number.isFinite(providerFee) ? providerFee : null,
        Number.isFinite(settlementAmount) ? settlementAmount : null,
        timestamp, timestamp, payment.payment_reference
      );
    const externalTransactionReference = String(verification?.transactionReference || "").trim();
    if (externalTransactionReference) {
      const existingReference = db.prepare("SELECT payment_reference, order_id FROM monnify_transactions WHERE transaction_reference = ? AND payment_reference <> ? LIMIT 1").get(externalTransactionReference, payment.payment_reference);
      if (existingReference) {
        db.prepare("INSERT OR IGNORE INTO monnify_payment_risk_flags (payment_reference, flag_type, external_reference, details, created_at) VALUES (?, 'DUPLICATE_TRANSACTION_REFERENCE', ?, ?, ?)")
          .run(payment.payment_reference, externalTransactionReference, "External transaction reference is already linked to another HIRO STORE payment.", timestamp);
        db.prepare("UPDATE monnify_transactions SET status = 'DUPLICATE_REFERENCE', updated_at = ? WHERE payment_reference = ? AND status <> 'PAID'")
          .run(timestamp, payment.payment_reference);
        return { paid: false, status: "DUPLICATE_REFERENCE" };
      }
    }
    if (!paid) {
      const recordedStatus = status === "PAID" ? "AMOUNT_MISMATCH" : status;
      if (recordedStatus === "REVERSED") {
        db.prepare(`UPDATE monnify_transactions SET status = 'REVERSED',
          transaction_reference = COALESCE(?, transaction_reference), last_verified_at = ?, updated_at = ?
          WHERE payment_reference = ?`)
          .run(verification?.transactionReference || null, timestamp, timestamp, payment.payment_reference);
        db.prepare("UPDATE orders SET status = 'Refunded' WHERE order_id = ?").run(payment.order_id);
        reverseCheckoutRewards(payment.order_id, "Monnify payment reversed");
      } else {
        db.prepare(`UPDATE monnify_transactions SET status = ?, transaction_reference = COALESCE(?, transaction_reference),
          payment_method = COALESCE(?, payment_method), last_verified_at = ?, updated_at = ? WHERE payment_reference = ? AND status <> 'PAID'`)
          .run(recordedStatus, verification?.transactionReference || null, verification?.paymentMethod || null, timestamp, timestamp, payment.payment_reference);
        if (["FAILED", "EXPIRED"].includes(recordedStatus)) {
          db.prepare("UPDATE orders SET status = ? WHERE order_id = ? AND status = 'Pending'")
            .run(recordedStatus === "FAILED" ? "Failed" : "Cancelled", payment.order_id);
          releaseReservations(payment.order_id);
        }
      }
      return { paid: false, status: recordedStatus };
    }

    const changed = db.transaction(() => {
      const result = db.prepare(`UPDATE monnify_transactions SET status = 'PAID',
        transaction_reference = COALESCE(?, transaction_reference),
        payment_method = COALESCE(?, payment_method), paid_at = COALESCE(paid_at, ?),
        last_verified_at = ?, updated_at = ? WHERE payment_reference = ? AND status <> 'PAID'`)
        .run(verification?.transactionReference || null, verification?.paymentMethod || null, timestamp, timestamp, timestamp, payment.payment_reference);
      if (result.changes) {
        db.prepare("UPDATE orders SET status = 'Paid', paid_at = COALESCE(paid_at, ?), amount_charged = ? WHERE order_id = ?")
          .run(timestamp, Number(payment.amount_ngn) * 100, payment.order_id);
      }
      return result.changes;
    })();
    if (changed) {
      commitCheckoutRewards(payment.order_id);
      Promise.resolve().then(() => onPaymentConfirmed(payment.order_id)).catch(() => {});
    }
    return { paid: true, status: "PAID", newlyPaid: Boolean(changed) };
  }

  app.post("/api/checkout/monnify/initialize", checkoutLimiter, requireLogin, async (req, res) => {
    let orderId = "";
    try {
      if (isMaintenanceMode()) return res.status(503).json({ success: false, message: "Checkout is temporarily paused while HIRO STORE is under maintenance." });
      const configuredMaxQuantity = Number(getMaxQuantity());
      const maxQuantity = Number.isInteger(configuredMaxQuantity) ? Math.max(1, Math.min(100, configuredMaxQuantity)) : MAX_QUANTITY;
      const user = db.prepare("SELECT id, name, email, phone FROM users WHERE id = ?").get(req.session.userId);
      if (!user) return res.status(401).json({ success: false, message: "Sign in again before checkout." });
      const lines = req.body?.items;
      if (!Array.isArray(lines) || !lines.length || lines.length > MAX_LINES) {
        return res.status(400).json({ success: false, message: "Your cart must contain between 1 and 20 items." });
      }

      const items = [];
      let subtotalNgn = 0;
      for (const line of lines) {
        const categoryId = String(line?.categoryId || "").trim();
        const offerId = String(line?.offerId || "").trim();
        const qty = Number(line?.qty);
        if (!categoryId || !offerId || !Number.isSafeInteger(qty) || qty < 1 || qty > maxQuantity) {
          return res.status(400).json({ success: false, message: "A cart item has invalid product or quantity details." });
        }
        const lookupCategoryIds = resolveCheckoutCategoryIds(categoryId);
        const categoryPlaceholders = lookupCategoryIds.map(() => "?").join(", ");
        const product = db.prepare(`SELECT * FROM products WHERE category_id IN (${categoryPlaceholders}) AND offer_id = ? AND available = 1 LIMIT 1`).get(...lookupCategoryIds, offerId);
        if (!product || !Number.isSafeInteger(Number(product.retail_price_ngn)) || Number(product.retail_price_ngn) <= 0) {
          return res.status(409).json({ success: false, message: "One of the selected offers is no longer available at its listed price. Refresh your cart." });
        }
        let accountRegion = null;
        if (product.nexus_product_id) {
          if (product.nexus_available !== 1 ||
              Number(product.nexus_supplier_availability_confirmed) !== 1 ||
              Number(product.nexus_region_confirmed) !== 1 ||
              Number(product.nexus_fulfilment_confirmed) !== 1 ||
              String(product.nexus_confirmation_note || "").trim().length < 10) {
            return res.status(409).json({ success: false, message: "One of the selected Nexus offers has not completed all required Admin approvals." });
          }
          accountRegion = normalizeRegion(line?.accountRegion ?? line?.playerRegion ?? line?.account_region);
        }
        const amountType = safeJson(product.nexus_amount_type_json, null);
        if (amountType?.type === "one" && qty !== 1) {
          return res.status(400).json({ success: false, message: "This offer must be purchased one pack at a time." });
        }
        if (amountType?.type === "multiple") {
          const min = Number(amountType.min);
          const step = Number(amountType.step);
          if (!Number.isSafeInteger(min) || min < 1 || !Number.isSafeInteger(step) || step < 1 || qty < min || (qty - min) % step !== 0) {
            return res.status(400).json({ success: false, message: "The selected quantity does not match this supplier offer's amount rules." });
          }
        } else if (amountType?.type !== "one") {
          return res.status(409).json({ success: false, message: "This offer has an unsupported supplier amount type." });
        }
        const fieldSchema = safeJson(product.nexus_delivery_data_json, null);
        const submittedFields = line?.playerFields && typeof line.playerFields === "object" && !Array.isArray(line.playerFields) ? line.playerFields : {};
        if (!Array.isArray(fieldSchema) || !fieldSchema.length) {
          return res.status(409).json({ success: false, message: "This offer's delivery method is not enabled for online checkout yet." });
        }
        const playerFields = {};
        for (const field of fieldSchema) {
          if (!field?.id) continue;
          const value = String(submittedFields[field.id] || "").trim();
          if (field.required && !value) return res.status(400).json({ success: false, message: "Enter the required " + String(field.label || field.id) + " for each pack." });
          if (value.length > 100) return res.status(400).json({ success: false, message: "A game account field is too long." });
          if (field.id === "player_id" && value && !/^\d{1,30}$/.test(value)) return res.status(400).json({ success: false, message: "Enter a valid numeric User ID." });
          if (["server", "server_id"].includes(field.id) && value && !/^\d{1,12}$/.test(value)) return res.status(400).json({ success: false, message: "Enter a valid numeric Server ID." });
          if (value) playerFields[field.id] = value;
        }
        if (Object.keys(submittedFields).some(key => !fieldSchema.some(field => field?.id === key))) {
          return res.status(400).json({ success: false, message: "The cart contains an unexpected game account field. Refresh and try again." });
        }
        if (product.nexus_product_id) {
          const compatibility = evaluateNexusRegionCompatibility(product, accountRegion);
          if (!compatibility.allowed) {
            return res.status(409).json({ success: false, code: compatibility.status, message: compatibility.reason + " This order cannot be submitted." });
          }
        }
        const price = Number(product.retail_price_ngn);
        subtotalNgn += price * qty;
        if (!Number.isSafeInteger(subtotalNgn) || subtotalNgn > 100000000) {
          return res.status(400).json({ success: false, message: "The cart total is outside the supported checkout limit." });
        }
        items.push({ product, categoryId: product.category_id, offerId, title: product.title, price, qty, playerFields, accountRegion });
      }

      const rewards = evaluateCheckoutRewards({
        userId: user.id, subtotalNgn,
        items: items.map(item => ({ categoryId: item.categoryId, price: item.price, qty: item.qty })),
        couponCode: req.body?.couponCode,
        coinsRequested: req.body?.coinsToRedeem
      });
      const payableNgn = Number(rewards?.payableNgn);
      if (!Number.isSafeInteger(payableNgn) || payableNgn <= 0 || payableNgn > subtotalNgn) {
        return res.status(400).json({ success: false, message: "The final checkout amount is invalid. Review your coupon and rewards." });
      }

      const timestamp = now();
      orderId = "HS-" + crypto.randomBytes(8).toString("hex").toUpperCase();
      const paymentReference = createReference();
      const payment = db.transaction(() => {
        db.prepare(`INSERT INTO orders (
          order_id, reference, email, phone, amount, order_total, amount_charged, currency, status, paid_at, created_at,
          user_id, subtotal_ngn, discount_ngn, coupon_id, coupon_code, coins_redeemed, coins_discount_ngn
        ) VALUES (?, ?, ?, ?, ?, ?, 0, 'NGN', 'Pending', NULL, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(orderId, paymentReference, user.email, user.phone || null, payableNgn * 100, subtotalNgn, timestamp,
            user.id, subtotalNgn, Number(rewards.couponDiscount || 0), rewards.coupon?.id || null,
            rewards.coupon?.code || null, Number(rewards.coinRedemption?.coins || 0), Number(rewards.coinRedemption?.discountNgn || 0));

        const configuredRate = Number(getUsdNgnRate());
        const supplierFxRate = Number.isFinite(configuredRate) && configuredRate > 0 ? configuredRate : null;
        const insertItem = db.prepare(`INSERT INTO order_items (
          order_id, title, price, quantity, player_id, server_id, supplier_price_usd, supplier_cost_ngn,
          supplier_fx_rate, fulfillment_status, offer_id, category_id, player_name, player_region, player_fields_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending', ?, ?, NULL, ?, ?)`);
        for (const item of items) {
          const supplierPriceUsd = Number(item.product.supplier_price_usd || 0);
          const supplierCostNgn = supplierFxRate && supplierPriceUsd > 0 ? Math.round(supplierPriceUsd * supplierFxRate) : 0;
          insertItem.run(orderId, item.title, item.price, item.qty,
            item.playerFields.player_id || null, item.playerFields.server || item.playerFields.server_id || null,
            supplierPriceUsd, supplierCostNgn, supplierFxRate, item.offerId, item.categoryId, item.accountRegion, JSON.stringify(item.playerFields));
        }
        if (rewards.coupon?.id) {
          db.prepare("INSERT INTO coupon_redemptions (coupon_id, user_id, order_id, discount_ngn, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'reserved', ?, ?)")
            .run(rewards.coupon.id, user.id, orderId, Number(rewards.couponDiscount || 0), timestamp, timestamp);
        }
        if (Number(rewards.coinRedemption?.coins || 0) > 0) {
          db.prepare("INSERT INTO coin_reservations (user_id, order_id, coins, discount_ngn, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'reserved', ?, ?)")
            .run(user.id, orderId, Number(rewards.coinRedemption.coins), Number(rewards.coinRedemption.discountNgn), timestamp, timestamp);
        }
        db.prepare(`INSERT INTO monnify_transactions (order_id, payment_reference, amount_ngn, currency, status, created_at, updated_at)
          VALUES (?, ?, ?, 'NGN', 'INITIALIZING', ?, ?)`)
          .run(orderId, paymentReference, payableNgn, timestamp, timestamp);
        return { orderId, paymentReference, amountNgn: payableNgn };
      })();

      const client = getClient();
      const origin = new URL(frontendOrigin);
      // Monnify appends paymentReference to the redirect URL after checkout. Keep
      // the configured URL query-free so the provider cannot produce a duplicated
      // `?paymentReference=...?...` value that our verifier would reject.
      const redirectUrl = new URL("/payment/return", origin).toString();
      const initialized = await client.initializeTransaction({
        amount: payment.amountNgn,
        customerEmail: user.email,
        paymentReference: payment.paymentReference,
        paymentDescription: "HIRO STORE order " + payment.orderId,
        redirectUrl,
        metadata: { orderId: payment.orderId }
      });
      const checkout = new URL(initialized.checkoutUrl);
      if (checkout.protocol !== "https:" || !/(^|\.)monnify\.com$/i.test(checkout.hostname)) {
        throw new Error("Monnify returned an untrusted checkout URL.");
      }
      db.prepare(`UPDATE monnify_transactions SET status = 'PENDING', transaction_reference = ?,
        checkout_url = ?, updated_at = ? WHERE payment_reference = ?`)
        .run(initialized.transactionReference, checkout.toString(), now(), payment.paymentReference);
      return res.json({ success: true, orderId: payment.orderId, paymentReference: payment.paymentReference,
        amountNgn: payment.amountNgn, checkoutUrl: checkout.toString() });
    } catch (error) {
      if (orderId) {
        const timestamp = now();
        db.prepare("UPDATE monnify_transactions SET status = 'INITIALIZATION_FAILED', updated_at = ? WHERE order_id = ? AND status = 'INITIALIZING'")
          .run(timestamp, orderId);
        db.prepare("UPDATE orders SET status = 'Cancelled' WHERE order_id = ? AND status = 'Pending'").run(orderId);
        try { releaseReservations(orderId); } catch {}
      }
      if (error?.code === "MONNIFY_CONFIG_MISSING") {
        return res.status(503).json({ success: false, code: error.code, message: "Monnify sandbox is not configured on the server yet." });
      }
      if (error instanceof TypeError || /coupon|coin|reward/i.test(String(error.message || ""))) {
        return res.status(400).json({ success: false, message: String(error.message || "Checkout details are invalid.") });
      }
      return res.status(502).json({ success: false, message: "Could not initialize Monnify checkout. Your order has not been marked as paid." });
    }
  });

  app.get("/api/payments/monnify/verify", requireLogin, async (req, res) => {
    try {
      const paymentReference = String(req.query?.paymentReference || "").trim();
      if (!/^[A-Za-z0-9._:-]{8,100}$/.test(paymentReference)) return res.status(400).json({ success: false, message: "A valid payment reference is required." });
      const payment = db.prepare(`SELECT p.*, o.user_id FROM monnify_transactions p
        INNER JOIN orders o ON o.order_id = p.order_id WHERE p.payment_reference = ? LIMIT 1`).get(paymentReference);
      if (!payment || Number(payment.user_id) !== Number(req.session.userId)) {
        return res.status(404).json({ success: false, message: "Payment record not found." });
      }
      const verification = await getClient().verifyTransaction({ paymentReference });
      const result = recordVerifiedPayment(payment, verification);
      return res.json({ success: true, orderId: payment.order_id, paymentReference,
        paymentStatus: result.status, paid: result.paid });
    } catch (error) {
      const missing = error?.code === "MONNIFY_CONFIG_MISSING";
      return res.status(missing ? 503 : 502).json({ success: false,
        message: missing ? "Monnify sandbox is not configured on the server yet." : "Payment verification is temporarily unavailable. Do not retry payment until the status is checked." });
    }
  });

  // Customer-facing fulfilment timeline and receipt. All records are scoped to the signed-in owner.
  app.get("/api/orders/:orderId/fulfillment", requireLogin, (req, res) => {
    try {
      const orderId = String(req.params.orderId || "").trim();
      const order = db.prepare(`SELECT order_id AS orderId, status, amount_charged AS amountCharged,
        currency, paid_at AS paidAt, created_at AS createdAt FROM orders
        WHERE order_id = ? AND user_id = ? LIMIT 1`).get(orderId, Number(req.session.userId));
      if (!order) return res.status(404).json({ success: false, message: "Order not found." });
      const payment = db.prepare(`SELECT payment_reference AS paymentReference, transaction_reference AS transactionReference,
        amount_ngn AS amountNgn, status AS paymentStatus, paid_at AS paidAt
        FROM monnify_transactions WHERE order_id = ? ORDER BY created_at DESC LIMIT 1`).get(orderId) || null;
      const items = db.prepare(`SELECT oi.id, oi.title, oi.price, oi.quantity, oi.fulfillment_status AS fulfillmentStatus,
        oi.fulfillment_error AS fulfillmentError, so.supplier_status AS supplierStatus,
        so.submission_state AS submissionState, so.nexus_order_id AS nexusOrderId
        FROM order_items oi LEFT JOIN supplier_orders so ON so.order_item_id = oi.id
        WHERE oi.order_id = ? ORDER BY oi.id ASC`).all(orderId);
      const failedNgn = items.reduce((sum, item) => {
        const failed = String(item.supplierStatus || "").toLowerCase() === "failed" ||
          String(item.fulfillmentStatus || "").toLowerCase() === "failed";
        return sum + (failed ? Number(item.price || 0) * Number(item.quantity || 0) : 0);
      }, 0);
      const credited = db.prepare("SELECT id, amount_ngn AS amountNgn, created_at AS createdAt FROM customer_wallet_ledger WHERE user_id = ? AND idempotency_key = ? LIMIT 1")
        .get(Number(req.session.userId), "nexus-fulfillment-refund:" + orderId) || null;
      return res.json({ success: true, order, payment, items, refund: {
        eligible: failedNgn > 0 && !credited, amountNgn: credited ? Number(credited.amountNgn) : failedNgn,
        credited: Boolean(credited), creditedAt: credited?.createdAt || null
      }});
    } catch (error) {
      return res.status(500).json({ success: false, message: "Unable to load fulfilment status." });
    }
  });

  // Credit only supplier-confirmed failed line items. Unknown/time-out submissions are never refunded here.
  app.post("/api/orders/:orderId/fulfillment/refund", requireLogin, (req, res) => {
    try {
      const orderId = String(req.params.orderId || "").trim();
      const result = db.transaction(() => {
        const order = db.prepare("SELECT order_id, user_id FROM orders WHERE order_id = ? AND user_id = ?")
          .get(orderId, Number(req.session.userId));
        if (!order) return { status: 404, body: { success: false, message: "Order not found." } };
        const payment = db.prepare("SELECT status FROM monnify_transactions WHERE order_id = ? ORDER BY created_at DESC LIMIT 1").get(orderId);
        if (payment?.status !== "PAID") return { status: 409, body: { success: false, message: "Only a Monnify-confirmed paid order can be refunded to HIRO balance." } };
        const items = db.prepare(`SELECT oi.id, oi.price, oi.quantity, oi.fulfillment_status, so.supplier_status
          FROM order_items oi LEFT JOIN supplier_orders so ON so.order_item_id = oi.id WHERE oi.order_id = ?`).all(orderId);
        const failed = items.filter(item => String(item.supplier_status || "").toLowerCase() === "failed" ||
          String(item.fulfillment_status || "").toLowerCase() === "failed");
        if (!failed.length) return { status: 409, body: { success: false, message: "No supplier-confirmed failed items are eligible for a refund yet. An unknown API outcome must be reconciled first." } };
        const amountNgn = failed.reduce((sum, item) => sum + Number(item.price || 0) * Number(item.quantity || 0), 0);
        if (!Number.isSafeInteger(amountNgn) || amountNgn < 1) return { status: 409, body: { success: false, message: "The exact refundable amount could not be calculated safely." } };
        const credit = postWalletEntry(db, { userId: Number(order.user_id), eventType: "refund_credit", bucket: "available",
          amountNgn, idempotencyKey: "nexus-fulfillment-refund:" + orderId, reference: orderId,
          description: "HIRO balance refund for failed fulfilment " + orderId,
          metadata: { orderId, reason: "Nexus supplier-confirmed failed items", failedItemIds: failed.map(item => item.id) }, createdAt: now() });
        return { status: 200, body: { success: true, orderId, amountNgn, duplicate: credit.duplicate,
          message: credit.duplicate ? "This refund was already credited." : "The failed fulfilment amount has been credited to your HIRO balance." } };
      })();
      return res.status(result.status).json(result.body);
    } catch (error) {
      return res.status(500).json({ success: false, message: "HIRO balance refund could not be posted. No partial credit was made." });
    }
  });

  app.post("/api/webhooks/monnify/:pathSecret", async (req, res) => {
    const configuredSecret = String(process.env.MONNIFY_WEBHOOK_PATH_SECRET || "");
    if (!configuredSecret || req.params.pathSecret !== configuredSecret) return res.status(404).json({ success: false });
    if (!req.is("application/json") || !Buffer.isBuffer(req.rawBody)) {
      return res.status(415).json({ success: false, message: "A raw JSON webhook body is required." });
    }
    if (process.env.NODE_ENV === "production") {
      const sourceIp = String(req.ip || "").replace(/^::ffff:/, "");
      if (sourceIp !== "35.242.133.146") return res.status(403).json({ success: false, message: "Monnify webhook source is not allowlisted." });
    }
    const signature = req.get("monnify-signature") || "";
    const signatureInputConfirmed = process.env.MONNIFY_WEBHOOK_RAW_BODY_HMAC_CONFIRMED === "true";
    if (signature && !signatureInputConfirmed) {
      return res.status(503).json({ success: false, message: "Monnify webhook signature input has not yet been confirmed with the provider. Reconcile payment through server-side verification." });
    }
    if (signature && !verifyMonnifyWebhook(req.rawBody, signature, process.env.MONNIFY_SECRET_KEY || "")) {
      return res.status(401).json({ success: false, message: "Invalid Monnify webhook signature." });
    }
    if (!signature && (process.env.NODE_ENV === "production" || process.env.MONNIFY_ALLOW_UNSIGNED_SANDBOX_WEBHOOKS !== "true")) {
      return res.status(401).json({ success: false, message: "Unsigned Monnify webhooks are not accepted in this environment." });
    }
    const eventType = String(req.body?.eventType || "").slice(0, 100);
    const eventData = req.body?.eventData || {};
    const paymentReference = String(eventData.paymentReference || "").trim();
    if (!paymentReference) return res.status(400).json({ success: false, message: "Webhook payment reference is missing." });
    const payloadHash = crypto.createHash("sha256").update(req.rawBody).digest("hex");
    const timestamp = now();
    try {
      const previous = db.prepare("SELECT id, processed_at FROM monnify_webhook_events WHERE payload_hash = ?").get(payloadHash);
      if (previous?.processed_at) return res.json({ success: true, duplicate: true });
      db.prepare("INSERT OR IGNORE INTO monnify_webhook_events (payload_hash, event_type, payment_reference, received_at, processed_at) VALUES (?, ?, ?, ?, NULL)")
        .run(payloadHash, eventType || "UNKNOWN", paymentReference, timestamp);
      const payment = db.prepare("SELECT * FROM monnify_transactions WHERE payment_reference = ? LIMIT 1").get(paymentReference);
      if (!payment) return res.status(404).json({ success: false, message: "Payment reference recorded for later reconciliation; order payment reference not found yet." });
      const verification = await getClient().verifyTransaction({ paymentReference });
      const result = recordVerifiedPayment(payment, verification);
      db.prepare("UPDATE monnify_webhook_events SET processed_at = ? WHERE payload_hash = ?").run(now(), payloadHash);
      return res.json({ success: true, paid: result.paid, paymentStatus: result.status });
    } catch {
      return res.status(502).json({ success: false, message: "Monnify notification could not be reconciled. It is retained for an administrator to replay safely." });
    }
  });

  app.post("/api/admin/orders/:orderId/monnify/reconcile", requireAdmin, async (req, res) => {
    const orderId = String(req.params.orderId || "").trim();
    if (!/^HS-[A-F0-9]{16}$/i.test(orderId)) {
      return res.status(400).json({ success: false, message: "Invalid HIRO STORE order ID." });
    }
    try {
      const payment = db.prepare(`SELECT p.* FROM monnify_transactions p
        INNER JOIN orders o ON o.order_id = p.order_id
        WHERE p.order_id = ? AND o.status = 'Pending'
        ORDER BY p.created_at DESC LIMIT 1`).get(orderId);
      if (!payment) {
        const current = db.prepare(`SELECT o.status AS orderStatus, p.status AS paymentStatus
          FROM orders o LEFT JOIN monnify_transactions p ON p.order_id = o.order_id
          WHERE o.order_id = ? ORDER BY p.created_at DESC LIMIT 1`).get(orderId);
        return res.status(404).json({
          success: false,
          message: current ? "This order has no pending Monnify payment to reconcile." : "Order not found.",
          orderStatus: current?.orderStatus || null,
          paymentStatus: current?.paymentStatus || null
        });
      }
      const verification = await getClient().verifyTransaction({ paymentReference: payment.payment_reference });
      const result = recordVerifiedPayment(payment, verification);
      return res.json({
        success: true,
        orderId,
        paymentReference: payment.payment_reference,
        expectedAmountNgn: Number(payment.amount_ngn),
        paymentStatus: result.status,
        paid: result.paid,
        amountPaid: Number.isFinite(Number(verification?.amountPaid)) ? Number(verification.amountPaid) : null,
        currencyCode: verification?.currencyCode || null,
        transactionReference: verification?.transactionReference || null
      });
    } catch (error) {
      const missing = error?.code === "MONNIFY_CONFIG_MISSING";
      return res.status(missing ? 503 : 502).json({
        success: false,
        code: missing ? error.code : (error?.responseCode || null),
        providerStatus: error?.status || null,
        message: missing
          ? "Monnify sandbox credentials are not configured on the server."
          : String(error?.message || "Monnify verification request failed.").slice(0, 240)
      });
    }
  });

  app.post("/api/admin/payments/monnify/reconcile", requireAdmin, async (req, res) => {
    try {
      const summary = await reconcilePendingPayments({ limit: req.body?.limit });
      return res.json({ success: true, summary });
    } catch (error) {
      const missing = error?.code === "MONNIFY_CONFIG_MISSING";
      return res.status(missing ? 503 : 502).json({
        success: false,
        message: missing ? "Monnify credentials are not configured." : "Payment reconciliation could not run. Existing payment statuses were not manually changed."
      });
    }
  });

  app.post("/api/admin/payments/webhooks/:eventId/replay", requireAdmin, async (req, res) => {
    const eventId = Number.parseInt(req.params.eventId, 10);
    if (!Number.isSafeInteger(eventId) || eventId <= 0) return res.status(400).json({ success: false, message: "Invalid webhook event ID." });
    const event = db.prepare("SELECT * FROM monnify_webhook_events WHERE id = ?").get(eventId);
    if (!event) return res.status(404).json({ success: false, message: "Webhook event not found." });
    if (event.processed_at) return res.json({ success: true, duplicate: true, message: "This callback was already reconciled." });
    const payment = db.prepare("SELECT * FROM monnify_transactions WHERE payment_reference = ? LIMIT 1").get(event.payment_reference);
    if (!payment) return res.status(404).json({ success: false, message: "No internal payment matches this callback reference yet." });
    try {
      const verification = await getClient().verifyTransaction({ paymentReference: event.payment_reference });
      const result = recordVerifiedPayment(payment, verification);
      db.prepare("UPDATE monnify_webhook_events SET processed_at = ? WHERE id = ? AND processed_at IS NULL").run(now(), eventId);
      return res.json({ success: true, paid: result.paid, paymentStatus: result.status, orderId: payment.order_id });
    } catch {
      return res.status(502).json({ success: false, message: "Provider verification failed. The callback remains queued for a later replay." });
    }
  });
  app.post("/api/admin/payments/:paymentReference/reconcile", requireAdmin, async (req, res) => {
    const paymentReference = String(req.params.paymentReference || "").trim();
    if (!/^[A-Za-z0-9._:-]{8,100}$/.test(paymentReference)) return res.status(400).json({ success: false, message: "Invalid Monnify payment reference." });
    const payment = db.prepare("SELECT * FROM monnify_transactions WHERE payment_reference = ? LIMIT 1").get(paymentReference);
    if (!payment) return res.status(404).json({ success: false, message: "Payment reference not found." });
    try {
      const verification = await getClient().verifyTransaction({ paymentReference });
      const result = recordVerifiedPayment(payment, verification);
      return res.json({ success: true, orderId: payment.order_id, paymentReference, paymentStatus: result.status, paid: result.paid, expectedAmountNgn: Number(payment.amount_ngn), amountPaidNgn: Number.isFinite(Number(verification?.amountPaid)) ? Number(verification.amountPaid) : null, currencyCode: verification?.currencyCode || null, transactionReference: verification?.transactionReference || null });
    } catch (error) {
      const missing = error?.code === "MONNIFY_CONFIG_MISSING";
      return res.status(missing ? 503 : 502).json({ success: false, message: missing ? "Monnify credentials are not configured." : "Provider verification failed. No payment status was manually changed." });
    }
  });
  app.get("/api/admin/payments", requireAdmin, (req, res) => {
    try {
      const payments = db.prepare(`SELECT p.id, p.order_id AS orderId, p.payment_reference AS paymentReference,
        p.transaction_reference AS transactionReference, p.amount_ngn AS amountNgn,
        p.amount_paid_ngn AS amountPaidNgn, p.fee_ngn AS feeNgn, p.settlement_amount_ngn AS settlementAmountNgn,
        p.currency, p.status,
        p.payment_method AS paymentMethod, p.paid_at AS paidAt, p.last_verified_at AS lastVerifiedAt,
        p.created_at AS createdAt, u.name AS customerName, COALESCE(u.email, o.email) AS customerEmail
        FROM monnify_transactions p INNER JOIN orders o ON o.order_id = p.order_id
        LEFT JOIN users u ON u.id = o.user_id ORDER BY p.created_at DESC LIMIT 200`).all().map(payment => {
          const riskFlags = db.prepare("SELECT flag_type FROM monnify_payment_risk_flags WHERE payment_reference = ?").all(payment.paymentReference).map(flag => flag.flag_type);
          if (String(payment.status).toUpperCase() === "DUPLICATE_REFERENCE" && !riskFlags.includes("DUPLICATE_TRANSACTION_REFERENCE")) riskFlags.push("DUPLICATE_TRANSACTION_REFERENCE");
          if (payment.customerEmail) {
            const recent = db.prepare("SELECT COUNT(*) AS total FROM monnify_transactions p INNER JOIN orders o ON o.order_id = p.order_id WHERE lower(COALESCE(o.email, '')) = lower(?) AND datetime(p.created_at) >= datetime(?, '-10 minutes')").get(payment.customerEmail, payment.createdAt)?.total || 0;
            if (recent >= 4) riskFlags.push("PAYER_VELOCITY_SPIKE");
          }
          if (String(payment.status).toUpperCase() === "REVERSED") riskFlags.push("REVERSAL_OR_CHARGEBACK_NOTICE");
          if (String(payment.status).toUpperCase() === "AMOUNT_MISMATCH") riskFlags.push("UNDER_OR_OVERPAYMENT");
          return { ...payment, riskFlags };
        });
      const summary = db.prepare(`SELECT COUNT(*) AS total,
        SUM(CASE WHEN status = 'PAID' THEN 1 ELSE 0 END) AS paid,
        SUM(CASE WHEN status IN ('PENDING','INITIALIZING') THEN 1 ELSE 0 END) AS pending,
        SUM(CASE WHEN status NOT IN ('PAID','PENDING','INITIALIZING') THEN 1 ELSE 0 END) AS attention,
        COALESCE(SUM(CASE WHEN status = 'PAID' THEN amount_ngn ELSE 0 END),0) AS paidValue
        FROM monnify_transactions`).get();
      const webhook = {
        signatureMode: process.env.MONNIFY_WEBHOOK_RAW_BODY_HMAC_CONFIRMED === "true" && Boolean(process.env.MONNIFY_SECRET_KEY) ? "verified" : "unconfirmed",
        processed: db.prepare("SELECT COUNT(*) AS total FROM monnify_webhook_events WHERE processed_at IS NOT NULL").get().total,
        unprocessed: db.prepare("SELECT COUNT(*) AS total FROM monnify_webhook_events WHERE processed_at IS NULL").get().total,
        lastReceivedAt: db.prepare("SELECT received_at FROM monnify_webhook_events ORDER BY received_at DESC LIMIT 1").get()?.received_at || null,
        events: db.prepare("SELECT id, event_type AS eventType, payment_reference AS paymentReference, received_at AS receivedAt, processed_at AS processedAt FROM monnify_webhook_events ORDER BY received_at DESC LIMIT 30").all(),
        virtualAccountSupported: false
      };
      return res.json({ success: true, payments, summary, webhook });
    } catch {
      return res.status(500).json({ success: false, message: "Unable to load payment records." });
    }
  });

  // Reconcile browser-abandoned Monnify payments in the background. Every status
  // transition is based on Monnify's server-side transaction query, never webhook
  // payload claims or a browser redirect. Unref timers so tests and graceful exits
  // are not held open by this maintenance task.
  const reconciliationTimer = setInterval(() => {
    reconcilePendingPayments().catch(() => {});
  }, 5 * 60 * 1000);
  reconciliationTimer.unref?.();
  const initialReconciliationTimer = setTimeout(() => {
    reconcilePendingPayments().catch(() => {});
  }, 30 * 1000);
  initialReconciliationTimer.unref?.();
}

module.exports = { ensureMonnifyPaymentSchema, createMonnifyPaymentRoutes, resolveCheckoutCategoryIds };
