const path = require("path");
const { installStaffManagement } = require("./lib/staff-management");
const { installStaffFinance } = require("./lib/staff-finance");
const { installStaffPortalCore } = require("./lib/staff-portal-core");
const { installStaffWorkspaces } = require("./lib/staff-workspaces");
const { installCodeManagement } = require("./lib/code-management");
const { createRewardsLedger } = require("./lib/rewards-ledger");
const { createMonnifyPaymentRoutes } = require("./lib/monnify-payment-routes");
const { createNexusAutoFulfillment } = require("./lib/nexus-auto-fulfillment");
const { ensureCapitalSchema, createCapitalEntry, reverseCapitalEntry, getCapitalSummary } = require("./lib/capital-management");
const { expireAwaitingTransferTransactions } = require("./lib/game-account-expiry");
const { encryptField, decryptField, resolveKey, migrateSellerBankDetails } = require("./lib/field-encryption");
const { expireOldPendingOrders: runSafePendingOrderExpiry } = require("./lib/pending-order-expiry");
const { NexusClient, verifyNexusWebhook } = require("./lib/nexus-client");
const { createNexusProductionPlayerCheckClient } = require("./lib/nexus-production-player-check");
const { ensureSupportSchema } = require("./lib/support-store");
const { createAuthToken, hashAuthToken, consumeAuthToken } = require("./lib/auth-token-utils");
const { normalizeEvidenceReference, evaluateListingApproval } = require("./lib/game-account-review");
const { mountGameAccountVaultRoutes } = require("./lib/game-account-vault");
const { ensureGameAccountSchema, listPublicGameAccountListings, createGameAccountEnquiry } = require("./lib/game-account-store");
const { getCategory, normalizePlayerFields } = require("./lib/game-categories");
const { ensureNexusOrderSchema, recordNexusWebhook, applyNexusOrderSnapshot } = require("./lib/nexus-order-store");
const { recordSupplierOrder, recordSupplierExchange } = require("./lib/nexus-order-store");
const { ensureAdminManualOrderSchema, createManualOrderIntent, updateManualOrderSubmission, listManualOrders } = require("./lib/admin-manual-order-store");
const { ensureNexusCatalogueSchema, importNexusSnapshot, updateNexusProduct, syncNexusMetadata } = require("./lib/nexus-admin-catalogue");
const { NexusProductionReadOnlyClient } = require("./lib/nexus-production-readonly");
const { ensureCustomerIdentitySchema, recordIdentityConsent, getIdentityStatus, CONSENT_VERSION, CONSENT_SCOPE } = require("./lib/customer-identity");
const { ensureWalletSchema, getWalletSummary, listWalletTransactions } = require("./lib/wallet-ledger");
const { ensureCustomerSecuritySchema, recordLoginSession, touchLoginSession, listLoginSessions, getSessionForRevocation, markLoginSessionRevoked, sessionFingerprint, createTwoFactorChallenge, verifyTwoFactorChallenge } = require("./lib/customer-security");
const nexusProductionMapping = require("./mlbb-products-mapping.json");

require("dotenv").config({
    path: path.join(__dirname, ".env")
});
const express = require("express");
const cors = require("cors");
const Database = require("better-sqlite3");
const bcrypt = require("bcrypt");
const session = require("express-session");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const SqliteStore = require("better-sqlite3-session-store")(session);
const crypto = require("crypto");
const nodemailer = require("nodemailer");
let smtpStatus = "checking";
process.on("uncaughtException", (error) => {
    console.error("UNCAUGHT EXCEPTION � process will exit:", error);
    process.exit(1);
});
process.on("unhandledRejection", (reason) => {
    console.error("UNHANDLED REJECTION:", reason);
});
const app = express();
const PORT = Number(process.env.PORT || 3000);

const FRONTEND_ORIGIN = process.env.FRONTEND_ORIGIN || "https://hirostore.site";

const isProduction = process.env.NODE_ENV === "production";
const logger = {
    info: (...args) => {
        console.log(...args);
    },

    warn: (...args) => {
        console.warn(...args);
    },

    error: (...args) => {
        console.error(...args);
    },

    debug: (...args) => {
        if (!isProduction) {
            console.log(...args);
        }
    }
};
if (isProduction) console.log = () => { };


// Behind a reverse proxy (Render/Nginx/Cloudflare) req.secure and the client
// IP only resolve correctly with trust proxy on — required for both secure
// cookies and accurate rate limiting.
app.set("trust proxy", 1);

app.use(helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'", "https://widget.trustpilot.com", "https://invitejs.trustpilot.com"],
            frameSrc: ["'self'", "https://widget.trustpilot.com"],
            connectSrc: ["'self'", "https://widget.trustpilot.com", "https://invitejs.trustpilot.com"],
            imgSrc: ["'self'", "data:", "https:"],
            styleSrc: ["'self'", "https:", "'unsafe-inline'"],
            fontSrc: ["'self'", "https:", "data:"],
            objectSrc: ["'none'"],
            baseUri: ["'self'"],
            formAction: ["'self'"],
            frameAncestors: ["'self'"],
            upgradeInsecureRequests: []
        }
    }
}));

app.use(cors({
    origin: FRONTEND_ORIGIN,
    credentials: true
}));

app.get("/", (req, res, next) => {
    if (getSetting("maintenance_mode", "0") === "1") {
        return res.sendFile(path.join(__dirname, "public", "maintenance.html"));
    }
    next();
});

// Keep the public homepage URL canonical and clean.
app.get("/index.html", (req, res) => {
    return res.redirect(301, "/");
});

app.use(express.static(path.join(__dirname, "public"), {
    setHeaders: (res, filePath) => {
        if (/\.(?:html|js|css)$/i.test(filePath)) {
            res.setHeader(
                "Cache-Control",
                "no-store, no-cache, must-revalidate, proxy-revalidate"
            );
        }
    }
}));

app.use(express.json({
    limit: "100kb",
    // Preserve original webhook bytes before JSON parsing. Nexus uses its documented
    // signature contract; Monnify raw-body HMAC verification remains disabled until
    // Monnify confirms the exact signing input (see AGENTS.md and .env.example).
    verify: (req, res, buffer) => {
        if (req.originalUrl.startsWith("/api/webhooks/nexus/") || req.originalUrl.startsWith("/api/webhooks/monnify/")) {
            req.rawBody = Buffer.from(buffer);
        }
    }
}));

// express-session's default MemoryStore leaks memory and drops every session
// on restart. Persist sessions in SQLite so logins survive deploys.
// Anchor the session store to the project directory, not process.cwd().
// This keeps local sessions in the same SQLite file even when the server is
// launched from a different working directory.
const sessionDb = new Database(path.join(__dirname, "hiro-sessions.db"));

app.use(session({
    store: new SqliteStore({
        client: sessionDb,
        expired: {
            clear: true,
            intervalMs: 15 * 60 * 1000
        }
    }),

    secret:
        process.env.SESSION_SECRET ||
        (isProduction
            ? (() => { throw new Error("SESSION_SECRET is required in production"); })()
            : "hiro-store-dev-secret"),

    resave: false,
    saveUninitialized: false,
    rolling: true,

    cookie: {
        httpOnly: true,
        secure: isProduction,
        sameSite: isProduction ? "strict" : "lax",
        maxAge:
            7 * 24 * 60 * 60 * 1000
    }
}));

// Refresh last-seen metadata for known customer sessions. The session identifier
// is stored only as an encrypted value and a keyed fingerprint in our own table.
app.use((req, res, next) => {
    if (req.session?.userId && req.sessionID) {
        try { touchLoginSession(db, req.sessionID, new Date().toISOString(), process.env.SESSION_SECRET); }
        catch (error) { logger.warn("Customer session activity update failed:", error.message); }
    }
    next();
});

/* =========================================================
   CSRF PROTECTION
========================================================= */

const CSRF_EXEMPT = [
    "/api/webhooks/nexus/",
    // Monnify webhook requests are authenticated inside the webhook route by
    // its unguessable path secret, provider IP allowlist, and configured signature policy.
    "/api/webhooks/monnify/",
    "/csrf-token",
    "/verify-email",
    "/resend-verification"
];

app.use((req, res, next) => {

    if (!req.session.csrfToken) {
        req.session.csrfToken =
            crypto.randomBytes(32).toString("hex");
    }

    if (
        ["GET", "HEAD", "OPTIONS"]
            .includes(req.method)
    ) {
        return next();
    }

    if (
        CSRF_EXEMPT.some(
            path => req.path.startsWith(path)
        )
    ) {
        return next();
    }

    const sent =
        req.headers["x-csrf-token"];

    if (
        !sent ||
        typeof sent !== "string" ||
        sent.length !==
        req.session.csrfToken.length ||
        !crypto.timingSafeEqual(
            Buffer.from(sent),
            Buffer.from(
                req.session.csrfToken
            )
        )
    ) {
        return res.status(403).json({
            success: false,
            message:
                "Invalid or missing CSRF token. Refresh the page and try again."
        });
    }

    next();
});

app.get("/csrf-token", (req, res) => {

    if (!req.session.csrfToken) {
        req.session.csrfToken =
            crypto.randomBytes(32).toString("hex");
    }

    return res.json({
        csrfToken: req.session.csrfToken
    });
});


/* =========================================================
   RATE LIMITING
   Credential and money endpoints are brute-force targets.
========================================================= */

const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    message: {
        success: false,
        message: "Too many attempts. Please try again in a few minutes."
    }
});

const passwordResetLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 5,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        success: false,
        message: "Too many password reset requests. Please try again later."
    }
});

const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        success: false,
        message: "Too many requests. Please slow down."
    }
});

const playerCheckLimiter = rateLimit({
    windowMs: 5 * 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: "Too many player checks. Wait a few minutes and try again." }
});

const supportMessageLimiter = rateLimit({
    windowMs: 10 * 60 * 1000,
    max: 12,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        success: false,
        message: "You have sent several support messages. Please wait a few minutes before trying again."
    }
});

// The general API limiter was previously declared but never mounted.
app.use("/api", apiLimiter);

const mailTransporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 465),
    secure:
        String(process.env.SMTP_SECURE).toLowerCase() === "true",

    auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS
    }
});
mailTransporter.verify()
    .then(() => {

        smtpStatus = "ready";

        logger.info(
            "✅ SMTP email service ready."
        );

    })
    .catch(error => {

        smtpStatus = "error";

        logger.error(
            "SMTP verification failed:",
            error.message
        );
    });

async function sendAdminNotification({
    subject,
    text,
    type
}) {
    try {
        if (
            getSetting(
                "notifications_enabled",
                "1"
            ) !== "1"
        ) {
            return;
        }

        const typeSettingMap = {
            failed_fulfillment:
                "notify_failed_fulfillment",

            new_complaint:
                "notify_new_complaint",

            payment_error:
                "notify_payment_error",

            paid_order:
                "notify_paid_order",
            low_nexus_balance:
                "notify_low_nexus_balance"
        };

        const settingKey =
            typeSettingMap[type];

        if (
            settingKey &&
            getSetting(
                settingKey,
                "1"
            ) !== "1"
        ) {
            return;
        }

        const notificationEmail =
            String(
                getSetting(
                    "notification_email",
                    process.env.SMTP_USER || ""
                )
            ).trim();

        if (!notificationEmail) {
            logger.warn(
                "Admin notification skipped: no notification email configured."
            );

            return;
        }

        await sendTrackedEmail({
            from:
                `"Hiro Store Alerts" <${process.env.SMTP_USER}>`,

            to:
                notificationEmail,

            subject,
            notificationType: type || "admin_alert",
            text
        });
        return true;

    } catch (error) {

        /*
         * IMPORTANT:
         * Notification failure must NEVER
         * break payment or fulfillment.
         */
        logger.error(
            "Admin notification failed:",
            error.message
        );
        return false;
    }
}

/* =========================================================
   SQLITE
========================================================= */

const db = new Database("hiro-store.db");

db.exec(`
    CREATE TABLE IF NOT EXISTS notification_delivery_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        channel TEXT NOT NULL DEFAULT 'email',
        provider TEXT NOT NULL DEFAULT 'spacemail_smtp',
        event_type TEXT NOT NULL DEFAULT 'transactional',
        recipient_masked TEXT NOT NULL,
        subject TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('accepted','failed')),
        provider_message_id TEXT,
        failure_reason TEXT,
        created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_notification_delivery_logs_created
        ON notification_delivery_logs(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_notification_delivery_logs_status
        ON notification_delivery_logs(status, created_at DESC);
`);

db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

// Additive Nexus tables; existing customer and payment records remain untouched.
ensureNexusOrderSchema(db);
ensureAdminManualOrderSchema(db);
db.exec(`
    CREATE TABLE IF NOT EXISTS admin_order_recovery_locks (
        order_item_id INTEGER PRIMARY KEY,
        external_id TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS admin_order_recovery_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_id TEXT NOT NULL,
        order_item_id INTEGER NOT NULL,
        external_id TEXT NOT NULL,
        actor_user_id INTEGER NOT NULL,
        action TEXT NOT NULL,
        reason TEXT NOT NULL,
        created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_admin_order_recovery_events_order ON admin_order_recovery_events(order_id, order_item_id, created_at);
    CREATE TABLE IF NOT EXISTS admin_order_audit_notes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_id TEXT NOT NULL,
        actor_user_id INTEGER NOT NULL,
        note TEXT NOT NULL,
        created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_admin_order_audit_notes_order ON admin_order_audit_notes(order_id, created_at);
`);

/* =========================================================
   CREATE ORDERS TABLE
========================================================= */


db.exec(`
    CREATE TABLE IF NOT EXISTS orders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_id TEXT UNIQUE NOT NULL,
        reference TEXT UNIQUE NOT NULL,
        email TEXT,
        phone TEXT,
        amount INTEGER NOT NULL DEFAULT 0,
        order_total INTEGER NOT NULL DEFAULT 0,
        amount_charged INTEGER NOT NULL DEFAULT 0,
        currency TEXT DEFAULT 'NGN',
        status TEXT NOT NULL DEFAULT 'Pending',
        paid_at TEXT,
        created_at TEXT NOT NULL
    )
`);

try {
    db.exec(`ALTER TABLE orders ADD COLUMN order_total INTEGER NOT NULL DEFAULT 0`);
} catch (error) {
    if (!error.message.includes("duplicate column name")) throw error;
}

try {
    db.exec(`ALTER TABLE orders ADD COLUMN amount_charged INTEGER NOT NULL DEFAULT 0`);
} catch (error) {
    if (!error.message.includes("duplicate column name")) throw error;
}

try {
    db.exec(`ALTER TABLE orders ADD COLUMN user_id INTEGER`);
} catch (error) {
    if (!error.message.includes("duplicate column name")) throw error;
}



/* =========================================================
   ORDER ITEMS TABLE
========================================================= */
db.exec(`
    CREATE TABLE IF NOT EXISTS order_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_id TEXT NOT NULL,
        title TEXT NOT NULL,
        price INTEGER NOT NULL DEFAULT 0,
        quantity INTEGER NOT NULL DEFAULT 1,

        player_id TEXT,
        server_id TEXT,
        player_name TEXT,
        player_region TEXT,

        supplier_price_usd REAL NOT NULL DEFAULT 0,
        supplier_cost_ngn INTEGER NOT NULL DEFAULT 0,

        fulfillment_status TEXT NOT NULL DEFAULT 'Pending',

        FOREIGN KEY(order_id)
            REFERENCES orders(order_id)
            ON DELETE CASCADE
    );

`);



const orderItemColumns = db
    .prepare(`PRAGMA table_info(order_items)`)
    .all()
    .map(column => column.name);

const addOrderItemColumn = (column, definition) => {
    if (!orderItemColumns.includes(column)) {
        db.exec(`
            ALTER TABLE order_items
            ADD COLUMN ${column} ${definition}
        `);

        console.log(`Added order_items.${column}`);
    }
};
addOrderItemColumn(
    "fzr_order_id",
    "TEXT"
);

addOrderItemColumn(
    "offer_id",
    "TEXT"
);

addOrderItemColumn(
    "category_id",
    "TEXT NOT NULL DEFAULT 'mobile_legends_global'"
);

addOrderItemColumn("player_id", "TEXT");
addOrderItemColumn("server_id", "TEXT");
addOrderItemColumn("player_name", "TEXT");
addOrderItemColumn("player_region", "TEXT");
addOrderItemColumn("supplier_price_usd", "REAL NOT NULL DEFAULT 0");
addOrderItemColumn("supplier_cost_ngn", "INTEGER NOT NULL DEFAULT 0");
addOrderItemColumn(
    "fulfillment_status",
    "TEXT NOT NULL DEFAULT 'Pending'"
);
addOrderItemColumn("fulfillment_error", "TEXT");
addOrderItemColumn("player_fields_json", "TEXT");
addOrderItemColumn("fzr_status", "TEXT");
addOrderItemColumn("fzr_status_history_json", "TEXT");
addOrderItemColumn("fzr_fail_reason", "TEXT");

console.log("Order items table ready.");


if (!orderItemColumns.includes("supplier_price_usd")) {
    db.exec(`ALTER TABLE order_items ADD COLUMN supplier_price_usd REAL NOT NULL DEFAULT 0`);
    console.log("Added order_items.supplier_price_usd");
}


console.log("SQLite database ready.");



/* =========================================================
   USERS — CUSTOMER ACCOUNTS
========================================================= */

db.exec(`
    CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        email TEXT UNIQUE NOT NULL,
        phone TEXT,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'customer',
        created_at TEXT NOT NULL
    )
`);

console.log("Users table ready.");

// Privacy-preserving identity registry and immutable KYC consent receipts.
ensureCustomerIdentitySchema(db);
ensureWalletSchema(db);
ensureCustomerSecuritySchema(db);


try {
    db.exec(`ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0`);
    console.log("Added users.email_verified");
} catch (err) {
    // SQLite error messages differ by platform; be permissive when the column already exists.
    if (!String(err.message).toLowerCase().includes("duplicate column name") &&
        !String(err.message).toLowerCase().includes("already exists")) {
        throw err;
    }
}

try {
    db.exec(`ALTER TABLE users ADD COLUMN avatar TEXT`);
    console.log("Added users.avatar");
} catch (err) {
    if (!String(err.message).toLowerCase().includes("duplicate column name") &&
        !String(err.message).toLowerCase().includes("already exists")) {
        throw err;
    }
}

// Environment-managed administrator account. Only a bcrypt hash is persisted.
const configuredAdminUsername = String(process.env.ADMIN_USERNAME || "").trim();
const configuredAdminPassword = String(process.env.ADMIN_PASSWORD || "");
const configuredAdminName = String(process.env.ADMIN_NAME || "HIRO STORE Admin").trim().slice(0, 120);
let configuredAdminEmail = "";
if (configuredAdminUsername && configuredAdminPassword) {
    if (!/^[a-zA-Z0-9._-]{3,64}$/.test(configuredAdminUsername) || configuredAdminPassword.length < 14) {
        throw new Error("ADMIN_USERNAME must be 3-64 safe characters and ADMIN_PASSWORD must be at least 14 characters.");
    }
    configuredAdminEmail = `${configuredAdminUsername.toLowerCase()}@admin.hirostore.internal`;
    const envAdmin = db.prepare("SELECT id, role FROM users WHERE email = ?").get(configuredAdminEmail);
    if (envAdmin && envAdmin.role !== "admin") throw new Error("Configured admin username conflicts with a non-admin account.");
    const passwordHash = bcrypt.hashSync(configuredAdminPassword, 12);
    if (envAdmin) {
        db.prepare("UPDATE users SET name = ?, password_hash = ?, email_verified = 1 WHERE id = ?")
            .run(configuredAdminName || "HIRO STORE Admin", passwordHash, envAdmin.id);
    } else {
        db.prepare("INSERT INTO users (name, email, password_hash, role, created_at, email_verified) VALUES (?, ?, ?, 'admin', ?, 1)")
            .run(configuredAdminName || "HIRO STORE Admin", configuredAdminEmail, passwordHash, new Date().toISOString());
    }
    console.log("Environment-managed HIRO STORE admin account is ready.");
} else {
    console.warn("ADMIN_USERNAME / ADMIN_PASSWORD are not configured; dedicated admin login is disabled.");
}

/* =========================================================
   PASSWORD RESET TOKENS
========================================================= */

db.exec(`
    CREATE TABLE IF NOT EXISTS password_reset_tokens (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        expires_at TEXT NOT NULL,
        used INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,

        FOREIGN KEY (user_id)
            REFERENCES users(id)
            ON DELETE CASCADE
    )
`);

console.log("Password reset tokens table ready.");


db.exec(`
    CREATE TABLE IF NOT EXISTS email_verification_tokens (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        expires_at TEXT NOT NULL,
        used INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,

        FOREIGN KEY (user_id)
            REFERENCES users(id)
            ON DELETE CASCADE
    )
`);

console.log("Email verification tokens table ready.");

db.exec(`
    CREATE TABLE IF NOT EXISTS admin_login_challenges (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        challenge_hash TEXT NOT NULL UNIQUE,
        code_hash TEXT NOT NULL,
        admin_user_id INTEGER NOT NULL,
        expires_at TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        used INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        FOREIGN KEY(admin_user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_admin_login_challenges_expiry
        ON admin_login_challenges(expires_at, used);
`);
db.prepare("DELETE FROM admin_login_challenges WHERE expires_at <= ? OR used = 1")
    .run(new Date().toISOString());

/* =========================================================
   CUSTOMER COMPLAINTS
========================================================= */

db.exec(`
    CREATE TABLE IF NOT EXISTS complaints (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        order_id TEXT NOT NULL,
        message TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'Open',
        admin_response TEXT,
        refund_status TEXT NOT NULL DEFAULT 'Not Requested',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (order_id) REFERENCES orders(order_id) ON DELETE CASCADE
    )
`);

console.log("Complaints table ready.");

db.exec(`
    CREATE TABLE IF NOT EXISTS complaint_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        complaint_id INTEGER NOT NULL,
        sender_role TEXT NOT NULL,
        sender_name TEXT NOT NULL,
        message TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (complaint_id) REFERENCES complaints(id) ON DELETE CASCADE
    )
`);

console.log("Complaint messages table ready.");

// Additive support schema: older databases may not have these tables yet.
// Existing complaint, order and customer records are left untouched.
ensureSupportSchema(db);
console.log("Customer support conversations and messages ready.");

/* Additive seller marketplace schema and review evidence migration. */
ensureGameAccountSchema(db);

/* =========================================================
   SETTING TABLE
========================================================= */


db.exec(`
    CREATE TABLE IF NOT EXISTS store_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
    )
`);

function getSetting(key, fallback) {
    const row = db.prepare(`SELECT value FROM store_settings WHERE key = ?`).get(key);
    return row ? row.value : fallback;
}

