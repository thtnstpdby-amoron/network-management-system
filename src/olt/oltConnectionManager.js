const logger = require('../utils/logger.js');
const { logActivity } = require('../services/activityLogger.js');
const notificationService = require('../services/notificationService.js');
const { createDebouncer } = require('../services/disconnectDebouncer.js');
const {
    openSession,
    checkAlive,
    closeSession
} = require('./oltSnmpClient.js');

const {
    summarize
} = require('./oltStatsProcessor.js');

const {
    createPoller
} = require('./oltPollScheduler.js');

const {
    queueOnuMetrics
} = require('./oltMetricsWriter.js');

const {
    OLT_FAST_POLL_INTERVAL_MS,
    OLT_POLL_TIMEOUT_MULTIPLIER
} = require('./oltConstants.js');

const vendors = require('./vendors');

const onuDebouncer = createDebouncer();

function onuKey(oltId, onuIndex) {
    return `${oltId}:${onuIndex}`;
}

function formatDuration(ms) {
    const totalSeconds = Math.max(1, Math.round(ms / 1000));
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    if (minutes === 0) return `${seconds}s`;
    return `${minutes}m ${seconds}s`;
}

async function confirmOnuOffline(olt, onu, reason, missingSince) {
    const label = onu.name || onu.displaySerial || onu.serial || `ONU ${onu.index}`;
    const message = `ONU '${label}' on OLT '${olt.name}' went offline (${reason}).`;

    try {
        await notificationService.createNotification({
            deviceType: 'olt',
            deviceId: `${olt.id}:${onu.index}`,
            deviceName: olt.name,
            category: 'ONU_OFFLINE',
            message,
            pushTag: `onu-offline-${olt.id}-${onu.index}`,
            area: olt.area ?? null,
            occurredAt: missingSince,
        });

        await logActivity({
            category: 'ONU',
            action: 'ONU_OFFLINE',
            status: 'WARNING',
            targetType: 'onu',
            targetId: onu.index,
            detail: {
                oltId: olt.id,
                oltName: olt.name,
                onuLabel: label,
                serial: onu.serial ?? null,
                reason,
            },
        });
    } catch (err) {
        logger.error(`OLT: ${olt.name}`, `Failed to record ONU-offline notification for ${label}: ${err.message}`);
    }
}

async function logOnuReconnect(olt, onu, missingSince) {
    const label = onu.name || onu.displaySerial || onu.serial || `ONU ${onu.index}`;
    const downtimeMs = Date.now() - missingSince;

    try {
        await notificationService.resolveNotification({
            deviceType: 'olt',
            deviceId: `${olt.id}:${onu.index}`,
            category: 'ONU_OFFLINE',
            downtimeMs,
        });

        await logActivity({
            category: 'ONU',
            action: 'ONU_RECONNECT',
            status: 'INFO',
            targetType: 'onu',
            targetId: onu.index,
            detail: {
                oltId: olt.id,
                oltName: olt.name,
                onuLabel: label,
                serial: onu.serial ?? null,
                downtimeMs,
                downtime: formatDuration(downtimeMs),
            },
        });
    } catch (err) {
        logger.error(`OLT: ${olt.name}`, `Failed to log ONU reconnection for ${label}: ${err.message}`);
    }
}

async function trackOnuStatus(olt, previousOnus, currentOnus) {
    const currentByIndex = new Map(currentOnus.map(o => [o.index, o]));

    if (previousOnus && previousOnus.length > 0) {
        for (const prev of previousOnus) {
            if (prev.status !== 'online') continue;

            const now = currentByIndex.get(prev.index);
            const stillOnline = now && now.status === 'online';
            if (stillOnline) continue;

            const reason = now ? now.status : 'removed';
            const key = onuKey(olt.id, prev.index);
            onuDebouncer.markMissing(key, (missingSince) => confirmOnuOffline(olt, prev, reason, missingSince));
        }
    }

    for (const onu of currentOnus) {
        if (onu.status !== 'online') continue;
        const key = onuKey(olt.id, onu.index);
        onuDebouncer.markPresent(key, (missingSince) => logOnuReconnect(olt, onu, missingSince));
    }
}

