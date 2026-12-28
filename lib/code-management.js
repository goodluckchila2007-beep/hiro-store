"use strict";

const crypto = require("crypto");

function installCodeManagement({ app, db, requireAdmin, getCategory, ownerUserId }) {
    const now = () => new Date().toISOString();
    const clean = (value, max = 160) => String(value ?? "").trim().slice(0, max);
    const ownerId = Number(ownerUserId || db.prepare("SELECT id FROM users WHERE role='admin' ORDER BY id ASC LIMIT 1").get()?.id || 0);

    db.exec(`
        CREATE TABLE IF NOT EXISTS diamond_giveaway_campaigns (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL,
            game_category_id TEXT NOT NULL,
            diamond_amount INTEGER NOT NULL CHECK(diamond_amount > 0),
            winner_count INTEGER NOT NULL CHECK(winner_count > 0),
            starts_at TEXT,
            ends_at TEXT,
            active INTEGER NOT NULL DEFAULT 1,
            created_by INTEGER NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            FOREIGN KEY(created_by) REFERENCES users(id)
        );
        CREATE TABLE IF NOT EXISTS diamond_giveaway_codes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            campaign_id INTEGER NOT NULL,
            code TEXT NOT NULL UNIQUE,
            redeemed_by INTEGER,
            player_id TEXT,
            server_id TEXT,
            redemption_status TEXT NOT NULL DEFAULT 'available'
                CHECK(redemption_status IN ('available','pending_fulfilment','fulfilled','cancelled')),
            redeemed_at TEXT,
            fulfilled_at TEXT,
            fulfilled_by INTEGER,
            created_at TEXT NOT NULL,
            FOREIGN KEY(campaign_id) REFERENCES diamond_giveaway_campaigns(id) ON DELETE CASCADE,
            FOREIGN KEY(redeemed_by) REFERENCES users(id),
            FOREIGN KEY(fulfilled_by) REFERENCES users(id)
        );
        CREATE INDEX IF NOT EXISTS idx_giveaway_codes_campaign ON diamond_giveaway_codes(campaign_id, redemption_status);
        CREATE INDEX IF NOT EXISTS idx_giveaway_codes_redeemer ON diamond_giveaway_codes(redeemed_by, redeemed_at);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_one_giveaway_claim_per_user_campaign
            ON diamond_giveaway_codes(campaign_id, redeemed_by) WHERE redeemed_by IS NOT NULL;
    `);

    const ownerOnly = (req, res, next) => {
        if (!ownerId || Number(req.session?.userId) !== ownerId) {
            return res.status(403).json({ success: false, message: "Only the store owner can manage giveaway codes." });
        }
        next();
    };

    const makeCode = () => { const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"; return Array.from(crypto.randomBytes(10), byte => alphabet[byte % alphabet.length]).join(""); };

    db.exec(`
        CREATE TABLE IF NOT EXISTS admin_referral_codes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            code TEXT NOT NULL UNIQUE,
            active INTEGER NOT NULL DEFAULT 1,
            created_by INTEGER NOT NULL,
            created_at TEXT NOT NULL,
            retired_at TEXT,
            FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
            FOREIGN KEY(created_by) REFERENCES users(id)
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_one_active_admin_referral_code
            ON admin_referral_codes(user_id) WHERE active=1;
    `);

    const createReferralCode = (userId, actorId) => {
        let code;
        do { code = makeCode(); }
        while (db.prepare("SELECT 1 FROM admin_referral_codes WHERE code=?").get(code));
        db.prepare("INSERT INTO admin_referral_codes(user_id,code,active,created_by,created_at) VALUES(?,?,1,?,?)")
            .run(userId,code,actorId,now());
        return code;
    };

    app.get("/api/admin/referral-codes", requireAdmin, ownerOnly, (req,res) => {
        const admins = db.prepare(`
            SELECT u.id,u.name,u.email,
                (SELECT c.code FROM admin_referral_codes c WHERE c.user_id=u.id AND c.active=1 LIMIT 1) AS code,
                (SELECT c.created_at FROM admin_referral_codes c WHERE c.user_id=u.id AND c.active=1 LIMIT 1) AS code_created_at
            FROM users u WHERE u.role='admin' ORDER BY u.id
        `).all();
        return res.json({success:true,admins:admins.map(a=>({userId:a.id,name:a.name,email:a.email,code:a.code,createdAt:a.code_created_at}))});
    });

    app.post("/api/admin/referral-codes/assign-all", requireAdmin, ownerOnly, (req,res) => {
        const admins = db.prepare("SELECT id FROM users WHERE role='admin' ORDER BY id").all();
        const assign = db.transaction(() => {
            for (const admin of admins) {
                const existing = db.prepare("SELECT id FROM admin_referral_codes WHERE user_id=? AND active=1").get(admin.id);
                if (!existing) createReferralCode(admin.id,req.session.userId);
            }
        });
        assign();
        return res.json({success:true,assignedCount:admins.length,message:"Unique referral codes are assigned to every administrator."});
    });

    app.post("/api/admin/referral-codes/:userId/reset", requireAdmin, ownerOnly, (req,res) => {
        const userId = Number(req.params.userId);
        const user = db.prepare("SELECT id FROM users WHERE id=? AND role='admin'").get(userId);
        if (!user) return res.status(404).json({success:false,message:"Administrator account not found."});
        const reset = db.transaction(() => {
            db.prepare("UPDATE admin_referral_codes SET active=0,retired_at=? WHERE user_id=? AND active=1").run(now(),userId);
            return createReferralCode(userId,req.session.userId);
        });
        const code = reset();
        return res.json({success:true,code,message:"Referral code reset. The previous code is retired and its history is preserved."});
    });

    app.get("/api/admin/giveaways", requireAdmin, ownerOnly, (req, res) => {
        const campaigns = db.prepare(`
            SELECT c.*,
                COUNT(g.id) AS issued_count,
                SUM(CASE WHEN g.redemption_status='pending_fulfilment' THEN 1 ELSE 0 END) AS pending_count,
                SUM(CASE WHEN g.redemption_status='fulfilled' THEN 1 ELSE 0 END) AS fulfilled_count
            FROM diamond_giveaway_campaigns c
            LEFT JOIN diamond_giveaway_codes g ON g.campaign_id=c.id
            GROUP BY c.id ORDER BY c.created_at DESC
        `).all().map(c => ({
            id: c.id, title: c.title, gameCategoryId: c.game_category_id,
            diamondAmount: Number(c.diamond_amount), winnerCount: Number(c.winner_count),
            startsAt: c.starts_at, endsAt: c.ends_at, active: Boolean(c.active),
            issuedCount: Number(c.issued_count || 0), pendingCount: Number(c.pending_count || 0),
            fulfilledCount: Number(c.fulfilled_count || 0)
        }));
        const codes = db.prepare(`
            SELECT g.id,g.campaign_id,g.code,g.redemption_status,g.player_id,g.server_id,
                   g.redeemed_at,g.fulfilled_at,u.name AS customer_name,u.email AS customer_email
            FROM diamond_giveaway_codes g LEFT JOIN users u ON u.id=g.redeemed_by
            ORDER BY g.created_at DESC LIMIT 500
        `).all().map(g => ({
            id:g.id,campaignId:g.campaign_id,code:g.code,status:g.redemption_status,
            playerId:g.player_id,serverId:g.server_id,redeemedAt:g.redeemed_at,
            fulfilledAt:g.fulfilled_at,customerName:g.customer_name,customerEmail:g.customer_email
        }));
        return res.json({ success:true, campaigns, codes });
    });

    app.post("/api/admin/giveaways", requireAdmin, ownerOnly, (req, res) => {
        try {
            const title = clean(req.body?.title, 120);
            const category = clean(req.body?.gameCategoryId, 80);
            const diamonds = Number(req.body?.diamondAmount);
            const winners = Number(req.body?.winnerCount);
            const startsAt = req.body?.startsAt ? new Date(req.body.startsAt).toISOString() : null;
            const endsAt = req.body?.endsAt ? new Date(req.body.endsAt).toISOString() : null;
            if (title.length < 3 || !getCategory(category)) return res.status(400).json({success:false,message:"Enter a campaign title and valid game category."});
            if (!Number.isSafeInteger(diamonds) || diamonds < 1 || diamonds > 1000000) return res.status(400).json({success:false,message:"Diamond amount must be a positive whole number."});
            if (!Number.isSafeInteger(winners) || winners < 1 || winners > 100) return res.status(400).json({success:false,message:"Winner count must be between 1 and 100."});
            if (startsAt && endsAt && new Date(endsAt) <= new Date(startsAt)) return res.status(400).json({success:false,message:"End date must be after start date."});
            const createdAt = now();
            const create = db.transaction(() => {
                const campaign = db.prepare(`INSERT INTO diamond_giveaway_campaigns
                    (title,game_category_id,diamond_amount,winner_count,starts_at,ends_at,active,created_by,created_at,updated_at)
                    VALUES(?,?,?,?,?,?,1,?,?,?)`).run(title,category,diamonds,winners,startsAt,endsAt,req.session.userId,createdAt,createdAt);
                const campaignId = Number(campaign.lastInsertRowid);
                const insert = db.prepare("INSERT INTO diamond_giveaway_codes(campaign_id,code,created_at) VALUES(?,?,?)");
                const issued = new Set();
                for (let i=0;i<winners;i++) {
                    let code;
                    do { code = makeCode(); } while (issued.has(code) || db.prepare("SELECT 1 FROM diamond_giveaway_codes WHERE code=?").get(code));
                    issued.add(code);
                    insert.run(campaignId,code,createdAt);
                }
                return campaignId;
            });
            const campaignId = create();
            const codes = db.prepare("SELECT id,code FROM diamond_giveaway_codes WHERE campaign_id=? ORDER BY id").all(campaignId);
            return res.status(201).json({success:true,campaignId,codes,message:"Giveaway created and unique single-use codes generated."});
        } catch (error) {
            if (error instanceof RangeError) return res.status(400).json({success:false,message:"Enter valid campaign dates."});
            console.error("Giveaway creation failed:",error);
            return res.status(500).json({success:false,message:"Unable to create giveaway."});
        }
    });

    app.patch("/api/admin/giveaways/:id", requireAdmin, ownerOnly, (req, res) => {
        const id = Number(req.params.id);
        if (!Number.isSafeInteger(id) || id < 1 || typeof req.body?.active !== "boolean") return res.status(400).json({success:false,message:"Provide a valid campaign and active state."});
        const result = db.prepare("UPDATE diamond_giveaway_campaigns SET active=?,updated_at=? WHERE id=?").run(req.body.active?1:0,now(),id);
        if (!result.changes) return res.status(404).json({success:false,message:"Giveaway campaign not found."});
        return res.json({success:true,message:req.body.active?"Giveaway activated.":"Giveaway paused."});
    });

    app.patch("/api/admin/giveaway-codes/:id/fulfil", requireAdmin, ownerOnly, (req, res) => {
        const id = Number(req.params.id);
        if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({success:false,message:"Invalid giveaway code."});
        const result = db.prepare(`UPDATE diamond_giveaway_codes SET redemption_status='fulfilled',fulfilled_at=?,fulfilled_by=?
            WHERE id=? AND redemption_status='pending_fulfilment'`).run(now(),req.session.userId,id);
        if (!result.changes) return res.status(409).json({success:false,message:"This code is not awaiting fulfilment."});
        return res.json({success:true,message:"Giveaway fulfilment recorded."});
    });

    app.post("/api/giveaways/redeem", (req, res) => {
        const userId = Number(req.session?.userId || 0);
        if (!userId) return res.status(401).json({success:false,message:"Sign in to redeem a giveaway code."});
        const user = db.prepare("SELECT id,role FROM users WHERE id=?").get(userId);
        if (!user || user.role !== "customer") return res.status(403).json({success:false,message:"Only customer accounts can redeem giveaway codes."});
        const code = clean(req.body?.code, 20).toUpperCase();
        const playerId = clean(req.body?.playerId, 80);
        const serverId = clean(req.body?.serverId, 40);
        if (!/^[A-Z]{10}$/.test(code) || !playerId || !serverId) return res.status(400).json({success:false,message:"Enter a valid giveaway code, game user ID and server ID."});
        const result = db.transaction(() => {
            const row = db.prepare(`SELECT g.id,g.campaign_id,g.redemption_status,c.active,c.starts_at,c.ends_at,c.title,c.diamond_amount,c.game_category_id
                FROM diamond_giveaway_codes g JOIN diamond_giveaway_campaigns c ON c.id=g.campaign_id WHERE g.code=?`).get(code);
            if (!row) return {status:404,message:"Giveaway code not found."};
            if (!row.active) return {status:410,message:"This giveaway is no longer active."};
            const at = Date.now();
            if (row.starts_at && at < new Date(row.starts_at).getTime()) return {status:400,message:"This giveaway has not started yet."};
            if (row.ends_at && at > new Date(row.ends_at).getTime()) return {status:410,message:"This giveaway has expired."};
            if (row.redemption_status !== "available") return {status:409,message:"This giveaway code has already been claimed or disabled."};
            const previousClaim = db.prepare("SELECT 1 FROM diamond_giveaway_codes WHERE campaign_id=? AND redeemed_by=?").get(row.campaign_id,userId);
            if (previousClaim) return {status:409,message:"You have already claimed a code in this giveaway."};
            const updated = db.prepare(`UPDATE diamond_giveaway_codes SET redeemed_by=?,player_id=?,server_id=?,redemption_status='pending_fulfilment',redeemed_at=?
                WHERE id=? AND redemption_status='available'`).run(userId,playerId,serverId,now(),row.id);
            if (!updated.changes) return {status:409,message:"This giveaway code has already been claimed."};
            return {status:200,message:"Code claimed. Your diamond prize is awaiting store fulfilment.",prize:{title:row.title,diamonds:Number(row.diamond_amount),gameCategoryId:row.game_category_id}};
        })();
        if (result.status !== 200) return res.status(result.status).json({success:false,message:result.message});
        return res.json({success:true,message:result.message,prize:result.prize});
    });
}

module.exports = { installCodeManagement };