function setSetting(key, value) {
    db.prepare(`
        INSERT INTO store_settings (key, value) VALUES (?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run(key, String(value));
}

function maskNotificationRecipient(value) {
    const address = String(value || "").trim();
    const at = address.indexOf("@");
    if (at > 1) return address.slice(0, 2) + "***@" + address.slice(at + 1);
    return address ? address.slice(0, 2) + "***" : "unknown";
}

async function sendTrackedEmail(message) {
    const recipient = Array.isArray(message.to) ? message.to.map(item => typeof item === "string" ? item : item.address).filter(Boolean).join(",") : typeof message.to === "string" ? message.to : message.to?.address || "";
    const subject = String(message.subject || "HIRO STORE notification").slice(0, 250);
    const eventType = String(message.notificationType || "transactional").slice(0, 80);
    const createdAt = new Date().toISOString();
    try {
        const result = await mailTransporter.sendMail(message);
        db.prepare(`
            INSERT INTO notification_delivery_logs
            (channel, provider, event_type, recipient_masked, subject, status, provider_message_id, created_at)
            VALUES ('email', 'spacemail_smtp', ?, ?, ?, 'accepted', ?, ?)
        `).run(eventType, maskNotificationRecipient(recipient), subject, String(result?.messageId || "").slice(0, 250) || null, createdAt);
        return result;
    } catch (error) {
        db.prepare(`
            INSERT INTO notification_delivery_logs
            (channel, provider, event_type, recipient_masked, subject, status, failure_reason, created_at)
            VALUES ('email', 'spacemail_smtp', ?, ?, ?, 'failed', ?, ?)
        `).run(eventType, maskNotificationRecipient(recipient), subject, String(error?.message || "SMTP send failed").slice(0, 500), createdAt);
        throw error;
    }
}

// Seed defaults on first run only
if (getSetting("maintenance_mode", null) === null) {
    setSetting("maintenance_mode", "0");
}
if (getSetting("usd_ngn_rate", null) === null) {
    setSetting("usd_ngn_rate", "1400");
}

if (getSetting("auto_fulfillment_enabled", null) === null) {
    setSetting("auto_fulfillment_enabled", "0");
}

if (getSetting("max_quantity", null) === null) {
    setSetting("max_quantity", "20");
}

if (getSetting("pending_order_expiry_hours", null) === null) {
    setSetting("pending_order_expiry_hours", "24");
}
if (getSetting("account_transaction_expiry_hours", null) === null) {
    setSetting("account_transaction_expiry_hours", "24");
}

if (getSetting("store_announcement", null) === null) {
    setSetting("store_announcement", "");
}

if (getSetting("notifications_enabled", null) === null) {
    setSetting("notifications_enabled", "1");
}

if (getSetting("notify_failed_fulfillment", null) === null) {
    setSetting("notify_failed_fulfillment", "1");
}

if (getSetting("notify_new_complaint", null) === null) {
    setSetting("notify_new_complaint", "1");
}

if (getSetting("notify_payment_error", null) === null) {
    setSetting("notify_payment_error", "1");
}

if (getSetting("notify_paid_order", null) === null) {
    setSetting("notify_paid_order", "0");
}
if (getSetting("notify_low_nexus_balance", null) === null) {
    setSetting("notify_low_nexus_balance", "1");
}

if (getSetting("notification_email", null) === null) {
    setSetting(
        "notification_email",
        process.env.SMTP_USER || ""
    );
}

console.log("Store settings table ready.");

/* =========================================================
   COUPONS + HIRO COINS — ADDITIVE REWARDS FOUNDATION
   Conversion values default to disabled until configured by an admin.
========================================================= */
const orderRewardColumns = db.prepare(`PRAGMA table_info(orders)`).all().map(column => column.name);
const addOrderRewardColumn = (column, definition) => {
    if (!orderRewardColumns.includes(column)) db.exec(`ALTER TABLE orders ADD COLUMN ${column} ${definition}`);
};
addOrderRewardColumn("subtotal_ngn", "INTEGER NOT NULL DEFAULT 0");
addOrderRewardColumn("discount_ngn", "INTEGER NOT NULL DEFAULT 0");
addOrderRewardColumn("coupon_id", "INTEGER");
addOrderRewardColumn("coupon_code", "TEXT");
addOrderRewardColumn("coins_redeemed", "INTEGER NOT NULL DEFAULT 0");
addOrderRewardColumn("coins_discount_ngn", "INTEGER NOT NULL DEFAULT 0");
addOrderRewardColumn("coins_earned", "INTEGER NOT NULL DEFAULT 0");

db.exec(`
    CREATE TABLE IF NOT EXISTS wishlists (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        category_id TEXT NOT NULL,
        offer_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(user_id, category_id, offer_id),
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_wishlists_user ON wishlists(user_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS saved_game_accounts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        category_id TEXT NOT NULL,
        label TEXT NOT NULL,
        fields_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_saved_game_accounts_user ON saved_game_accounts(user_id, updated_at DESC);
    CREATE TABLE IF NOT EXISTS coupons (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        code TEXT NOT NULL UNIQUE,
        discount_type TEXT NOT NULL CHECK(discount_type IN ('percent', 'fixed')),
        discount_value REAL NOT NULL CHECK(discount_value > 0),
        min_order_ngn INTEGER NOT NULL DEFAULT 0,
        max_discount_ngn INTEGER NOT NULL DEFAULT 0,
        starts_at TEXT,
        ends_at TEXT,
        usage_limit INTEGER NOT NULL DEFAULT 0,
        per_user_limit INTEGER NOT NULL DEFAULT 0,
        eligible_categories_json TEXT NOT NULL DEFAULT '[]',
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS coupon_redemptions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        coupon_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL,
        order_id TEXT NOT NULL UNIQUE,
        discount_ngn INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'reserved',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(coupon_id) REFERENCES coupons(id),
        FOREIGN KEY(user_id) REFERENCES users(id),
        FOREIGN KEY(order_id) REFERENCES orders(order_id)
    );
    CREATE TABLE IF NOT EXISTS coin_transactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        order_id TEXT,
        amount INTEGER NOT NULL,
        kind TEXT NOT NULL,
        description TEXT NOT NULL,
        source_key TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL,
        FOREIGN KEY(user_id) REFERENCES users(id),
        FOREIGN KEY(order_id) REFERENCES orders(order_id)
    );
    CREATE TABLE IF NOT EXISTS coin_reservations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        order_id TEXT NOT NULL UNIQUE,
        coins INTEGER NOT NULL,
        discount_ngn INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'reserved',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(user_id) REFERENCES users(id),
        FOREIGN KEY(order_id) REFERENCES orders(order_id)
    );
    CREATE INDEX IF NOT EXISTS idx_coin_transactions_user ON coin_transactions(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_coupon_redemptions_user ON coupon_redemptions(user_id, coupon_id, status);
`);

// Additive promotion safeguards: first-order eligibility, SKU exclusions and per-campaign budget.
for (const [column, definition] of Object.entries({
    first_order_only: "INTEGER NOT NULL DEFAULT 0",
    excluded_skus_json: "TEXT NOT NULL DEFAULT '[]'",
    budget_limit_ngn: "INTEGER NOT NULL DEFAULT 0"
})) {
    try { db.exec(`ALTER TABLE coupons ADD COLUMN ${column} ${definition}`); }
    catch (error) {
        if (!String(error.message).toLowerCase().includes("duplicate column")) throw error;
    }
}

const rewardSettingDefaults = {
    coins_enabled: "0",
    coin_earn_per_100_ngn: "0",
    coin_value_ngn: "1",
    coin_max_redemption_percent: "0",
    coins_stack_with_coupons: "0"
};
for (const [key, value] of Object.entries(rewardSettingDefaults)) {
    if (getSetting(key, null) === null) setSetting(key, value);
}
if (Number(getSetting("coin_value_ngn", "0")) <= 0) setSetting("coin_value_ngn", "1");

const rewardsLedger = createRewardsLedger({ db, getSetting, getCategory });
const { getCoinBalance, evaluateCheckoutRewards, commitCheckoutRewards, awardCoinsForCompletedOrder, reverseOrderRewards } = rewardsLedger;


db.prepare(`
    CREATE TABLE IF NOT EXISTS unmatched_payments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,

        reference TEXT NOT NULL UNIQUE,

        amount INTEGER NOT NULL DEFAULT 0,
        currency TEXT NOT NULL DEFAULT 'NGN',

        email TEXT,
        phone TEXT,

        player_id TEXT,
        server_id TEXT,

        paystack_status TEXT,
        paid_at TEXT,

        metadata_json TEXT,

        resolution_status TEXT NOT NULL DEFAULT 'Unresolved',

        created_at TEXT NOT NULL
    )
`).run();

console.log("Unmatched payments table ready.");


/* =========================================================
   REPAIR OLD ORDERS
========================================================= */

function repairOldOrders() {
    const oldOrders = db.prepare(`
        SELECT
            order_id,
            amount,
            order_total,
            amount_charged,
            status,
            paid_at
        FROM orders
        WHERE
            order_total = 0

            OR (
                amount_charged = 0

                AND (
                    paid_at IS NOT NULL

                    OR status IN (
                        'Paid',
                        'Processing',
                        'Completed'
                    )
                )
            )
    `).all();

    const getItems =
        db.prepare(`
            SELECT
                price,
                quantity
            FROM order_items
            WHERE order_id = ?
        `);

    const updateOrder =
        db.prepare(`
            UPDATE orders
            SET
                order_total = ?,
                amount_charged = ?
            WHERE order_id = ?
        `);

    for (const order of oldOrders) {
        const items =
            getItems.all(
                order.order_id
            );

        const calculatedOrderTotal =
            items.reduce(
                (sum, item) => {
                    const price =
                        Number(
                            item.price || 0
                        );

                    const quantity =
                        Number(
                            item.quantity || 1
                        );

                    return (
                        sum +
                        price * quantity
                    );
                },
                0
            );

        const isPaidOrder =
            Boolean(order.paid_at) ||
            [
                "Paid",
                "Processing",
                "Completed"
            ].includes(order.status);

        const existingCharged =
            isPaidOrder
                ? Number(
                    order.amount_charged ||
                    order.amount ||
                    0
                )
                : 0;

        updateOrder.run(
            calculatedOrderTotal,
            existingCharged,
            order.order_id
        );

        logger.debug(
            `Repaired order ${order.order_id}`
        );
    }
}

repairOldOrders();

/* Product catalogue storage is retained independently of any supplier integration. */
db.exec(`
    CREATE TABLE IF NOT EXISTS products (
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

// Additive Nexus catalogue columns; imported offers remain disabled until
// retail price, release, region and fulfilment checks are explicitly approved.
ensureNexusCatalogueSchema(db);


/* =========================================================
   CUSTOMER SIGN UP
========================================================= */

app.post("/signup", authLimiter, async (req, res) => {
    try {
        const { name, email, phone, password } = req.body;
        const cleanName = String(name || "").trim();
        const cleanEmail = String(email || "").trim().toLowerCase();
        const cleanPhone = String(phone || "").trim();
        const cleanPassword = String(password || "");

        if (!cleanName) return res.status(400).json({ success: false, message: "Name is required." });
        if (!cleanEmail) return res.status(400).json({ success: false, message: "Email is required." });
        if (!cleanEmail.includes("@")) return res.status(400).json({ success: false, message: "Please enter a valid email address." });
        if (cleanPassword.length < 8) return res.status(400).json({ success: false, message: "Password must be at least 8 characters." });

        const existingUser = db.prepare(`SELECT id FROM users WHERE email = ?`).get(cleanEmail);
        if (existingUser) return res.status(409).json({ success: false, message: "An account with this email already exists." });

        const passwordHash = await bcrypt.hash(cleanPassword, 12);
        const createdAt = new Date().toISOString();
        // Explicit local-development switch only. Production can never auto-verify new accounts.
        const autoVerifyTestAccount =
            process.env.NODE_ENV === "development" &&
            process.env.DEV_AUTO_VERIFY_ACCOUNTS === "true";

        const result = db.prepare(`
            INSERT INTO users (name, email, phone, password_hash, role, created_at, email_verified)
            VALUES (@name, @email, @phone, @password_hash, @role, @created_at, @email_verified)
        `).run({
            name: cleanName,
            email: cleanEmail,
            phone: cleanPhone,
            password_hash: passwordHash,
            role: "customer",
            created_at: createdAt,
            email_verified: autoVerifyTestAccount ? 1 : 0
        });

        if (autoVerifyTestAccount) {
            console.log("Development-only auto-verification enabled for a new customer test account.");
            return res.status(201).json({
                success: true,
                message: "Local test account created. Email verification is bypassed only on this development server.",
                requiresVerification: false,
                verificationEmailSent: false
            });
        }

        const { rawToken, tokenHash } = createAuthToken();
        const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();

        db.prepare(`
            INSERT INTO email_verification_tokens (user_id, token_hash, expires_at, created_at)
            VALUES (?, ?, ?, ?)
        `).run(result.lastInsertRowid, tokenHash, expiresAt, createdAt);

        const verifyUrl = `${FRONTEND_ORIGIN}/verify-email?token=${encodeURIComponent(rawToken)}`

        let verificationEmailSent = true;
        try {
            await sendTrackedEmail({
                from: `"Hiro Store" <${process.env.SMTP_USER}>`,
                to: cleanEmail,
                subject: "Verify your Hiro Store account",
            notificationType: "account_verification",
                notificationType: "account_verification",
                html: "<p>Hi " + escapeHtmlForEmail(cleanName) + ",</p>" +
                    "<p>Thanks for signing up at Hiro Store. Please verify your email to activate your account:</p>" +
                    "<p><a href=\"" + verifyUrl + "\">Verify your email address</a></p>" +
                    "<p>This link expires in 1 hour. Check your Spam or Junk folder if you cannot see it.</p>"
            });
        } catch (mailError) {
            verificationEmailSent = false;
            console.error("Verification email failed to send:", mailError.message);
        }

        console.log(`New customer account created (pending verification): ${cleanEmail}`);

        return res.status(201).json({
            success: true,
            message: verificationEmailSent ? "Account created. Please check your email to verify your account before logging in." : "Your account was created, but the verification email could not be sent. Use Resend verification email below.",
            requiresVerification: true,
            verificationEmailSent
        });
    } catch (error) {
        console.error("Signup error:", error);
        return res.status(500).json({ success: false, message: "Unable to create account." });
    }
});


/* =========================================================
   VERIFY EMAIL
========================================================= */


app.post("/verify-email", authLimiter, async (req, res) => {
    try {
        const rawToken = String(req.body?.token || "").trim();
        if (!rawToken || rawToken.length > 256) return res.status(400).json({ success: false, message: "Missing or invalid verification token." });
        const existingToken = db.prepare("SELECT user_id, used FROM email_verification_tokens WHERE token_hash = ?").get(hashAuthToken(rawToken));
        if (existingToken && Number(existingToken.used) === 1) {
            const verifiedUser = db.prepare("SELECT email_verified FROM users WHERE id = ?").get(existingToken.user_id);
            if (Number(verifiedUser?.email_verified) === 1) return res.json({ success: true, message: "Your email is already verified. You can sign in." });
        }
        const verified = consumeAuthToken(db, "email_verification_tokens", rawToken,
            record => db.prepare("UPDATE users SET email_verified = 1 WHERE id = ?").run(record.user_id));
        if (!verified) return res.status(400).json({ success: false, message: "This verification link is invalid or has expired." });
        return res.json({ success: true, message: "Email verified. You can now log in." });
    } catch (error) {
        console.error("Email verification error:", error);
        return res.status(500).json({ success: false, message: "Unable to verify email." });
    }
});

/* =========================================================
   RESEND VERIFICATION
========================================================= */

app.post("/resend-verification", authLimiter, async (req, res) => {
    try {
        const cleanEmail = String(req.body?.email || "").trim().toLowerCase();
        if (!cleanEmail) return res.status(400).json({ success: false, message: "Email is required." });

        const user = db.prepare(`SELECT id, name, email_verified FROM users WHERE email = ?`).get(cleanEmail);

        // Same response whether the account exists or is already verified �
        // avoids leaking which emails are registered.
        if (!user || user.email_verified) {
            return res.json({ success: true, message: "If that account needs verification, a new email has been sent." });
        }

        db.prepare("DELETE FROM email_verification_tokens WHERE user_id = ? AND used = 0").run(user.id);
        const { rawToken, tokenHash } = createAuthToken();
        const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();

        db.prepare(`
            INSERT INTO email_verification_tokens (user_id, token_hash, expires_at, created_at)
            VALUES (?, ?, ?, ?)
        `).run(user.id, tokenHash, expiresAt, new Date().toISOString());

        const verifyUrl = `${FRONTEND_ORIGIN}/verify-email?token=${encodeURIComponent(rawToken)}`

        await sendTrackedEmail({
            from: `"Hiro Store" <${process.env.SMTP_USER}>`,
            to: cleanEmail,
            subject: "Verify your Hiro Store account",
            html: `<p>Hi ${escapeHtmlForEmail(user.name)},</p><p>Here's your new verification link:</p><p><a href="${verifyUrl}">Verify your email address</a></p>
           <p>This link expires in 1 hour.</p><p>Don't see this email? Check your Spam or Junk folder.</p>`
        });

        return res.json({ success: true, message: "If that account needs verification, a new email has been sent." });
    } catch (error) {
        console.error("Resend verification error:", error);
        return res.json({ success: true, message: "If that account needs verification, a new email has been sent." });
    }
});

/* =========================================================
   FAILURE ALERT
========================================================= */

function escapeHtmlForEmail(value) {
    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

async function sendFulfillmentFailureAlert(orderItem, errorMessage, failureStatus = "Failed") {
    try {

        if (
            getSetting(
                "notifications_enabled",
                "1"
            ) !== "1"
        ) {
            return;
        }

        if (
            getSetting(
                "notify_failed_fulfillment",
                "1"
            ) !== "1"
        ) {
            return;
        }

        const notificationEmail =
            String(
                getSetting(
                    "notification_email",
                    process.env.SMTP_USER || ""
                )
            ).trim();

        if (!notificationEmail) {
            logger.warn(
                "Fulfillment alert skipped: no notification email configured."
            );

            return;
        }

        await sendTrackedEmail({
            from:
                `"Hiro Store Alerts" <${process.env.SMTP_USER}>`,

            to:
                notificationEmail,

            subject:
                `⚠️ Delivery Failed — Order Item #${orderItem.id}`,
            notificationType: "failed_order",

            html: `
                <p>
                    <strong>
                        A diamond delivery just failed and needs attention.
                    </strong>
                </p>

                <ul>
                    <li>
                        Order ID:
                        ${escapeHtmlForEmail(
                orderItem.order_id || "N/A"
            )}
                    </li>

                    <li>
                        Item ID:
                        ${escapeHtmlForEmail(
                String(orderItem.id || "")
            )}
                    </li>

                    <li>
                        Offer ID:
                        ${escapeHtmlForEmail(
                orderItem.offer_id || ""
            )}
                    </li>

                    <li>
                        Player ID:
                        ${escapeHtmlForEmail(
                orderItem.player_id || ""
            )}
                    </li>

                    <li>
                        Server ID:
                        ${escapeHtmlForEmail(
                orderItem.server_id || ""
            )}
                    </li>

                    <li>
                        Error:
                        ${escapeHtmlForEmail(
                errorMessage || "Unknown error"
            )}
                    </li>
                </ul>

                <p>
                    ${failureStatus === "Review Required"
                        ? "The supplier did not return a trustworthy final response. Check the supplier order history before retrying."
                        : "The supplier rejected the request. Review the error before retrying."}
                </p>
            `
        });

    } catch (mailError) {

        logger.error(
            "Failed to send fulfillment alert email:",
            mailError.message
        );
    }
}

/* =========================================================
   CUSTOMER LOGIN
========================================================= */

async function completeCustomerLogin(req, res, user) {
    await new Promise((resolve, reject) => req.session.regenerate(error => error ? reject(error) : resolve()));
    req.session.userId = user.id;
    req.session.userRole = user.role;
    let loginAlertId = null;
    try {
        const fingerprint = recordLoginSession(db, {
            userId: user.id, sessionId: req.sessionID,
            userAgent: String(req.get("user-agent") || "Unknown browser"),
            ip: String(req.ip || ""), secret: process.env.SESSION_SECRET
        });
        const alert = db.prepare("INSERT INTO customer_login_alerts (user_id,session_fingerprint,recipient_masked,delivery_status,created_at) VALUES (?,?,?,'queued',?)")
            .run(user.id, fingerprint, maskNotificationRecipient(user.email), new Date().toISOString());
        loginAlertId = Number(alert.lastInsertRowid);
    } catch (trackingError) { logger.error("Customer login session tracking failed:", trackingError.message); }
    await new Promise((resolve, reject) => req.session.save(error => error ? reject(error) : resolve()));
    if (loginAlertId) {
        sendTrackedEmail({
            to: user.email,
            subject: "New sign-in to your HIRO STORE account",
            notificationType: "login_alert",
            text: `A sign-in to your HIRO STORE account was detected.\n\nTime: ${new Date().toISOString()}\nBrowser: ${String(req.get("user-agent") || "Unknown browser").slice(0, 250)}\n\nIf this was not you, change your password and sign out of other sessions from your account security settings.`
        }).then(() => db.prepare("UPDATE customer_login_alerts SET delivery_status='accepted' WHERE id=?").run(loginAlertId))
          .catch(() => db.prepare("UPDATE customer_login_alerts SET delivery_status='failed' WHERE id=?").run(loginAlertId));
    }
    return res.json({
        success: true,
        message: "Login successful.",
        user: { id: user.id, name: user.name, email: user.email, phone: user.phone, role: user.role, createdAt: user.created_at }
    });
}

app.post("/login", authLimiter, async (req, res) => {
    try {
        const cleanEmail = String(req.body?.email || "").trim().toLowerCase();
        const cleanPassword = String(req.body?.password || "");
        if (!cleanEmail || !cleanPassword) return res.status(400).json({ success: false, message: "Email and password are required." });
        const user = db.prepare(`
            SELECT id, name, email, phone, password_hash, role, created_at, email_verified, banned, customer_2fa_enabled
            FROM users WHERE email = ?
        `).get(cleanEmail);
        if (!user) return res.status(401).json({ success: false, message: "Invalid email or password." });
        if (!await bcrypt.compare(cleanPassword, user.password_hash)) return res.status(401).json({ success: false, message: "Invalid email or password." });
        if (user.role === "admin") return res.status(403).json({ success: false, message: "Administrators must use the secure admin sign-in and email verification flow." });
        if (user.role === "customer" && Number(user.banned) === 1) return res.status(403).json({ success: false, message: "This account is currently restricted. Contact HIRO STORE support." });
        if (!user.email_verified) return res.status(403).json({ success: false, message: "Please verify your email before logging in. Check your inbox for the verification link.", requiresVerification: true });

        if (Number(user.customer_2fa_enabled) === 1) {
            const challengeToken = crypto.randomBytes(32).toString("hex");
            const code = String(crypto.randomInt(100000, 1000000));
            const now = new Date().toISOString();
            createTwoFactorChallenge(db, { userId: user.id, purpose: "login", challengeToken, code, now, expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(), secret: process.env.SESSION_SECRET });
            await sendTrackedEmail({
                to: user.email,
                subject: "Your HIRO STORE sign-in code",
                notificationType: "customer_2fa_login",
                text: `Your HIRO STORE sign-in code is ${code}. It expires in 10 minutes and can be used once. If you did not try to sign in, ignore this message and change your password.`
            });
            return res.json({ success: true, requiresTwoFactor: true, challengeToken, message: "Enter the six-digit code sent to your email to finish signing in." });
        }
        return await completeCustomerLogin(req, res, user);
    } catch (error) {
        logger.error("Customer login error:", error.message);
        return res.status(500).json({ success: false, message: "Unable to log in. Please try again." });
    }
});

app.post("/api/security/2fa/verify-login", authLimiter, async (req, res) => {
    try {
        const result = verifyTwoFactorChallenge(db, { purpose: "login", challengeToken: req.body?.challengeToken, code: req.body?.code, secret: process.env.SESSION_SECRET });
        if (!result.ok) return res.status(400).json({ success: false, message: result.reason });
        const user = db.prepare("SELECT id,name,email,phone,role,created_at,email_verified,banned,customer_2fa_enabled FROM users WHERE id=?").get(result.userId);
        if (!user || user.role !== "customer" || Number(user.banned) === 1 || Number(user.email_verified) !== 1 || Number(user.customer_2fa_enabled) !== 1) {
            return res.status(403).json({ success: false, message: "This account cannot complete two-factor sign-in." });
        }
        return await completeCustomerLogin(req, res, user);
    } catch (error) {
        logger.error("Customer two-factor sign-in failed:", error.message);
        return res.status(500).json({ success: false, message: "Unable to verify the sign-in code." });
    }
});

app.get("/api/security/status", requireLogin, (req, res) => {
    const row = db.prepare("SELECT customer_2fa_enabled FROM users WHERE id=?").get(req.session.userId);
    return res.json({ success: true, twoFactorEnabled: Number(row?.customer_2fa_enabled) === 1 });
});

app.post("/api/security/2fa/setup", requireLogin, authLimiter, async (req, res) => {
    try {
        const user = db.prepare("SELECT id,email,customer_2fa_enabled FROM users WHERE id=?").get(req.session.userId);
        if (!user) return res.status(404).json({ success: false, message: "Account not found." });
        if (Number(user.customer_2fa_enabled) === 1) return res.status(409).json({ success: false, message: "Email two-factor authentication is already enabled." });
        const challengeToken = crypto.randomBytes(32).toString("hex");
        const code = String(crypto.randomInt(100000, 1000000));
        const now = new Date().toISOString();
        createTwoFactorChallenge(db, { userId: user.id, purpose: "enable", challengeToken, code, now, expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(), secret: process.env.SESSION_SECRET });
        await sendTrackedEmail({ to: user.email, subject: "Confirm HIRO STORE two-factor setup", notificationType: "customer_2fa_setup", text: `Your HIRO STORE security setup code is ${code}. It expires in 10 minutes. Enter it in your signed-in account to enable email two-factor authentication.` });
        return res.json({ success: true, challengeToken, message: "A confirmation code has been sent to your verified email." });
    } catch (error) {
        logger.error("Customer two-factor setup failed:", error.message);
        return res.status(503).json({ success: false, message: "Unable to send a security code. Please try again later." });
    }
});

app.post("/api/security/2fa/enable", requireLogin, authLimiter, (req, res) => {
    try {
        const result = verifyTwoFactorChallenge(db, { userId: req.session.userId, purpose: "enable", challengeToken: req.body?.challengeToken, code: req.body?.code, secret: process.env.SESSION_SECRET });
        if (!result.ok) return res.status(400).json({ success: false, message: result.reason });
        db.prepare("UPDATE users SET customer_2fa_enabled=1 WHERE id=?").run(req.session.userId);
        return res.json({ success: true, twoFactorEnabled: true, message: "Email two-factor authentication is now enabled." });
    } catch (error) {
        logger.error("Customer two-factor enable failed:", error.message);
        return res.status(500).json({ success: false, message: "Unable to enable two-factor authentication." });
    }
});

app.post("/api/security/2fa/disable", requireLogin, authLimiter, async (req, res) => {
    try {
        const user = db.prepare("SELECT password_hash FROM users WHERE id=?").get(req.session.userId);
        if (!user || !await bcrypt.compare(String(req.body?.password || ""), user.password_hash)) {
            return res.status(403).json({ success: false, message: "Enter your current password to disable two-factor authentication." });
        }
        db.prepare("UPDATE users SET customer_2fa_enabled=0 WHERE id=?").run(req.session.userId);
        return res.json({ success: true, twoFactorEnabled: false, message: "Email two-factor authentication has been disabled." });
    } catch (error) {
        logger.error("Customer two-factor disable failed:", error.message);
        return res.status(500).json({ success: false, message: "Unable to disable two-factor authentication." });
    }
});

/* =========================================================
   GET CURRENT USER
========================================================= */

app.get("/me", (req, res) => {
    try {
        if (!req.session.userId) return res.status(401).json({ success: false, authenticated: false, message: "Not logged in." });

        const user = db.prepare(`SELECT id, name, email, phone, role, avatar, created_at, banned FROM users WHERE id = ?`).get(req.session.userId);

        if (!user || (user.role === "customer" && Number(user.banned) === 1)) {
            req.session.destroy(() => { });
            return res.status(401).json({ success: false, authenticated: false, message: "Account no longer exists." });
        }

        return res.json({
            success: true,
            authenticated: true,
            user: {
                id: user.id,
                name: user.name,
                email: user.email,
                phone: user.phone,
                role: user.role,
                avatar: user.avatar,
                createdAt: user.created_at
            }
        });
    } catch (error) {
        console.error("Could not get current user:", error);
        return res.status(500).json({ success: false, message: "Unable to check login status." });
    }
});

/* =========================================================
   UPDATE MY PROFILE (name + avatar)
========================================================= */
app.patch("/me", requireLogin, (req, res) => {
    try {
        const name = req.body?.name !== undefined ? String(req.body.name).trim() : null;
        const avatar = req.body?.avatar !== undefined ? String(req.body.avatar).trim() : null;
        const phone = req.body?.phone !== undefined ? String(req.body.phone).trim() : null;

        const allowedAvatars = ["avatar-1", "avatar-2", "avatar-3", "avatar-4", "avatar-5", "avatar-6", "avatar-7", "avatar-8"];

        if (name !== null && name.length < 2) {
            return res.status(400).json({ success: false, message: "Name must be at least 2 characters." });
        }

        if (avatar !== null && !allowedAvatars.includes(avatar)) {
            return res.status(400).json({ success: false, message: "Invalid avatar selection." });
        }

        if (name !== null) {
            db.prepare(`UPDATE users SET name = ? WHERE id = ?`).run(name, req.session.userId);
        }

        if (avatar !== null) {
            db.prepare(`UPDATE users SET avatar = ? WHERE id = ?`).run(avatar, req.session.userId);
        }
        if (phone !== null) {
            if (phone.length > 40) return res.status(400).json({ success: false, message: "Phone number is too long." });
            db.prepare(`UPDATE users SET phone = ? WHERE id = ?`).run(phone, req.session.userId);
        }

        const user = db.prepare(`SELECT id, name, email, phone, role, avatar, created_at FROM users WHERE id = ?`).get(req.session.userId);

        return res.json({
            success: true,
            user: {
                id: user.id,
                name: user.name,
                email: user.email,
                phone: user.phone,
                role: user.role,
                avatar: user.avatar,
                createdAt: user.created_at
            }
        });
    } catch (error) {
        console.error("Could not update profile:", error);
        return res.status(500).json({ success: false, message: "Unable to update profile." });
    }
});

/* =========================================================
   CUSTOMER LOGOUT
========================================================= */
app.post("/logout", (req, res) => {
    try {
        if (req.sessionID) {
            const fingerprint = sessionFingerprint(req.sessionID, process.env.SESSION_SECRET);
            const tracked = db.prepare("SELECT id FROM customer_login_sessions WHERE session_fingerprint=?").get(fingerprint);
            if (tracked) markLoginSessionRevoked(db, tracked.id);
        }
    } catch (trackingError) { logger.warn("Customer logout tracking update failed:", trackingError.message); }
    req.session.destroy((error) => {
        if (error) {
            console.error("Logout error:", error);

            return res.status(500).json({
                success: false,
                message: "Unable to log out."
            });
        }

        res.clearCookie("connect.sid");

        return res.json({
            success: true,
            message: "Logged out successfully."
        });
    });
});

/* =========================================================
   REQUIRE LOGIN
========================================================= */

function requireLogin(req, res, next) {
    if (!req.session || !req.session.userId) {
        return res.status(401).json({ success: false, authenticated: false, message: "You must be logged in to access this." });
    }
    const user = db.prepare("SELECT role, banned FROM users WHERE id = ?").get(req.session.userId);
    if (!user) {
        req.session.destroy(() => {});
        return res.status(401).json({ success:false, authenticated:false, message:"Account no longer exists." });
    }
    if (user.role === "customer" && Number(user.banned) === 1) {
        req.session.destroy(() => {});
        return res.status(403).json({ success:false, authenticated:false, message:"This account is currently restricted. Contact HIRO STORE support." });
    }
    next();
}

app.post("/forgot-password", passwordResetLimiter, async (req, res) => {
    try {
        const email = String(
            req.body?.email || ""
        )
            .trim()
            .toLowerCase();

        if (!email) {
            return res.status(400).json({
                success: false,
                message: "Please enter your email address."
            });
        }

        const user = db.prepare(`
            SELECT id, email
            FROM users
            WHERE email = ?
        `).get(email);

        /*
         * IMPORTANT:
         * Do not reveal whether the email exists.
         */
        if (!user) {
            return res.json({
                success: true,
                message:
                    "If an account exists with that email, a password reset link has been sent."
            });
        }

        /*
         * Generate a cryptographically secure token.
         */
        const rawToken =
            crypto.randomBytes(32).toString("hex");

        /*
         * Store only the hash in the database.
         */
        const tokenHash =
            crypto
                .createHash("sha256")
                .update(rawToken)
                .digest("hex");

        /*
         * Token expires after 30 minutes.
         */
        const expiresAt =
            new Date(
                Date.now() + 30 * 60 * 1000
            ).toISOString();

        const createdAt =
            new Date().toISOString();

        /*
         * Remove old unused tokens for this user.
         */
        db.prepare(`
            DELETE FROM password_reset_tokens
            WHERE user_id = ?
        `).run(user.id);

        /*
         * Save new token.
         */
        db.prepare(`
            INSERT INTO password_reset_tokens (
                user_id,
                token_hash,
                expires_at,
                used,
                created_at
            )
            VALUES (?, ?, ?, 0, ?)
        `).run(
            user.id,
            tokenHash,
            expiresAt,
            createdAt
        );

        /*
         * This is the URL the customer will eventually receive.
         */
        const resetUrl =
            `${FRONTEND_ORIGIN}/reset-password?token=${encodeURIComponent(rawToken)}`

        try {
            await sendTrackedEmail({
                from: `"Hiro Store" <${process.env.SMTP_USER}>`,
                to: user.email,
                subject: "Reset your Hiro Store password",
                notificationType: "password_reset",

                text: `Hello ${escapeHtmlForEmail(user.name || "")},

We received a request to reset your Hiro Store password.

Click the link below to create a new password:

${resetUrl}

This link will expire in 30 minutes.

If you did not request a password reset, you can safely ignore this email.

Hiro Store`,

                html: `
            <div style="
                margin:0;
                padding:30px 15px;
                background:#111;
                font-family:Arial,sans-serif;
                color:#fff;
            ">

                <div style="
                    max-width:520px;
                    margin:auto;
                    background:#181818;
                    border:1px solid rgba(255,152,0,.2);
                    border-radius:18px;
                    padding:30px;
                ">

                    <h2 style="
                        margin-top:0;
                        color:#ff9800;
                    ">
                        Reset your Hiro Store password
                    </h2>

                    <p>
                      Hello ${user.name || ""},
                    </p>

                    <p>
                        We received a request to reset your
                        Hiro Store password.
                    </p>

                    <p>
                        Click the button below to create a
                        new password:
                    </p>

                    <p style="text-align:center;margin:30px 0;">
                        <a
                            href="${resetUrl}"
                            style="
                                display:inline-block;
                                padding:14px 24px;
                                background:linear-gradient(
                                    135deg,
                                    #ff9800,
                                    #ff5722
                                );
                                color:#fff;
                                text-decoration:none;
                                border-radius:10px;
                                font-weight:bold;
                            "
                        >
                            Reset Password
                        </a>
                    </p>

                    <p style="color:#aaa;font-size:13px;">
                        This link will expire in 30 minutes.
                    </p>

                    <p style="color:#aaa;font-size:13px;">
                        If you did not request a password reset,
                        you can safely ignore this email.
                    </p>

                    <p style="
                        margin-top:30px;
                        color:#ff9800;
                        font-weight:bold;
                    ">
                        Hiro Store
                    </p>

                </div>
            </div>
        `
            });

            console.log(
                `✅ Password reset email sent to ${user.email}`
            );

            return res.json({
                success: true,
                message:
                    "If an account exists with that email, a password reset link has been sent."
            });

        } catch (error) {

            console.error(
                "❌ Failed to send password reset email:",
                error
            );

            return res.json({ success: true, message: "If an account exists with that email, a password reset link has been sent." });
        }

    } catch (error) {
        console.error(
            "Forgot password error:",
            error
        );

        return res.status(500).json({
            success: false,
            message:
                "Unable to process your request."
        });
    }
});

app.post("/reset-password", passwordResetLimiter, async (req, res) => {
    try {
        const token = String(req.body?.token || "").trim();
        const newPassword = String(req.body?.password || "");
        if (!token || token.length > 256) return res.status(400).json({ success: false, message: "Reset token is required." });
        if (newPassword.length < 8) return res.status(400).json({ success: false, message: "Password must be at least 8 characters." });
        const passwordHash = await bcrypt.hash(newPassword, 12);
        const reset = consumeAuthToken(db, "password_reset_tokens", token,
            record => db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(passwordHash, record.user_id));
        if (!reset) return res.status(400).json({ success: false, message: "This password reset link is invalid, expired or already used." });
        return res.json({ success: true, message: "Your password has been reset successfully." });
    } catch (error) {
        console.error("Reset password error:", error);
        return res.status(500).json({ success: false, message: "Unable to reset password." });
    }
});

/* =========================================================
   REQUIRE ADMIN
========================================================= */
function requireAdmin(req, res, next) {
    // Never log session IDs or raw cookie headers — anyone with log access
    // could replay them as a valid admin session.

    if (!req.session || !req.session.userId) {
        console.log("❌ No userId in session");
        return res.status(401).json({
            success: false,
            authenticated: false,
            message: "You must be logged in."
        });
    }

    const user = db
        .prepare(`SELECT id, role FROM users WHERE id = ?`)
        .get(req.session.userId);

    if (!user) {
        req.session.destroy(() => { });
        return res.status(401).json({
            success: false,
            authenticated: false,
            message: "Account no longer exists."
        });
    }

    if (user.role !== "admin") {
        return res.status(403).json({
            success: false,
            message: "Administrator access required."
        });
    }

    if (req.session.admin2faVerified !== true) {
        req.session.destroy(() => { });
        return res.status(401).json({
            success: false,
            authenticated: false,
            requiresTwoFactor: true,
            message: "Complete administrator email verification before continuing."
        });
    }

    console.log("✅ ADMIN AUTHORIZED");

    req.session.userRole = user.role;
    next();
}

function isMasterAdminUser(userId) {
    if (!configuredAdminEmail || !userId) return false;
    const user = db.prepare("SELECT email FROM users WHERE id = ? AND role = 'admin'").get(userId);
    return Boolean(user && String(user.email || "").toLowerCase() === configuredAdminEmail.toLowerCase());
}
function requireMasterAdmin(req, res, next) {
    if (!configuredAdminEmail) {
        return res.status(503).json({ success: false, message: "Master Admin identity is not configured. Sensitive escrow controls are locked." });
    }
    const user = db.prepare("SELECT email FROM users WHERE id = ? AND role = 'admin'").get(req.session?.userId);
    if (!user || String(user.email || "").toLowerCase() !== configuredAdminEmail.toLowerCase()) {
        return res.status(403).json({ success: false, message: "Master Admin approval is required for private escrow data and payout release." });
    }
    return requireAdmin(req, res, next);
}

ensureCapitalSchema(db);

app.get("/api/admin/capital", requireAdmin, (req, res) => {
    try {
        return res.json({ success: true, ...getCapitalSummary(db) });
    } catch (error) {
        logger.error("Capital summary failed:", error.message);
        return res.status(500).json({ success: false, message: "Unable to load Capital Management." });
    }
});

app.post("/api/admin/capital", requireAdmin, (req, res) => {
    try {
        const result = createCapitalEntry(db, { ...req.body, actorUserId: req.session.userId });
        if (!result.ok) return res.status(result.status).json({ success: false, message: result.message });
        db.prepare("INSERT INTO admin_activity_log (admin_id, admin_email, action, method, path, created_at) SELECT id, email, ?, 'POST', '/api/admin/capital', ? FROM users WHERE id = ?")
            .run("Created capital ledger entry " + result.entryRef, new Date().toISOString(), req.session.userId);
        return res.status(201).json({ success: true, entry: result, message: "Capital ledger entry recorded." });
    } catch (error) {
        logger.error("Capital entry creation failed:", error.message);
        return res.status(500).json({ success: false, message: "Unable to record this capital entry." });
    }
});

app.post("/api/admin/capital/:id/reverse", requireAdmin, (req, res) => {
    try {
        const result = reverseCapitalEntry(db, req.params.id, req.session.userId, req.body?.reason);
        if (!result.ok) return res.status(result.status).json({ success: false, message: result.message });
        db.prepare("INSERT INTO admin_activity_log (admin_id, admin_email, action, method, path, created_at) SELECT id, email, ?, 'POST', ?, ? FROM users WHERE id = ?")
            .run("Reversed capital ledger entry #" + req.params.id, "/api/admin/capital/" + req.params.id + "/reverse", new Date().toISOString(), req.session.userId);
        return res.json({ success: true, message: "Capital entry reversed with an audit record." });
    } catch (error) {
        logger.error("Capital entry reversal failed:", error.message);
        return res.status(500).json({ success: false, message: "Unable to reverse this capital entry." });
    }
});

const nexusAutoFulfillment = createNexusAutoFulfillment({
    db,
    getSetting,
    clientFactory: createNexusProductionClient,
    logger
});

createMonnifyPaymentRoutes({
    app,
    db,
    requireLogin,
    requireAdmin,
    evaluateCheckoutRewards,
    commitCheckoutRewards,
    reverseCheckoutRewards: reverseOrderRewards,
    getUsdNgnRate: () => {
        const configured = Number(getSetting("nexus_usd_ngn_rate", ""));
        return Number.isFinite(configured) && configured > 0 ? configured : null;
    },
    onPaymentConfirmed: orderId => nexusAutoFulfillment.processPaidOrder(orderId).catch(error => {
        logger.error('Automatic Nexus fulfilment could not start after verified payment:', error.message);
        throw error;
    }),
    getMaxQuantity: () => getSetting("max_quantity", "20"),
    isMaintenanceMode: () => getSetting("maintenance_mode", "0") === "1",
    frontendOrigin: FRONTEND_ORIGIN
});

// Dedicated administrator sign-in using server-only environment credentials.
app.post("/api/admin/login", authLimiter, async (req, res) => {
    try {
        if (!configuredAdminUsername || !configuredAdminPassword || !configuredAdminEmail) {
            return res.status(503).json({ success: false, message: "Administrator login is not configured on the server." });
        }
        const username = String(req.body?.username || "").trim().toLowerCase();
        const password = String(req.body?.password || "");
        const usernameMatches = Boolean(username) && username === configuredAdminUsername.toLowerCase();
        if (!usernameMatches || !password) {
            return res.status(401).json({ success: false, message: "Invalid administrator username or password." });
        }

        const user = db.prepare("SELECT id, name, email, role, password_hash FROM users WHERE email = ?")
            .get(configuredAdminEmail);
        const passwordMatches = Boolean(user && user.role === "admin" && user.password_hash
            ? await bcrypt.compare(password, user.password_hash) : false);
        if (!passwordMatches) {
            return res.status(401).json({ success: false, message: "Invalid administrator username or password." });
        }
        const twoFactorEmail = String(getSetting("notification_email", process.env.SMTP_USER || "")).trim();
        if (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS || smtpStatus !== "ready" || !twoFactorEmail) {
            return res.status(503).json({ success: false, message: "SpaceMail or the administrator notification email is not ready. Administrator sign-in verification is temporarily unavailable." });
        }

        const challengeToken = crypto.randomBytes(32).toString("hex");
        const code = String(crypto.randomInt(100000, 1000000));
        const challengeHash = crypto.createHash("sha256").update(challengeToken).digest("hex");
        const codeHash = crypto.createHash("sha256").update(code).digest("hex");
        const createdAt = new Date().toISOString();
        const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
        db.prepare("DELETE FROM admin_login_challenges WHERE admin_user_id = ?").run(user.id);
        db.prepare("INSERT INTO admin_login_challenges (challenge_hash, code_hash, admin_user_id, expires_at, created_at) VALUES (?, ?, ?, ?, ?)")
            .run(challengeHash, codeHash, user.id, expiresAt, createdAt);

        try {
            await sendTrackedEmail({
                from: '"HIRO STORE Security" <' + process.env.SMTP_USER + '>',
                to: twoFactorEmail,
                subject: "Your HIRO STORE administrator sign-in code",
                notificationType: "admin_2fa",
                text: "Your HIRO STORE admin verification code is " + code + ". It expires in 10 minutes. If you did not attempt to sign in, secure your administrator credentials immediately.",
                html: "<p>Your HIRO STORE administrator verification code is:</p><p style=\"font-size:30px;font-weight:700;letter-spacing:8px\">" + code + "</p><p>This code expires in 10 minutes and can be used once.</p><p>If you did not attempt to sign in, secure your administrator credentials immediately.</p>"
            });
        } catch (mailError) {
            db.prepare("DELETE FROM admin_login_challenges WHERE challenge_hash = ?").run(challengeHash);
            logger.error("Admin 2FA email failed:", mailError.message);
            return res.status(503).json({ success: false, message: "SpaceMail could not send the verification code. Try again shortly." });
        }

        return res.json({
            success: true,
            requiresTwoFactor: true,
            challengeToken,
            expiresInSeconds: 600,
            message: "A verification code has been sent to the administrator email address."
        });
    } catch (error) {
        logger.error("Admin login error:", error.message);
        return res.status(500).json({ success: false, message: "Unable to start administrator sign-in." });
    }
});

app.post("/api/admin/verify-2fa", authLimiter, async (req, res) => {
    try {
        const challengeToken = String(req.body?.challengeToken || "");
        const code = String(req.body?.code || "").trim();
        if (!/^[a-f0-9]{64}$/.test(challengeToken) || !/^\d{6}$/.test(code)) {
            return res.status(400).json({ success: false, message: "Enter the six-digit verification code from SpaceMail." });
        }
        const challengeHash = crypto.createHash("sha256").update(challengeToken).digest("hex");
        const challenge = db.prepare(`
            SELECT id, code_hash, admin_user_id, expires_at, attempts, used
            FROM admin_login_challenges WHERE challenge_hash = ?
        `).get(challengeHash);
        if (!challenge || challenge.used || challenge.expires_at <= new Date().toISOString()) {
            return res.status(401).json({ success: false, message: "This verification challenge has expired. Sign in again." });
        }
        if (challenge.attempts >= 5) {
            db.prepare("UPDATE admin_login_challenges SET used = 1 WHERE id = ?").run(challenge.id);
            return res.status(429).json({ success: false, message: "Too many incorrect codes. Sign in again to request a new code." });
        }
        const suppliedHash = crypto.createHash("sha256").update(code).digest();
        const expectedHash = Buffer.from(challenge.code_hash, "hex");
        const matches = suppliedHash.length === expectedHash.length && crypto.timingSafeEqual(suppliedHash, expectedHash);
        if (!matches) {
            const attempts = challenge.attempts + 1;
            db.prepare("UPDATE admin_login_challenges SET attempts = ?, used = ? WHERE id = ?")
                .run(attempts, attempts >= 5 ? 1 : 0, challenge.id);
            return res.status(401).json({
                success: false,
                message: attempts >= 5 ? "Too many incorrect codes. Sign in again." : "That verification code is incorrect.",
                attemptsRemaining: Math.max(0, 5 - attempts)
            });
        }

        const admin = db.prepare("SELECT id, name, email, role FROM users WHERE id = ?").get(challenge.admin_user_id);
        if (!admin || admin.role !== "admin") {
            db.prepare("UPDATE admin_login_challenges SET used = 1 WHERE id = ?").run(challenge.id);
            return res.status(401).json({ success: false, message: "Administrator account is no longer available." });
        }
        const consumed = db.prepare("UPDATE admin_login_challenges SET used = 1 WHERE id = ? AND used = 0 AND attempts < 5").run(challenge.id);
        if (!consumed.changes) return res.status(409).json({ success: false, message: "This verification code has already been used." });

        await new Promise((resolve, reject) => req.session.regenerate(error => error ? reject(error) : resolve()));
        req.session.userId = admin.id;
        req.session.userRole = "admin";
        req.session.admin2faVerified = true;
        await new Promise((resolve, reject) => req.session.save(error => error ? reject(error) : resolve()));
        try {
            db.prepare("INSERT INTO admin_activity_log(admin_id, admin_email, action, method, path, created_at) VALUES (?, ?, ?, ?, ?, ?)")
                .run(admin.id, admin.email, "Admin login completed with email 2FA", "POST", "/api/admin/verify-2fa", new Date().toISOString());
        } catch (auditError) { logger.error("Admin 2FA audit write failed:", auditError.message); }
        return res.json({ success: true, user: { name: admin.name, role: "admin" }, message: "Administrator sign-in verified." });
    } catch (error) {
        logger.error("Admin 2FA verification error:", error.message);
        return res.status(500).json({ success: false, message: "Unable to verify administrator sign-in." });
    }
});

app.post("/api/admin/logout", requireAdmin, (req, res) => {
    req.session.destroy(error => {
        if (error) return res.status(500).json({ success: false, message: "Unable to end administrator session." });
        res.clearCookie("connect.sid", { httpOnly: true, secure: isProduction, sameSite: isProduction ? "strict" : "lax" });
        return res.json({ success: true });
    });
});


// Read-only NGN wallet summary and filterable ledger history.
app.get("/api/wallet/summary", requireLogin, (req, res) => {
    return res.json({ success: true, wallet: getWalletSummary(db, req.session.userId), fundingEnabled: false, dedicatedAccount: null });
});

app.get("/api/wallet/transactions", requireLogin, (req, res) => {
    try {
        const eventType = String(req.query?.type || "");
        const from = String(req.query?.from || "");
        const to = String(req.query?.to || "");
        const limit = Number.parseInt(req.query?.limit, 10) || 50;
        const transactions = listWalletTransactions(db, req.session.userId, { eventType, from, to, limit });
        return res.json({ success: true, transactions });
    } catch (error) {
        logger.error("Wallet history request failed:", error.message);
        return res.status(400).json({ success: false, message: "Unable to load wallet history." });
    }
});

// Customer security: list active sessions and revoke another device.
app.get("/api/security/sessions", requireLogin, (req, res) => {
    return res.json({ success: true, sessions: listLoginSessions(db, req.session.userId, req.sessionID, process.env.SESSION_SECRET) });
});

app.post("/api/security/sessions/:id/revoke", requireLogin, async (req, res) => {
    try {
        const target = getSessionForRevocation(db, req.session.userId, req.params.id, req.sessionID, process.env.SESSION_SECRET);
        if (!target.ok) return res.status(404).json({ success: false, message: target.reason });
        await new Promise((resolve, reject) => req.sessionStore.destroy(target.sessionId, error => error ? reject(error) : resolve()));
        markLoginSessionRevoked(db, target.rowId);
        return res.json({ success: true, message: "That device session has been signed out." });
    } catch (error) {
        logger.error("Customer session revocation failed:", error.message);
        return res.status(500).json({ success: false, message: "Unable to revoke that session." });
    }
});

// Customer identity status and explicit Monnify KYC consent.
app.get("/api/identity/status", requireLogin, (req, res) => {
    return res.json({ success: true, identity: getIdentityStatus(db, req.session.userId), kycEnabled: false });
});

app.post("/api/identity/consent", requireLogin, (req, res) => {
    try {
        if (req.body?.consentGiven !== true) return res.status(400).json({ success: false, message: "You must actively agree to the KYC disclosure before continuing." });
        const secret = String(process.env.IDENTITY_FINGERPRINT_SECRET || "");
        if (secret.length < 32) return res.status(503).json({ success: false, message: "Identity verification is not configured yet. No BVN/NIN has been requested." });
        const ipHash = crypto.createHmac("sha256", secret).update(String(req.ip || "")).digest("hex");
        const receipt = recordIdentityConsent(db, { userId: req.session.userId, consentVersion: CONSENT_VERSION, scope: CONSENT_SCOPE, consentedAt: new Date().toISOString(), ipHash, userAgent: String(req.get("user-agent") || "unknown") });
        return res.status(201).json({ success: true, consentReceipt: receipt, message: "Your KYC consent receipt has been recorded. Identity verification will open when Monnify Live Mode is enabled." });
    } catch (error) {
        logger.error("Identity consent recording failed:", error.message);
        return res.status(400).json({ success: false, message: error.message || "Unable to record KYC consent." });
    }
});
require("./lib/game-account-transaction-routes").mountGameAccountTransactionRoutes(app, db, requireAdmin, getSetting, requireMasterAdmin);
require("./lib/buyer-enquiry-routes").mountBuyerEnquiryRoutes(app, db, requireAdmin, getSetting);
mountGameAccountVaultRoutes(app, db, requireAdmin, requireMasterAdmin);
migrateSellerBankDetails(db);
const gameAccountExpiryTimer = setInterval(() => {
    try { expireAwaitingTransferTransactions(db); } catch (error) {
        logger.error("Game-account reservation expiry failed:", error.message);
    }
}, 5 * 60 * 1000);
gameAccountExpiryTimer.unref?.();
try { expireAwaitingTransferTransactions(db); } catch (error) {
    logger.error("Initial game-account reservation expiry failed:", error.message);
}

/* GAME ACCOUNT MARKETPLACE — seller, buyer and admin workflow */
app.get("/api/game-account-listings", (req, res) => {
    try {
        const listings = listPublicGameAccountListings(db);
        return res.json({ success: true, listings });
    } catch (error) {
        logger.error("Public game account listings error:", error.message);
        return res.status(500).json({ success: false, message: "Unable to load game account listings." });
    }
});

app.post("/api/game-account-listings/:id/enquiries", (req, res) => {
    try {
        const buyerId = Number(req.session?.userId || 0);
        if (!buyerId) return res.status(401).json({ success: false, message: "Sign in to send a buyer enquiry." });
        const buyer = db.prepare("SELECT id, email_verified FROM users WHERE id = ? AND role = 'customer'").get(buyerId);
        if (!buyer || Number(buyer.email_verified) !== 1) return res.status(403).json({ success: false, message: "A verified customer account is required to enquire." });
        const listingId = Number(req.params.id);
        if (!Number.isSafeInteger(listingId) || listingId < 1) return res.status(400).json({ success: false, message: "Invalid listing reference." });
        const now = new Date().toISOString();
        const result = createGameAccountEnquiry(db, { listingId, buyerId, message: req.body?.message, now });
        if (!result.ok) return res.status(result.status).json({ success: false, message: result.message });
        db.prepare("INSERT INTO game_account_listing_events (listing_id, actor_user_id, actor_role, action, reason, created_at) VALUES (?, ?, 'buyer', 'enquiry_received', ?, ?)").run(listingId, buyerId, "Enquiry #" + result.id, now);
        return res.status(201).json({ success: true, enquiryId: result.id, message: "Your enquiry has been sent to HIRO STORE for follow-up." });
    } catch (error) {
        logger.error("Game account enquiry submission error:", error.message);
        return res.status(500).json({ success: false, message: "Unable to send this enquiry." });
    }
});

app.post("/api/game-account-listings", (req, res) => {
    try {
        const userId = Number(req.session?.userId || 0);
        if (!userId) return res.status(401).json({ success: false, message: "Sign in before submitting an account for sale." });
        const seller = db.prepare("SELECT id, email_verified FROM users WHERE id = ? AND role = 'customer'").get(userId);
        if (!seller) return res.status(403).json({ success: false, message: "A customer account is required." });
        if (Number(seller.email_verified) !== 1) return res.status(403).json({ success: false, message: "Verify your email before submitting a listing." });
        const game = String(req.body?.game || "").trim().slice(0, 80);
        const title = String(req.body?.title || "").trim().slice(0, 120);
        const description = String(req.body?.description || "").trim().slice(0, 3000);
        const price = Number(req.body?.askingPriceNgn);
        const phone = String(req.body?.sellerPhone || "").trim().slice(0, 40);
        const evidence = String(req.body?.ownershipEvidence || "").trim().slice(0, 2000);
        const skinCount = Number(req.body?.skinCount);
        const highestRank = String(req.body?.highestRank || "").trim().slice(0, 80);
        const accountRegion = String(req.body?.accountRegion || "").trim().slice(0, 80);
        const photoUrls = Array.isArray(req.body?.photoUrls) ? req.body.photoUrls.map(value => String(value || "").trim()).filter(Boolean) : [];
        const validPhotoUrls = photoUrls.length >= 4 && photoUrls.length <= 5 &&
            new Set(photoUrls).size === photoUrls.length && photoUrls.every(value => {
                try {
                    const url = new URL(value);
                    return url.protocol === "https:" && !url.username && !url.password &&
                        /\.(jpe?g|png|webp|avif)$/i.test(url.pathname) && value.length <= 1000;
                } catch { return false; }
            });
        const bankEncryptionKey = resolveKey();
        if (!bankEncryptionKey) return res.status(503).json({ success: false, message: "Seller payout encryption is not configured. Listing submissions are paused until the secure encryption key is installed." });
        const sellerBankName = String(req.body?.sellerBankName || "").trim().slice(0, 100);
        const sellerBankAccountName = String(req.body?.sellerBankAccountName || "").trim().slice(0, 120);
        const sellerBankAccountNumber = String(req.body?.sellerBankAccountNumber || "").replace(/\s+/g, "").slice(0, 30);
        const sellerFeeAccepted = req.body?.sellerFeeAccepted === true && Number(req.body?.sellerFeeBps) === 1000;
        const sellerIdentity = db.prepare("SELECT name FROM users WHERE id = ?").get(userId);
        if (!game || !title || !description || !phone || !evidence || !sellerBankName || !sellerBankAccountName || !/^\d{10,30}$/.test(sellerBankAccountNumber) || !sellerFeeAccepted || req.body?.sellerDeclaration !== true)
            return res.status(400).json({ success: false, message: "Complete all listing and private payout details, accept the 10% seller fee and confirm the seller declaration." });
        if (!Number.isSafeInteger(skinCount) || skinCount < 0 || skinCount > 100000 || !highestRank || !accountRegion || !validPhotoUrls)
            return res.status(400).json({ success: false, message: "Provide skin count, highest rank, account region and 4–5 secure HTTPS account photo links." });
        if (sellerBankAccountName.toLowerCase() !== String(sellerIdentity?.name || "").trim().toLowerCase())
            return res.status(400).json({ success: false, message: "The payout account name must match your customer profile name. Admin will still verify the name during manual KYC review." });
        if (!Number.isSafeInteger(price) || price < 1000 || price > 1000000000)
            return res.status(400).json({ success: false, message: "Enter an asking price between ₦1,000 and ₦1,000,000,000." });
        if (phone.length < 7) return res.status(400).json({ success: false, message: "Enter a valid contact phone number." });
        const now = new Date().toISOString();
        const result = db.prepare(`INSERT INTO game_account_listings
          (seller_user_id, game, title, description, asking_price_ngn, seller_phone, ownership_evidence, seller_declaration,
           seller_bank_name, seller_bank_account_name, seller_bank_account_number, seller_fee_bps, seller_fee_accepted, seller_fee_accepted_at,
           skin_count, highest_rank, account_region, photos_json, status, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, 1000, 1, ?, ?, ?, ?, ?, 'pending', ?, ?)`).run(userId, game, title, description, price, phone, evidence,
            encryptField(sellerBankName, bankEncryptionKey), encryptField(sellerBankAccountName, bankEncryptionKey),
            encryptField(sellerBankAccountNumber, bankEncryptionKey), now, skinCount, highestRank, accountRegion, JSON.stringify(photoUrls), now, now);
        const id = Number(result.lastInsertRowid), publicRef = "HIRO-ACC-" + String(id).padStart(6, "0");
        db.prepare("UPDATE game_account_listings SET public_ref = ? WHERE id = ?").run(publicRef, id);
        db.prepare(`INSERT INTO game_account_listing_events (listing_id, actor_user_id, actor_role, action, reason, created_at)
          VALUES (?, ?, 'seller', 'submitted', 'Seller accepted 10% fee (1000 bps) and submitted listing for review', ?)`).run(id, userId, now);
        return res.status(201).json({ success: true, listing: { id, publicRef, status: "pending" }, message: "Submitted for review. The listing remains private until approved." });
    } catch (error) {
        logger.error("Game account listing submission error:", error.message);
        return res.status(500).json({ success: false, message: "Unable to submit this listing." });
    }
});

app.get("/api/account/game-account-listings", (req, res) => {
    const userId = Number(req.session?.userId || 0);
    if (!userId) return res.status(401).json({ success: false, message: "Please sign in." });
    try {
        const listings = db.prepare(`SELECT id, public_ref AS publicRef, game, title, description,
          asking_price_ngn AS askingPriceNgn, skin_count AS skinCount, highest_rank AS highestRank, account_region AS accountRegion, photos_json AS photosJson, status, review_reason AS reviewReason,
          created_at AS createdAt, updated_at AS updatedAt
          FROM game_account_listings WHERE seller_user_id = ? ORDER BY created_at DESC`).all(userId).map(row => { let photos = []; try { photos = JSON.parse(row.photosJson || '[]'); } catch {} return { ...row, photos: Array.isArray(photos) ? photos : [], photosJson: undefined }; });
        return res.json({ success: true, listings });
    } catch (error) {
        logger.error("Seller listings lookup error:", error.message);
        return res.status(500).json({ success: false, message: "Unable to load your listings." });
    }
});

app.get("/api/admin/game-account-listings", requireAdmin, (req, res) => {
    try {
        const status = String(req.query?.status || "").trim().toLowerCase();
        const allowed = ["pending", "approved", "reserved", "rejected", "suspended", "sold", "removed"];
        const query = `SELECT l.*, u.name AS seller_name, u.email AS seller_email
          FROM game_account_listings l JOIN users u ON u.id = l.seller_user_id`;
        const rows = status && allowed.includes(status)
            ? db.prepare(query + " WHERE l.status = ? ORDER BY l.created_at DESC").all(status)
            : db.prepare(query + " ORDER BY l.created_at DESC LIMIT 300").all();
        return res.json({ success: true, listings: rows.map(row => ({
            id: row.id, publicRef: row.public_ref, sellerUserId: row.seller_user_id,
            sellerName: row.seller_name, sellerEmail: row.seller_email, sellerPhone: isMasterAdminUser(req.session.userId) ? row.seller_phone : null,
            sellerBankDetailsMasked: true,
            game: row.game, title: row.title, description: row.description,
            askingPriceNgn: row.asking_price_ngn, skinCount: row.skin_count, highestRank: row.highest_rank, accountRegion: row.account_region, photos: (() => { try { const value = JSON.parse(row.photos_json || '[]'); return Array.isArray(value) ? value : []; } catch { return []; } })(), ownershipEvidence: row.ownership_evidence,
            sellerDeclaration: Boolean(row.seller_declaration), identityVerified: Boolean(row.identity_verified),
            ownershipVerified: Boolean(row.ownership_verified), transferPolicyConfirmed: Boolean(row.transfer_policy_confirmed),
            identityEvidenceRef: row.identity_evidence_ref || "", ownershipEvidenceRef: row.ownership_evidence_ref || "",
            transferPolicyEvidenceRef: row.transfer_policy_evidence_ref || "",
            rankVerified: Boolean(row.rank_verified), skinsVerified: Boolean(row.skins_verified), screenshotsVerified: Boolean(row.screenshots_verified),
            rankEvidenceRef: row.rank_evidence_ref || "", skinEvidenceRef: row.skin_evidence_ref || "", screenshotEvidenceRef: row.screenshot_evidence_ref || "",
            hasVaultedCredentials: Boolean(db.prepare("SELECT 1 FROM game_account_credential_vault WHERE listing_id = ?").get(row.id)),
            status: row.status, reviewReason: row.review_reason, createdAt: row.created_at,
            reviewedAt: row.reviewed_at, reviewedBy: row.reviewed_by,
            events: db.prepare("SELECT actor_role AS actorRole, action, reason, created_at AS createdAt FROM game_account_listing_events WHERE listing_id = ? ORDER BY created_at ASC, id ASC").all(row.id),
            vaultEvents: db.prepare("SELECT action, purpose, reason, created_at AS createdAt FROM game_account_credential_vault_events WHERE listing_id = ? ORDER BY created_at DESC LIMIT 20").all(row.id)
        })) });
    } catch (error) {
        logger.error("Admin game account listings error:", error.message);
        return res.status(500).json({ success: false, message: "Unable to load seller listings." });
    }
});

app.patch("/api/admin/game-account-listings/:id", requireAdmin, (req, res) => {
    try {
        const id = Number(req.params.id);
        const listing = Number.isSafeInteger(id) && id > 0 ? db.prepare("SELECT * FROM game_account_listings WHERE id = ?").get(id) : null;
        if (!listing) return res.status(404).json({ success: false, message: "Listing not found." });
        const status = String(req.body?.status || "").trim().toLowerCase();
        const reason = String(req.body?.reason || "").trim().slice(0, 1000);
        if (!["pending", "approved", "rejected", "suspended", "sold", "removed"].includes(status))
            return res.status(400).json({ success: false, message: "Choose an allowed review action." });
        if (["rejected", "suspended", "removed"].includes(status) && !reason)
            return res.status(400).json({ success: false, message: "A reason is required for this action." });
        const checks = req.body?.checks || {};
        const identity = typeof checks.identityVerified === "boolean" ? checks.identityVerified : Number(listing.identity_verified) === 1;
        const ownership = typeof checks.ownershipVerified === "boolean" ? checks.ownershipVerified : Number(listing.ownership_verified) === 1;
        const transfer = typeof checks.transferPolicyConfirmed === "boolean" ? checks.transferPolicyConfirmed : Number(listing.transfer_policy_confirmed) === 1;
        const rank = typeof checks.rankVerified === "boolean" ? checks.rankVerified : Number(listing.rank_verified) === 1;
        const skins = typeof checks.skinsVerified === "boolean" ? checks.skinsVerified : Number(listing.skins_verified) === 1;
        const screenshots = typeof checks.screenshotsVerified === "boolean" ? checks.screenshotsVerified : Number(listing.screenshots_verified) === 1;
        const identityRef = normalizeEvidenceReference(checks.identityEvidenceRef ?? listing.identity_evidence_ref);
        const ownershipRef = normalizeEvidenceReference(checks.ownershipEvidenceRef ?? listing.ownership_evidence_ref);
        const transferRef = normalizeEvidenceReference(checks.transferPolicyEvidenceRef ?? listing.transfer_policy_evidence_ref);
        const rankRef = normalizeEvidenceReference(checks.rankEvidenceRef ?? listing.rank_evidence_ref);
        const skinRef = normalizeEvidenceReference(checks.skinEvidenceRef ?? listing.skin_evidence_ref);
        const screenshotRef = normalizeEvidenceReference(checks.screenshotEvidenceRef ?? listing.screenshot_evidence_ref);
        if (status === "approved") {
            let listingPhotos = [];
            try { listingPhotos = JSON.parse(listing.photos_json || "[]"); } catch {}
            if (!Number.isSafeInteger(Number(listing.skin_count)) || !listing.highest_rank || !listing.account_region ||
                !Array.isArray(listingPhotos) || listingPhotos.length < 4 || listingPhotos.length > 5) {
                return res.status(409).json({ success: false, message: "Approval blocked. Listing must include skin count, highest rank, account region and 4–5 photos." });
            }
            const approval = evaluateListingApproval({
                identityVerified: identity, ownershipVerified: ownership, transferPolicyConfirmed: transfer,
                identityEvidenceRef: identityRef, ownershipEvidenceRef: ownershipRef, transferPolicyEvidenceRef: transferRef,
                rankVerified: rank, skinsVerified: skins, screenshotsVerified: screenshots,
                rankEvidenceRef: rankRef, skinEvidenceRef: skinRef, screenshotEvidenceRef: screenshotRef
            });
            if (!approval.allowed) return res.status(409).json({
                success: false,
                message: "Approval blocked. Complete all six checks and record an evidence reference for each: " + approval.missing.join(", ") + "."
            });
        }
        if (status === "sold" && !["approved", "reserved"].includes(listing.status)) return res.status(409).json({ success: false, message: "Only approved or reserved listings can be marked sold." });
        if (["sold", "removed"].includes(listing.status) && status !== "removed") return res.status(409).json({ success: false, message: "Sold or removed listings cannot be reactivated." });
        const now = new Date().toISOString();
        const updateReview = db.transaction(() => {
            db.prepare("UPDATE game_account_listings SET status = ?, review_reason = ?, identity_verified = ?, ownership_verified = ?, transfer_policy_confirmed = ?, identity_evidence_ref = ?, ownership_evidence_ref = ?, transfer_policy_evidence_ref = ?, rank_verified = ?, skins_verified = ?, screenshots_verified = ?, rank_evidence_ref = ?, skin_evidence_ref = ?, screenshot_evidence_ref = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ? WHERE id = ?")
                .run(status, reason || null, identity ? 1 : 0, ownership ? 1 : 0, transfer ? 1 : 0,
                    identityRef || null, ownershipRef || null, transferRef || null, rank ? 1 : 0, skins ? 1 : 0, screenshots ? 1 : 0, rankRef || null, skinRef || null, screenshotRef || null, req.session.userId, now, now, id);
            const auditReason = [reason, "KYC reference: " + (identityRef || "not recorded"), "Ownership reference: " + (ownershipRef || "not recorded"), "Transfer policy reference: " + (transferRef || "not recorded")].filter(Boolean).join(" | ").slice(0, 1000);
            db.prepare("INSERT INTO game_account_listing_events (listing_id, actor_user_id, actor_role, action, reason, created_at) VALUES (?, ?, 'admin', ?, ?, ?)")
                .run(id, req.session.userId, status, auditReason, now);
        });
        updateReview();
        return res.json({ success: true, message: "Listing " + status + "." });
    } catch (error) {
        logger.error("Game account listing review error:", error.message);
        return res.status(500).json({ success: false, message: "Unable to update listing review." });
    }
});


app.get("/api/admin/game-account-enquiries", requireAdmin, (req, res) => {
    try {
        const enquiries = db.prepare("SELECT e.id, e.listing_id AS listingId, e.message, e.status, e.created_at AS createdAt, l.public_ref AS publicRef, l.title AS listingTitle, l.game, b.name AS buyerName, b.email AS buyerEmail FROM game_account_enquiries e JOIN game_account_listings l ON l.id = e.listing_id JOIN users b ON b.id = e.buyer_user_id ORDER BY e.created_at DESC LIMIT 300").all();
        return res.json({ success: true, enquiries });
    } catch (error) {
        logger.error("Admin game account enquiries error:", error.message);
        return res.status(500).json({ success: false, message: "Unable to load buyer enquiries." });
    }
});

app.patch("/api/admin/game-account-enquiries/:id", requireAdmin, (req, res) => {
    try {
        const id = Number(req.params.id), status = String(req.body?.status || "").trim().toLowerCase();
        if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ success: false, message: "Invalid enquiry ID." });
        if (!["new", "contacted", "closed"].includes(status)) return res.status(400).json({ success: false, message: "Invalid enquiry status." });
        const updated = db.prepare("UPDATE game_account_enquiries SET status = ?, updated_at = ? WHERE id = ?").run(status, new Date().toISOString(), id);
        if (!updated.changes) return res.status(404).json({ success: false, message: "Enquiry not found." });
        return res.json({ success: true, message: "Enquiry updated." });
    } catch (error) {
        logger.error("Admin buyer enquiry update error:", error.message);
        return res.status(500).json({ success: false, message: "Unable to update enquiry." });
    }
});

app.get("/api/admin/catalogue", requireAdmin, (req, res) => {
    try {
        const rows = db.prepare(`SELECT id, category_id AS categoryId, offer_id AS offerId, title,
            supplier_price_usd AS supplierPriceUsd, retail_price_ngn AS retailPriceNgn,
            available, supplier_note AS supplierNote, region_restriction AS regionRestriction,
            nexus_product_id AS nexusProductId, nexus_source_category_id AS sourceCategoryId,
            nexus_amount_type_json AS amountTypeJson, nexus_delivery_data_json AS deliveryDataJson,
            nexus_country_policy_json AS countryPolicyJson, nexus_region_restriction_json AS regionRestrictionJson,
            nexus_available AS sourceAvailable, nexus_is_released AS sourceReleased,
            nexus_supplier_availability_confirmed AS supplierAvailabilityConfirmed,
            nexus_release_confirmed AS releaseConfirmed, nexus_region_confirmed AS regionConfirmed,
            nexus_fulfilment_confirmed AS fulfilmentConfirmed, nexus_confirmation_note AS confirmationNote,
            nexus_source_updated_at AS sourceUpdatedAt
            FROM products ORDER BY category_id ASC, id ASC LIMIT 1500`).all();
        const parse = value => { try { return value == null ? null : JSON.parse(value); } catch { return null; } };
        const products = rows.map(row => ({
            ...row,
            available: Boolean(row.available),
            sourceAvailable: row.sourceAvailable == null ? null : Boolean(row.sourceAvailable),
            sourceReleased: row.sourceReleased == null ? null : Boolean(row.sourceReleased),
            supplierAvailabilityConfirmed: Boolean(row.supplierAvailabilityConfirmed),
            releaseConfirmed: Boolean(row.releaseConfirmed),
            regionConfirmed: Boolean(row.regionConfirmed),
            fulfilmentConfirmed: Boolean(row.fulfilmentConfirmed),
            amountType: parse(row.amountTypeJson),
            deliveryData: parse(row.deliveryDataJson),
            countryPolicy: parse(row.countryPolicyJson),
            sourceRegionRestriction: parse(row.regionRestrictionJson)
        }));
        return res.json({
            success: true,
            products,
            usdNgnRate: getSetting("nexus_usd_ngn_rate", "") ? Number(getSetting("nexus_usd_ngn_rate", "")) : null,
            importCount: products.filter(product => product.nexusProductId).length
        });
    } catch (error) {
        logger.error("Admin catalogue lookup error:", error.message);
        return res.status(500).json({ success: false, message: "Unable to load catalogue." });
    }
});

app.patch("/api/admin/catalogue/settings", requireAdmin, (req, res) => {
    const rate = Number(req.body?.usdNgnRate);
    if (!Number.isFinite(rate) || rate <= 0 || rate > 100000) {
        return res.status(400).json({ success: false, message: "Enter a valid Nexus USD/NGN exchange rate." });
    }
    setSetting("nexus_usd_ngn_rate", String(rate));
    return res.json({ success: true, usdNgnRate: rate, message: "Nexus exchange rate saved. Existing retail prices were not changed." });
});


app.post("/api/admin/catalogue/sync-nexus-metadata", requireAdmin, async (req, res) => {
    try {
        const client = new NexusProductionReadOnlyClient();
        const [catalog, metadataProducts, statusResponse] = await Promise.all([
            client.getCatalog(),
            client.getAllCatalogMetadata({ limit: 100 }),
            client.getProductStatus()
        ]);
        const catalogProducts = Array.isArray(catalog?.products) ? catalog.products : [];
        const statusProducts = Array.isArray(statusResponse) ? statusResponse :
            Array.isArray(statusResponse?.products) ? statusResponse.products :
            Array.isArray(statusResponse?.items) ? statusResponse.items : [];
        const report = syncNexusMetadata(db, { metadataProducts, catalogProducts, statusProducts });
        logger.info("Nexus v3 metadata and availability synced.", {
            actorUserId: req.session.userId,
            updated: report.updated,
            missingMetadata: report.missingMetadata,
            unavailable: report.unavailable,
            unknownStatus: report.unknownStatus
        });
        return res.json({
            success: true,
            message: "Nexus metadata and product status synced. Products whose supplier status or country policy is unknown remain unavailable for checkout.",
            report
        });
    } catch (error) {
        logger.error("Nexus metadata sync failed:", error.message);
        return res.status(error.status === 401 || error.status === 403 ? 502 : 500).json({
            success: false,
            message: error.message || "Unable to sync Nexus metadata."
        });
    }
});

app.post("/api/admin/catalogue/import-nexus", requireAdmin, (req, res) => {
    try {
        const report = importNexusSnapshot(db, nexusProductionMapping);
        logger.info("Admin imported Nexus catalogue snapshot.", {
            actorUserId: req.session.userId,
            imported: report.imported,
            sourceCategories: report.sourceCategoryCount
        });
        return res.json({
            success: true,
            message: "Nexus catalogue refreshed.",
            report
        });
    } catch (error) {
        logger.error("Nexus catalogue import failed:", error.message);
        return res.status(400).json({ success: false, message: error.message || "Unable to import Nexus catalogue." });
    }
});

app.patch("/api/admin/catalogue/:id", requireAdmin, (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isSafeInteger(id) || id <= 0) {
            return res.status(400).json({ success: false, message: "Invalid product reference." });
        }
        const body = req.body || {};
        if (body.enabled === true && !getSetting("nexus_usd_ngn_rate", "")) {
            return res.status(409).json({ success: false, message: "Set the Nexus USD/NGN exchange rate before activating products." });
        }
        const booleanOrUndefined = value => typeof value === "boolean" ? value : undefined;
        const result = updateNexusProduct(db, {
            id,
            actorUserId: req.session.userId,
            retailPriceNgn: body.retailPriceNgn,
            enabled: booleanOrUndefined(body.enabled),
            supplierAvailabilityConfirmed: booleanOrUndefined(body.supplierAvailabilityConfirmed),
            releaseConfirmed: booleanOrUndefined(body.releaseConfirmed),
            regionConfirmed: booleanOrUndefined(body.regionConfirmed),
            fulfilmentConfirmed: booleanOrUndefined(body.fulfilmentConfirmed),
            confirmationNote: body.confirmationNote,
        });
        if (result.error) return res.status(result.status).json({ success: false, message: result.error });
        return res.json({ success: true, message: "Nexus product settings saved.", product: result.product });
    } catch (error) {
        logger.error("Nexus catalogue product update failed:", error.message);
        return res.status(500).json({ success: false, message: "Unable to update Nexus product." });
    }
});