module.exports = function (activeOltConnections, broadcastOltState) {

    async function connectToOlt(olt) {

        if (activeOltConnections[olt.id]) {
            return;
        }

        if (olt._decryptionFailed) {

            logger.error(
                `OLT: ${olt.name}`,
                'Cannot connect -- stored community string failed to decrypt (wrong or rotated CREDENTIAL_ENCRYPTION_KEY).'
            );

            await logActivity({
                category: 'OLT',
                action: 'CONNECT_OLT',
                status: 'FAILED',
                targetType: 'olt',
                targetId: String(olt.id),
                detail: {
                    oltName: olt.name,
                    reason: 'COMMUNITY_DECRYPT_FAILED'
                }
            });

            activeOltConnections[olt.id] = {
                status: 'error',
                onus: [],
                summary: {
                    totalOnus: 0,
                    onlineOnus: 0,
                    offlineOnus: 0,
                    weakSignalOnus: 0
                }
            };

            broadcastOltState();
            return;
        }

        const scope = `OLT: ${olt.name}`;

        const conn = activeOltConnections[olt.id] = {

            status: 'connecting',

            onus: [],

            summary: {
                totalOnus: 0,
                onlineOnus: 0,
                offlineOnus: 0,
                weakSignalOnus: 0
            },

            session: null,

            poller: null,

            pollInterval: null,

            lastSeen: null,

            missedPolls: 0,

            syncing: false
        };

        broadcastOltState();

        let session;

        try {

            session = openSession(olt);

            conn.session = session;

            await checkAlive(session);
        } catch (err) {

            logger.error(
                scope,
                `Initial SNMP check failed: ${err.message}`
            );

            await logActivity({
                category: 'OLT',
                action: 'CONNECT_OLT',
                status: 'FAILED',
                targetType: 'olt',
                targetId: String(olt.id),
                detail: {
                    oltName: olt.name,
                    reason: 'SNMP_UNREACHABLE',
                    error: err.message
                }
            });

            conn.status = 'error';

            if (session) {
                closeSession(session);
            }

            broadcastOltState();

            return;
        }

        logger.info(
            scope,
            'SNMP reachable. Starting poll loop.'
        );

        await logActivity({

            category: 'OLT',

            action: 'CONNECT_OLT',

            status: 'SUCCESS',

            targetType: 'olt',

            targetId: String(olt.id),

            detail: {
                oltName: olt.name
            }
        });

        const profile =
            vendors[olt.vendorProfile] ??
            vendors.cdata;

        const poller = createPoller(session, profile, scope);
        conn.poller = poller;

        await poller.start();

        conn.status = 'connected';

        conn.lastSeen = Date.now();

        broadcastOltState();

        conn.pollInterval = setInterval(

            () => {

                sync(olt, conn, scope);
            },

            OLT_FAST_POLL_INTERVAL_MS
        );

        sync(olt, conn, scope);
    }

    async function sync(olt, conn, scope) {

        if (
            conn.status !== 'connected' &&
            conn.status !== 'degraded'
        ) {
            return;
        }

        if (conn.syncing) {
            return;
        }

        conn.syncing = true;

        try {

            const health = conn.poller.getHealth();

            if (health.consecutiveFastFailures >= OLT_POLL_TIMEOUT_MULTIPLIER) {

                logger.error(
                    scope,
                    'Too many failed polls in a row. Marking disconnected.'
                );

                await logActivity({

                    category: 'OLT',

                    action: 'DISCONNECT_OLT',

                    status: 'WARNING',

                    targetType: 'olt',

                    targetId: String(olt.id),

                    detail: {

                        oltName: olt.name,

                        reason: 'POLL_TIMEOUT'
                    }
                });

                disconnectOlt(olt.id);

                return;
            }

            const onus = conn.poller.getOnus();

            await trackOnuStatus(olt, conn.onus, onus);

            conn.onus = onus;

            conn.summary = summarize(onus);

            conn.missedPolls = health.consecutiveFastFailures;

            conn.status = health.consecutiveFastFailures > 0
                ? 'degraded'
                : 'connected';

            if (health.consecutiveFastFailures === 0) {
                conn.lastSeen = Date.now();
            }

            queueOnuMetrics(
                olt.id,
                onus
            );

            broadcastOltState();
        } catch (err) {

            logger.warn(
                scope,
                `Sync from poller failed: ${err.message}`
            );
        } finally {

            conn.syncing = false;
        }
    }

    async function disconnectOlt(id) {

        const conn = activeOltConnections[id];

        if (!conn) {
            return;
        }

        await logActivity({

            category: 'OLT',

            action: 'DISCONNECT_OLT',

            status: 'INFO',

            targetType: 'olt',

            targetId: String(id),

            detail: {

                reason: 'MANUAL_DISCONNECT'
            }
        });

        clearInterval(conn.pollInterval);

        if (conn.poller) {
            conn.poller.stop();
        }

        if (conn.session) {
            closeSession(conn.session);
        }

        delete activeOltConnections[id];

        broadcastOltState();
    }

    return {

        connectToOlt,

        disconnectOlt
    };
};
