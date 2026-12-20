"use strict";

function expireAwaitingTransferTransactions(db, options = {}) {
    const now = options.now || new Date().toISOString();
    const limit = Math.max(1, Math.min(500, Number(options.limit) || 100));
    const expire = db.transaction(() => {
        const rows = db.prepare(`
            SELECT id, listing_id, public_ref FROM game_account_transactions
            WHERE status = 'awaiting_transfer'
              AND expires_at IS NOT NULL
              AND expires_at <= ?
            ORDER BY expires_at ASC
            LIMIT ?
        `).all(now, limit);
        const update = db.prepare(`
            UPDATE game_account_transactions
            SET status = 'expired', updated_at = ?
            WHERE id = ? AND status = 'awaiting_transfer' AND expires_at <= ?
        `);
        const release = db.prepare(`
            UPDATE game_account_listings SET status = 'approved', updated_at = ?
            WHERE id = ? AND status = 'reserved'
        `);
        const audit = db.prepare(`
            INSERT INTO game_account_transaction_events
                (transaction_id, actor_user_id, actor_role, action, details, created_at)
            VALUES (?, NULL, 'system', 'transaction_expired', ?, ?)
        `);
        let expired = 0;
        for (const row of rows) {
            const changed = update.run(now, row.id, now).changes;
            if (!changed) continue;
            release.run(now, row.listing_id);
            audit.run(row.id, "Buyer did not submit transfer evidence before the 24-hour reservation expiry.", now);
            expired += 1;
        }
        return { expired, transactionIds: rows.map(row => row.id).slice(0, expired) };
    });
    return expire();
}

module.exports = { expireAwaitingTransferTransactions };