function createNexusProductionClient() {
    return new NexusClient();
}

// Read-only production balance monitoring. The threshold is in supplier USD;
// no order, purchase, or balance-changing operation is performed here.
async function checkNexusLowBalance() {
    const threshold = Number(process.env.NEXUS_LOW_BALANCE_THRESHOLD_USD || 50);
    if (!Number.isFinite(threshold) || threshold <= 0) return;
    try {
        const response = await createNexusProductionClient().getBalance();
        const candidates = [
            response?.balance,
            response?.availableBalance,
            response?.responseBody?.balance,
            response?.responseBody?.availableBalance,
            response?.data?.balance,
            response?.data?.availableBalance
        ];
        const balance = candidates.map(value => {
            if (value && typeof value === "object") value = value.amount ?? value.value ?? value.balance ?? value.availableBalance;
            return value === null || value === undefined || value === "" ? NaN : Number(value);
        }).find(value => Number.isFinite(value) && value >= 0);
        if (balance === undefined) {
            logger.warn("Nexus low-balance monitor skipped: production balance response had no recognized numeric balance.");
            return;
        }
        if (balance <= threshold) {
            if (getSetting("nexus_low_balance_alert_active", "0") !== "1") {
                const sent = await sendAdminNotification({
                    type: "low_nexus_balance",
                    subject: "HIRO STORE alert: Nexus production balance is low",
                    text: "Nexus production balance is approximately USD " + balance.toFixed(2) +
                        ", at or below the configured USD " + threshold.toFixed(2) +
                        " alert threshold. Review Capital Management and top up the supplier account before fulfilment is affected."
                });
                if (sent) setSetting("nexus_low_balance_alert_active", "1");
            }
        } else if (getSetting("nexus_low_balance_alert_active", "0") === "1") {
            setSetting("nexus_low_balance_alert_active", "0");
            logger.info("Nexus production balance recovered above the configured alert threshold.");
        }
    } catch (error) {
        logger.warn("Nexus production balance monitor unavailable:", error.errorCode || error.status || error.name);
    }
}

