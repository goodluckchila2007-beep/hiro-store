"use strict";

const crypto = require("node:crypto");
const rateLimit = require("express-rate-limit");
const { MonnifyClient, isVerifiedMonnifyPayment, verifyMonnifyWebhook } = require("./monnify-client");
const { requiresRegionalVerification, verifyPlayerVerificationToken } = require("./player-verification");

const MAX_LINES = 20;
const MAX_QUANTITY = 20;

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
  `);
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
    onPaymentVerified = async () => {},
    onSideEffectError = (error, orderId, sideEffect) => console.error("Monnify post-payment side effect failed:", sideEffect, orderId, error?.message || error),
    isStorefrontInMaintenance = () => false,
    frontendOrigin = process.env.FRONTEND_ORIGIN || "http://localhost:3001",
    clientFactory = () => new MonnifyClient(),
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

  function recordVerifiedPayment(payment, verification) {
    const paid = isVerifiedMonnifyPayment(verification, payment.amount_ngn);
    const status = String(verification?.paymentStatus || "UNKNOWN").toUpperCase();
    const timestamp = now();
    if (payment.status === "PAID" && status !== "REVERSED") {
      db.prepare(`UPDATE orders SET
        status = CASE WHEN status IN ('Cancelled', 'Failed', 'Pending') THEN 'Paid' ELSE status END,
        paid_at = COALESCE(paid_at, ?),
        amount_charged = CASE WHEN COALESCE(amount_charged, 0) > 0 THEN amount_charged ELSE ? END
        WHERE order_id = ? AND status <> 'Refunded'`)
        .run(payment.updated_at || timestamp, Math.round(Number(payment.amount_ngn || 0) * 100), payment.order_id);
      return { paid: true, status: "PAID", newlyPaid: false };
    }
    if (!paid) {
      const retryableStatuses = new Set(["INITIALIZING", "PENDING", "INITIALIZATION_FAILED"]);
      const providerStatuses = new Set(["REVERSED", "FAILED", "EXPIRED", "CANCELLED", "PENDING"]);
      const recordedStatus = status === "PAID" ? "AMOUNT_MISMATCH"
        : providerStatuses.has(status) ? status
        : retryableStatuses.has(payment.status) ? payment.status : status;
      let rewardsReversalFailed = false;
      if (recordedStatus === "REVERSED") {
        db.prepare(`UPDATE monnify_transactions SET status = 'REVERSED',
          transaction_reference = COALESCE(?, transaction_reference), last_verified_at = ?, updated_at = ?
          WHERE payment_reference = ?`)
          .run(verification?.transactionReference || null, timestamp, timestamp, payment.payment_reference);
        db.prepare("UPDATE orders SET status = 'Refunded' WHERE order_id = ?").run(payment.order_id);
        try { reverseCheckoutRewards(payment.order_id, "Monnify payment reversed"); }
        catch (error) {
          rewardsReversalFailed = true;
          onSideEffectError(error, payment.order_id, "checkout_rewards_reversal");
        }
      } else {
        db.prepare(`UPDATE monnify_transactions SET status = ?, transaction_reference = COALESCE(?, transaction_reference),
          payment_method = COALESCE(?, payment_method), last_verified_at = ?, updated_at = ? WHERE payment_reference = ? AND status <> 'PAID'`)
          .run(recordedStatus, verification?.transactionReference || null, verification?.paymentMethod || null, timestamp, timestamp, payment.payment_reference);
        if (["FAILED", "EXPIRED", "CANCELLED"].includes(recordedStatus)) {
          db.prepare("UPDATE orders SET status = ? WHERE order_id = ? AND status = 'Pending'")
            .run(recordedStatus === "FAILED" ? "Failed" : "Cancelled", payment.order_id);
          releaseReservations(payment.order_id);
        }
      }
      return { paid: false, status: recordedStatus, rewardsReversalFailed };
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
    let rewardsCommitFailed = false;
    if (changed) {
      try { commitCheckoutRewards(payment.order_id); }
      catch (error) {
        rewardsCommitFailed = true;
        onSideEffectError(error, payment.order_id, "checkout_rewards");
      }
    }
    return { paid: true, status: "PAID", newlyPaid: Boolean(changed), rewardsCommitFailed };
  }

  async function safelyRunFulfilment(orderId) {
    try { return await onPaymentVerified(orderId); }
    catch (error) {
      onSideEffectError(error, orderId, "supplier_fulfilment");
      return { submitted: 0, error: true };
    }
  }

  app.post("/api/checkout/monnify/initialize", checkoutLimiter, requireLogin, async (req, res) => {
    if (isStorefrontInMaintenance()) return res.status(503).json({ success: false, message: "HIRO STORE is temporarily in maintenance. Please try again later." });
    let orderId = "";
    try {
      const user = db.prepare("SELECT id, name, email, phone FROM users WHERE id = ?").get(req.session.userId);
      if (!user) return res.status(401).json({ success: false, message: "Sign in again before checkout." });
      const lines = req.body?.items;
      if (!Array.isArray(lines) || !lines.length || lines.length > MAX_LINES) {
        return res.status(400).json({ success: false, message: "Your cart must contain between 1 and 20 items." });
      }

      const items = [];
      let subtotalNgn = 0;
      const maxQuantitySetting = Number(db.prepare("SELECT value FROM store_settings WHERE key = 'max_quantity'").get()?.value || MAX_QUANTITY);
      const configuredMaxQuantity = Number.isInteger(maxQuantitySetting) && maxQuantitySetting >= 1 && maxQuantitySetting <= 100 ? maxQuantitySetting : MAX_QUANTITY;
      const fxSetting = db.prepare("SELECT value FROM store_settings WHERE key = 'nexus_usd_ngn_rate'").get();
      const supplierFxRate = Number(fxSetting?.value || 0);
      for (const line of lines) {
        const categoryId = String(line?.categoryId || "").trim();
        const offerId = String(line?.offerId || "").trim();
        const qty = Number(line?.qty);
        if (!categoryId || !offerId || !Number.isSafeInteger(qty) || qty < 1 || qty > configuredMaxQuantity) {
          return res.status(400).json({ success: false, message: "A cart item has invalid product or quantity details." });
        }
        const product = db.prepare("SELECT * FROM products WHERE category_id = ? AND offer_id = ? AND available = 1 LIMIT 1").get(categoryId, offerId);
        if (!product || !Number.isSafeInteger(Number(product.retail_price_ngn)) || Number(product.retail_price_ngn) <= 0) {
          return res.status(409).json({ success: false, message: "One of the selected offers is no longer available at its listed price. Refresh your cart." });
        }
        const supplierPriceUsd = Number(product.supplier_price_usd || 0);
        if (product.nexus_product_id || supplierPriceUsd > 0) {
          if (!Number.isFinite(supplierFxRate) || supplierFxRate <= 0) return res.status(409).json({ success: false, message: "The supplier USD/NGN exchange rate is not configured. Contact support before checkout." });
          if (Number(product.nexus_available) !== 1 || Number(product.nexus_is_released) !== 1 ||
              Number(product.nexus_supplier_availability_confirmed) !== 1 ||
              Number(product.nexus_release_confirmed) !== 1 ||
              Number(product.nexus_region_confirmed) !== 1 ||
              Number(product.nexus_fulfilment_confirmed) !== 1) {
            return res.status(409).json({ success: false, message: "One of the selected Nexus offers has not completed all required Admin approvals." });
          }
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
        const submittedFields = line?.playerFields && typeof line.playerFields === "object" && !Array.isArray(line.playerFields) ? { ...line.playerFields } : {};
        if (Array.isArray(fieldSchema)) {
          const schemaIds = new Set(fieldSchema.map(field => field?.id).filter(Boolean));
          if (schemaIds.has("server") && !submittedFields.server && submittedFields.server_id) submittedFields.server = submittedFields.server_id;
          if (schemaIds.has("server") && !schemaIds.has("server_id")) delete submittedFields.server_id;
          if (schemaIds.has("server_id") && !submittedFields.server_id && submittedFields.server) submittedFields.server_id = submittedFields.server;
          if (schemaIds.has("server_id") && !schemaIds.has("server")) delete submittedFields.server;
        }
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
        if (requiresRegionalVerification(categoryId)) {
          if (!product.nexus_product_id) return res.status(409).json({ success: false, message: "This regional product is not linked to an approved Nexus player-verification record and cannot be purchased." });
          const token = verifyPlayerVerificationToken(line?.playerVerificationToken, {
            productId: product.nexus_product_id, categoryId, deliveryData: playerFields,
            secret: process.env.SESSION_SECRET || "hiro-store-dev-secret"
          });
          if (!token.valid) return res.status(409).json({ success: false, message: token.reason === "expired" ? "Your player verification expired. Verify the User ID and Server ID again." : "Verify the player ID and confirm its region before purchasing this regional product." });
        }
        if (Object.keys(submittedFields).some(key => !fieldSchema.some(field => field?.id === key))) {
          return res.status(400).json({ success: false, message: "The cart contains an unexpected game account field. Refresh and try again." });
        }
        const price = Number(product.retail_price_ngn);
        subtotalNgn += price * qty;
        if (!Number.isSafeInteger(subtotalNgn) || subtotalNgn > 100000000) {
          return res.status(400).json({ success: false, message: "The cart total is outside the supported checkout limit." });
        }
        const supplierCostNgn = supplierPriceUsd > 0 ? Math.round(supplierPriceUsd * supplierFxRate) : Number(product.supplier_cost_ngn || 0);
        items.push({ product, categoryId, offerId, title: product.title, price, qty, playerFields, supplierCostNgn });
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

        const insertItem = db.prepare(`INSERT INTO order_items (
          order_id, title, price, quantity, player_id, server_id, supplier_price_usd, supplier_cost_ngn, fulfillment_status,
          offer_id, category_id, player_name, player_region, player_fields_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Pending', ?, ?, NULL, NULL, ?)`);
        for (const item of items) {
          insertItem.run(orderId, item.title, item.price, item.qty,
            item.playerFields.player_id || null, item.playerFields.server || item.playerFields.server_id || null,
            Number(item.product.supplier_price_usd || 0), item.supplierCostNgn, item.offerId, item.categoryId, JSON.stringify(item.playerFields));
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
        const missingConfiguration = error?.code === "MONNIFY_CONFIG_MISSING";
        const definiteRejection = missingConfiguration || error instanceof TypeError || (Number(error?.status) >= 400 && Number(error?.status) < 500);
        db.prepare("UPDATE monnify_transactions SET status = ?, updated_at = ? WHERE order_id = ? AND status = 'INITIALIZING'")
          .run(!definiteRejection ? "INITIALIZATION_FAILED" : missingConfiguration ? "INITIALIZATION_FAILED" : "FAILED", timestamp, orderId);
        if (definiteRejection) {
          db.prepare("UPDATE orders SET status = ? WHERE order_id = ? AND status = 'Pending'")
            .run(missingConfiguration ? "Cancelled" : "Failed", orderId);
          try { releaseReservations(orderId); } catch {}
        }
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
      const fulfilment = result.paid ? await safelyRunFulfilment(payment.order_id) : null;
      return res.json({ success: true, orderId: payment.order_id, paymentReference,
        paymentStatus: result.status, paid: result.paid,
        fulfilmentPending: Boolean(fulfilment?.error), rewardsAttention: Boolean(result.rewardsCommitFailed) });
    } catch (error) {
      const missing = error?.code === "MONNIFY_CONFIG_MISSING";
      return res.status(missing ? 503 : 502).json({ success: false,
        message: missing ? "Monnify sandbox is not configured on the server yet." : "Payment verification is temporarily unavailable. Do not retry payment until the status is checked." });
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
      const previous = db.prepare("SELECT processed_at FROM monnify_webhook_events WHERE payload_hash = ?").get(payloadHash);
      if (previous?.processed_at) return res.json({ success: true, duplicate: true });
      const payment = db.prepare("SELECT * FROM monnify_transactions WHERE payment_reference = ? LIMIT 1").get(paymentReference);
      if (!payment) return res.status(404).json({ success: false, message: "Payment reference not found." });
      const verification = await getClient().verifyTransaction({ paymentReference });
      const result = recordVerifiedPayment(payment, verification);
      const fulfilment = result.paid ? await safelyRunFulfilment(payment.order_id) : null;
      db.prepare("INSERT OR IGNORE INTO monnify_webhook_events (payload_hash, event_type, payment_reference, received_at, processed_at) VALUES (?, ?, ?, ?, ?)")
        .run(payloadHash, eventType || "UNKNOWN", paymentReference, timestamp, now());
      return res.json({ success: true, paid: result.paid, paymentStatus: result.status,
        fulfilmentPending: Boolean(fulfilment?.error), rewardsAttention: Boolean(result.rewardsCommitFailed) });
    } catch {
      return res.status(502).json({ success: false, message: "Monnify notification could not be reconciled. It may be retried." });
    }
  });

  app.post("/api/admin/payments/:paymentReference/reconcile", requireAdmin, async (req, res) => {
    const paymentReference = String(req.params.paymentReference || "").trim();
    if (!/^[A-Za-z0-9._:-]{8,100}$/.test(paymentReference)) return res.status(400).json({ success: false, message: "Invalid payment reference." });
    const payment = db.prepare("SELECT * FROM monnify_transactions WHERE payment_reference = ? LIMIT 1").get(paymentReference);
    if (!payment) return res.status(404).json({ success: false, message: "Payment record not found." });
    try {
      const verification = await getClient().verifyTransaction({ paymentReference });
      const result = recordVerifiedPayment(payment, verification);
      const fulfilment = result.paid ? await safelyRunFulfilment(payment.order_id) : null;
      return res.json({ success: true, orderId: payment.order_id, paymentReference, paymentStatus: result.status, paid: result.paid,
        fulfilmentPending: Boolean(fulfilment?.error), rewardsAttention: Boolean(result.rewardsCommitFailed) });
    } catch {
      return res.status(502).json({ success: false, message: "Monnify could not confirm this payment right now. The order has not been marked paid." });
    }
  });

  let reconciliationInProgress = false;
  async function reconcilePendingPayments(limit = 20) {
    if (reconciliationInProgress) return { checked: 0, paid: 0, errors: 0, skipped: true };
    reconciliationInProgress = true;
    try {
      const safeLimit = Math.max(1, Math.min(50, Number.isInteger(limit) ? limit : 20));
      const pending = db.prepare("SELECT * FROM monnify_transactions WHERE status IN ('INITIALIZING','PENDING','INITIALIZATION_FAILED') ORDER BY COALESCE(last_verified_at, created_at) ASC, created_at ASC LIMIT ?").all(safeLimit);
      const summary = { checked: 0, paid: 0, errors: 0 };
      for (const payment of pending) {
        summary.checked += 1;
        try {
          const verification = await getClient().verifyTransaction({ paymentReference: payment.payment_reference });
          const result = recordVerifiedPayment(payment, verification);
          if (result.paid) {
            summary.paid += 1;
            const fulfilment = await safelyRunFulfilment(payment.order_id);
            if (fulfilment?.error) summary.fulfilmentErrors = (summary.fulfilmentErrors || 0) + 1;
            if (result.rewardsCommitFailed) summary.rewardsErrors = (summary.rewardsErrors || 0) + 1;
          }
        } catch {
          summary.errors += 1;
          const timestamp = now();
          db.prepare("UPDATE monnify_transactions SET last_verified_at = ?, updated_at = ? WHERE id = ? AND status IN ('INITIALIZING','PENDING','INITIALIZATION_FAILED')")
            .run(timestamp, timestamp, payment.id);
        }
      }
      return summary;
    } finally {
      reconciliationInProgress = false;
    }
  }

  app.get("/api/admin/payments", requireAdmin, (req, res) => {
    try {
      const payments = db.prepare(`SELECT p.id, p.order_id AS orderId, p.payment_reference AS paymentReference,
        p.transaction_reference AS transactionReference, p.amount_ngn AS amountNgn, p.currency, p.status,
        p.payment_method AS paymentMethod, p.paid_at AS paidAt, p.last_verified_at AS lastVerifiedAt,
        p.created_at AS createdAt, u.name AS customerName, u.email AS customerEmail
        FROM monnify_transactions p
        INNER JOIN orders o ON o.order_id = p.order_id
        LEFT JOIN users u ON u.id = o.user_id
        ORDER BY p.created_at DESC LIMIT 200`).all();
      const summary = db.prepare(`SELECT COUNT(*) AS total,
        SUM(CASE WHEN status = 'PAID' THEN 1 ELSE 0 END) AS paid,
        SUM(CASE WHEN status IN ('PENDING','INITIALIZING') THEN 1 ELSE 0 END) AS pending,
        SUM(CASE WHEN status NOT IN ('PAID','PENDING','INITIALIZING') THEN 1 ELSE 0 END) AS attention,
        COALESCE(SUM(CASE WHEN status = 'PAID' THEN amount_ngn ELSE 0 END),0) AS paidValue
        FROM monnify_transactions`).get();
      return res.json({ success: true, payments, summary });
    } catch {
      return res.status(500).json({ success: false, message: "Unable to load payment records." });
    }
  });

  return { reconcilePendingPayments };
}

module.exports = { ensureMonnifyPaymentSchema, createMonnifyPaymentRoutes };
