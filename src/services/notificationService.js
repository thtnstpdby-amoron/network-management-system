const { pool } = require('../db/pool.js');
const pushService = require('./pushService.js');
const { canSeeDevice } = require('../utils/areaAccess.js');

const CATEGORY_TITLE = {
    PPPOE_DISCONNECT: 'PPPoE Disconnect',
    ONU_OFFLINE: 'ONU Offline',
    ROUTER_DISCONNECT: 'Router Disconnected',
    OLT_DISCONNECT: 'OLT Disconnected',
};

function titleForCategory(category) {
    return CATEGORY_TITLE[category] ?? 'Network Management System';
}

const BELL_HISTORY_LIMIT = 10;
const DEVICE_HISTORY_LIMIT = 50;

async function getRecentNotifications(session, limit = BELL_HISTORY_LIMIT) {
    const isSuperAdmin = session?.role === 'SA(HAL)';
    const isTechnician = session?.role === 'technician' || session?.role === 'lead-technician';
    const areas = Array.isArray(session?.areas) ? session.areas : [];

    const result = await pool.query(
        `
        SELECT id, router_id, device_type, device_id, device_name, category, message, created_at, occurred_at, read, area, resolved_at, downtime_ms
        FROM system_alerts
        WHERE
            $1::boolean
            OR (
                area = ANY($2::text[])
                AND NOT ($3::boolean AND device_type = 'router')
            )
        ORDER BY created_at DESC
        LIMIT $4
        `,
        [isSuperAdmin, areas, isTechnician, limit]
    );

    return result.rows;
}

async function getUnreadActiveCount(session) {
    const isSuperAdmin = session?.role === 'SA(HAL)';
    const isTechnician = session?.role === 'technician' || session?.role === 'lead-technician';
    const areas = Array.isArray(session?.areas) ? session.areas : [];

    const result = await pool.query(
        `
        SELECT COUNT(*)::int AS count
        FROM system_alerts
        WHERE
            read = FALSE
            AND resolved_at IS NULL
            AND (
                $1::boolean
                OR (
                    area = ANY($2::text[])
                    AND NOT ($3::boolean AND device_type = 'router')
                )
            )
        `,
        [isSuperAdmin, areas, isTechnician]
    );

    return result.rows[0].count;
}

async function getNotificationsForDevice(
    deviceType,
    deviceId,
    limit = DEVICE_HISTORY_LIMIT
) {
    const result = await pool.query(
        `
        SELECT id, router_id, device_type, device_id, device_name, category, message, created_at, occurred_at, read, resolved_at, downtime_ms
        FROM system_alerts
        WHERE device_type = $1 AND device_id = $2
        ORDER BY created_at DESC
        LIMIT $3
        `,
        [deviceType, deviceId, limit]
    );

    return result.rows;
}

async function markNotificationRead(id, session) {
    const lookup = await pool.query(
        `SELECT device_type, area FROM system_alerts WHERE id = $1`,
        [id]
    );

    const row = lookup.rows[0];

    if (!row) return;

    if (!canSeeDevice(session, row.device_type, row.area)) return;

    await pool.query(
        `UPDATE system_alerts SET read = TRUE WHERE id = $1`,
        [id]
    );
}

async function markAllNotificationsRead(session) {
    const isSuperAdmin = session?.role === 'SA(HAL)';
    const isTechnician = session?.role === 'technician' || session?.role === 'lead-technician';
    const areas = Array.isArray(session?.areas) ? session.areas : [];

    await pool.query(
        `
        UPDATE system_alerts
        SET read = TRUE
        WHERE
            read = FALSE
            AND (
                $1::boolean
                OR (
                    area = ANY($2::text[])
                    AND NOT ($3::boolean AND device_type = 'router')
                )
            )
        `,
        [isSuperAdmin, areas, isTechnician]
    );
}

async function createNotification({
    deviceType,
    deviceId,
    deviceName,
    category,
    message,
    pushTag,
    area,
    occurredAt
}) {
    const result = await pool.query(
        `
        INSERT INTO system_alerts (
            router_id,
            device_type,
            device_id,
            device_name,
            category,
            message,
            area,
            occurred_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, COALESCE($8, now()))
        RETURNING *
        `,
        [
            deviceType === 'router' ? deviceId : null,
            deviceType,
            deviceId,
            deviceName,
            category,
            message,
            area ?? null,
            occurredAt ? new Date(occurredAt) : null,
        ]
    );

    const notification = result.rows[0];

    await pool.query(
        `
        DELETE FROM system_alerts
        WHERE id IN (
            SELECT id
            FROM system_alerts
            ORDER BY created_at DESC
            OFFSET 200
        )
        `
    );

    if (global.wss) {
        global.wss.clients.forEach(client => {
            if (client.readyState !== 1) return;
            if (!canSeeDevice(client.session, deviceType, area)) return;

            client.send(
                JSON.stringify({
                    type: 'notification-new',
                    data: notification
                })
            );
        });
    }

    try {
        await pushService.sendNotification({
            id: notification.id,
            title: titleForCategory(category),
            body: message,
            category,
            tag: pushTag || `${deviceType}-${deviceId}-${category}`,
            url: '/index.html',
        }, {
            deviceType,
            area
        });
    } catch (err) {
        console.error(
            '[NOTIFICATIONS] Push send failed:',
            err.message
        );
    }

    return notification;
}

async function resolveNotification({
    deviceType,
    deviceId,
    category,
    downtimeMs
}) {
    const result = await pool.query(
        `
        UPDATE system_alerts
        SET
            resolved_at = now(),
            downtime_ms = $4
        WHERE id = (
            SELECT id
            FROM system_alerts
            WHERE
                device_type = $1
                AND device_id = $2
                AND category = $3
                AND resolved_at IS NULL
            ORDER BY created_at DESC
            LIMIT 1
        )
        RETURNING *
        `,
        [
            deviceType,
            deviceId,
            category,
            downtimeMs
        ]
    );

    const resolved = result.rows[0];

    if (!resolved) return null;

    if (global.wss) {
        global.wss.clients.forEach(client => {
            if (client.readyState !== 1) return;
            if (!canSeeDevice(
                client.session,
                deviceType,
                resolved.area
            )) return;

            client.send(
                JSON.stringify({
                    type: 'notification-resolved',
                    data: resolved
                })
            );
        });
    }

    return resolved;
}

module.exports = {
    BELL_HISTORY_LIMIT,
    DEVICE_HISTORY_LIMIT,
    getRecentNotifications,
    getUnreadActiveCount,
    getNotificationsForDevice,
    markNotificationRead,
    markAllNotificationsRead,
    createNotification,
    resolveNotification,
};