app.post("/api/webhooks/nexus/:pathSecret", (req, res) => {
    const configured = String(process.env.NEXUS_WEBHOOK_PATH_SECRET || "");
    if (!configured || req.params.pathSecret !== configured) return res.status(404).json({ success: false });
    if (!req.is("application/json") || !Buffer.isBuffer(req.rawBody)) {
        return res.status(415).json({ success: false, message: "A raw JSON webhook body is required." });
    }
    if (!verifyNexusWebhook(req.rawBody, req.get("Sign"), process.env.NEXUS_PRODUCTION_SHOP_TOKEN || "")) {
        return res.status(401).json({ success: false, message: "Invalid webhook signature." });
    }
    try {
        const payloadHash = crypto.createHash("sha256").update(req.rawBody).digest("hex");
        const result = recordNexusWebhook(db, { event: req.body, payloadHash, receivedAt: new Date().toISOString() });
        if (result.applied) {
            const externalId = String(req.body?.order?.externalId || "");
            const supplier = db.prepare("SELECT order_item_id, supplier_status, external_id, nexus_order_id, error_code FROM supplier_orders WHERE nexus_order_id = ? OR external_id = ? ORDER BY id DESC LIMIT 1")
                .get(String(req.body?.order?.id || ""), externalId);
            if (supplier?.order_item_id && supplier.supplier_status !== "pending") {
                db.prepare("DELETE FROM admin_order_recovery_locks WHERE order_item_id = ? AND external_id = ?").run(supplier.order_item_id, supplier.external_id);
            }
            const manual = externalId ? db.prepare("SELECT order_id FROM admin_manual_orders WHERE external_id = ?").get(externalId) : null;
            if (manual && supplier) {
                updateManualOrderSubmission(db, {
                    orderId: manual.order_id,
                    actorUserId: 0,
                    nexusOrderId: supplier.nexus_order_id || String(req.body?.order?.id || ""),
                    status: supplier.supplier_status,
                    errorCode: supplier.error_code || null,
                    action: "supplier_webhook_applied",
                    note: "Manual Nexus order status updated from a verified supplier webhook."
                });
            }
        }
        return res.status(200).json({ success: true, received: true, duplicate: Boolean(result.duplicate) });
    } catch (error) {
        logger.warn("Rejected Nexus webhook:", error.message);
        return res.status(400).json({ success: false, message: "Invalid Nexus webhook event." });
    }
});

/* =========================================================
   ADMIN — NEXUS production CONNECTION
========================================================= */

// Read-only diagnostics first: catalogue and balance can be checked without
// changing local retail prices or submitting a supplier order.
app.get("/api/admin/nexus/catalog", requireAdmin, async (req, res) => {
    try {
        const nexus = createNexusProductionClient();
        const catalog = await nexus.getCatalog({ includeMetadata: true, language: "en" });
        return res.json({ success: true, catalog });
    } catch (error) {
        logger.error("Nexus catalogue request failed:", error.errorCode || error.status || error.name);
        return res.status(error.status && error.status >= 400 && error.status < 500 ? 502 : 503).json({
            success: false,
            errorCode: error.errorCode || "NEXUS_UNAVAILABLE",
            message: "Unable to retrieve the Nexus production catalogue. Check the server-side Nexus configuration."
        });
    }
});

app.get("/api/admin/nexus/balance", requireAdmin, async (req, res) => {
    try {
        const nexus = createNexusProductionClient();
        const balance = await nexus.getBalance();
        return res.json({ success: true, balance });
    } catch (error) {
        logger.error("Nexus balance request failed:", error.errorCode || error.status || error.name);
        return res.status(error.status && error.status >= 400 && error.status < 500 ? 502 : 503).json({
            success: false,
            errorCode: error.errorCode || "NEXUS_UNAVAILABLE",
            message: "Unable to retrieve the Nexus production balance. Check the server-side Nexus configuration."
        });
    }
});




/* =========================================================
   ADMIN — CAPITAL MANAGEMENT / FLOAT & LIQUIDITY
========================================================= */
app.get("/api/admin/capital-management", requireAdmin, async (req, res) => {
    const readNumber = (key) => {
        const raw = getSetting(key, "");
        if (raw === "") return null;
        const value = Number(raw);
        return Number.isFinite(value) && value >= 0 ? value : null;
    };
    let nexus = { balanceNgn: null, status: "unavailable", checkedAt: new Date().toISOString() };
    try {
        const response = await createNexusProductionClient().getBalance();
        const raw = response?.balance ?? response?.responseBody?.balance ?? response?.responseBody?.availableBalance ?? response?.availableBalance ?? response;
        const amount = typeof raw === "number" || typeof raw === "string" ? Number(raw) : NaN;
        if (Number.isFinite(amount) && amount >= 0) nexus = { balanceNgn: amount, status: "live", checkedAt: new Date().toISOString() };
    } catch (error) {
        nexus.errorCode = error.errorCode || "NEXUS_UNAVAILABLE";
    }

    let providerSnapshots = [];
    try {
        const parsed = JSON.parse(getSetting("capital_provider_snapshots", "[]"));
        if (Array.isArray(parsed)) providerSnapshots = parsed.filter(item =>
            item && typeof item.name === "string" && Number.isFinite(Number(item.balanceNgn)) &&
            Number(item.balanceNgn) >= 0 && typeof item.updatedAt === "string"
        );
    } catch { providerSnapshots = []; }

    const monnifyBalanceNgn = readNumber("capital_monnify_balance_ngn");
    const monnifyUpdatedAt = getSetting("capital_monnify_updated_at", null);
    const refundReserveNgn = readNumber("capital_refund_reserve_ngn") ?? 0;
    const projectedDailySalesNgn = readNumber("capital_projected_daily_sales_ngn");
    const bufferDays = Math.min(30, Math.max(1, Number(getSetting("capital_buffer_days", "2")) || 2));

    let history = { grossNgn: 0, supplierCostNgn: 0, sampleOrders: 0 };
    try {
        history = db.prepare(`
            SELECT COALESCE(SUM(oi.price * oi.quantity),0) AS grossNgn,
                   COALESCE(SUM(oi.supplier_cost_ngn * oi.quantity),0) AS supplierCostNgn,
                   COALESCE(SUM(CASE WHEN oi.supplier_cost_ngn > 0 THEN oi.quantity ELSE 0 END),0) AS costedUnits,
                   COALESCE(SUM(oi.quantity),0) AS totalUnits,
                   COUNT(DISTINCT o.order_id) AS sampleOrders
            FROM order_items oi JOIN orders o ON o.order_id=oi.order_id
            WHERE o.paid_at >= datetime('now','-30 days')
              AND o.amount_charged > 0 AND o.status NOT IN ('Cancelled','Failed')
        `).get();
    } catch { /* Older databases may not yet have supplier-cost columns. */ }
    const historicalGross = Number(history?.grossNgn || 0);
    const historicalCost = Number(history?.supplierCostNgn || 0);
    const totalUnits = Number(history?.totalUnits || 0);
    const costedUnits = Number(history?.costedUnits || 0);
    const supplierCostRatio = historicalGross > 0 && totalUnits > 0 && costedUnits === totalUnits
        ? Math.min(1.5, historicalCost / historicalGross) : null;
    const avgDailySupplierCostNgn = historicalCost / 30;
    const effectiveDailySales = projectedDailySalesNgn ?? (historicalGross / 30);
    const projectedDailySupplierFundingNgn = supplierCostRatio == null
        ? avgDailySupplierCostNgn
        : effectiveDailySales * supplierCostRatio;
    const operatingFloatTargetNgn = projectedDailySupplierFundingNgn * bufferDays;
    const knownBalances = [
        ...(monnifyBalanceNgn == null ? [] : [monnifyBalanceNgn]),
        ...(nexus.balanceNgn == null ? [] : [nexus.balanceNgn]),
        ...providerSnapshots.map(item => Number(item.balanceNgn))
    ];
    const totalKnownFloatNgn = knownBalances.reduce((sum, value) => sum + value, 0);
    const hasAnyBalance = knownBalances.length > 0;
    const missingMonnify = monnifyBalanceNgn == null;
    const netDeployableCapitalNgn = hasAnyBalance
        ? totalKnownFloatNgn - refundReserveNgn - operatingFloatTargetNgn
        : null;
    const alerts = [];
    if (missingMonnify) alerts.push({ level: "warning", code: "MONNIFY_SNAPSHOT_MISSING", message: "Monnify balance is not connected to a production balance API. Add a verified manual snapshot." });
    if (nexus.status !== "live") alerts.push({ level: "warning", code: "NEXUS_BALANCE_UNAVAILABLE", message: "Nexus production balance could not be refreshed." });
    if (netDeployableCapitalNgn != null && netDeployableCapitalNgn < 0) alerts.push({ level: "critical", code: "FLOAT_BELOW_TARGET", message: "Known float is below the refund reserve plus planned operating float." });
    else if (netDeployableCapitalNgn != null && netDeployableCapitalNgn < projectedDailySupplierFundingNgn) alerts.push({ level: "warning", code: "LOW_DEPLOYABLE_FLOAT", message: "Deployable float is below one projected day of supplier funding." });

    return res.json({
        success: true,
        balances: {
            monnify: { balanceNgn: monnifyBalanceNgn, source: "manual_snapshot", updatedAt: monnifyUpdatedAt, status: monnifyBalanceNgn == null ? "not_recorded" : "manual" },
            nexus: { ...nexus, provider: "Nexus production" },
            otherProviders: providerSnapshots
        },
        planner: {
            refundReserveNgn, bufferDays, projectedDailySalesNgn,
            effectiveDailySalesNgn: effectiveDailySales,
            supplierCostRatio, costCoverage: totalUnits > 0 ? costedUnits / totalUnits : null, avgDailySupplierCostNgn,
            projectedDailySupplierFundingNgn, operatingFloatTargetNgn,
            historicalDays: 30, historicalOrders: Number(history?.sampleOrders || 0)
        },
        totals: {
            totalKnownFloatNgn: hasAnyBalance ? totalKnownFloatNgn : null,
            netDeployableCapitalNgn,
            coverage: { monnifyConnected: false, monnifySnapshotPresent: !missingMonnify, nexusLive: nexus.status === "live", otherProviderSnapshots: providerSnapshots.length }
        },
        alerts
    });
});

app.put("/api/admin/capital-management", requireAdmin, (req, res) => {
    const amount = (value, label, optional = false) => {
        if (optional && (value === null || value === "" || value === undefined)) return null;
        const number = Number(value);
        if (!Number.isFinite(number) || number < 0 || number > 1000000000000) throw new Error(label + " must be a non-negative amount.");
        return number;
    };
    try {
        const monnifyBalance = amount(req.body?.monnifyBalanceNgn, "Monnify balance", true);
        const refundReserve = amount(req.body?.refundReserveNgn, "Refund reserve");
        const projectedSales = amount(req.body?.projectedDailySalesNgn, "Projected daily sales", true);
        const bufferDays = Number(req.body?.bufferDays);
        if (!Number.isInteger(bufferDays) || bufferDays < 1 || bufferDays > 30) throw new Error("Operating buffer must be between 1 and 30 days.");
        const providers = req.body?.otherProviders;
        if (!Array.isArray(providers) || providers.length > 10) throw new Error("Add no more than 10 provider balance snapshots.");
        const now = new Date().toISOString();
        const cleanProviders = providers.map(item => {
            const name = String(item?.name || "").trim();
            if (!name || name.length > 50) throw new Error("Each provider needs a name of 1–50 characters.");
            return { name, balanceNgn: amount(item?.balanceNgn, name + " balance"), updatedAt: now };
        });
        if (new Set(cleanProviders.map(x => x.name.toLowerCase())).size !== cleanProviders.length) throw new Error("Provider names must be unique.");
        if (monnifyBalance == null) {
            setSetting("capital_monnify_balance_ngn", "");
            setSetting("capital_monnify_updated_at", "");
        } else {
            setSetting("capital_monnify_balance_ngn", String(monnifyBalance));
            setSetting("capital_monnify_updated_at", now);
        }
        setSetting("capital_refund_reserve_ngn", String(refundReserve));
        setSetting("capital_projected_daily_sales_ngn", projectedSales == null ? "" : String(projectedSales));
        setSetting("capital_buffer_days", String(bufferDays));
        setSetting("capital_provider_snapshots", JSON.stringify(cleanProviders));
        return res.json({ success: true, updatedAt: now });
    } catch (error) {
        return res.status(400).json({ success: false, message: error.message || "Invalid capital management settings." });
    }
});

app.get("/api/admin/overview-preferences", requireAdmin, (req, res) => {
    const currency = String(getSetting("overview_default_currency", "NGN")).toUpperCase() === "USD" ? "USD" : "NGN";
    const rate = Number(getSetting("overview_usd_ngn_rate", "0"));
    return res.json({ success: true, defaultCurrency: currency, usdNgnRate: Number.isFinite(rate) && rate > 0 ? rate : null });
});

app.put("/api/admin/overview-preferences", requireAdmin, (req, res) => {
    const currency = String(req.body?.defaultCurrency || "").toUpperCase();
    const rawRate = String(req.body?.usdNgnRate ?? "").trim();
    const rate = rawRate ? Number(rawRate) : Number(getSetting("overview_usd_ngn_rate", "0"));
    if (!["NGN", "USD"].includes(currency)) return res.status(400).json({ success: false, message: "Choose NGN or USD." });
    if (currency === "USD" && (!Number.isFinite(rate) || rate <= 0 || rate > 100000)) return res.status(400).json({ success: false, message: "Enter a valid NGN-per-USD reporting rate before making USD the default." });
    if (rawRate && (!Number.isFinite(rate) || rate <= 0 || rate > 100000)) return res.status(400).json({ success: false, message: "Enter a valid NGN-per-USD reporting rate." });
    setSetting("overview_default_currency", currency);
    if (rawRate) setSetting("overview_usd_ngn_rate", String(rate));
    return res.json({ success: true, defaultCurrency: currency, usdNgnRate: Number.isFinite(rate) && rate > 0 ? rate : null });
});

app.get("/api/admin/overview-queue", requireAdmin, (req, res) => {
    try {
        const stuckTopups = Number(db.prepare(`
            SELECT COUNT(DISTINCT o.order_id) AS count
            FROM orders o JOIN order_items oi ON oi.order_id = o.order_id
            WHERE o.amount_charged > 0
              AND o.status NOT IN ('Refunded','Cancelled','Failed')
              AND datetime(o.created_at) <= datetime('now','-15 minutes')
              AND LOWER(COALESCE(oi.fulfillment_status,'pending')) IN ('pending','processing','failed')
        `).get()?.count || 0);
        const newEnquiries = Number(db.prepare("SELECT COUNT(*) AS count FROM game_account_enquiries WHERE status = 'new'").get()?.count || 0);
        const payoutHolds = Number(db.prepare("SELECT COUNT(*) AS count FROM game_account_transactions WHERE status = 'disputed' OR refund_status = 'requested'").get()?.count || 0);
        return res.json({ success: true, counts: { stuckTopups, newEnquiries, payoutHolds } });
    } catch (error) {
        logger.error("Overview action queue failed:", error.message);
        return res.status(500).json({ success: false, message: "Unable to load the action queue." });
    }
});

app.get("/api/admin/overview-revenue", requireAdmin, (req, res) => {
    try {
        const range = String(req.query?.range || "30d");
        const allowed = new Set(["today","7d","30d","90d","all"]);
        if (!allowed.has(range)) return res.status(400).json({ success: false, message: "Invalid reporting range." });
        const from = range === "today" ? "start of day" : range === "7d" ? "-7 days" : range === "30d" ? "-30 days" : range === "90d" ? "-90 days" : null;
        const dateFilter = from === "start of day" ? "datetime(o.paid_at) >= datetime('now','start of day')" :
            from ? "datetime(o.paid_at) >= datetime('now', ?)" : "1=1";
        const topups = db.prepare(`
            SELECT COALESCE(SUM(o.amount_charged),0) AS revenue,
                   COALESCE(SUM(oi.supplier_cost_ngn * oi.quantity),0) AS supplierCost,
                   COALESCE(SUM(CASE WHEN oi.supplier_price_usd > 0 AND (oi.supplier_cost_ngn <= 0 OR oi.supplier_fx_rate IS NULL OR oi.supplier_fx_rate <= 0) THEN oi.quantity ELSE 0 END),0) AS uncostedUnits
            FROM orders o JOIN order_items oi ON oi.order_id = o.order_id
            WHERE o.amount_charged > 0 AND o.status NOT IN ('Refunded','Cancelled','Failed')
              AND o.paid_at IS NOT NULL AND ${dateFilter}
        `).get(...(from && from !== "start of day" ? [from] : []));
        const accountFilter = range === "today" ? "datetime(platform_fee_recorded_at) >= datetime('now','start of day')" :
            from ? "datetime(platform_fee_recorded_at) >= datetime('now', ?)" : "1=1";
        const account = db.prepare(`
            SELECT COALESCE(SUM(platform_fee_ngn),0) AS platformFees,
                   COUNT(*) AS transactions
            FROM game_account_transactions
            WHERE status IN ('completed','payout_released')
              AND platform_fee_recorded_at IS NOT NULL AND ${accountFilter}
        `).get(...(from && from !== "start of day" ? [from] : []));
        const topupRevenueNgn = Number(topups?.revenue || 0) / 100;
        const supplierCostNgn = Number(topups?.supplierCost || 0);
        const uncostedUnits = Number(topups?.uncostedUnits || 0);
        const rate = Number(getSetting("overview_usd_ngn_rate", "0"));
        return res.json({ success: true, range, defaultCurrency: String(getSetting("overview_default_currency","NGN")).toUpperCase() === "USD" ? "USD" : "NGN",
            usdNgnRate: Number.isFinite(rate) && rate > 0 ? rate : null,
            revenue: { topupRevenueNgn, accountMarketplaceFeeNgn: Number(account?.platformFees || 0),
                resellerMarginNgn: uncostedUnits === 0 ? topupRevenueNgn - supplierCostNgn : null,
                topupSupplierCostNgn: supplierCostNgn, uncostedUnits, accountTransactions: Number(account?.transactions || 0) } });
    } catch (error) {
        logger.error("Overview revenue split failed:", error.message);
        return res.status(500).json({ success: false, message: "Unable to calculate the revenue split." });
    }
});


/* =========================================================
   ADMIN — REPORTS & OPERATIONAL ANALYTICS
========================================================= */
app.get("/api/admin/reports", requireAdmin, (req, res) => {
    try {
        const range = String(req.query?.range || "30d");
        const allowed = new Set(["today", "7d", "30d", "90d", "all"]);
        if (!allowed.has(range)) return res.status(400).json({ success: false, message: "Invalid reporting range." });
        const modifier = range === "7d" ? "-7 days" : range === "30d" ? "-30 days" : range === "90d" ? "-90 days" : null;
        const filter = range === "today" ? "datetime(o.paid_at) >= datetime('now','start of day')" : modifier ? "datetime(o.paid_at) >= datetime('now', ?)" : "1=1";
        const params = modifier ? [modifier] : [];
        const skuRows = db.prepare(`
            SELECT oi.title AS sku, COALESCE(oi.category_id,'unmapped') AS categoryId,
                COALESCE(SUM(oi.price * oi.quantity),0) AS itemGrossNgn,
                COALESCE(SUM(oi.supplier_cost_ngn * oi.quantity),0) AS supplierCostNgn,
                COALESCE(SUM(CASE WHEN oi.supplier_price_usd > 0 AND (oi.supplier_cost_ngn <= 0 OR oi.supplier_fx_rate IS NULL OR oi.supplier_fx_rate <= 0) THEN oi.quantity ELSE 0 END),0) AS uncostedUnits,
                COALESCE(SUM(oi.quantity),0) AS units
            FROM order_items oi JOIN orders o ON o.order_id=oi.order_id
            WHERE o.amount_charged>0 AND o.status NOT IN ('Cancelled','Failed') AND o.paid_at IS NOT NULL AND ${filter}
            GROUP BY oi.title, oi.category_id ORDER BY itemGrossNgn DESC
        `).all(...params);
        const paymentRows = db.prepare(`
            SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN p.status='PAID' THEN p.amount_paid_ngn END),0) AS grossPaidNgn,
                SUM(CASE WHEN p.status='PAID' AND p.fee_ngn IS NOT NULL THEN p.fee_ngn ELSE 0 END) AS knownFeeNgn,
                SUM(CASE WHEN p.status='PAID' AND p.fee_ngn IS NOT NULL THEN 1 ELSE 0 END) AS feeRecorded,
                SUM(CASE WHEN p.status='PAID' AND p.fee_ngn IS NULL THEN 1 ELSE 0 END) AS feeMissing
            FROM monnify_transactions p JOIN orders o ON o.order_id=p.order_id
            WHERE p.status='PAID' AND p.paid_at IS NOT NULL AND ${filter}
        `).get(...params);
        const refund = db.prepare(`
            SELECT COUNT(*) AS orders, COALESCE(SUM(o.amount_charged),0)/100.0 AS refundValueNgn,
                COALESCE(SUM(costs.cost),0) AS supplierCostNgn
            FROM orders o LEFT JOIN (
                SELECT order_id, SUM(supplier_cost_ngn * quantity) AS cost FROM order_items GROUP BY order_id
            ) costs ON costs.order_id=o.order_id
            WHERE o.status='Refunded' AND o.paid_at IS NOT NULL AND ${filter}
        `).get(...params);
        const fulfillment = db.prepare(`
            SELECT COUNT(*) AS total,
                SUM(CASE WHEN LOWER(oi.fulfillment_status)='completed' THEN 1 ELSE 0 END) AS completed,
                SUM(CASE WHEN LOWER(oi.fulfillment_status)='failed' THEN 1 ELSE 0 END) AS failed,
                SUM(CASE WHEN LOWER(oi.fulfillment_status) IN ('pending','processing') THEN 1 ELSE 0 END) AS pending
            FROM order_items oi JOIN orders o ON o.order_id=oi.order_id
            WHERE o.amount_charged>0 AND o.paid_at IS NOT NULL AND ${filter}
        `).get(...params);
        const durations = db.prepare(`
            SELECT (julianday(COALESCE(so.supplier_updated_at,so.updated_at))-julianday(so.created_at))*1440.0 AS minutes
            FROM supplier_orders so JOIN orders o ON o.order_id=so.internal_order_id
            WHERE LOWER(so.supplier_status)='completed' AND so.created_at IS NOT NULL
              AND COALESCE(so.supplier_updated_at,so.updated_at) IS NOT NULL AND ${filter}
        `).all(...params).map(x=>Number(x.minutes)).filter(x=>Number.isFinite(x)&&x>=0).sort((a,b)=>a-b);
        const medianMinutes = durations.length ? (durations.length%2 ? durations[(durations.length-1)/2] : (durations[durations.length/2-1]+durations[durations.length/2])/2) : null;
        const disputes = db.prepare(`
            SELECT gat.seller_user_id, u.name AS sellerName, gat.game,
                COUNT(*) AS transactions,
                SUM(CASE WHEN gat.status='disputed' THEN 1 ELSE 0 END) AS disputed
            FROM game_account_transactions gat LEFT JOIN users u ON u.id=gat.seller_user_id
            WHERE gat.created_at >= CASE WHEN ?='today' THEN datetime('now','start of day') WHEN ?='7d' THEN datetime('now','-7 days') WHEN ?='30d' THEN datetime('now','-30 days') WHEN ?='90d' THEN datetime('now','-90 days') ELSE '0001-01-01' END
            GROUP BY gat.seller_user_id, gat.game ORDER BY disputed DESC, transactions DESC
        `).all(range,range,range,range).map(x=>({...x,transactions:Number(x.transactions||0),disputed:Number(x.disputed||0),disputeRate:Number(x.transactions||0)?Number(x.disputed||0)/Number(x.transactions):0}));
        const topBundles = [...skuRows].sort((a,b)=>Number(b.units)-Number(a.units)).slice(0,10);
        const totalItemGross = skuRows.reduce((sum,x)=>sum+Number(x.itemGrossNgn||0),0);
        const totalSupplierCost = skuRows.reduce((sum,x)=>sum+Number(x.supplierCostNgn||0),0);
        const uncostedUnits = skuRows.reduce((sum,x)=>sum+Number(x.uncostedUnits||0),0);
        return res.json({ success:true, range,
            profitLoss:{skuRows:skuRows.map(x=>({...x,provider:"Nexus",grossNgn:Number(x.itemGrossNgn||0),supplierCostNgn:Number(x.supplierCostNgn||0),grossMarginNgn:Number(x.uncostedUnits||0)?null:Number(x.itemGrossNgn||0)-Number(x.supplierCostNgn||0)})),
                itemGrossNgn:totalItemGross,supplierCostNgn:totalSupplierCost,grossMarginNgn:uncostedUnits?null:totalItemGross-totalSupplierCost,uncostedUnits},
            payments:{grossPaidNgn:Number(paymentRows?.grossPaidNgn||0),knownFeeNgn:paymentRows?.feeRecorded?Number(paymentRows.knownFeeNgn):null,feeRecorded:Number(paymentRows?.feeRecorded||0),feeMissing:Number(paymentRows?.feeMissing||0)},
            refunds:{orders:Number(refund?.orders||0),refundValueNgn:Number(refund?.refundValueNgn||0),supplierCostNgn:Number(refund?.supplierCostNgn||0)},
            operations:{total:Number(fulfillment?.total||0),completed:Number(fulfillment?.completed||0),failed:Number(fulfillment?.failed||0),pending:Number(fulfillment?.pending||0),
                successRate:Number(fulfillment?.total||0)?Number(fulfillment.completed||0)/Number(fulfillment.total):null,medianDeliveryMinutes:medianMinutes,deliverySamples:durations.length},
            disputeBySellerGame:disputes,topBundles:topBundles.map(x=>({sku:x.sku,categoryId:x.categoryId,units:Number(x.units||0),grossNgn:Number(x.itemGrossNgn||0)})),
            dataQuality:{taxRecorded:false,feeMissing:Number(paymentRows?.feeMissing||0),uncostedUnits,deliverySamples:durations.length}
        });
    } catch (error) {
        logger.error("Admin reports failed:", error.message);
        return res.status(500).json({ success:false, message:"Unable to calculate reports from current records." });
    }
});

