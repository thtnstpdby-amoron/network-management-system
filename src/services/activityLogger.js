const { pool } = require('../db/pool.js');
const { broadcastToAll } = require('../server/broadcast.js');

async function logActivity({
    category,
    action,
    status = 'INFO',

    actorId = null,
    actorUsername = null,
    actorRole = null,

    targetType = null,
    targetId = null,

    detail = null,

    ipAddress = null
}) {
    try {
        const result = await pool.query(
            `
            INSERT INTO activity_log (
                category,
                action,
                status,
                actor_id,
                actor_username,
                actor_role,
                target_type,
                target_id,
                detail,
                ip_address
            )
            VALUES (
                $1,$2,$3,
                $4,$5,$6,
                $7,$8,
                $9,
                $10
            )
            RETURNING *
            `,
            [
                category,
                action,
                status,
                actorId,
                actorUsername,
                actorRole,
                targetType,
                targetId,
                detail,
                ipAddress
            ]
        );
        const activity = result.rows[0];
        broadcastToAll(global.wss, {
            type: 'activity-log-new',
            data: activity
        });
    } catch (err) {

        console.error('[ACTIVITY]', err.message);
    }
}

module.exports = {
    logActivity
};