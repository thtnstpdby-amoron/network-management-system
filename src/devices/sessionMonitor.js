const { logActivity } = require('../services/activityLogger.js');
const notificationService = require('../services/notificationService.js');
const { createDebouncer } = require('../services/disconnectDebouncer.js');

const activeSessionsCache = {};
const debouncer = createDebouncer();

function formatDuration(ms) {
    const totalSeconds = Math.max(1, Math.round(ms / 1000));
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    if (minutes === 0) return `${seconds}s`;
    return `${minutes}m ${seconds}s`;
}

async function confirmDisconnect(router, session, missingSince) {
    const message = `PPPoE user '${session.name}' disconnected.`;

    try {
        await notificationService.createNotification({
            deviceType: 'router',
            deviceId: router.id,
            deviceName: router.name,
            category: 'PPPOE_DISCONNECT',
            message,
            pushTag: `pppoe-${router.id}-${session.name}`,
            area: router.area ?? null,
            occurredAt: missingSince,
        });
    } catch (err) {
        console.error(
            'Failed to create PPPoE disconnection notification:',
            err
        );
    }
}

async function logDisconnect(router, session) {
    try {
        await logActivity({
            category: 'PPPOE',
            action: 'PPPOE_DISCONNECT',
            status: 'WARNING',
            targetType: 'pppoe_session',
            targetId: session.name,
            detail: {
                routerId: router.id,
                username: session.name,
                address: session.address ?? null,
                uptime: session.uptime ?? null,
            },
        });
    } catch (err) {
        console.error(
            'Failed to log PPPoE disconnection:',
            err
        );
    }
}

async function logReconnect(router, session, missingSince) {
    const downtimeMs = Date.now() - missingSince;

    try {
        await notificationService.resolveNotification({
            deviceType: 'router',
            deviceId: router.id,
            category: 'PPPOE_DISCONNECT',
            downtimeMs,
        });

        await logActivity({
            category: 'PPPOE',
            action: 'PPPOE_RECONNECT',
            status: 'INFO',
            targetType: 'pppoe_session',
            targetId: session.name,
            detail: {
                routerId: router.id,
                username: session.name,
                address: session.address ?? null,
                downtimeMs,
                downtime: formatDuration(downtimeMs),
            },
        });
    } catch (err) {
        console.error(
            'Failed to log PPPoE reconnection:',
            err
        );
    }
}

async function check(router, currentActiveList) {
    const routerId = router.id;

    if (!activeSessionsCache[routerId]) {
        activeSessionsCache[routerId] = [];
    }

    const previousList = activeSessionsCache[routerId];
    const currentByName = new Map(
        currentActiveList.map(s => [s.name, s])
    );

    const missing = previousList.filter(
        previous => !currentByName.has(previous.name)
    );

    for (const session of missing) {
        const key = `${routerId}:${session.name}`;


        await logDisconnect(router, session);

        debouncer.markMissing(
            key,
            (missingSince) => confirmDisconnect(
                router,
                session,
                missingSince
            )
        );
    }

    for (const session of currentActiveList) {
        const key = `${routerId}:${session.name}`;

        debouncer.markPresent(
            key,
            (missingSince) => logReconnect(
                router,
                session,
                missingSince
            )
        );
    }

    activeSessionsCache[routerId] = currentActiveList;
}

module.exports = {
    check,
};