app.get("/api/admin/command-center", requireAdmin, async (req, res) => {
    const checkedAt = new Date().toISOString();
    let nexus = { status: "unavailable", checkedAt };
    try {
        await createNexusProductionClient().getBalance();
        nexus = { status: "healthy", checkedAt };
    } catch (error) {
        nexus = { status: "unavailable", checkedAt, errorCode: error.errorCode || "NEXUS_UNAVAILABLE" };
    }

    const production = process.env.NODE_ENV === "production";
    const webhookPathConfigured = Boolean(String(process.env.MONNIFY_WEBHOOK_PATH_SECRET || "").trim());
    const signedWebhookReady = process.env.MONNIFY_WEBHOOK_RAW_BODY_HMAC_CONFIRMED === "true" &&
        Boolean(String(process.env.MONNIFY_SECRET_KEY || "").trim());
    const unsignedSandboxReady = !production && process.env.MONNIFY_ALLOW_UNSIGNED_SANDBOX_WEBHOOKS === "true";
    const webhookConfigured = webhookPathConfigured && (production ? signedWebhookReady : (signedWebhookReady || unsignedSandboxReady));
    let webhook = { status: webhookConfigured ? "configured" : "not_configured", mode: production ? "production" : "sandbox", lastReceivedAt: null, received24h: 0 };
    try {
        const table = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'monnify_webhook_events'").get();
        if (table) {
            const stats = db.prepare("SELECT MAX(received_at) AS lastReceivedAt, COUNT(*) AS received24h FROM monnify_webhook_events WHERE received_at >= datetime('now', '-1 day')").get();
            const latest = db.prepare("SELECT MAX(received_at) AS lastReceivedAt FROM monnify_webhook_events").get();
            webhook.lastReceivedAt = latest?.lastReceivedAt || null;
            webhook.received24h = Number(stats?.received24h || 0);
        }
    } catch (error) {
        webhook.status = "unknown";
    }

    let fulfillment = { averageMinutes: null, sampleSize: 0 };
    try {
        const table = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'supplier_orders'").get();
        if (table) {
            const stats = db.prepare(`
                SELECT AVG((julianday(supplier_updated_at) - julianday(created_at)) * 1440) AS averageMinutes,
                       COUNT(*) AS sampleSize
                FROM supplier_orders
                WHERE supplier_status = 'completed'
                  AND supplier_updated_at IS NOT NULL
                  AND julianday(supplier_updated_at) >= julianday(created_at)
            `).get();
            fulfillment = {
                averageMinutes: stats?.averageMinutes == null ? null : Number(stats.averageMinutes),
                sampleSize: Number(stats?.sampleSize || 0)
            };
        }
    } catch (error) {
        fulfillment = { averageMinutes: null, sampleSize: 0 };
    }

    return res.json({ success: true, checkedAt, nexus, webhook, fulfillment });
});

app.get("/api/admin/nexus/orders", requireAdmin, (req, res) => {
    const orders = db.prepare("SELECT id, internal_order_id, order_item_id, external_id, nexus_order_id, product_id, amount, max_total_price, supplier_status, error_code, supplier_updated_at, created_at, updated_at FROM supplier_orders ORDER BY created_at DESC LIMIT 200").all();
    return res.json({ success: true, orders });
});

app.get("/api/admin/nexus/webhook-events", requireAdmin, (req, res) => {
    const events = db.prepare("SELECT id, event_type, nexus_order_id, external_id, supplier_status, error_code, supplier_updated_at, processing_status, received_at, processed_at FROM supplier_webhook_events ORDER BY received_at DESC LIMIT 200").all();
    return res.json({ success: true, events });
});

app.post("/api/admin/nexus/orders/:externalId/reconcile", requireAdmin, async (req, res) => {
    try {
        const externalId = String(req.params.externalId || "").trim();
        if (!externalId || externalId.length > 160) return res.status(400).json({ success: false, message: "Invalid supplier external ID." });
        if (!db.prepare("SELECT id FROM supplier_orders WHERE external_id = ?").get(externalId)) {
            const manualIntent = db.prepare("SELECT order_id, supplier_status FROM admin_manual_orders WHERE external_id = ?").get(externalId);
            if (manualIntent?.supplier_status === "submitting") {
                updateManualOrderSubmission(db, {
                    orderId: manualIntent.order_id, actorUserId: req.session.userId,
                    status: "failed", errorCode: "SUPPLIER_RECORD_MISSING",
                    action: "submission_abandoned",
                    note: "No supplier-order intent record exists, so the Nexus request was not started."
                });
                return res.json({ success: true, order: { status: "failed" }, message: "No supplier request was started. The incomplete manual intent was safely closed." });
            }
            return res.status(404).json({ success: false, message: "Supplier order not found." });
        }
        const nexus = createNexusProductionClient();
        const response = await nexus.getOrderByExternalId(externalId);
        const result = applyNexusOrderSnapshot(db, externalId, response);
        if (!result.matched) return res.status(404).json({ success: false, message: "No matching Nexus order was returned." });
        if (result.applied) {
            const recoverySupplier = db.prepare("SELECT order_item_id FROM supplier_orders WHERE external_id = ?").get(externalId);
            if (recoverySupplier?.order_item_id && result.order.status !== "pending") {
                db.prepare("DELETE FROM admin_order_recovery_locks WHERE order_item_id = ? AND external_id = ?").run(recoverySupplier.order_item_id, externalId);
            }
            const manual = db.prepare("SELECT order_id FROM admin_manual_orders WHERE external_id = ?").get(externalId);
            if (manual) updateManualOrderSubmission(db, {
                orderId: manual.order_id, actorUserId: req.session.userId,
                nexusOrderId: String(result.order.id), status: result.order.status,
                errorCode: result.order.errorCode || null,
                action: "supplier_status_reconciled",
                note: "Supplier status refreshed from the existing Nexus external ID."
            });
        }
        return res.json({ success: true, applied: result.applied, stale: Boolean(result.stale), order: {
            id: String(result.order.id), externalId: result.order.externalId,
            status: result.order.status, updatedAt: result.order.updatedAt,
            errorCode: result.order.errorCode || null
        }});
    } catch (error) {
        logger.error("Nexus order reconciliation failed:", error.errorCode || error.status || error.name);
        return res.status(502).json({ success: false, errorCode: error.errorCode || "NEXUS_RECONCILIATION_FAILED", message: "Unable to reconcile the Nexus order. Check the supplier order and retry safely." });
    }
});

/* =========================================================
   CUSTOMER SUBMIT COMPLAINT
========================================================= */

app.post("/complaints", requireLogin, (req, res) => {
    try {
        const { orderId, message } = req.body;
        const cleanOrderId = String(orderId || "").trim();
        const cleanMessage = String(message || "").trim();

        if (!cleanOrderId) return res.status(400).json({ success: false, message: "Order ID is required." });
        if (!cleanMessage) return res.status(400).json({ success: false, message: "Please describe your complaint." });
        if (cleanMessage.length < 10) return res.status(400).json({ success: false, message: "Please provide more details about the problem." });

        const order = db.prepare(`SELECT order_id, user_id, status FROM orders WHERE order_id = ?`).get(cleanOrderId);
        if (!order) return res.status(404).json({ success: false, message: "Order not found." });

        if (Number(order.user_id) !== Number(req.session.userId)) {
            return res.status(403).json({ success: false, message: "You can only complain about your own orders." });
        }

        const orderItems = db.prepare(`SELECT fulfillment_status FROM order_items WHERE order_id = ?`).all(cleanOrderId);
        const displayStatus = computeOrderDisplayStatus(order, orderItems);

        const allowedStatuses = ["Failed", "Cancelled"];
        if (!allowedStatuses.includes(displayStatus)) {
            return res.status(400).json({ success: false, message: "A complaint can only be submitted for a failed or cancelled order." });
        }

        const currentUser = db.prepare(`SELECT name FROM users WHERE id = ?`).get(req.session.userId);
        const now = new Date().toISOString();

        const existingComplaint = db.prepare(`SELECT id, status FROM complaints WHERE user_id = ? AND order_id = ?`).get(req.session.userId, cleanOrderId);

        let complaintId;

        if (existingComplaint) {
            complaintId = existingComplaint.id;

            db.prepare(`UPDATE complaints SET updated_at = ?, status = 'Open' WHERE id = ?`).run(now, complaintId);

            db.prepare(`
                INSERT INTO complaint_messages (complaint_id, sender_role, sender_name, message, created_at)
                VALUES (?, 'customer', ?, ?, ?)
            `).run(complaintId, currentUser?.name || "Customer", cleanMessage, now);

            console.log(`Complaint #${complaintId} continued for ${cleanOrderId}`);

        } else {
            const result = db.prepare(`
                INSERT INTO complaints (user_id, order_id, message, status, admin_response, refund_status, created_at, updated_at)
                VALUES (@user_id, @order_id, @message, @status, @admin_response, @refund_status, @created_at, @updated_at)
            `).run({
                user_id: req.session.userId,
                order_id: cleanOrderId,
                message: cleanMessage,
                status: "Open",
                admin_response: null,
                refund_status: "Not Requested",
                created_at: now,
                updated_at: now
            });

            complaintId = result.lastInsertRowid;

            db.prepare(`
                INSERT INTO complaint_messages (complaint_id, sender_role, sender_name, message, created_at)
                VALUES (?, 'customer', ?, ?, ?)
            `).run(complaintId, currentUser?.name || "Customer", cleanMessage, now);

            console.log(`Complaint created: #${complaintId} for ${cleanOrderId}`);
        }

        return res.status(201).json({
            success: true,
            message: "Complaint submitted successfully.",
            complaintId: complaintId,
            complaint: {
                id: complaintId,
                orderId: cleanOrderId,
                message: cleanMessage,
                status: "Open",
                refundStatus: "Not Requested",
                createdAt: now
            }
        });
    } catch (error) {
        console.error("Complaint submission error:", error);
        return res.status(500).json({ success: false, message: "Unable to submit complaint." });
    }
});

/* =========================================================
   GET CUSTOMER COMPLAINTS
========================================================= */

app.get("/complaints", requireLogin, (req, res) => {
    try {
        const complaints = db.prepare(`
            SELECT id, order_id, message, status, admin_response, refund_status, created_at, updated_at
            FROM complaints WHERE user_id = ? ORDER BY created_at DESC
        `).all(req.session.userId);

        return res.json({
            success: true,
            complaints: complaints.map(complaint => ({
                id: complaint.id,
                orderId: complaint.order_id,
                message: complaint.message,
                status: complaint.status,
                adminResponse: complaint.admin_response,
                refundStatus: complaint.refund_status,
                createdAt: complaint.created_at,
                updatedAt: complaint.updated_at
            }))
        });
    } catch (error) {
        console.error("Could not load customer complaints:", error);
        return res.status(500).json({ success: false, message: "Unable to load complaints." });
    }
});

/* =========================================================
   GET COMPLAINT FOR A SPECIFIC ORDER (customer)
========================================================= */

app.get("/complaints/by-order/:orderId", requireLogin, (req, res) => {
    try {
        const orderId = String(req.params.orderId || "").trim();

        const complaint = db.prepare(`
            SELECT id, order_id, status, refund_status, created_at
            FROM complaints WHERE user_id = ? AND order_id = ?
        `).get(req.session.userId, orderId);

        if (!complaint) {
            return res.json({ success: true, complaint: null });
        }

        return res.json({
            success: true,
            complaint: {
                id: complaint.id,
                orderId: complaint.order_id,
                status: complaint.status,
                refundStatus: complaint.refund_status,
                createdAt: complaint.created_at
            }
        });
    } catch (error) {
        console.error("Could not look up complaint by order:", error);
        return res.status(500).json({ success: false, message: "Unable to look up complaint." });
    }
});

/* =========================================================
   SUPPORT CHAT — GET MY ACTIVE CONVERSATION (customer)
========================================================= */

app.get("/api/support/conversation", requireLogin, requireCustomerFeature("support"), (req, res) => {
    try {
        const conversation = db.prepare(`
            SELECT id, order_id, status, refund_status, created_at
            FROM support_conversations
            WHERE user_id = ?
            ORDER BY updated_at DESC, created_at DESC
            LIMIT 1
        `).get(req.session.userId);

        if (!conversation) {
            return res.json({ success: true, conversation: null, messages: [] });
        }

        const messages = db.prepare(`
            SELECT sender_role, sender_name, message, created_at
            FROM support_messages
            WHERE conversation_id = ?
            ORDER BY created_at ASC, id ASC
        `).all(conversation.id);

        return res.json({
            success: true,
            conversation: {
                id: conversation.id,
                orderId: conversation.order_id,
                status: conversation.status,
                createdAt: conversation.created_at
            },
            messages
        });
    } catch (error) {
        console.error("Could not load support conversation:", error);
        return res.status(500).json({ success: false, message: "Unable to load conversation." });
    }
});

/* =========================================================
   SUPPORT CHAT — SEND MESSAGE (customer)
========================================================= */

app.post("/api/support/conversation", requireLogin, requireCustomerFeature("support"), supportMessageLimiter, (req, res) => {
    try {
        const cleanMessage = String(req.body?.message || "").trim();
        const orderId = req.body?.orderId ? String(req.body.orderId).trim() : null;

        if (!cleanMessage) {
            return res.status(400).json({ success: false, message: "Message cannot be empty." });
        }
        if (cleanMessage.length > 3000) return res.status(400).json({ success: false, message: "Message must be 3,000 characters or fewer." });
        if (orderId) {
            const relatedOrder = db.prepare(`SELECT order_id, user_id FROM orders WHERE order_id = ?`).get(orderId);
            if (!relatedOrder) return res.status(404).json({ success: false, message: "The linked order was not found." });
            if (Number(relatedOrder.user_id) !== Number(req.session.userId)) return res.status(403).json({ success: false, message: "You can only link your own orders to support." });
        }

        const now = new Date().toISOString();
        const currentUser = db.prepare(`SELECT name FROM users WHERE id = ?`).get(req.session.userId);

        let conversation = db.prepare(`
            SELECT id FROM support_conversations
            WHERE user_id = ? AND status = 'Open'
            ORDER BY updated_at DESC, created_at DESC
            LIMIT 1
        `).get(req.session.userId);

        let conversationId;

        if (conversation) {
            conversationId = conversation.id;
            db.prepare(`UPDATE support_conversations SET updated_at = ?, order_id = COALESCE(order_id, ?) WHERE id = ?`).run(now, orderId, conversationId);
        } else {
            const result = db.prepare(`
                INSERT INTO support_conversations (user_id, order_id, status, refund_status, created_at, updated_at)
                VALUES (?, ?, 'Open', 'Not Requested', ?, ?)
            `).run(req.session.userId, orderId, now, now);
            conversationId = result.lastInsertRowid;
        }

        db.prepare(`
            INSERT INTO support_messages (conversation_id, sender_role, sender_name, message, created_at)
            VALUES (?, 'customer', ?, ?, ?)
        `).run(conversationId, currentUser?.name || "Customer", cleanMessage, now);

        return res.status(201).json({
            success: true,
            conversationId
        });
    } catch (error) {
        console.error("Could not send support message:", error);
        return res.status(500).json({ success: false, message: "Unable to send message." });
    }
});

/* =========================================================
   GET MESSAGES FOR A COMPLAINT (customer)
========================================================= */
app.get("/complaints/:id/messages", requireLogin, (req, res) => {
    try {
        const complaintId = Number(req.params.id);

        const complaint = db.prepare(`SELECT id, user_id FROM complaints WHERE id = ?`).get(complaintId);
        if (!complaint) return res.status(404).json({ success: false, message: "Complaint not found." });
        if (Number(complaint.user_id) !== Number(req.session.userId)) {
            return res.status(403).json({ success: false, message: "Not your complaint." });
        }

        const messages = db.prepare(`
            SELECT sender_role, sender_name, message, created_at
            FROM complaint_messages
            WHERE complaint_id = ?
            ORDER BY created_at ASC
        `).all(complaintId);

        return res.json({ success: true, messages });
    } catch (error) {
        console.error("Could not load complaint messages:", error);
        return res.status(500).json({ success: false, message: "Unable to load messages." });
    }
});

/* =========================================================
   SEND MESSAGE AS CUSTOMER
========================================================= */

app.post("/complaints/:id/messages", requireLogin, (req, res) => {
    try {
        const complaintId = Number(req.params.id);
        const cleanMessage = String(req.body?.message || "").trim();

        if (!cleanMessage) return res.status(400).json({ success: false, message: "Message cannot be empty." });

        const complaint = db.prepare(`SELECT id, user_id, status FROM complaints WHERE id = ?`).get(complaintId);
        if (!complaint) return res.status(404).json({ success: false, message: "Complaint not found." });
        if (Number(complaint.user_id) !== Number(req.session.userId)) {
            return res.status(403).json({ success: false, message: "Not your complaint." });
        }

        const currentUser = db.prepare(`SELECT name FROM users WHERE id = ?`).get(req.session.userId);
        const now = new Date().toISOString();

        db.prepare(`
            INSERT INTO complaint_messages (complaint_id, sender_role, sender_name, message, created_at)
            VALUES (?, 'customer', ?, ?, ?)
        `).run(complaintId, currentUser?.name || "Customer", cleanMessage, now);

        db.prepare(`UPDATE complaints SET updated_at = ? WHERE id = ?`).run(now, complaintId);

        return res.json({ success: true, message: "Message sent." });
    } catch (error) {
        console.error("Could not send complaint message:", error);
        return res.status(500).json({ success: false, message: "Unable to send message." });
    }
});

/* =========================================================
   ADMIN — GET MESSAGES FOR A COMPLAINT
========================================================= */

app.get("/api/admin/complaints/:id/messages", requireAdmin, (req, res) => {
    try {
        const complaintId = Number(req.params.id);

        const messages = db.prepare(`
            SELECT sender_role, sender_name, message, created_at
            FROM complaint_messages
            WHERE complaint_id = ?
            ORDER BY created_at ASC
        `).all(complaintId);

        return res.json({ success: true, messages });
    } catch (error) {
        console.error("Could not load admin complaint messages:", error);
        return res.status(500).json({ success: false, message: "Unable to load messages." });
    }
});

/* =========================================================
   ADMIN — SEND MESSAGE
========================================================= */

app.post("/api/admin/complaints/:id/messages", requireAdmin, (req, res) => {
    try {
        const complaintId = Number(req.params.id);
        const cleanMessage = String(req.body?.message || "").trim();

        if (!cleanMessage) return res.status(400).json({ success: false, message: "Message cannot be empty." });

        const complaint = db.prepare(`SELECT id FROM complaints WHERE id = ?`).get(complaintId);
        if (!complaint) return res.status(404).json({ success: false, message: "Complaint not found." });

        const now = new Date().toISOString();

        db.prepare(`
            INSERT INTO complaint_messages (complaint_id, sender_role, sender_name, message, created_at)
            VALUES (?, 'admin', 'Hiro Store Support', ?, ?)
        `).run(complaintId, cleanMessage, now);

        db.prepare(`UPDATE complaints SET updated_at = ? WHERE id = ?`).run(now, complaintId);

        return res.json({ success: true, message: "Message sent." });
    } catch (error) {
        console.error("Could not send admin complaint message:", error);
        return res.status(500).json({ success: false, message: "Unable to send message." });
    }
});

/* =========================================================
   ADMIN — GET ALL COMPLAINTS
========================================================= */

app.get("/api/admin/complaints", requireAdmin, (req, res) => {
    try {
        const complaints = db.prepare(`
            SELECT
                c.id, c.order_id, c.message, c.status,
                c.admin_response, c.refund_status,
                c.created_at, c.updated_at,
                u.email AS customer_email
            FROM complaints c
            LEFT JOIN users u ON c.user_id = u.id
            ORDER BY c.created_at DESC
        `).all();

        return res.json({
            success: true,
            complaints: complaints.map(c => ({
                id: c.id,
                orderId: c.order_id,
                customerEmail: c.customer_email,
                message: c.message,
                status: c.status,
                adminResponse: c.admin_response,
                refundStatus: c.refund_status,
                createdAt: c.created_at,
                updatedAt: c.updated_at
            }))
        });
    } catch (error) {
        console.error("Could not load admin complaints:", error);
        return res.status(500).json({ success: false, message: "Unable to load complaints." });
    }
});

/* =========================================================
   ADMIN — RESPOND TO / UPDATE A COMPLAINT
========================================================= */

app.patch("/api/admin/complaints/:id", requireAdmin, (req, res) => {
    try {
        const complaintId = Number(req.params.id);
        const status = String(req.body?.status || "").trim();
        const adminResponse = String(req.body?.adminResponse || "").trim();
        const refundStatus = String(req.body?.refundStatus || "").trim();

        const allowedStatuses = ["Open", "Resolved", "Rejected"];
        const allowedRefundStatuses = ["Not Requested", "Pending", "Refunded", "Denied"];

        if (!allowedStatuses.includes(status)) {
            return res.status(400).json({ success: false, message: "Invalid complaint status." });
        }
        if (!allowedRefundStatuses.includes(refundStatus)) {
            return res.status(400).json({ success: false, message: "Invalid refund status." });
        }

        const existing = db.prepare(`SELECT id FROM complaints WHERE id = ?`).get(complaintId);
        if (!existing) {
            return res.status(404).json({ success: false, message: "Complaint not found." });
        }

        const now = new Date().toISOString();

        db.prepare(`
            UPDATE complaints
            SET status = ?, admin_response = ?, refund_status = ?, updated_at = ?
            WHERE id = ?
        `).run(status, adminResponse || null, refundStatus, now, complaintId);

        console.log(`Complaint #${complaintId} updated by admin: ${status}`);

        return res.json({ success: true, message: "Complaint updated." });
    } catch (error) {
        console.error("Could not update complaint:", error);
        return res.status(500).json({ success: false, message: "Unable to update complaint." });
    }
});

/* =========================================================
   ADMIN — SUPPORT CHAT: LIST CONVERSATIONS
========================================================= */

app.get("/api/admin/support/conversations", requireAdmin, (req, res) => {
    try {
        const conversations = db.prepare(`
            SELECT
                sc.id, sc.user_id, sc.order_id, sc.status, sc.refund_status, sc.created_at, sc.updated_at,
                u.name AS customer_name, u.email AS customer_email,
                (SELECT message FROM support_messages WHERE conversation_id = sc.id ORDER BY created_at DESC, id DESC LIMIT 1) AS last_message
            FROM support_conversations sc
            INNER JOIN users u ON u.id = sc.user_id
            ORDER BY sc.updated_at DESC
        `).all();

        return res.json({
            success: true,
            conversations: conversations.map(c => ({
                id: c.id,
                userId: c.user_id,
                orderId: c.order_id,
                status: c.status,
                refundStatus: c.refund_status,
                customerName: c.customer_name,
                customerEmail: c.customer_email,
                lastMessage: c.last_message,
                createdAt: c.created_at,
                updatedAt: c.updated_at
            }))
        });
    } catch (error) {
        console.error("Could not load support conversations:", error);
        return res.status(500).json({ success: false, message: "Unable to load conversations." });
    }
});

/* =========================================================
   ADMIN — SUPPORT CHAT: GET MESSAGES FOR A CONVERSATION
========================================================= */

app.get("/api/admin/support/conversations/:id/messages", requireAdmin, (req, res) => {
    try {
        const conversationId = Number(req.params.id);
        if (!Number.isSafeInteger(conversationId) || conversationId < 1) {
            return res.status(400).json({ success: false, message: "Invalid conversation ID." });
        }
        const conversation = db.prepare("SELECT id FROM support_conversations WHERE id = ?").get(conversationId);
        if (!conversation) return res.status(404).json({ success: false, message: "Conversation not found." });

        const messages = db.prepare(`
            SELECT sender_role, sender_name, message, created_at
            FROM support_messages
            WHERE conversation_id = ?
            ORDER BY created_at ASC, id ASC
        `).all(conversationId);

        return res.json({ success: true, messages });
    } catch (error) {
        console.error("Could not load conversation messages:", error);
        return res.status(500).json({ success: false, message: "Unable to load messages." });
    }
});

/* =========================================================
   ADMIN — SUPPORT CHAT: SEND REPLY
========================================================= */

app.post("/api/admin/support/conversations/:id/messages", requireAdmin, supportMessageLimiter, (req, res) => {
    try {
        const conversationId = Number(req.params.id);
        const cleanMessage = String(req.body?.message || "").trim();

        if (!Number.isSafeInteger(conversationId) || conversationId < 1) {
            return res.status(400).json({ success: false, message: "Invalid conversation ID." });
        }
        if (!cleanMessage) {
            return res.status(400).json({ success: false, message: "Message cannot be empty." });
        }
        if (cleanMessage.length > 3000) {
            return res.status(400).json({ success: false, message: "Message must be 3,000 characters or fewer." });
        }

        const conversation = db.prepare(`SELECT id FROM support_conversations WHERE id = ?`).get(conversationId);
        if (!conversation) {
            return res.status(404).json({ success: false, message: "Conversation not found." });
        }

        const now = new Date().toISOString();

        db.prepare(`
            INSERT INTO support_messages (conversation_id, sender_role, sender_name, message, created_at)
            VALUES (?, 'admin', 'Hiro Store Support', ?, ?)
        `).run(conversationId, cleanMessage, now);

        db.prepare(`UPDATE support_conversations SET status = 'Open', updated_at = ? WHERE id = ?`).run(now, conversationId);

        return res.json({ success: true, message: "Reply sent." });
    } catch (error) {
        console.error("Could not send admin reply:", error);
        return res.status(500).json({ success: false, message: "Unable to send reply." });
    }
});

/* =========================================================
   ADMIN — SUPPORT CHAT: RESOLVE CONVERSATION
========================================================= */

app.patch("/api/admin/support/conversations/:id", requireAdmin, (req, res) => {
    try {
        const conversationId = Number(req.params.id);
        const status = String(req.body?.status || "").trim();
        const allowedStatuses = ["Open", "Resolved"];

        if (!allowedStatuses.includes(status)) {
            return res.status(400).json({ success: false, message: "Invalid status." });
        }

        const existing = db.prepare(`SELECT id FROM support_conversations WHERE id = ?`).get(conversationId);
        if (!existing) {
            return res.status(404).json({ success: false, message: "Conversation not found." });
        }

        const now = new Date().toISOString();
        db.prepare(`UPDATE support_conversations SET status = ?, updated_at = ? WHERE id = ?`).run(status, now, conversationId);

        return res.json({ success: true, message: "Conversation updated." });
    } catch (error) {
        console.error("Could not update conversation:", error);
        return res.status(500).json({ success: false, message: "Unable to update conversation." });
    }
});

/* =========================================================
   HOME
========================================================= */
app.get("/api/health", (req, res) => {
    res.json({ success: true, message: "Hiro Store API is running." });
});

/*========================================================
   STORE ANNOUNCEMENT
========================================================= */
app.get("/api/store/public-settings", (req, res) => {
    try {
        return res.json({
            success: true,

            announcement: getSetting("store_announcement_enabled", "1") === "1" ? getSetting("store_announcement", "") : "",

        });

    } catch (error) {
        logger.error(
            "Public store settings error:",
            error.message
        );

        return res.status(500).json({
            success: false,
            announcement: "",
        });
    }
});


/* Production-only MLBB player verification. Never accepts a client-supplied supplier host or product ID. */
app.post("/api/player/verify", playerCheckLimiter, async (req, res) => {
    try {
        const categoryId = String(req.body?.categoryId || "").trim();
        const offerId = String(req.body?.offerId || "").trim();
        const playerId = String(req.body?.playerFields?.player_id || "").trim();
        const serverId = String(req.body?.playerFields?.server_id || req.body?.playerFields?.server || "").trim();
        if (!PUBLIC_MLBB_CATEGORIES.has(categoryId) || !offerId || !/^[0-9]{4,20}$/.test(playerId) || !/^[0-9]{1,8}$/.test(serverId)) {
            return res.status(400).json({ success: false, verified: false, message: "Enter a valid Player ID and Zone ID." });
        }
        const productCategoryIds = categoryId === "mobile_legends_singapore_malaysia"
            ? ["mobile_legends_malaysia", "mobile_legends_sgmy", "mobile_legends_singapore"]
            : [categoryId];
        const product = db.prepare(`
            SELECT nexus_product_id AS nexusProductId, nexus_delivery_data_json AS deliveryDataJson,
                   available, nexus_supplier_availability_confirmed AS supplierAvailabilityConfirmed,
                   nexus_release_confirmed AS releaseConfirmed, nexus_region_confirmed AS regionConfirmed,
                   nexus_fulfilment_confirmed AS fulfilmentConfirmed
            FROM products WHERE category_id IN (${productCategoryIds.map(() => "?").join(",")}) AND offer_id=? LIMIT 1
        `).get(...productCategoryIds, offerId);
        if (!product || Number(product.available) !== 1 || !product.nexusProductId) {
            return res.status(409).json({ success: false, verified: false, message: "Player verification is not available for this pack yet." });
        }
        const deliveryTemplate = (() => { try { return product.deliveryDataJson ? JSON.parse(product.deliveryDataJson) : null; } catch { return null; } })();
        const deliveryData = {};
        if (Array.isArray(deliveryTemplate)) {
            for (const field of deliveryTemplate) {
                const key = String(field?.id || "").trim();
                if (!key) continue;
                if (key === "player_id") deliveryData[key] = playerId;
                else if (key === "server" || key === "server_id" || key === "zone_id") deliveryData[key] = serverId;
                else if (req.body?.playerFields?.[key] != null) deliveryData[key] = String(req.body.playerFields[key]).trim();
                else if (field.required !== false) return res.status(409).json({ success: false, verified: false, message: "This pack requires additional player details that are not configured in the storefront." });
            }
        } else if (deliveryTemplate && typeof deliveryTemplate === "object") {
            Object.assign(deliveryData, deliveryTemplate, { player_id: playerId, server: serverId });
            delete deliveryData.server_id;
        } else {
            return res.status(409).json({ success: false, verified: false, message: "This pack's player verification format is not configured." });
        }
        if (!deliveryData.player_id || !(deliveryData.server || deliveryData.server_id || deliveryData.zone_id)) {
            return res.status(409).json({ success: false, verified: false, message: "This pack does not have the required Player ID and Zone ID fields configured." });
        }
        const client = createNexusProductionPlayerCheckClient();
        const result = await client.checkPlayer(String(product.nexusProductId), deliveryData);
        const status = String(result?.status || "").toLowerCase();
        const nickname = String(result?.username || result?.nickname || result?.playerName || "").trim();
        if (status !== "verified" || !nickname) {
            return res.status(422).json({ success: false, verified: false, status: status || "unverified", message: "We couldn't confirm this player. Check the Player ID and Zone ID, then try again." });
        }
        return res.json({ success: true, verified: true, nickname, status: "verified" });
    } catch (error) {
        logger.error("Production Nexus player verification failed:", error.message);
        return res.status(502).json({ success: false, verified: false, message: "Player verification is temporarily unavailable. Please try again." });
    }
});

/* Public MLBB catalogue: allowlisted region destinations. Only active, priced DB offers are returned. */
const PUBLIC_MLBB_CATEGORIES = new Set(["mobile_legends_global","mobile_legends_philippines","mobile_legends_indonesia","mobile_legends_singapore_malaysia","mobile_legends_malaysia","mobile_legends_sgmy","mobile_legends_singapore","mobile_legends_brazil","mobile_legends_russia","mobile_legends_turkey","mobile_legends_united_states","mobile_legends_vietnam","mobile_legends_code_products","mobile_legends_unassigned"]);
app.get("/api/products", (req, res) => {
    try {
        const category = String(req.query.category || "mobile_legends_global").trim();
        if (!PUBLIC_MLBB_CATEGORIES.has(category)) {
            return res.status(400).json({ success: false, message: "Unknown or unavailable game region." });
        }
        const categoryIds = category === "mobile_legends_singapore_malaysia"
            ? ["mobile_legends_malaysia", "mobile_legends_sgmy", "mobile_legends_singapore"]
            : [category];
        const placeholders = categoryIds.map(() => "?").join(", ");
        const products = db.prepare(`
            SELECT id, category_id AS sourceCategoryId, offer_id AS offerId, title,
                   supplier_note AS supplierNote, region_restriction AS regionRestriction,
                   retail_price_ngn AS retailPriceNgn, available,
                   nexus_product_id AS nexusProductId,
                   nexus_amount_type_json AS amountTypeJson,
                   nexus_country_policy_json AS countryPolicyJson,
                   nexus_region_confirmed AS regionConfirmed,
                   nexus_source_category_id AS nexusSourceCategoryId,
                   created_at AS createdAt, updated_at AS updatedAt
            FROM products WHERE category_id IN (${placeholders}) AND (available = 1 OR nexus_product_id IS NOT NULL) ORDER BY id ASC
        `).all(...categoryIds).map(product => ({
            ...product,
            categoryId: category,
            regionConfirmed: Boolean(product.regionConfirmed),
            countryPolicy: (() => { try { return product.countryPolicyJson ? JSON.parse(product.countryPolicyJson) : null; } catch { return null; } })(),
            amountType: (() => { try { return product.amountTypeJson ? JSON.parse(product.amountTypeJson) : null; } catch { return null; } })()
        }));
        return res.json({ success: true, products });
    } catch (error) {
        logger.error("Could not load MLBB catalogue:", error.message);
        return res.status(500).json({ success: false, message: "Unable to load products." });
    }
});

/* =========================================================
   STORE STATUS
========================================================= */

app.get("/api/store-status", (req, res) => {
    res.json({
        success: true,
        maintenanceMode: getSetting("maintenance_mode", "0") === "1"
    });
});

function computeOrderDisplayStatus(order, items) {
    const orderStatus = order.status || "Pending";

    // Admin-set terminal states always win — never overridden by
    // per-item fulfillment tracking, which reflects delivery progress,
    // not refunds/cancellations/manual completion decided by admin.
    const adminOverrideStatuses = ["Completed", "Refunded", "Cancelled"];
    if (adminOverrideStatuses.includes(orderStatus)) {
        return orderStatus;
    }

    const fulfillmentStatuses = items.map(
        item => String(item.fulfillment_status || "Pending")
    );

    let displayStatus = orderStatus;

    if (fulfillmentStatuses.length) {
        if (fulfillmentStatuses.some(status => status === "Review Required")) {
            displayStatus = "Review Required";
        } else if (fulfillmentStatuses.some(status => status === "Failed")) {
            displayStatus = "Failed";
        } else if (
            fulfillmentStatuses.every(status => status === "Completed")
        ) {
            displayStatus = "Completed";
        } else if (
            fulfillmentStatuses.some(status => status === "Processing")
        ) {
            displayStatus = "Processing";
        } else {
            displayStatus = "Pending";
        }
    }

    return displayStatus;
}
/* =========================================================
   CUSTOMER — WISHLIST
========================================================= */
app.get("/api/account/wishlist", requireLogin, requireCustomerFeature("wishlist"), (req, res) => {
    const items = db.prepare(`SELECT w.id, w.category_id AS categoryId, w.offer_id AS offerId,
        p.title, p.retail_price_ngn AS retailPriceNgn, p.available, w.created_at AS createdAt
        FROM wishlists w LEFT JOIN products p ON p.category_id = w.category_id AND p.offer_id = w.offer_id
        WHERE w.user_id = ? ORDER BY w.created_at DESC`).all(req.session.userId);
    return res.json({ success: true, items });
});

app.post("/api/account/wishlist", requireLogin, requireCustomerFeature("wishlist"), (req, res) => {
    const categoryId = String(req.body?.categoryId || "").trim();
    const offerId = String(req.body?.offerId || "").trim();
    if (!getCategory(categoryId) || !offerId) return res.status(400).json({ success: false, message: "Choose a valid game offer." });
    const product = db.prepare(`SELECT id FROM products WHERE category_id = ? AND offer_id = ?`).get(categoryId, offerId);
    if (!product) return res.status(404).json({ success: false, message: "Offer not found." });
    db.prepare(`INSERT OR IGNORE INTO wishlists (user_id, category_id, offer_id, created_at) VALUES (?, ?, ?, ?)`)
        .run(req.session.userId, categoryId, offerId, new Date().toISOString());
    return res.json({ success: true, message: "Added to your wishlist." });
});

app.delete("/api/account/wishlist/:id", requireLogin, requireCustomerFeature("wishlist"), (req, res) => {
    const id = Number(req.params.id);
    const result = db.prepare(`DELETE FROM wishlists WHERE id = ? AND user_id = ?`).run(id, req.session.userId);
    if (!result.changes) return res.status(404).json({ success: false, message: "Wishlist item not found." });
    return res.json({ success: true, message: "Removed from your wishlist." });
});

/* =========================================================
   CUSTOMER — SAVED GAME ACCOUNTS
========================================================= */
app.get("/api/account/game-accounts", requireLogin, requireCustomerFeature("game_accounts"), (req, res) => {
    const accounts = db.prepare(`SELECT id, category_id AS categoryId, label, fields_json AS fieldsJson, created_at AS createdAt, updated_at AS updatedAt
        FROM saved_game_accounts WHERE user_id = ? ORDER BY updated_at DESC`).all(req.session.userId).map(account => ({ ...account, fields: JSON.parse(account.fieldsJson || "{}") }));
    return res.json({ success: true, accounts });
});

app.post("/api/account/game-accounts", requireLogin, requireCustomerFeature("game_accounts"), (req, res) => {
    try {
        const categoryId = String(req.body?.categoryId || "").trim();
        const label = String(req.body?.label || "").trim().slice(0, 60);
        const fields = normalizePlayerFields(categoryId, req.body?.fields || {});
        if (!label) return res.status(400).json({ success: false, message: "Give this saved account a name." });
        const now = new Date().toISOString();
        const result = db.prepare(`INSERT INTO saved_game_accounts (user_id, category_id, label, fields_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`)
            .run(req.session.userId, categoryId, label, JSON.stringify(fields), now, now);
        return res.status(201).json({ success: true, id: result.lastInsertRowid, message: "Game account saved." });
    } catch (error) {
        return res.status(400).json({ success: false, message: error.message || "Unable to save game account." });
    }
});

app.patch("/api/account/game-accounts/:id", requireLogin, requireCustomerFeature("game_accounts"), (req, res) => {
    try {
        const id = Number(req.params.id);
        const existing = db.prepare(`SELECT * FROM saved_game_accounts WHERE id = ? AND user_id = ?`).get(id, req.session.userId);
        if (!existing) return res.status(404).json({ success: false, message: "Saved game account not found." });
        const label = String(req.body?.label ?? existing.label).trim().slice(0, 60);
        const fields = req.body?.fields ? normalizePlayerFields(existing.category_id, req.body.fields) : JSON.parse(existing.fields_json);
        if (!label) return res.status(400).json({ success: false, message: "Account name is required." });
        db.prepare(`UPDATE saved_game_accounts SET label = ?, fields_json = ?, updated_at = ? WHERE id = ? AND user_id = ?`)
            .run(label, JSON.stringify(fields), new Date().toISOString(), id, req.session.userId);
        return res.json({ success: true, message: "Saved game account updated." });
    } catch (error) {
        return res.status(400).json({ success: false, message: error.message || "Unable to update saved account." });
    }
});

app.delete("/api/account/game-accounts/:id", requireLogin, requireCustomerFeature("game_accounts"), (req, res) => {
    const id = Number(req.params.id);
    const result = db.prepare(`DELETE FROM saved_game_accounts WHERE id = ? AND user_id = ?`).run(id, req.session.userId);
    if (!result.changes) return res.status(404).json({ success: false, message: "Saved game account not found." });
    return res.json({ success: true, message: "Saved game account deleted." });
});

/* =========================================================
   CUSTOMER — HIRO COINS + COUPON WALLET
========================================================= */
app.get("/api/account/rewards", requireLogin, requireCustomerFeature("hiro_coins"), (req, res) => {
    try {
        const transactions = db.prepare(`SELECT amount, kind, description, order_id AS orderId, created_at AS createdAt
            FROM coin_transactions WHERE user_id = ? ORDER BY id DESC LIMIT 50`).all(req.session.userId);
        const redemptions = db.prepare(`SELECT c.code, cr.discount_ngn AS discountNgn, cr.status, cr.created_at AS createdAt
            FROM coupon_redemptions cr INNER JOIN coupons c ON c.id = cr.coupon_id
            WHERE cr.user_id = ? ORDER BY cr.id DESC LIMIT 30`).all(req.session.userId);
        const activeCoupons = db.prepare(`SELECT code, discount_type AS discountType, discount_value AS discountValue,
            min_order_ngn AS minOrderNgn, max_discount_ngn AS maxDiscountNgn, starts_at AS startsAt, ends_at AS endsAt
            FROM coupons WHERE active = 1 AND (starts_at IS NULL OR datetime(starts_at) <= datetime('now'))
              AND (ends_at IS NULL OR datetime(ends_at) >= datetime('now')) ORDER BY created_at DESC`).all();
        return res.json({
            success: true,
            coins: { balance: getCoinBalance(req.session.userId), enabled: getSetting("coins_enabled", "0") === "1", valueNgn: Number(getSetting("coin_value_ngn", "0")), maxRedemptionPercent: Number(getSetting("coin_max_redemption_percent", "0")), transactions },
            coupons: { active: activeCoupons, history: redemptions }
        });
    } catch (error) {
        logger.error("Could not load customer rewards:", error.message);
        return res.status(500).json({ success: false, message: "Unable to load your rewards wallet." });
    }
});

app.get("/api/coupons/active", (req, res) => {
    const coupons = db.prepare(`SELECT code, discount_type AS discountType, discount_value AS discountValue,
        min_order_ngn AS minOrderNgn, max_discount_ngn AS maxDiscountNgn, starts_at AS startsAt, ends_at AS endsAt
        FROM coupons WHERE active = 1 AND (starts_at IS NULL OR datetime(starts_at) <= datetime('now'))
          AND (ends_at IS NULL OR datetime(ends_at) >= datetime('now')) ORDER BY created_at DESC`).all();
    return res.json({ success: true, coupons });
});

/* =========================================================
   GET ORDER HISTORY
========================================================= */

app.get("/orders", requireLogin, (req, res) => {
    try {
        const currentUser = db.prepare(`SELECT email FROM users WHERE id = ?`).get(req.session.userId);
        if (!currentUser) return res.status(401).json({ success: false, message: "User account not found." });

        const orders = db.prepare(`SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC`).all(req.session.userId);
        const getItems = db.prepare(`
            SELECT
                id,
                title,
                price,
                quantity,
                player_id,
                server_id,
                category_id,
                player_fields_json,
                fulfillment_status
            FROM order_items
            WHERE order_id = ?
            ORDER BY id ASC
        `);

        const result = orders.map(order => {
            const items = getItems.all(order.order_id);
            let orderTotal = Number(order.order_total || 0);
            const displayStatus =
                computeOrderDisplayStatus(
                    order,
                    items
                );

            if (orderTotal === 0 && items.length) {
                orderTotal = items.reduce((sum, item) => sum + (Number(item.price || 0) * Number(item.quantity || 1)), 0);
            }

            const amountChargedKobo =
                Number(
                    order.amount_charged ??
                    0
                );

            return {
                orderId: order.order_id,
                reference: order.reference,
                email: order.email,
                phone: order.phone,
                amount: amountChargedKobo / 100,
                orderTotal: orderTotal,
                subtotalNgn: Number(order.subtotal_ngn || order.order_total || orderTotal),
                discountNgn: Number(order.discount_ngn || 0),
                couponCode: order.coupon_code || null,
                coinsRedeemed: Number(order.coins_redeemed || 0),
                coinsDiscountNgn: Number(order.coins_discount_ngn || 0),
                coinsEarned: Number(order.coins_earned || 0),
                amountCharged: amountChargedKobo / 100,
                currency: order.currency,
                status: displayStatus,
                paymentStatus: order.status,
                paidAt: order.paid_at,
                createdAt: order.created_at,
                items: items.map(item => ({
                    title: item.title,
                    price: item.price,
                    qty: item.quantity,
                    playerId: item.player_id,
                    serverId: item.server_id,
                    categoryId: item.category_id,
                    playerFields: (() => { try { return JSON.parse(item.player_fields_json || "{}"); } catch { return {}; } })(),
                    fulfillmentStatus:
                        order.status === "Refunded"
                            ? "Refunded"
                            : order.status === "Cancelled"
                                ? "Cancelled"
                                : item.fulfillment_status || "Pending"
                }))
            };
        });

        return res.json({ success: true, orders: result });
    } catch (error) {
        console.error("Could not load orders:", error);
        return res.status(500).json({ success: false, message: "Unable to load order history." });
    }
});


/* =========================================================
   ADMIN — GET ALL ORDERS
========================================================= */

app.get("/api/admin/orders", requireAdmin, (req, res) => {
    try {
        const orders = db.prepare(`
            SELECT
                o.*,
                u.name AS customer_name,
                u.email AS customer_email,
                u.phone AS customer_phone
            FROM orders o
            LEFT JOIN users u ON o.user_id = u.id
            ORDER BY o.created_at DESC
        `).all();

        const getItems = db.prepare(`
            SELECT
                id,
                title,
                price,
                quantity,
                category_id,
                supplier_price_usd,
                player_id,
                server_id,
                player_fields_json,
                fulfillment_status,
                fulfillment_error
            FROM order_items
            WHERE order_id = ?
            ORDER BY id ASC
        `);

        const result = orders.map(order => {
            const items = getItems.all(order.order_id);

            let orderTotal = Number(order.order_total || 0);

            if (orderTotal === 0 && items.length) {
                orderTotal = items.reduce(
                    (sum, item) =>
                        sum +
                        (Number(item.price || 0) *
                            Number(item.quantity || 1)),
                    0
                );
            }

            const amountChargedKobo =
                Number(
                    order.amount_charged ??
                    0
                );

            return {
                orderId: order.order_id,
                reference: order.reference,

                userId: order.user_id,

                customer: {
                    name: order.customer_name || "",
                    email: order.customer_email || order.email || "",
                    phone: order.customer_phone || order.phone || ""
                },

                email: order.email,
                phone: order.phone,

                amount: amountChargedKobo / 100,
                orderTotal: orderTotal,
                subtotalNgn: Number(order.subtotal_ngn || order.order_total || orderTotal),
                discountNgn: Number(order.discount_ngn || 0),
                couponCode: order.coupon_code || null,
                coinsRedeemed: Number(order.coins_redeemed || 0),
                coinsDiscountNgn: Number(order.coins_discount_ngn || 0),
                coinsEarned: Number(order.coins_earned || 0),
                amountCharged: amountChargedKobo / 100,

                currency: order.currency,
                status: computeOrderDisplayStatus(order, items),
                paymentStatus: order.status,
                paidAt: order.paid_at,

                items: items.map(item => ({
                    id: item.id,
                    title: item.title,
                    price: item.price,
                    quantity: item.quantity,
                    qty: item.quantity,
                    categoryId: item.category_id,
                    playerId: item.player_id,
                    serverId: item.server_id,
                    playerFields: (() => { try { return JSON.parse(item.player_fields_json || "{}"); } catch { return {}; } })(),

                    supplierPriceUsd: item.supplier_price_usd,
                    fulfillmentStatus: item.fulfillment_status || "Pending",
                    fulfillmentError: item.fulfillment_error || null,
                }))
            };
        });

        console.log(
            `Admin loaded ${result.length} orders for user ${req.session.userId}`
        );

        return res.json({
            success: true,
            orders: result
        });

    } catch (error) {
        console.error("Could not load admin orders:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to load admin orders."
        });
    }
});

/* =========================================================
   ADMIN — UPDATE ORDER STATUS
========================================================= */

app.get("/api/admin/orders/:orderId", requireAdmin, (req, res) => {
    try {
        const orderId = String(req.params.orderId || "").trim().slice(0, 120);
        if (!orderId) return res.status(400).json({ success: false, message: "Enter an order ID." });
        const order = db.prepare(`
            SELECT o.*, u.name AS customer_name, u.email AS customer_email, u.phone AS customer_phone
            FROM orders o LEFT JOIN users u ON o.user_id = u.id
            WHERE o.order_id = ? LIMIT 1
        `).get(orderId);
        if (!order) {
            const manual = db.prepare("SELECT * FROM admin_manual_orders WHERE order_id = ? LIMIT 1").get(orderId);
            if (!manual) return res.status(404).json({ success: false, message: "Order not found." });
            let deliveryData = {};
            try { deliveryData = JSON.parse(manual.delivery_data_json || "{}"); } catch {}
            const supplierOrders = db.prepare(`
                SELECT id, internal_order_id, order_item_id, provider, external_id, nexus_order_id,
                    product_id, amount, supplier_status, error_code, supplier_updated_at, request_payload_json, response_payload_json, created_at, updated_at
                FROM supplier_orders WHERE internal_order_id = ? ORDER BY created_at ASC
            `).all(orderId);
            const supplierEvents = db.prepare(`
                SELECT id, event_type, nexus_order_id, external_id, supplier_status, error_code,
                    supplier_updated_at, payload_json, processing_status, received_at, processed_at
                FROM supplier_webhook_events WHERE external_id IN
                    (SELECT external_id FROM supplier_orders WHERE internal_order_id = ?)
                ORDER BY received_at DESC LIMIT 50
            `).all(orderId);
            const manualEvents = db.prepare(`
                SELECT id, action, note AS reason, created_at AS createdAt
                FROM admin_manual_order_events WHERE order_id = ? ORDER BY created_at DESC LIMIT 50
            `).all(orderId);
            const auditNotes = db.prepare(`
                SELECT n.id, n.note, n.created_at AS createdAt, u.name AS actorName, u.email AS actorEmail
                FROM admin_order_audit_notes n LEFT JOIN users u ON u.id = n.actor_user_id
                WHERE n.order_id = ? ORDER BY n.created_at DESC LIMIT 100
            `).all(orderId);
            return res.json({
                success: true,
                order: {
                    orderId: manual.order_id, orderType: manual.order_type, purpose: manual.purpose,
                    reference: manual.external_id, createdAt: manual.created_at,
                    customer: { name: manual.order_type === "admin_personal" ? "Admin personal order" : "Customer-assisted order", email: "", phone: "" },
                    paymentStatus: "No customer payment", paymentAmountNgn: null, orderTotalNgn: null,
                    currency: "N/A", displayStatus: manual.supplier_status,
                    items: [{
                        id: 0, title: manual.product_id, offerId: manual.product_id, categoryId: "Nexus manual",
                        priceNgn: 0, quantity: manual.amount, playerFields: deliveryData,
                        playerId: deliveryData.player_id || null, serverId: deliveryData.server || deliveryData.server_id || null,
                        playerName: manual.account_nickname || null, playerRegion: manual.account_country || null,
                        supplierPriceUsd: 0, supplierCostNgn: 0,
                        fulfilmentStatus: manual.supplier_status, fulfilmentError: manual.error_code || null
                    }],
                    supplierOrders, supplierEvents, recoveryEvents: manualEvents, auditNotes
                }
            });
        }
        const items = db.prepare(`
            SELECT id, title, price, quantity, category_id, offer_id, supplier_price_usd,
                supplier_cost_ngn, player_id, server_id, player_name, player_region, player_fields_json,
                fulfillment_status, fulfillment_error, fzr_order_id, fzr_status, fzr_fail_reason
            FROM order_items WHERE order_id = ? ORDER BY id ASC
        `).all(orderId);
        const supplierOrders = db.prepare(`
            SELECT id, internal_order_id, order_item_id, provider, external_id, nexus_order_id,
                product_id, amount, supplier_status, error_code, supplier_updated_at, request_payload_json, response_payload_json, created_at, updated_at
            FROM supplier_orders
            WHERE internal_order_id = ? OR order_item_id IN (SELECT id FROM order_items WHERE order_id = ?)
            ORDER BY created_at ASC
        `).all(orderId, orderId);
        const supplierEvents = db.prepare(`
            SELECT id, event_type, nexus_order_id, external_id, supplier_status, error_code,
                supplier_updated_at, payload_json, processing_status, received_at, processed_at
            FROM supplier_webhook_events
            WHERE external_id IN (SELECT external_id FROM supplier_orders WHERE internal_order_id = ?
                OR order_item_id IN (SELECT id FROM order_items WHERE order_id = ?))
            ORDER BY received_at DESC LIMIT 50
        `).all(orderId, orderId);
        const recoveryEvents = db.prepare(`
            SELECT id, order_item_id AS orderItemId, external_id AS externalId, action, reason, created_at AS createdAt
            FROM admin_order_recovery_events WHERE order_id = ? ORDER BY created_at DESC LIMIT 100
        `).all(orderId);
        const auditNotes = db.prepare(`
            SELECT n.id, n.note, n.created_at AS createdAt, u.name AS actorName, u.email AS actorEmail
            FROM admin_order_audit_notes n LEFT JOIN users u ON u.id = n.actor_user_id
            WHERE n.order_id = ? ORDER BY n.created_at DESC LIMIT 100
        `).all(orderId);
        const amountCharged = Number(order.amount_charged || 0);
        return res.json({
            success: true,
            order: {
                orderId: order.order_id,
                userId: order.user_id || null,
                reference: order.reference,
                customer: { name: order.customer_name || "", email: order.customer_email || order.email || "", phone: order.customer_phone || order.phone || "" },
                email: order.email || "",
                phone: order.phone || "",
                paymentStatus: order.status,
                paymentAmountNgn: amountCharged / 100,
                orderTotalNgn: Number(order.order_total || 0),
                currency: order.currency || "NGN",
                paidAt: order.paid_at || null,
                createdAt: order.created_at,
                displayStatus: computeOrderDisplayStatus(order, items),
                items: items.map(item => ({
                    id: item.id, title: item.title, offerId: item.offer_id, categoryId: item.category_id,
                    priceNgn: Number(item.price || 0), quantity: Number(item.quantity || 1),
                    playerFields: (() => { try { return JSON.parse(item.player_fields_json || "{}"); } catch { return {}; } })(),
                    playerId: item.player_id || null, serverId: item.server_id || null,
                    playerName: item.player_name || null, playerRegion: item.player_region || null,
                    supplierPriceUsd: Number(item.supplier_price_usd || 0), supplierCostNgn: Number(item.supplier_cost_ngn || 0),
                    fulfilmentStatus: item.fulfillment_status || "Pending", fulfilmentError: item.fulfillment_error || item.fzr_fail_reason || null
                })),
                supplierOrders,
                supplierEvents,
                recoveryEvents,
                auditNotes
            }
        });
    } catch (error) {
        logger.error("Admin order detail lookup failed:", error.message);
        return res.status(500).json({ success: false, message: "Unable to load this order's details." });
    }
});

app.post("/api/admin/orders/:orderId/notes", requireAdmin, (req, res) => {
    const orderId = String(req.params.orderId || "").trim().slice(0, 120);
    const note = String(req.body?.note || "").trim().slice(0, 1000);
    if (!orderId || note.length < 3) return res.status(400).json({ success: false, message: "Enter an operator note of at least 3 characters." });
    const exists = db.prepare("SELECT 1 FROM orders WHERE order_id = ? UNION SELECT 1 FROM admin_manual_orders WHERE order_id = ? LIMIT 1").get(orderId, orderId);
    if (!exists) return res.status(404).json({ success: false, message: "Order not found." });
    const createdAt = new Date().toISOString();
    const result = db.prepare("INSERT INTO admin_order_audit_notes (order_id, actor_user_id, note, created_at) VALUES (?, ?, ?, ?)")
        .run(orderId, req.session.userId, note, createdAt);
    return res.status(201).json({ success: true, note: { id: result.lastInsertRowid, note, createdAt }, message: "Operator note saved." });
});

app.post("/api/admin/orders/:orderId/items/:itemId/recover", requireAdmin, async (req, res) => {
    const orderId = String(req.params.orderId || "").trim().slice(0, 120);
    const itemId = Number(req.params.itemId);
    const reason = String(req.body?.reason || "").trim().slice(0, 500);
    if (!orderId || !Number.isSafeInteger(itemId) || itemId < 1 || req.body?.confirmProductionRecovery !== true || req.body?.balanceConfirmed !== true || reason.length < 10) {
        return res.status(400).json({ success: false, message: "Confirm one Nexus production recovery, confirm the live production balance check, and enter a reason of at least 10 characters." });
    }
    let externalId = null;
    let lockCreated = false;
    try {
        const order = db.prepare("SELECT order_id, status, amount_charged, paid_at FROM orders WHERE order_id = ?").get(orderId);
        if (!order) return res.status(404).json({ success: false, message: "Customer order not found." });
        if (!order.paid_at || Number(order.amount_charged || 0) <= 0 || ["Refunded", "Cancelled", "Failed"].includes(order.status)) {
            return res.status(409).json({ success: false, message: "Recovery is only allowed for a confirmed paid customer order that has not been refunded or cancelled." });
        }
        const item = db.prepare("SELECT id, order_id, offer_id, fulfillment_status, player_id, server_id, player_fields_json, quantity, supplier_price_usd FROM order_items WHERE id = ? AND order_id = ?").get(itemId, orderId);
        if (!item) return res.status(404).json({ success: false, message: "Order item not found." });
        if (String(item.fulfillment_status || "").toLowerCase() !== "failed") {
            return res.status(409).json({ success: false, message: "Only an item explicitly marked Failed can be recovered. Pending or unknown outcomes must be reconciled first." });
        }
        const previous = db.prepare("SELECT * FROM supplier_orders WHERE order_item_id = ? ORDER BY created_at DESC, id DESC LIMIT 1").get(itemId);
        if (!previous || previous.supplier_status !== "failed") {
            return res.status(409).json({ success: false, message: "The latest supplier attempt is not confirmed failed. Reconcile the existing attempt before recovery." });
        }
        let savedDeliveryData = {};
        try { savedDeliveryData = JSON.parse(item.player_fields_json || "{}"); } catch {}
        if (!savedDeliveryData || typeof savedDeliveryData !== "object" || Array.isArray(savedDeliveryData)) savedDeliveryData = {};
        if (!savedDeliveryData.player_id && item.player_id) savedDeliveryData.player_id = item.player_id;
        if (!savedDeliveryData.server && !savedDeliveryData.server_id && item.server_id) savedDeliveryData.server_id = item.server_id;
        const productRow = db.prepare("SELECT nexus_delivery_data_json, nexus_available, nexus_is_released FROM products WHERE nexus_product_id = ? LIMIT 1").get(previous.product_id);
        if (!productRow || Number(productRow.nexus_available) !== 1) {
            return res.status(409).json({ success: false, message: "This supplier product is no longer available according to Nexus. Manual review is required; no recovery request was sent." });
        }
        let requiredDeliveryFields = [];
        try { requiredDeliveryFields = JSON.parse(productRow?.nexus_delivery_data_json || "[]"); } catch {}
        if (!Array.isArray(requiredDeliveryFields) || !requiredDeliveryFields.length) {
            return res.status(409).json({ success: false, message: "This product has no supported saved delivery schema. Manual review is required; no supplier request was sent." });
        }
        const deliveryData = {};
        for (const field of requiredDeliveryFields) {
            if (!field?.id) continue;
            const value = savedDeliveryData[field.id] ??
                (field.id === "server" ? savedDeliveryData.server_id : field.id === "server_id" ? savedDeliveryData.server : undefined);
            if (field.required && !String(value || "").trim()) {
                return res.status(409).json({ success: false, message: "Saved delivery details are incomplete. Manual review is required; no supplier request was sent." });
            }
            if (value !== undefined && String(value).trim()) deliveryData[field.id] = String(value).trim().slice(0, 100);
        }
        if (!Object.keys(deliveryData).length) {
            return res.status(409).json({ success: false, message: "This item has no saved delivery details. Manual review is required; no supplier request was sent." });
        }
        const nexus = createNexusProductionClient();
        // Reconcile the exact original production external ID immediately before recovery.
        // Never create a second order based only on a stale local Failed status.
        const originalSnapshot = await nexus.getOrderByExternalId(previous.external_id);
        const originalResult = applyNexusOrderSnapshot(db, previous.external_id, originalSnapshot);
        if (!originalResult.matched) {
            return res.status(409).json({ success: false, message: "Nexus did not return the original supplier order. No recovery order was created." });
        }
        const latestOriginal = db.prepare("SELECT supplier_status, error_code FROM supplier_orders WHERE external_id = ?").get(previous.external_id);
        if (latestOriginal?.supplier_status !== "failed") {
            return res.status(409).json({ success: false, message: "The original Nexus order is not currently confirmed failed. Its status was refreshed; do not submit another order." });
        }
        const liveBalanceResponse = await nexus.getBalance();
        const liveBalance = Number(liveBalanceResponse?.balance ?? liveBalanceResponse?.availableBalance ?? liveBalanceResponse?.data?.balance);
        if (!Number.isFinite(liveBalance)) {
            return res.status(503).json({ success: false, message: "Nexus returned an unreadable production balance. No recovery order was created." });
        }
        if (liveBalance <= 0) {
            return res.status(409).json({ success: false, errorCode: "NOT_ENOUGH_SHOP_BALANCE", message: "Nexus production balance is still zero. Fund the shop before requesting a recovery order." });
        }
        const requiredSupplierBalance = Number(item.supplier_price_usd) * Math.max(1, Number(item.quantity) || 1);
        if (!Number.isFinite(requiredSupplierBalance) || requiredSupplierBalance <= 0) {
            return res.status(409).json({ success: false, message: "This item has no reliable recorded USD supplier cost. Manual review is required; no recovery order was created." });
        }
        if (liveBalance + 0.0000001 < requiredSupplierBalance) {
            return res.status(409).json({ success: false, errorCode: "NOT_ENOUGH_SHOP_BALANCE", requiredBalanceUsd: requiredSupplierBalance, availableBalanceUsd: liveBalance, message: "Nexus production balance is below this item's recorded supplier cost. Fund the shop before requesting recovery." });
        }
        externalId = "hiro-recovery-" + crypto.randomUUID();
        const now = new Date().toISOString();
        const lock = db.prepare("INSERT OR IGNORE INTO admin_order_recovery_locks (order_item_id, external_id, created_at) VALUES (?, ?, ?)").run(itemId, externalId, now);
        if (!lock.changes) return res.status(409).json({ success: false, message: "A recovery attempt is already being submitted or awaiting supplier reconciliation." });
        lockCreated = true;
        const requestHash = crypto.createHash("sha256").update(JSON.stringify({
            product: previous.product_id, externalId, amount: previous.amount, deliveryData, allowSplit: false
        })).digest("hex");
        recordSupplierOrder(db, {
            internalOrderId: orderId, orderItemId: itemId, externalId,
            productId: previous.product_id, amount: previous.amount,
            requestPayloadHash: requestHash, status: "pending", createdAt: now
        });
        db.prepare("UPDATE order_items SET fulfillment_status = 'Processing', fulfillment_error = ? WHERE id = ?")
            .run("Recovery attempt submitted; awaiting Nexus confirmation.", itemId);
        db.prepare("INSERT INTO admin_order_recovery_events (order_id, order_item_id, external_id, actor_user_id, action, reason, created_at) VALUES (?, ?, ?, ?, 'recovery_submitted', ?, ?)")
            .run(orderId, itemId, externalId, req.session.userId, reason, now);
        try {
            const recoveryPayload = { product: previous.product_id, externalId, amount: previous.amount, deliveryData, allowSplit: false };
            const response = await nexus.createOrder(recoveryPayload);
            recordSupplierExchange(db, externalId, { request: recoveryPayload, response });
            const supplier = response?.order && typeof response.order === "object" ? response.order : response;
            if (supplier?.id != null && ["pending", "completed", "failed", "partially_completed"].includes(String(supplier?.status))) {
                applyNexusOrderSnapshot(db, externalId, {
                    ...supplier, externalId, updatedAt: supplier.updatedAt || new Date().toISOString()
                });
            }
            const currentSupplier = db.prepare("SELECT nexus_order_id, supplier_status, error_code FROM supplier_orders WHERE external_id = ?").get(externalId);
            const nexusOrderId = currentSupplier?.nexus_order_id || null;
            const status = currentSupplier?.supplier_status || "pending";
            const fulfillmentStatus = status === "completed" ? "Completed" : status === "failed" ? "Failed" : status === "partially_completed" ? "Partially Completed" : "Processing";
            db.prepare("UPDATE order_items SET fulfillment_status = ?, fulfillment_error = ? WHERE id = ?")
                .run(fulfillmentStatus, status === "failed" ? (currentSupplier?.error_code || "Supplier reported failure.") : status === "pending" ? "Recovery submitted; awaiting supplier confirmation." : null, itemId);
            if (status !== "pending") db.prepare("DELETE FROM admin_order_recovery_locks WHERE order_item_id = ? AND external_id = ?").run(itemId, externalId);
            db.prepare("INSERT INTO admin_order_recovery_events (order_id, order_item_id, external_id, actor_user_id, action, reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
                .run(orderId, itemId, externalId, req.session.userId, "supplier_response_" + status, reason, new Date().toISOString());
            return res.status(201).json({ success: true, orderId, externalId, nexusOrderId, supplierStatus: status,
                message: status === "pending" ? "Recovery submitted. Do not submit again until the supplier status is reconciled." : "Recovery attempt received a supplier status: " + status + "." });
        } catch (error) {
            if (externalId) recordSupplierExchange(db, externalId, { request: { product: previous.product_id, externalId, amount: previous.amount, deliveryData, allowSplit: false }, response: { errorCode: error.errorCode || "SUPPLIER_REQUEST_ERROR", status: error.status || null, cause: error.details?.cause || null } });
            const uncertain = !error.status || error.details?.cause === "timeout" || error.details?.cause === "network";
            const nowFailed = new Date().toISOString();
            if (uncertain) {
                db.prepare("UPDATE order_items SET fulfillment_status = 'Processing', fulfillment_error = ? WHERE id = ?")
                    .run("Supplier submission outcome unknown. Reconcile this exact external ID before any further action.", itemId);
                db.prepare("INSERT INTO admin_order_recovery_events (order_id, order_item_id, external_id, actor_user_id, action, reason, created_at) VALUES (?, ?, ?, ?, 'submission_outcome_unknown', ?, ?)")
                    .run(orderId, itemId, externalId, req.session.userId, reason, nowFailed);
            } else {
                db.prepare("UPDATE supplier_orders SET supplier_status = 'failed', error_code = ?, updated_at = ? WHERE external_id = ?")
                    .run(error.errorCode || "SUPPLIER_REJECTED", nowFailed, externalId);
                db.prepare("UPDATE order_items SET fulfillment_status = 'Failed', fulfillment_error = ? WHERE id = ?")
                    .run(error.errorCode || "Supplier rejected the recovery request.", itemId);
                db.prepare("DELETE FROM admin_order_recovery_locks WHERE order_item_id = ?").run(itemId);
                db.prepare("INSERT INTO admin_order_recovery_events (order_id, order_item_id, external_id, actor_user_id, action, reason, created_at) VALUES (?, ?, ?, ?, 'submission_rejected', ?, ?)")
                    .run(orderId, itemId, externalId, req.session.userId, reason, nowFailed);
            }
            return res.status(502).json({ success: false, orderId, externalId, submissionUnknown: uncertain,
                message: uncertain ? "Supplier outcome is unknown. Do not resend; reconcile this external ID first." : "Supplier rejected the recovery request. Review the error before another attempt." });
        }
    } catch (error) {
        if (lockCreated && externalId) {
            const supplier = db.prepare("SELECT supplier_status FROM supplier_orders WHERE external_id = ?").get(externalId);
            if (!supplier || supplier.supplier_status !== "pending") {
                db.prepare("DELETE FROM admin_order_recovery_locks WHERE order_item_id = (SELECT order_item_id FROM supplier_orders WHERE external_id = ?)").run(externalId);
            }
        }
        logger.error("Admin order recovery failed:", error.errorCode || error.status || error.name || error.message);
        return res.status(500).json({ success: false, message: "Unable to prepare the recovery attempt. Check the order and supplier history." });
    }
});

app.patch("/api/admin/orders/:orderId/status", requireAdmin, (req, res) => {
    try {
        const orderId = String(req.params.orderId || "").trim();
        const status = String(req.body?.status || "").trim();

        if (!orderId) {
            return res.status(400).json({
                success: false,
                message: "Order ID is required."
            });
        }

        const allowedStatuses = ["Cancelled", "Refunded"];

        if (!allowedStatuses.includes(status)) {
            return res.status(400).json({
                success: false,
                message:
                    "Admins can only cancel unpaid orders or mark confirmed paid orders as refunded."
            });
        }

        const existingOrder = db.prepare(`
            SELECT
                order_id,
                status,
                amount_charged,
                paid_at
            FROM orders
            WHERE order_id = ?
        `).get(orderId);

        if (!existingOrder) {
            return res.status(404).json({
                success: false,
                message: "Order not found."
            });
        }

        const amountCharged = Number(existingOrder.amount_charged ?? 0);
        const hasConfirmedPayment =
            Boolean(existingOrder.paid_at) && amountCharged > 0;

        if (status === "Cancelled") {
            if (hasConfirmedPayment) {
                return res.status(400).json({
                    success: false,
                    message:
                        "A confirmed paid order cannot be cancelled. Use Refunded only after the refund has actually been handled."
                });
            }

            if (["Refunded", "Cancelled"].includes(existingOrder.status)) {
                return res.status(400).json({
                    success: false,
                    message: `Order is already ${existingOrder.status}.`
                });
            }
        }

        if (status === "Refunded") {
            if (!hasConfirmedPayment) {
                return res.status(400).json({
                    success: false,
                    message:
                        "Only an order with a confirmed payment can be marked Refunded."
                });
            }

            if (existingOrder.status === "Refunded") {
                return res.status(400).json({
                    success: false,
                    message: "Order is already Refunded."
                });
            }

            const processingItem = db.prepare(`
                SELECT id
                FROM order_items
                WHERE order_id = ?
                  AND fulfillment_status = 'Processing'
                LIMIT 1
            `).get(orderId);

            if (processingItem) {
                return res.status(409).json({
                    success: false,
                    message:
                        "This order still has a delivery marked Processing. Check its supplier status before marking the order Refunded."
                });
            }
        }

        db.prepare(`
            UPDATE orders
            SET status = ?
            WHERE order_id = ?
        `).run(status, orderId);
        reverseOrderRewards(orderId, status === "Refunded" ? "Order refunded by admin" : "Order cancelled by admin");

        const updatedOrder = db.prepare(`
            SELECT
                order_id,
                reference,
                order_total,
                amount_charged,
                currency,
                status,
                paid_at,
                created_at
            FROM orders
            WHERE order_id = ?
        `).get(orderId);

        logger.info("ADMIN ORDER STATUS UPDATED:", {
            adminUserId: req.session?.userId,
            orderId,
            oldStatus: existingOrder.status,
            newStatus: status
        });

        return res.json({
            success: true,
            message:
                status === "Cancelled"
                    ? "Unpaid order cancelled."
                    : "Order marked Refunded.",
            order: {
                orderId: updatedOrder.order_id,
                reference: updatedOrder.reference,
                status: updatedOrder.status,
                orderTotal: Number(updatedOrder.order_total || 0),
                amountCharged:
                    Number(updatedOrder.amount_charged ?? 0) / 100,
                currency: updatedOrder.currency,
                paidAt: updatedOrder.paid_at,
                createdAt: updatedOrder.created_at
            }
        });

    } catch (error) {
        logger.error(
            "Admin order status update error:",
            error.message
        );

        return res.status(500).json({
            success: false,
            message: "Unable to update order status."
        });
    }
});

/* =========================================================
   ADMIN — COUPON CAMPAIGNS
========================================================= */
app.get("/api/admin/coupons", requireAdmin, (req, res) => {
    db.prepare("UPDATE coupons SET active=0,updated_at=? WHERE active=1 AND ends_at IS NOT NULL AND ends_at<=?").run(new Date().toISOString(),new Date().toISOString());
    const coupons = db.prepare(`SELECT c.*, COUNT(cr.id) AS redemption_count,
        COALESCE(SUM(CASE WHEN cr.status = 'used' THEN cr.discount_ngn ELSE 0 END), 0) AS redeemed_discount_ngn
        FROM coupons c LEFT JOIN coupon_redemptions cr ON cr.coupon_id = c.id
        GROUP BY c.id ORDER BY c.created_at DESC`).all().map(coupon => ({
            id: coupon.id, code: coupon.code, discountType: coupon.discount_type, discountValue: coupon.discount_value,
            minOrderNgn: coupon.min_order_ngn, maxDiscountNgn: coupon.max_discount_ngn, startsAt: coupon.starts_at,
            endsAt: coupon.ends_at, usageLimit: coupon.usage_limit, perUserLimit: coupon.per_user_limit,
            eligibleCategories: JSON.parse(coupon.eligible_categories_json || "[]"), excludedSkus: JSON.parse(coupon.excluded_skus_json || "[]"), firstOrderOnly: Boolean(coupon.first_order_only), budgetLimitNgn: Number(coupon.budget_limit_ngn||0), active: Boolean(coupon.active),
            redemptionCount: coupon.redemption_count, redeemedDiscountNgn: coupon.redeemed_discount_ngn
        }));
    return res.json({ success: true, coupons });
});

app.post("/api/admin/coupons", requireAdmin, (req, res) => {
    try {
        const body = req.body || {};
        const code = String(body.code || "").trim().toUpperCase();
        const discountType = String(body.discountType || "");
        const discountValue = Number(body.discountValue);
        const minOrderNgn = Number(body.minOrderNgn || 0);
        const maxDiscountNgn = Number(body.maxDiscountNgn || 0);
        const usageLimit = Number(body.usageLimit || 0);
        const perUserLimit = Number(body.perUserLimit || 0);
        const budgetLimitNgn = Number(body.budgetLimitNgn || 0);
        const excludedSkus = Array.isArray(body.excludedSkus) ? [...new Set(body.excludedSkus.map(value=>String(value).trim()).filter(Boolean))] : [];
        const firstOrderOnly = body.firstOrderOnly === true;
        const eligibleCategories = Array.isArray(body.eligibleCategories) ? body.eligibleCategories : [];
        const startsAt = body.startsAt ? new Date(body.startsAt).toISOString() : null;
        const endsAt = body.endsAt ? new Date(body.endsAt).toISOString() : null;
        if (!/^[A-Z0-9_-]{3,32}$/.test(code)) return res.status(400).json({ success: false, message: "Coupon code must be 3–32 letters, numbers, hyphens or underscores." });
        if (!['percent', 'fixed'].includes(discountType) || !Number.isFinite(discountValue) || discountValue <= 0 || (discountType === 'percent' && discountValue > 100)) return res.status(400).json({ success: false, message: "Enter a valid percentage or fixed discount." });
        if (![minOrderNgn, maxDiscountNgn, usageLimit, perUserLimit, budgetLimitNgn].every(value => Number.isSafeInteger(value) && value >= 0)) return res.status(400).json({ success: false, message: "Coupon limits and minimum spend must be non-negative whole naira values." });
        if (eligibleCategories.some(id => !getCategory(id))) return res.status(400).json({ success: false, message: "One or more selected game categories are not enabled." });
        if (startsAt && endsAt && new Date(endsAt) <= new Date(startsAt)) return res.status(400).json({ success: false, message: "Coupon end date must be after its start date." });
        const now = new Date().toISOString();
        const result = db.prepare(`INSERT INTO coupons (code, discount_type, discount_value, min_order_ngn, max_discount_ngn, starts_at, ends_at, usage_limit, per_user_limit, eligible_categories_json, active, created_at, updated_at, first_order_only, excluded_skus_json, budget_limit_ngn)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(code, discountType, discountValue, minOrderNgn, maxDiscountNgn, startsAt, endsAt, usageLimit, perUserLimit, JSON.stringify(eligibleCategories), body.active === false ? 0 : 1, now, now, firstOrderOnly ? 1 : 0, JSON.stringify(excludedSkus), budgetLimitNgn);
        return res.status(201).json({ success: true, couponId: result.lastInsertRowid, message: "Coupon campaign created." });
    } catch (error) {
        if (String(error.message).includes("UNIQUE constraint failed")) return res.status(409).json({ success: false, message: "That coupon code already exists." });
        if (error instanceof RangeError) return res.status(400).json({ success: false, message: "Enter valid coupon dates." });
        logger.error("Could not create coupon:", error.message);
        return res.status(500).json({ success: false, message: "Unable to create coupon." });
    }
});

app.patch("/api/admin/coupons/:id", requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const active = req.body?.active;
    if (!Number.isInteger(id) || typeof active !== "boolean") return res.status(400).json({ success: false, message: "Provide a valid coupon ID and active state." });
    const result = db.prepare(`UPDATE coupons SET active = ?, updated_at = ? WHERE id = ?`).run(active ? 1 : 0, new Date().toISOString(), id);
    if (!result.changes) return res.status(404).json({ success: false, message: "Coupon not found." });
    return res.json({ success: true, message: active ? "Coupon activated." : "Coupon paused." });
});

app.get("/api/admin/rewards/settings", requireAdmin, (req, res) => {
    return res.json({ success: true, settings: {
        enabled: getSetting("coins_enabled", "0") === "1",
        earnPer100Ngn: Number(getSetting("coin_earn_per_100_ngn", "0")),
        valueNgn: Number(getSetting("coin_value_ngn", "0")),
        maxRedemptionPercent: Number(getSetting("coin_max_redemption_percent", "0")),
        stackWithCoupons: getSetting("coins_stack_with_coupons", "0") === "1"
    } });
});

app.patch("/api/admin/rewards/settings", requireAdmin, (req, res) => {
    const body = req.body || {};
    const earn = Number(body.earnPer100Ngn);
    const value = Number(body.valueNgn);
    const maxPercent = Number(body.maxRedemptionPercent);
    if (![earn, value, maxPercent].every(Number.isFinite) || earn < 0 || value < 0 || maxPercent < 0 || maxPercent > 100) return res.status(400).json({ success: false, message: "Enter valid non-negative reward values; redemption percentage cannot exceed 100." });
    if (body.enabled && (value < 1 || maxPercent <= 0)) return res.status(400).json({ success: false, message: "Configure the coin value and redemption cap before enabling Hiro Coins." });
    setSetting("coins_enabled", body.enabled ? "1" : "0");
    setSetting("coin_earn_per_100_ngn", earn);
    setSetting("coin_value_ngn", value);
    setSetting("coin_max_redemption_percent", maxPercent);
    setSetting("coins_stack_with_coupons", body.stackWithCoupons ? "1" : "0");
    return res.json({ success: true, message: "Hiro Coins settings saved." });
});

app.post("/api/admin/customers/:userId/coins", requireAdmin, (req, res) => {
    const userId = Number(req.params.userId);
    const amount = Number(req.body?.amount);
    const reason = String(req.body?.reason || "").trim().slice(0, 240);
    if (!Number.isInteger(userId) || userId <= 0 || !Number.isInteger(amount) || amount === 0 || !reason) return res.status(400).json({ success: false, message: "Provide a customer, whole-number coin adjustment and reason." });
    const user = db.prepare(`SELECT id FROM users WHERE id = ? AND role = 'customer'`).get(userId);
    if (!user) return res.status(404).json({ success: false, message: "Customer not found." });
    db.prepare(`INSERT INTO coin_transactions (user_id, amount, kind, description, source_key, created_at) VALUES (?, ?, 'admin_adjustment', ?, ?, ?)`)
        .run(userId, amount, reason, `admin:${crypto.randomUUID()}`, new Date().toISOString());
    return res.json({ success: true, balance: getCoinBalance(userId), message: "Customer coin balance adjusted." });
});

/* =========================================================
   ADMIN SETTINGS
========================================================= */

app.get("/api/admin/store-settings/integrations", requireAdmin, (req, res) => {
    return res.json({
        success: true,
        integrations: {
            nexus: {
                environment: "production", environmentLocked: true,
                baseUrl: "https://nexus.amadeustech.dev",
                apiKeyConfigured: Boolean(String(process.env.NEXUS_PRODUCTION_SHOP_TOKEN || "").trim()),
                webhookConfigured: Boolean(String(process.env.NEXUS_WEBHOOK_PATH_SECRET || "").trim()),
                webhookUrl: "/api/webhooks/nexus/[secret-hidden]",
                webhookAuthentication: "Nexus HMAC signature",
                ipAllowlist: { configured: false, enforced: false, note: "Nexus webhook currently authenticates using its path secret and HMAC signature; no IP allowlist is enforced." },
                liveSwitchAvailable: false
            },
            monnify: {
                environment: "sandbox", environmentLocked: true,
                baseUrl: "https://sandbox.monnify.com",
                apiKeyConfigured: Boolean(String(process.env.MONNIFY_API_KEY || "").trim()),
                secretKeyConfigured: Boolean(String(process.env.MONNIFY_SECRET_KEY || "").trim()),
                contractCodeConfigured: Boolean(String(process.env.MONNIFY_CONTRACT_CODE || "").trim()),
                webhookConfigured: Boolean(String(process.env.MONNIFY_WEBHOOK_PATH_SECRET || "").trim()),
                webhookUrl: "/api/webhooks/monnify/[secret-hidden]",
                webhookSignatureConfirmed: process.env.MONNIFY_WEBHOOK_RAW_BODY_HMAC_CONFIRMED === "true",
                ipAllowlist: { configured: true, enforced: process.env.NODE_ENV === "production", addresses: ["35.242.133.146"], note: "The fixed Monnify source IP is enforced only when NODE_ENV=production." },
                liveSwitchAvailable: false
            }
        }
    });
});

app.get("/api/admin/settings", requireAdmin, (req, res) => {
    res.json({
        success: true,

        maintenanceMode:
            getSetting("maintenance_mode", "0") === "1",

        usdNgnRate:
            Number(
                getSetting(
                    "usd_ngn_rate",
                    1400
                )
            ),

        autoFulfillmentEnabled:
            getSetting("auto_fulfillment_enabled", "0") === "1" &&
            process.env.NEXUS_AUTO_FULFILLMENT_ALLOW_PRODUCTION === "true",
        autoFulfillmentAvailable: process.env.NEXUS_AUTO_FULFILLMENT_ALLOW_PRODUCTION === "true",

        maxQuantity:
            Number(
                getSetting(
                    "max_quantity",
                    "20"
                )
            ),

        pendingOrderExpiryHours:
            Number(
                getSetting(
                    "pending_order_expiry_hours",
                    "24"
                )
            ),
        accountTransactionExpiryHours: Number(getSetting("account_transaction_expiry_hours", "24")),

        storeAnnouncement:
            getSetting(
                "store_announcement",
                ""
            ),
        notificationsEnabled:
            getSetting(
                "notifications_enabled",
                "1"
            ) === "1",

        notifyFailedFulfillment:
            getSetting(
                "notify_failed_fulfillment",
                "1"
            ) === "1",

        notifyNewComplaint:
            getSetting(
                "notify_new_complaint",
                "1"
            ) === "1",

        notifyPaymentError:
            getSetting(
                "notify_payment_error",
                "1"
            ) === "1",

        notifyPaidOrder:
            getSetting(
                "notify_paid_order",
                "0"
            ) === "1",

        notificationEmail:
            getSetting(
                "notification_email",
                process.env.SMTP_USER || ""
            ),
        storeAnnouncementEnabled: getSetting("store_announcement_enabled", "1") === "1",
        escrowHoldHours: Number(getSetting("escrow_hold_hours", "48")),
        refundWindowHours: Number(getSetting("refund_window_hours", "24")),
        refundPolicy: "manual_review",
        storeDefaultCurrency: String(getSetting("store_default_currency", "NGN")).toUpperCase() === "USD" ? "USD" : "NGN",
        storeLocale: ["en-NG", "en-US"].includes(getSetting("store_locale", "en-NG")) ? getSetting("store_locale", "en-NG") : "en-NG",
        canManageAccountSaleCompanyAccount: isMasterAdminUser(req.session.userId),
        accountSaleCompanyName: isMasterAdminUser(req.session.userId) ? getSetting("account_sale_company_name", "HIRO OFFICIAL STORE") : "",
        accountSaleCompanyBankName: isMasterAdminUser(req.session.userId) ? getSetting("account_sale_company_bank_name", "") : "",
        accountSaleCompanyAccountName: isMasterAdminUser(req.session.userId) ? getSetting("account_sale_company_account_name", "") : "",
        accountSaleCompanyAccountNumber: isMasterAdminUser(req.session.userId) ? getSetting("account_sale_company_account_number", "") : "",
        accountSaleCompanyBankConfirmed: isMasterAdminUser(req.session.userId) && getSetting("account_sale_company_bank_confirmed", "false") === "true"
    });

});

app.patch("/api/admin/settings", requireAdmin, (req, res) => {
        if (req.body?.accountSaleCompanyName !== undefined ||
            req.body?.accountSaleCompanyBankName !== undefined ||
            req.body?.accountSaleCompanyAccountName !== undefined ||
            req.body?.accountSaleCompanyAccountNumber !== undefined ||
            req.body?.accountSaleCompanyBankConfirmed !== undefined) {
            if (!isMasterAdminUser(req.session.userId)) return res.status(403).json({ success: false, message: "Only Master Admin can view or change the HIRO OFFICIAL STORE company payment account." });
            const companyName = String(req.body?.accountSaleCompanyName ?? getSetting("account_sale_company_name", "HIRO OFFICIAL STORE")).trim().slice(0, 100);
            const bankName = String(req.body?.accountSaleCompanyBankName ?? getSetting("account_sale_company_bank_name", "")).trim().slice(0, 100);
            const accountName = String(req.body?.accountSaleCompanyAccountName ?? getSetting("account_sale_company_account_name", "")).trim().slice(0, 120);
            const accountNumber = String(req.body?.accountSaleCompanyAccountNumber ?? getSetting("account_sale_company_account_number", "")).replace(/\s+/g, "").slice(0, 30);
            const confirmed = req.body?.accountSaleCompanyBankConfirmed === true;
            if (!companyName || !bankName || !accountName || !/^\d{10,30}$/.test(accountNumber)) {
                if (confirmed) return res.status(400).json({ success: false, message: "Enter the company name, bank, account name and a valid 10–30 digit account number before enabling account-sale payments." });
            }
            setSetting("account_sale_company_name", companyName || "HIRO OFFICIAL STORE");
            setSetting("account_sale_company_bank_name", bankName);
            setSetting("account_sale_company_account_name", accountName);
            setSetting("account_sale_company_account_number", accountNumber);
            setSetting("account_sale_company_bank_confirmed", confirmed && bankName && accountName && /^\d{10,30}$/.test(accountNumber) ? "true" : "false");
        }
        if (typeof req.body?.storeAnnouncementEnabled === "boolean") {
            setSetting("store_announcement_enabled", req.body.storeAnnouncementEnabled ? "1" : "0");
        }
        if (req.body?.escrowHoldHours !== undefined) {
            const hours = Number(req.body.escrowHoldHours);
            if (!Number.isInteger(hours) || hours < 1 || hours > 720) return res.status(400).json({ success: false, message: "Escrow hold duration must be between 1 and 720 hours." });
            setSetting("escrow_hold_hours", String(hours));
        }
        if (req.body?.refundWindowHours !== undefined) {
            const hours = Number(req.body.refundWindowHours);
            if (!Number.isInteger(hours) || hours < 1 || hours > 720) return res.status(400).json({ success: false, message: "Refund review window must be between 1 and 720 hours." });
            setSetting("refund_window_hours", String(hours));
        }
        if (req.body?.storeDefaultCurrency !== undefined) {
            const currency = String(req.body.storeDefaultCurrency).toUpperCase();
            if (!["NGN", "USD"].includes(currency)) return res.status(400).json({ success: false, message: "Choose NGN or USD as the store display currency." });
            setSetting("store_default_currency", currency);
        }
        if (req.body?.storeLocale !== undefined) {
            const locale = String(req.body.storeLocale);
            if (!["en-NG", "en-US"].includes(locale)) return res.status(400).json({ success: false, message: "Choose a supported store locale." });
            setSetting("store_locale", locale);
        }

    try {
        if (typeof req.body?.maintenanceMode === "boolean") {
            setSetting("maintenance_mode", req.body.maintenanceMode ? "1" : "0");
        }

        if (req.body?.usdNgnRate !== undefined) {
            const rate = Number(req.body.usdNgnRate);
            if (!Number.isFinite(rate) || rate <= 0) {
                return res.status(400).json({ success: false, message: "Enter a valid exchange rate." });
            }
            setSetting("usd_ngn_rate", String(rate));
        }

        if (typeof req.body?.autoFulfillmentEnabled === "boolean") {
            if (req.body.autoFulfillmentEnabled && process.env.NEXUS_AUTO_FULFILLMENT_ALLOW_PRODUCTION !== "true") {
                return res.status(409).json({ success: false, message: "Automatic Nexus fulfilment is locked off. Set the explicit production-only server flag after completing supplier and payment testing." });
            }
            setSetting("auto_fulfillment_enabled", req.body.autoFulfillmentEnabled ? "1" : "0");
        }

        if (
            req.body?.maxQuantity !== undefined
        ) {
            const maxQuantity =
                Number(req.body.maxQuantity);

            if (
                !Number.isInteger(maxQuantity) ||
                maxQuantity < 1 ||
                maxQuantity > 100
            ) {
                return res.status(400).json({
                    success: false,
                    message:
                        "Maximum quantity must be between 1 and 100."
                });
            }

            setSetting(
                "max_quantity",
                String(maxQuantity)
            );
        }

        if (
            req.body?.pendingOrderExpiryHours !==
            undefined
        ) {
            const hours =
                Number(
                    req.body.pendingOrderExpiryHours
                );

            if (
                !Number.isFinite(hours) ||
                hours < 1 ||
                hours > 168
            ) {
                return res.status(400).json({
                    success: false,
                    message:
                        "Pending order expiry must be between 1 and 168 hours."
                });
            }

            setSetting(
                "pending_order_expiry_hours",
                String(hours)
            );
        }

        if (req.body?.accountTransactionExpiryHours !== undefined) {
            const hours = Number(req.body.accountTransactionExpiryHours);
            if (!Number.isFinite(hours) || hours < 1 || hours > 168) {
                return res.status(400).json({ success: false, message: "Account transaction expiry must be between 1 and 168 hours." });
            }
            setSetting("account_transaction_expiry_hours", String(hours));
        }

        if (
            req.body?.storeAnnouncement !==
            undefined
        ) {
            const announcement =
                String(
                    req.body.storeAnnouncement ||
                    ""
                )
                    .trim()
                    .slice(0, 300);

            setSetting(
                "store_announcement",
                announcement
            );
        }

        if (
            typeof req.body?.notificationsEnabled ===
            "boolean"
        ) {
            setSetting(
                "notifications_enabled",
                req.body.notificationsEnabled
                    ? "1"
                    : "0"
            );
        }

        if (
            typeof req.body?.notifyFailedFulfillment ===
            "boolean"
        ) {
            setSetting(
                "notify_failed_fulfillment",
                req.body.notifyFailedFulfillment
                    ? "1"
                    : "0"
            );
        }

        if (
            typeof req.body?.notifyNewComplaint ===
            "boolean"
        ) {
            setSetting(
                "notify_new_complaint",
                req.body.notifyNewComplaint
                    ? "1"
                    : "0"
            );
        }

        if (
            typeof req.body?.notifyPaymentError ===
            "boolean"
        ) {
            setSetting(
                "notify_payment_error",
                req.body.notifyPaymentError
                    ? "1"
                    : "0"
            );
        }

        if (
            typeof req.body?.notifyPaidOrder ===
            "boolean"
        ) {
            setSetting(
                "notify_paid_order",
                req.body.notifyPaidOrder
                    ? "1"
                    : "0"
            );
        }

        if (
            req.body?.notificationEmail !==
            undefined
        ) {
            const notificationEmail =
                String(
                    req.body.notificationEmail ||
                    ""
                )
                    .trim()
                    .toLowerCase();

            if (
                notificationEmail &&
                !notificationEmail.includes("@")
            ) {
                return res.status(400).json({
                    success: false,
                    message:
                        "Enter a valid notification email."
                });
            }

            setSetting(
                "notification_email",
                notificationEmail
            );
        }

        console.log("Store settings updated by admin.");

        return res.json({ success: true, message: "Settings saved." });
    } catch (error) {
        console.error("Settings update error:", error);
        return res.status(500).json({ success: false, message: "Unable to save settings." });
    }

});

/* =========================================================
   ADMIN SYSTEM STATUS
========================================================= */

app.get(
    "/api/admin/system-status",
    requireAdmin,
    async (req, res) => {

        let databaseStatus =
            "healthy";

        try {
            db.prepare(`
                SELECT 1
            `).get();
        } catch (error) {
            databaseStatus =
                "error";
        }

        return res.json({
            success: true,

            system: {

                smtp: {
                    status:
                        smtpStatus
                },

                environment:
                    process.env.NODE_ENV ===
                        "production"
                        ? "production"
                        : "development",

                database: {
                    status:
                        databaseStatus
                },
            }
        });
    }
);
/* =========================================================
   ADMIN — ANALYTICS
========================================================= */

app.get("/api/admin/analytics", requireAdmin, (req, res) => {
    try {

        /* =====================================================
           MONEY
        ===================================================== */

        const revenueRow = db.prepare(`
            SELECT
                COALESCE(
                    SUM(amount_charged),
                    0
                ) AS revenue
            FROM orders
            WHERE amount_charged > 0
              AND status NOT IN (
                    'Refunded',
                    'Cancelled',
                    'Failed'
              )
        `).get();


        const todayRevenueRow = db.prepare(`
            SELECT
                COALESCE(
                    SUM(amount_charged),
                    0
                ) AS revenue
            FROM orders
            WHERE amount_charged > 0
              AND status NOT IN (
                    'Refunded',
                    'Cancelled',
                    'Failed'
              )
              AND paid_at IS NOT NULL
              AND date(
                    datetime(paid_at)
                  ) = date('now')
        `).get();


        const sevenDayRevenueRow = db.prepare(`
            SELECT
                COALESCE(
                    SUM(amount_charged),
                    0
                ) AS revenue
            FROM orders
            WHERE amount_charged > 0
              AND status NOT IN (
                    'Refunded',
                    'Cancelled',
                    'Failed'
              )
              AND paid_at IS NOT NULL
              AND datetime(paid_at)
                    >= datetime(
                        'now',
                        '-7 days'
                    )
        `).get();


        const monthRevenueRow = db.prepare(`
            SELECT
                COALESCE(
                    SUM(amount_charged),
                    0
                ) AS revenue
            FROM orders
            WHERE amount_charged > 0
              AND status NOT IN (
                    'Refunded',
                    'Cancelled',
                    'Failed'
              )
              AND paid_at IS NOT NULL
              AND strftime(
                    '%Y-%m',
                    datetime(paid_at)
                  ) = strftime(
                    '%Y-%m',
                    'now'
                  )
        `).get();


        const supplierCostRow = db.prepare(`
            SELECT
                COALESCE(SUM(oi.supplier_cost_ngn * oi.quantity), 0) AS cost,
                COALESCE(SUM(CASE
                    WHEN oi.supplier_price_usd > 0
                      AND (oi.supplier_cost_ngn <= 0 OR oi.supplier_fx_rate IS NULL OR oi.supplier_fx_rate <= 0)
                    THEN oi.quantity ELSE 0 END), 0) AS uncosted_units
            FROM order_items oi
            INNER JOIN orders o
                ON o.order_id =
                   oi.order_id
            WHERE o.amount_charged > 0
              AND o.status NOT IN (
                    'Refunded',
                    'Cancelled',
                    'Failed'
              )
        `).get();


        const refundedValueRow = db.prepare(`
            SELECT
                COALESCE(
                    SUM(amount_charged),
                    0
                ) AS value
            FROM orders
            WHERE status = 'Refunded'
        `).get();


        /* =====================================================
           ORDERS
        ===================================================== */

        const orderStats = db.prepare(`
            SELECT
                COUNT(*) AS total,

                SUM(
                    CASE
                        WHEN amount_charged > 0
                         AND status NOT IN (
                            'Refunded',
                            'Cancelled',
                            'Failed'
                         )
                        THEN 1
                        ELSE 0
                    END
                ) AS paid,

                SUM(
                    CASE
                        WHEN status = 'Pending'
                        AND amount_charged = 0
                        THEN 1
                        ELSE 0
                    END
                ) AS pending,

                SUM(
                    CASE
                        WHEN status = 'Processing'
                        THEN 1
                        ELSE 0
                    END
                ) AS processing,

                SUM(
                    CASE
                        WHEN status = 'Completed'
                        THEN 1
                        ELSE 0
                    END
                ) AS completed,

                SUM(
                    CASE
                        WHEN status = 'Failed'
                        THEN 1
                        ELSE 0
                    END
                ) AS failed,

                SUM(
                    CASE
                        WHEN status = 'Cancelled'
                        THEN 1
                        ELSE 0
                    END
                ) AS cancelled,

                SUM(
                    CASE
                        WHEN status = 'Refunded'
                        THEN 1
                        ELSE 0
                    END
                ) AS refunded

            FROM orders
        `).get();


        /* =====================================================
           FULFILLMENT
        ===================================================== */

        const fulfillmentStats =
            db.prepare(`
                SELECT
                    COUNT(*) AS total,

                    SUM(
                        CASE
                            WHEN oi.fulfillment_status =
                                 'Completed'
                            THEN 1
                            ELSE 0
                        END
                    ) AS completed,

                    SUM(
                        CASE
                            WHEN oi.fulfillment_status =
                                 'Processing'
                            THEN 1
                            ELSE 0
                        END
                    ) AS processing,

                    SUM(
                        CASE
                            WHEN oi.fulfillment_status =
                                 'Failed'
                            THEN 1
                            ELSE 0
                        END
                    ) AS failed

                FROM order_items oi

                INNER JOIN orders o
                    ON o.order_id =
                       oi.order_id

                WHERE o.amount_charged > 0
                  AND o.status NOT IN (
                        'Refunded',
                        'Cancelled'
                  )
            `).get();


        /* =====================================================
           CUSTOMERS
        ===================================================== */

        const customerStats =
            db.prepare(`
                SELECT
                    COUNT(*) AS total
                FROM users
                WHERE role = 'customer'
            `).get();


        const repeatCustomers =
            db.prepare(`
                SELECT
                    COUNT(*) AS total
                FROM (
                    SELECT
                        user_id
                    FROM orders

                    WHERE user_id IS NOT NULL
                      AND amount_charged > 0
                      AND status NOT IN (
                            'Refunded',
                            'Cancelled',
                            'Failed'
                      )

                    GROUP BY user_id

                    HAVING COUNT(*) > 1
                )
            `).get();


        const newCustomersMonth =
            db.prepare(`
                SELECT
                    COUNT(*) AS total
                FROM users
                WHERE role = 'customer'
                  AND strftime(
                        '%Y-%m',
                        datetime(created_at)
                      ) = strftime(
                        '%Y-%m',
                        'now'
                      )
            `).get();


        /* =====================================================
           TOP PRODUCTS
        ===================================================== */

        const packageBreakdown =
            db.prepare(`
                SELECT
                    oi.title AS title,

                    SUM(
                        oi.quantity
                    ) AS units_sold,

                    SUM(
                        oi.price *
                        oi.quantity
                    ) AS total_sell,

                    SUM(oi.supplier_cost_ngn * oi.quantity) AS total_cost,
                    SUM(CASE
                        WHEN oi.supplier_price_usd > 0
                          AND (oi.supplier_cost_ngn <= 0 OR oi.supplier_fx_rate IS NULL OR oi.supplier_fx_rate <= 0)
                        THEN oi.quantity ELSE 0 END) AS uncosted_units

                FROM order_items oi

                INNER JOIN orders o
                    ON oi.order_id =
                       o.order_id

                WHERE o.amount_charged > 0
                  AND o.status NOT IN (
                        'Refunded',
                        'Cancelled',
                        'Failed'
                  )

                GROUP BY oi.title

                ORDER BY total_sell DESC
            `).all();


        const packages =
            packageBreakdown.map(
                row => {

                    const sell =
                        Number(
                            row.total_sell ||
                            0
                        );

                    const cost =
                        Number(
                            row.total_cost ||
                            0
                        );

                    const costComplete = Number(row.uncosted_units || 0) === 0;
                    const profit = costComplete ? sell - cost : null;

                    return {
                        title:
                            row.title,

                        unitsSold:
                            Number(
                                row.units_sold ||
                                0
                            ),

                        sellPrice:
                            sell,

                        supplierPrice:
                            costComplete ? cost : null,

                        uncostedUnits: Number(row.uncosted_units || 0),
                        profit,

                        margin:
                            costComplete && sell > 0
                                ? Number(((profit / sell) * 100).toFixed(2))
                                : null
                    };
                }
            );


        /* =====================================================
           TOP CUSTOMERS
        ===================================================== */

        const topCustomers =
            db.prepare(`
                SELECT
                    u.id,
                    u.name,
                    u.email,

                    COUNT(o.id)
                        AS order_count,

                    COALESCE(
                        SUM(
                            o.amount_charged
                        ),
                        0
                    ) AS spending

                FROM users u

                INNER JOIN orders o
                    ON o.user_id =
                       u.id

                WHERE o.amount_charged > 0
                  AND o.status NOT IN (
                        'Refunded',
                        'Cancelled',
                        'Failed'
                  )

                GROUP BY
                    u.id,
                    u.name,
                    u.email

                ORDER BY spending DESC

                LIMIT 10
            `).all()
                .map(customer => ({
                    id:
                        customer.id,

                    name:
                        customer.name,

                    email:
                        customer.email,

                    orderCount:
                        Number(
                            customer.order_count ||
                            0
                        ),

                    totalSpending:
                        Number(
                            customer.spending ||
                            0
                        ) / 100
                }));


        /* =====================================================
           LAST 7 DAYS SALES
        ===================================================== */

        const dailySales =
            db.prepare(`
                SELECT
                    date(
                        datetime(paid_at)
                    ) AS day,

                    COUNT(*) AS orders,

                    COALESCE(
                        SUM(amount_charged),
                        0
                    ) AS revenue

                FROM orders

                WHERE amount_charged > 0
                  AND paid_at IS NOT NULL
                  AND status NOT IN (
                        'Refunded',
                        'Cancelled',
                        'Failed'
                  )

                  AND datetime(paid_at)
                        >= datetime(
                            'now',
                            '-7 days'
                        )

                GROUP BY
                    date(
                        datetime(paid_at)
                    )

                ORDER BY day ASC
            `).all()
                .map(row => ({
                    day:
                        row.day,

                    orders:
                        Number(
                            row.orders ||
                            0
                        ),

                    revenue:
                        Number(
                            row.revenue ||
                            0
                        ) / 100
                }));


        /* =====================================================
           FINAL CALCULATIONS
        ===================================================== */

        const totalRevenue =
            Number(
                revenueRow.revenue ||
                0
            ) / 100;


        const uncostedSupplierUnits = Number(supplierCostRow.uncosted_units || 0);
        const profitDataComplete = uncostedSupplierUnits === 0;
        const supplierCost = profitDataComplete ? Number(supplierCostRow.cost || 0) : null;
        const profit = profitDataComplete ? totalRevenue - supplierCost : null;
        const profitMargin = profitDataComplete && totalRevenue > 0
            ? Number(((profit / totalRevenue) * 100).toFixed(2))
            : null;


        const paidOrders =
            Number(
                orderStats.paid ||
                0
            );


        const averageOrderValue =
            paidOrders > 0
                ? totalRevenue /
                paidOrders
                : 0;


        const completedFulfillment =
            Number(
                fulfillmentStats.completed ||
                0
            );


        const failedFulfillment =
            Number(
                fulfillmentStats.failed ||
                0
            );


        const terminalFulfillment =
            completedFulfillment +
            failedFulfillment;


        const fulfillmentSuccessRate =
            terminalFulfillment > 0
                ? Number(
                    (
                        completedFulfillment /
                        terminalFulfillment *
                        100
                    ).toFixed(2)
                )
                : 0;


        const analytics = {

            money: {
                totalRevenue,

                todayRevenue:
                    Number(
                        todayRevenueRow.revenue ||
                        0
                    ) / 100,

                sevenDayRevenue:
                    Number(
                        sevenDayRevenueRow.revenue ||
                        0
                    ) / 100,

                monthRevenue:
                    Number(
                        monthRevenueRow.revenue ||
                        0
                    ) / 100,

                supplierCost,
                supplierCostIncompleteUnits: uncostedSupplierUnits,
                profitDataComplete,

                grossProfit:
                    profit,

                profitMargin,

                averageOrderValue,

                refundedOrderValue:
                    Number(
                        refundedValueRow.value ||
                        0
                    ) / 100
            },


            orders: {
                total:
                    Number(
                        orderStats.total ||
                        0
                    ),

                paid:
                    paidOrders,

                pending:
                    Number(
                        orderStats.pending ||
                        0
                    ),

                processing:
                    Number(
                        orderStats.processing ||
                        0
                    ),

                completed:
                    Number(
                        orderStats.completed ||
                        0
                    ),

                failed:
                    Number(
                        orderStats.failed ||
                        0
                    ),

                cancelled:
                    Number(
                        orderStats.cancelled ||
                        0
                    ),

                refunded:
                    Number(
                        orderStats.refunded ||
                        0
                    )
            },


            fulfillment: {
                total:
                    Number(
                        fulfillmentStats.total ||
                        0
                    ),

                completed:
                    completedFulfillment,

                processing:
                    Number(
                        fulfillmentStats.processing ||
                        0
                    ),

                failed:
                    failedFulfillment,

                successRate:
                    fulfillmentSuccessRate
            },


            customers: {
                total:
                    Number(
                        customerStats.total ||
                        0
                    ),

                repeat:
                    Number(
                        repeatCustomers.total ||
                        0
                    ),

                newThisMonth:
                    Number(
                        newCustomersMonth.total ||
                        0
                    )
            },

            packages,

            topCustomers,

            dailySales
        };


        return res.json({
            success: true,
            analytics
        });

    } catch (error) {

        logger.error(
            "Could not load admin analytics:",
            error.message
        );

        return res.status(500).json({
            success: false,
            message:
                "Unable to load analytics."
        });
    }
});


/* =========================================================
   HIRO_CUSTOMER_MANAGEMENT_V1
   Additive customer management schema and admin APIs.
========================================================= */

db.exec(`
    CREATE TABLE IF NOT EXISTS customer_admin_notes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        note TEXT NOT NULL,
        admin_id INTEGER,
        admin_email TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS customer_admin_tags (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        tag TEXT NOT NULL,
        admin_id INTEGER,
        created_at TEXT NOT NULL,
        UNIQUE(user_id, tag),
        FOREIGN KEY (user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS customer_feature_access (
        user_id INTEGER NOT NULL,
        feature TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        updated_by INTEGER,
        updated_at TEXT NOT NULL,
        PRIMARY KEY(user_id, feature),
        FOREIGN KEY (user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS customer_admin_audit (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        admin_id INTEGER,
        admin_email TEXT,
        action TEXT NOT NULL,
        details TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id)
    );
`);

// Customer controls and tier are additive; existing customer access remains unchanged.
for (const [column, definition] of Object.entries({
    wallet_frozen: "INTEGER NOT NULL DEFAULT 0",
    banned: "INTEGER NOT NULL DEFAULT 0",
    shadow_banned: "INTEGER NOT NULL DEFAULT 0",
    customer_tier: "TEXT NOT NULL DEFAULT 'Standard'",
    customer_control_reason: "TEXT"
})) {
    try { db.exec(`ALTER TABLE users ADD COLUMN ${column} ${definition}`); }
    catch (error) {
        if (!String(error.message).toLowerCase().includes("duplicate column")) throw error;
    }
}

const HIRO_CUSTOMER_FEATURES = [
    "wishlist",
    "game_accounts",
    "hiro_coins",
    "coupons",
    "support"
];

function hiroCustomerAudit(req, userId, action, details = {}) {
    try {
        const admin = db.prepare(
            "SELECT id, email FROM users WHERE id = ? AND role = 'admin'"
        ).get(req.session.userId);

        db.prepare(`
            INSERT INTO customer_admin_audit
                (user_id, admin_id, admin_email, action, details, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
        `).run(
            userId,
            admin?.id || null,
            admin?.email || null,
            String(action).slice(0, 100),
            JSON.stringify(details),
            new Date().toISOString()
        );
    } catch (error) {
        console.error("Customer audit log error:", error.message);
    }
}

function hiroGetCustomerFeatures(userId) {
    const rows = db.prepare(`
        SELECT feature, enabled
        FROM customer_feature_access
        WHERE user_id = ?
    `).all(userId);

    const stored = Object.fromEntries(
        rows.map(row => [row.feature, Boolean(row.enabled)])
    );

    // Existing customers retain access unless an admin explicitly disables it.
    return Object.fromEntries(
        HIRO_CUSTOMER_FEATURES.map(feature => [
            feature,
            stored[feature] === undefined ? true : stored[feature]
        ])
    );
}

/*
 * Apply this middleware to the matching customer-facing feature routes.
 * Unconfigured feature rows default to enabled to preserve existing access.
 */
function requireCustomerFeature(feature) {
    return function customerFeatureAccess(req, res, next) {
        if (!HIRO_CUSTOMER_FEATURES.includes(feature)) {
            return res.status(500).json({
                success: false,
                message: "Customer feature configuration error."
            });
        }

        if (!req.session || !req.session.userId) {
            return res.status(401).json({
                success: false,
                message: "Please log in."
            });
        }

        const setting = db.prepare(`
            SELECT cfa.enabled, u.banned, u.wallet_frozen
            FROM users u LEFT JOIN customer_feature_access cfa
              ON cfa.user_id=u.id AND cfa.feature=?
            WHERE u.id = ?
        `).get(feature, req.session.userId);

        if (setting && Number(setting.banned) === 1) {
            return res.status(403).json({ success:false, message:"This account is currently restricted." });
        }
        if (feature === "hiro_coins" && setting && Number(setting.wallet_frozen) === 1) {
            return res.status(403).json({ success:false, walletFrozen:true, message:"HIRO Coin wallet activity is temporarily frozen. Contact support." });
        }
        if (setting && setting.enabled !== null && Number(setting.enabled) !== 1) {
            return res.status(403).json({
                success: false,
                featureDisabled: true,
                feature,
                message: "This feature is currently unavailable for your account."
            });
        }

        next();
    };
}

// Make the enforcement middleware available to the existing route definitions.
app.locals.requireCustomerFeature = requireCustomerFeature;

function hiroGetAdminCustomer(userId) {
    return db.prepare(`
        SELECT id, name, email, phone, role, email_verified, created_at
        FROM users
        WHERE id = ? AND role = 'customer'
    `).get(userId);
}

function hiroAdminCustomerId(req, res) {
    const id = Number(req.params.userId);
    if (!Number.isSafeInteger(id) || id < 1) {
        res.status(400).json({ success: false, message: "Invalid customer ID." });
        return null;
    }

    const customer = hiroGetAdminCustomer(id);
    if (!customer) {
        res.status(404).json({ success: false, message: "Customer not found." });
        return null;
    }

    return customer;
}

// Full customer profile, orders/payment history, notes, tags and access settings.
app.get("/api/admin/customers/:userId/details", requireAdmin, (req, res) => {
    try {
        const customer = hiroAdminCustomerId(req, res);
        if (!customer) return;

        const customerOrders = db.prepare(`
            SELECT
                id, order_id, reference, email, phone,
                amount, order_total, amount_charged,
                currency, status, paid_at, created_at
            FROM orders
            WHERE user_id = ? OR (user_id IS NULL AND LOWER(email) = LOWER(?))
            ORDER BY created_at DESC
            LIMIT 200
        `).all(customer.id, customer.email);

        const notes = db.prepare(`
            SELECT id, note, admin_email, created_at
            FROM customer_admin_notes
            WHERE user_id = ?
            ORDER BY created_at DESC
            LIMIT 100
        `).all(customer.id);

        const tags = db.prepare(`
            SELECT tag FROM customer_admin_tags
            WHERE user_id = ?
            ORDER BY tag COLLATE NOCASE
        `).all(customer.id).map(row => row.tag);

        const activity = db.prepare(`
            SELECT action, details, admin_email, created_at
            FROM customer_admin_audit
            WHERE user_id = ?
            ORDER BY created_at DESC
            LIMIT 100
        `).all(customer.id).map(row => ({
            action: row.action,
            details: row.details,
            adminEmail: row.admin_email,
            createdAt: row.created_at
        }));

        const orderCount = customerOrders.length;
        const totalSpending = customerOrders.reduce((sum, order) => {
            const status = String(order.status || "").toLowerCase();
            if (["failed", "cancelled", "refunded"].includes(status)) return sum;
            const raw = Number(order.amount_charged || order.order_total || order.amount || 0);
            // amount_charged is stored in minor units in this application.
            const value = order.amount_charged
                ? raw / 100
                : raw;
            return sum + value;
        }, 0);

        return res.json({
            success: true,
            customer: {
                id: customer.id,
                name: customer.name,
                email: customer.email,
                phone: customer.phone,
                emailVerified: Boolean(customer.email_verified),
                createdAt: customer.created_at,
                status: "Active",
                orderCount,
                totalSpending
            },
            orders: customerOrders.map(order => ({
                id: order.id,
                orderId: order.order_id,
                reference: order.reference,
                status: order.status,
                currency: order.currency || "NGN",
                amount: Number(order.amount || 0),
                orderTotal: Number(order.order_total || 0),
                amountCharged: Number(order.amount_charged || 0),
                paidAt: order.paid_at,
                createdAt: order.created_at
            })),
            notes,
            tags,
            features: hiroGetCustomerFeatures(customer.id),
            activity
        });
    } catch (error) {
        console.error("Admin customer details error:", error);
        return res.status(500).json({ success: false, message: "Unable to load customer details." });
    }
});

// Edit only basic profile details. Email and credentials are not editable here.
app.patch("/api/admin/customers/:userId/profile", requireAdmin, (req, res) => {
    try {
        const customer = hiroAdminCustomerId(req, res);
        if (!customer) return;

        const name = String(req.body?.name || "").trim();
        const phone = String(req.body?.phone || "").trim();

        if (!name || name.length > 120) {
            return res.status(400).json({ success: false, message: "Enter a valid customer name." });
        }
        if (phone.length > 40) {
            return res.status(400).json({ success: false, message: "Phone number is too long." });
        }

        db.prepare("UPDATE users SET name = ?, phone = ? WHERE id = ?")
            .run(name, phone || null, customer.id);

        hiroCustomerAudit(req, customer.id, "profile_updated", {
            changedFields: ["name", "phone"]
        });

        return res.json({ success: true, message: "Customer profile updated." });
    } catch (error) {
        console.error("Admin customer profile update error:", error);
        return res.status(500).json({ success: false, message: "Unable to update customer profile." });
    }
});

// Private internal note.
app.post("/api/admin/customers/:userId/notes", requireAdmin, (req, res) => {
    try {
        const customer = hiroAdminCustomerId(req, res);
        if (!customer) return;

        const note = String(req.body?.note || "").trim();
        if (!note || note.length > 3000) {
            return res.status(400).json({ success: false, message: "A note of 1–3000 characters is required." });
        }

        const admin = db.prepare("SELECT email FROM users WHERE id = ?").get(req.session.userId);
        const createdAt = new Date().toISOString();

        db.prepare(`
            INSERT INTO customer_admin_notes
                (user_id, note, admin_id, admin_email, created_at)
            VALUES (?, ?, ?, ?, ?)
        `).run(customer.id, note, req.session.userId, admin?.email || null, createdAt);

        hiroCustomerAudit(req, customer.id, "private_note_added");
        return res.json({ success: true, message: "Private note saved." });
    } catch (error) {
        console.error("Customer note error:", error);
        return res.status(500).json({ success: false, message: "Unable to save note." });
    }
});

// Replace a customer's tags with the supplied list.
app.put("/api/admin/customers/:userId/tags", requireAdmin, (req, res) => {
    try {
        const customer = hiroAdminCustomerId(req, res);
        if (!customer) return;

        const input = req.body?.tags;
        if (!Array.isArray(input) || input.length > 20) {
            return res.status(400).json({ success: false, message: "Provide up to 20 tags." });
        }

        const tags = [...new Set(input.map(tag => String(tag).trim().toLowerCase()))]
            .filter(tag => tag && tag.length <= 32);

        const save = db.transaction(() => {
            db.prepare("DELETE FROM customer_admin_tags WHERE user_id = ?").run(customer.id);
            const insert = db.prepare(`
                INSERT OR IGNORE INTO customer_admin_tags (user_id, tag, admin_id, created_at)
                VALUES (?, ?, ?, ?)
            `);
            for (const tag of tags) {
                insert.run(customer.id, tag, req.session.userId, new Date().toISOString());
            }
        });
        save();

        hiroCustomerAudit(req, customer.id, "tags_updated", { tags });
        return res.json({ success: true, tags });
    } catch (error) {
        console.error("Customer tags error:", error);
        return res.status(500).json({ success: false, message: "Unable to update tags." });
    }
});

// Individual feature controls. This writes explicit allow/deny settings.
app.put("/api/admin/customers/:userId/features", requireAdmin, (req, res) => {
    try {
        const customer = hiroAdminCustomerId(req, res);
        if (!customer) return;

        const features = req.body?.features;
        if (!features || typeof features !== "object" || Array.isArray(features)) {
            return res.status(400).json({ success: false, message: "Feature settings are required." });
        }

        const entries = Object.entries(features);
        if (entries.some(([key, value]) =>
            !HIRO_CUSTOMER_FEATURES.includes(key) || typeof value !== "boolean"
        )) {
            return res.status(400).json({ success: false, message: "Invalid feature setting." });
        }

        const save = db.transaction(() => {
            const statement = db.prepare(`
                INSERT INTO customer_feature_access
                    (user_id, feature, enabled, updated_by, updated_at)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(user_id, feature) DO UPDATE SET
                    enabled = excluded.enabled,
                    updated_by = excluded.updated_by,
                    updated_at = excluded.updated_at
            `);

            for (const [feature, enabled] of entries) {
                statement.run(
                    customer.id,
                    feature,
                    enabled ? 1 : 0,
                    req.session.userId,
                    new Date().toISOString()
                );
            }
        });
        save();

        hiroCustomerAudit(req, customer.id, "feature_access_updated", features);
        return res.json({
            success: true,
            features: hiroGetCustomerFeatures(customer.id)
        });
    } catch (error) {
        console.error("Customer feature access error:", error);
        return res.status(500).json({ success: false, message: "Unable to update feature access." });
    }
});

// Admin-triggered manual email verification. Updates the login gate and records the action.
app.post("/api/admin/customers/:userId/manual-verify", requireAdmin, (req, res) => {
    try {
        const customer = hiroAdminCustomerId(req, res);
        if (!customer) return;
        if (Number(customer.email_verified) === 1) return res.json({ success: true, message: "Customer email is already verified." });
        const now = new Date().toISOString();
        const verify = db.transaction(() => {
            db.prepare("UPDATE users SET email_verified = 1 WHERE id = ?").run(customer.id);
            db.prepare("UPDATE email_verification_tokens SET used = 1 WHERE user_id = ? AND used = 0").run(customer.id);
            hiroCustomerAudit(req, customer.id, "email_manually_verified", { email: customer.email, verifiedByAdminId: req.session.userId, verifiedAt: now });
        });
        verify();
        return res.json({ success: true, message: "Customer email manually verified. They can now sign in." });
    } catch (error) {
        console.error("Manual customer email verification error:", error);
        return res.status(500).json({ success: false, message: "Unable to manually verify customer email." });
    }
});

// Admin-triggered verification email. Only a hashed token is stored.
app.post("/api/admin/customers/:userId/send-verification", requireAdmin, async (req, res) => {
    try {
        const customer = hiroAdminCustomerId(req, res);
        if (!customer) return;

        if (Number(customer.email_verified) === 1) {
            return res.status(400).json({ success: false, message: "This email is already verified." });
        }

        const { rawToken, tokenHash } = createAuthToken();
        const createdAt = new Date().toISOString();
        const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();

        db.prepare(`
            INSERT INTO email_verification_tokens (user_id, token_hash, expires_at, created_at)
            VALUES (?, ?, ?, ?)
        `).run(customer.id, tokenHash, expiresAt, createdAt);

        const verifyUrl = `${FRONTEND_ORIGIN}/verify-email?token=${encodeURIComponent(rawToken)}`

        await sendTrackedEmail({
            from: `"Hiro Store" <${process.env.SMTP_USER}>`,
            to: customer.email,
            subject: "Verify your Hiro Store account",
            html: `<p>Hello ${escapeHtmlForEmail(customer.name)},</p>
                   <p>An administrator has requested that you verify your Hiro Store email address.</p>
                   <p><a href="${verifyUrl}">Verify your email address</a></p>
                   <p>This link expires in 1 hour.</p>`
        });

        hiroCustomerAudit(req, customer.id, "verification_email_sent");
        return res.json({ success: true, message: "Verification email sent." });
    } catch (error) {
        console.error("Admin verification email error:", error);
        return res.status(500).json({ success: false, message: "Unable to send verification email. Check email service settings." });
    }
});

// Admin-triggered password reset. The admin never receives the token or password.
app.post("/api/admin/customers/:userId/send-password-reset", requireAdmin, async (req, res) => {
    try {
        const customer = hiroAdminCustomerId(req, res);
        if (!customer) return;

        const { rawToken, tokenHash } = createAuthToken();
        const createdAt = new Date().toISOString();
        const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();

        db.prepare(`
            INSERT INTO password_reset_tokens (user_id, token_hash, expires_at, created_at)
            VALUES (?, ?, ?, ?)
        `).run(customer.id, tokenHash, expiresAt, createdAt);

        const resetUrl = `${FRONTEND_ORIGIN}/reset-password.html?token=${encodeURIComponent(rawToken)}`;

        await sendTrackedEmail({
            from: `"Hiro Store" <${process.env.SMTP_USER}>`,
            to: customer.email,
            subject: "Reset your Hiro Store password",
            html: `<p>Hello ${escapeHtmlForEmail(customer.name)},</p>
                   <p>An administrator has requested a password-reset link for your account.</p>
                   <p><a href="${resetUrl}">Reset your password</a></p>
                   <p>This link expires in 30 minutes. If you did not expect this email, you can ignore it.</p>`
        });

        hiroCustomerAudit(req, customer.id, "password_reset_email_sent");
        return res.json({ success: true, message: "Password-reset email sent." });
    } catch (error) {
        console.error("Admin password reset email error:", error);
        return res.status(500).json({ success: false, message: "Unable to send password-reset email. Check email service settings." });
    }
});

// Customer-management schema and routes end.

/* =========================================================
   ADMIN — GET CUSTOMERS
========================================================= */

app.get("/api/admin/customers", requireAdmin, (req, res) => {
    try {
        const customers = db.prepare(`
            SELECT u.id,u.name,u.email,u.phone,u.role,u.email_verified,u.created_at,
                u.wallet_frozen,u.banned,u.shadow_banned,u.customer_tier,u.customer_control_reason,
                COUNT(DISTINCT o.id) AS order_count,
                COALESCE(SUM(CASE WHEN o.status NOT IN ('Failed','Cancelled','Refunded') THEN
                    CASE WHEN o.amount_charged > 0 THEN o.amount_charged / 100.0 ELSE COALESCE(o.order_total,o.amount,0) END
                    ELSE 0 END),0) AS total_spending,
                SUM(CASE WHEN LOWER(o.status)='refunded' THEN 1 ELSE 0 END) AS refunded_orders,
                MAX(o.created_at) AS last_order,
                COALESCE((SELECT SUM(ct.amount) FROM coin_transactions ct WHERE ct.user_id=u.id),0) AS hiro_coin_balance,
                (SELECT COUNT(*) FROM game_account_transactions gat WHERE gat.buyer_user_id=u.id AND gat.status='disputed') AS disputes
            FROM users u LEFT JOIN orders o ON o.user_id=u.id
            WHERE u.role='customer'
            GROUP BY u.id ORDER BY u.created_at DESC
        `).all();
        return res.json({success:true,customers:customers.map(customer=>({
            id:customer.id,name:customer.name,email:customer.email,phone:customer.phone,role:customer.role,
            orderCount:Number(customer.order_count||0),totalSpending:Number(customer.total_spending||0),
            refundedOrders:Number(customer.refunded_orders||0),disputes:Number(customer.disputes||0),
            refundDisputeRatio:Number(customer.order_count||0)?(Number(customer.refunded_orders||0)+Number(customer.disputes||0))/Number(customer.order_count):0,
            hiroCoinBalance:Number(customer.hiro_coin_balance||0),walletFrozen:Boolean(customer.wallet_frozen),
            banned:Boolean(customer.banned),shadowBanned:Boolean(customer.shadow_banned),
            tier:customer.customer_tier||"Standard",controlReason:customer.customer_control_reason||null,
            linkedVirtualAccount:null,virtualAccountStatus:"not_connected",
            lastOrder:customer.last_order,createdAt:customer.created_at,
            status:Number(customer.email_verified)===1?"Verified":"Unverified",emailVerified:Boolean(customer.email_verified)
        }))});
    } catch(error) {
        console.error("Could not load admin customers:",error);
        return res.status(500).json({success:false,message:"Unable to load customers."});
    }
});

// Customer wallet and access controls. Every change is reasoned and audit logged.
app.patch("/api/admin/customers/:userId/controls", requireAdmin, (req,res) => {
    try {
        const customer=hiroAdminCustomerId(req,res); if(!customer)return;
        const action=String(req.body?.action||"");
        const reason=String(req.body?.reason||"").trim().slice(0,500);
        if(reason.length<10)return res.status(400).json({success:false,message:"Provide an audit reason of at least 10 characters."});
        const allowed=["freeze_wallet","unfreeze_wallet","ban","unban","shadow_ban","remove_shadow_ban","set_tier"];
        if(!allowed.includes(action))return res.status(400).json({success:false,message:"Unsupported customer control."});
        if(action==="set_tier"){
            const tier=String(req.body?.tier||"").trim();
            if(!["Standard","Silver","Gold","Platinum","VIP"].includes(tier))return res.status(400).json({success:false,message:"Choose a supported customer tier."});
            db.prepare("UPDATE users SET customer_tier=?,customer_control_reason=? WHERE id=?").run(tier,reason,customer.id);
            hiroCustomerAudit(req,customer.id,"tier_changed",{tier,reason});
        } else {
            const column=action.includes("wallet")?"wallet_frozen":action.includes("shadow")?"shadow_banned":"banned";
            const enabled=["freeze_wallet","ban","shadow_ban"].includes(action)?1:0;
            db.prepare(`UPDATE users SET ${column}=?,customer_control_reason=? WHERE id=?`).run(enabled,reason,customer.id);
            hiroCustomerAudit(req,customer.id,action,{enabled:Boolean(enabled),reason});
        }
        const updated=db.prepare("SELECT wallet_frozen,banned,shadow_banned,customer_tier,customer_control_reason FROM users WHERE id=?").get(customer.id);
        return res.json({success:true,controls:{walletFrozen:Boolean(updated.wallet_frozen),banned:Boolean(updated.banned),shadowBanned:Boolean(updated.shadow_banned),tier:updated.customer_tier,reason:updated.customer_control_reason}});
    } catch(error){console.error("Customer controls error:",error);return res.status(500).json({success:false,message:"Unable to update customer controls."});}
});

/* =========================================================
   ADMIN — VERIFY SESSION
========================================================= */

app.get("/api/admin/notifications/deliveries", requireAdmin, (req, res) => {
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    const offset = Math.max(0, Number(req.query.offset) || 0);
    const status = String(req.query.status || "").toLowerCase();
    const allowedStatus = ["accepted", "failed"].includes(status) ? status : null;
    const rows = db.prepare(`
        SELECT id, channel, provider, event_type AS eventType, recipient_masked AS recipient,
               subject, status, provider_message_id AS providerMessageId,
               failure_reason AS failureReason, created_at AS createdAt
        FROM notification_delivery_logs
        ${allowedStatus ? "WHERE status = ?" : ""}
        ORDER BY id DESC LIMIT ? OFFSET ?
    `).all(...(allowedStatus ? [allowedStatus, limit, offset] : [limit, offset]));
    const total = db.prepare(`SELECT COUNT(*) AS count FROM notification_delivery_logs ${allowedStatus ? "WHERE status = ?" : ""}`)
        .get(...(allowedStatus ? [allowedStatus] : [])).count;
    return res.json({ success: true, deliveries: rows, total, limit, offset });
});

app.get("/api/admin/session", requireAdmin, (req, res) => {
    const user = db.prepare(`SELECT id, name, email, phone, role, created_at FROM users WHERE id = ?`).get(req.session.userId);

    if (!user) return res.status(401).json({ success: false, authenticated: false });

    return res.json({
        success: true,
        authenticated: true,
        user: {
            id: user.id,
            name: user.name,
            email: user.email,
            phone: user.phone,
            role: user.role,
            createdAt: user.created_at
        }
    });
});

function expireOldPendingOrders() {
    return runSafePendingOrderExpiry({
        db,
        getSetting,
        reverseOrderRewards,
        logger
    });
}

/* =========================================================
   START SERVER
========================================================= */
setTimeout(
    expireOldPendingOrders,
    10 * 1000
);

setInterval(
    expireOldPendingOrders,
    60 * 60 * 1000
);

// Initial check after startup, then every 15 minutes. Alert is sent once per
// low-balance episode and re-armed only after the balance recovers.
const nexusBalanceMonitorTimer = setTimeout(() => {
    checkNexusLowBalance().catch(() => {});
    const timer = setInterval(() => checkNexusLowBalance().catch(() => {}), 15 * 60 * 1000);
    timer.unref?.();
}, 30 * 1000);
nexusBalanceMonitorTimer.unref?.();

installStaffManagement({ app, db, bcrypt, requireAdmin, authLimiter });
installStaffFinance({ app, db, requireAdmin });
installStaffPortalCore({ app, db, requireAdmin, bcrypt, encryptField, decryptField });
installStaffWorkspaces({ app, db, requireAdmin });
installCodeManagement({ app, db, requireAdmin, getCategory, ownerUserId: configuredAdminEmail ? Number(db.prepare("SELECT id FROM users WHERE email=? AND role='admin'").get(configuredAdminEmail)?.id || 0) : undefined });

app.use((err, req, res, next) => {
    console.error("Unhandled route error:", err);
    if (res.headersSent) return next(err);
    res.status(500).json({
        success: false,
        message: "Something went wrong. Please try again."
    });
});

app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on port ${PORT}`);
});
