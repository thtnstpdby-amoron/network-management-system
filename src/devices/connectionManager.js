const parser = require('../utils/parser.js');
const { queueRouterMetrics } = require('../services/dbBatchWriter.js');
const { queuePppoeSessions } = require('./routerPppoeWriter.js');
const { queueArpEntries } = require('./routerArpWriter.js');
const logger = require('../utils/logger.js');
const { logActivity } = require('../services/activityLogger.js');
const notificationService = require('../services/notificationService.js');
const { createDebouncer } = require('../services/disconnectDebouncer.js');
const { openSocket } = require('./routerosClient.js');
const { attachSentenceParser } = require('./sentenceStream.js');
const { processInterfaces } = require('./statsProcessor.js');
const { canSeeDevice } = require('../utils/areaAccess.js');
const {
    POLL_INTERVAL_MS,
    DEVICE_DISCONNECT_GRACE_MS
} = require('../config/constants.js');
const sessionMonitor = require('./sessionMonitor.js');

const routerDisconnectDebouncer =
    createDebouncer(DEVICE_DISCONNECT_GRACE_MS);

const trackedRouterDisconnects = new Set();

function broadcastRouterData(wss, router, payload) {
    const message = JSON.stringify(payload);
    wss.clients.forEach(client => {
        if (client.readyState !== 1) return;
        if (canSeeDevice(client.session, 'router', router.area)) client.send(message);
    });
}

function routerKey(routerId) {
    return String(routerId);
}

async function confirmRouterDisconnect(router, missingSince) {
    const message = `Router '${router.name}' disconnected.`;

    try {
        await notificationService.createNotification({
            deviceType: 'router',
            deviceId: router.id,
            deviceName: router.name,
            category: 'ROUTER_DISCONNECT',
            message,
            pushTag: `router-disconnect-${router.id}`,
            area: router.area ?? null,
            occurredAt: missingSince,
        });
    } catch (err) {
        logger.error(
            `ROUTER: ${router.name}`,
            `Failed to create router-disconnect notification: ${err.message}`
        );
    }
}

async function logRouterDisconnect(router, reason, error = null) {
    try {
        await logActivity({
            category: 'ROUTER',
            action: 'DISCONNECT_ROUTER',
            status: 'WARNING',
            targetType: 'ROUTER',
            targetId: String(router.id),
            detail: {
                routerName: router.name,
                reason,
                ...(error ? { error } : {})
            }
        });
    } catch (err) {
        logger.error(
            `ROUTER: ${router.name}`,
            `Failed to log router disconnection: ${err.message}`
        );
    }
}

function trackRouterDisconnect(router, reason, error = null) {
    const key = routerKey(router.id);

    if (trackedRouterDisconnects.has(key)) {
        return;
    }

    trackedRouterDisconnects.add(key);

    logRouterDisconnect(router, reason, error);

    routerDisconnectDebouncer.markMissing(
        key,
        (missingSince) =>
            confirmRouterDisconnect(router, missingSince)
    );
}

async function logRouterReconnect(router, missingSince) {
    const key = routerKey(router.id);
    trackedRouterDisconnects.delete(key);

    const downtimeMs = Date.now() - missingSince;

    try {
        await notificationService.resolveNotification({
            deviceType: 'router',
            deviceId: router.id,
            category: 'ROUTER_DISCONNECT',
            downtimeMs,
        });

        await logActivity({
            category: 'ROUTER',
            action: 'RECONNECT_ROUTER',
            status: 'INFO',
            targetType: 'ROUTER',
            targetId: String(router.id),
            detail: {
                routerName: router.name,
                downtimeMs,
                downtime: formatDuration(downtimeMs),
            }
        });
    } catch (err) {
        logger.error(
            `ROUTER: ${router.name}`,
            `Failed to log router reconnection: ${err.message}`
        );
    }
}

function formatDuration(ms) {
    const totalSeconds = Math.max(1, Math.round(ms / 1000));
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;

    if (minutes === 0) {
        return `${seconds}s`;
    }

    return `${minutes}m ${seconds}s`;
}

module.exports = function(activeConnections, broadcastState, wss) {

    async function connectToDevice(router) {
        if (activeConnections[router.id]) return;

        if (router._decryptionFailed) {
            logger.error(
                `ROUTER: ${router.name}`,
                'Cannot connect -- stored password failed to decrypt (wrong or rotated CREDENTIAL_ENCRYPTION_KEY). Re-add this router or restore the correct key.'
            );

            await logActivity({
                category: 'ROUTER',
                action: 'CONNECT_ROUTER',
                status: 'FAILED',
                targetType: 'ROUTER',
                targetId: String(router.id),
                detail: {
                    routerName: router.name,
                    reason: 'PASSWORD_DECRYPT_FAILED'
                }
            });

            activeConnections[router.id] = {
                socket: null,
                status: 'error',
                latestStats: { cpu: 0, mem: 0, rx: 0, tx: 0 },
                interfaces: [],
                logs: [],
            };

            broadcastState();
            return;
        }

        const scope = `ROUTER: ${router.name}`;

        let tempInterfaces = [];
        let tempIps = [];
        let tempPppoe = [];
        let tempPppActive = [];
        let tempArp = [];
        let tempPppProfiles = [];
        let isLoggedIn = false;

        const conn = activeConnections[router.id] = {
            socket: null,
            status: 'connecting',
            latestStats: { cpu: 0, mem: 0, rx: 0, tx: 0 },
            interfaces: [],
            logs: [],
            prevInterfaces: {},
            interfaceHistory: {},
            pollInterval: null,
            lastSeen: Date.now()
        };

        const client = openSocket(router, {
            onConnect: (protocolLabel) => {
                logger.info(
                    scope,
                    `${protocolLabel} Socket connected! Sending /login payload...`
                );

                conn.status = 'authenticating';
                broadcastState();

                client.write(
                    parser.buildCommandPayload([
                        '/login',
                        `=name=${router.username}`,
                        `=password=${router.password}`
                    ])
                );
            },

            onTimeout: () => {}
        });

        conn.socket = client;

        function startPolling() {
            conn.pollInterval = setInterval(async () => {
                if (conn.status !== 'connected') return;

                if (Date.now() - conn.lastSeen > POLL_INTERVAL_MS * 3) {
                    logger.error(
                        scope,
                        'Polling timeout (no response). Forcing disconnect.'
                    );

                    trackRouterDisconnect(
                        router,
                        'POLL_TIMEOUT'
                    );

                    client.destroy();
                    return;
                }

                tempInterfaces = [];
                tempPppActive = [];
                tempArp = [];

                client.write(
                    parser.buildCommandPayload([
                        '/system/resource/print',
                        '.tag=sys'
                    ])
                );

                client.write(
                    parser.buildCommandPayload([
                        '/interface/print',
                        '=.proplist=name,type,running,disabled,rx-byte,tx-byte',
                        '.tag=int'
                    ])
                );

                client.write(
                    parser.buildCommandPayload([
                        '/ppp/active/print',
                        '=.proplist=.id,name,uptime,caller-id,address',
                        '.tag=ppp-active'
                    ])
                );

                client.write(
                    parser.buildCommandPayload([
                        '/ip/arp/print',
                        '=.proplist=.id,address,mac-address,interface,dynamic,complete',
                        '.tag=arp'
                    ])
                );
            }, POLL_INTERVAL_MS);
        }

        function applyPollResults() {
            const now = Date.now();

            if (tempInterfaces.length > 0) {
                processInterfaces(conn, tempInterfaces, now);

                queueRouterMetrics(
                    router.id,
                    conn.latestStats.cpu,
                    tempPppActive.length,
                    conn.latestStats,
                    conn.interfaces
                );
            }
        }

        function handleDataSentence(result) {
            if (
                result.tag &&
                typeof result.tag === 'string' &&
                result.tag.startsWith('ping-')
            ) {
                const targetIp = result.tag.substring(5);

                broadcastRouterData(wss, router, {
                    type: 'ping-data',
                    targetIp: targetIp,
                    data: result.data
                });

                return;
            }

            switch (result.tag) {
                case 'sys': {
                    conn.latestStats.cpu =
                        parseInt(result.data['cpu-load']) || 0;

                    const freeMem =
                        parseInt(result.data['free-memory']) || 0;

                    const totalMem =
                        parseInt(result.data['total-memory']) || 1;

                    conn.latestStats.mem =
                        Math.round(
                            100 - ((freeMem / totalMem) * 100)
                        );

                    break;
                }

                case 'int':
                    tempInterfaces.push(result.data);
                    break;

                case 'ip':
                    tempIps.push(result.data);
                    break;

                case 'pppoe':
                    tempPppoe.push(result.data);
                    break;

                case 'ppp-active':
                    tempPppActive.push(result.data);
                    break;

                case 'arp':
                    tempArp.push(result.data);
                    break;

                case 'ppp-profiles':
                    tempPppProfiles.push(result.data);
                    break;
            }
        }

        async function handleDoneSentence(result) {
            if (!isLoggedIn) {
                logger.info(
                    scope,
                    'Authentication SUCCESS. Polling engine started.'
                );

                routerDisconnectDebouncer.markPresent(
                    routerKey(router.id),
                    (missingSince) =>
                        logRouterReconnect(router, missingSince)
                );

                await logActivity({
                    category: 'ROUTER',
                    action: 'CONNECT_ROUTER',
                    status: 'SUCCESS',
                    targetType: 'ROUTER',
                    targetId: String(router.id),
                    detail: {
                        routerName: router.name
                    }
                });

                isLoggedIn = true;
                conn.status = 'connected';

                startPolling();
                return;
            }

            if (result.tag === 'int') {
                applyPollResults();

            } else if (result.tag === 'ip') {
                broadcastRouterData(wss, router, {
                    type: 'ip-list',
                    routerId: router.id,
                    data: tempIps
                });

                tempIps = [];

            } else if (result.tag === 'pppoe') {
                broadcastRouterData(wss, router, {
                    type: 'pppoe-list',
                    routerId: router.id,
                    data: tempPppoe
                });

                tempPppoe = [];

            } else if (result.tag === 'ppp-active') {
                sessionMonitor.check(
                    router,
                    tempPppActive
                );

                queuePppoeSessions(
                    router.id,
                    tempPppActive
                );

                broadcastRouterData(wss, router, {
                    type: 'ppp-active',
                    routerId: router.id,
                    data: tempPppActive
                });

                tempPppActive = [];

            } else if (result.tag === 'arp') {
                queueArpEntries(
                    router.id,
                    tempArp
                );

                broadcastRouterData(wss, router, {
                    type: 'arp-list',
                    routerId: router.id,
                    data: tempArp
                });

                tempArp = [];

            } else if (result.tag === 'ppp-profiles') {
                broadcastRouterData(wss, router, {
                    type: 'ppp-profiles',
                    routerId: router.id,
                    data: tempPppProfiles
                });

                tempPppProfiles = [];
            }
        }

        attachSentenceParser(client, async (sentence) => {
            conn.lastSeen = Date.now();

            if (sentence.status === 'data') {
                handleDataSentence(sentence);

            } else if (sentence.status === 'done') {
                await handleDoneSentence(sentence);
            }
        });

        client.on('error', async (err) => {
            logger.error(
                scope,
                'FATAL SOCKET ERROR:',
                err.message
            );

            if (isLoggedIn) {
                trackRouterDisconnect(
                    router,
                    'SOCKET_ERROR',
                    err.message
                );
            } else {
                await logActivity({
                    category: 'ROUTER',
                    action: 'CONNECT_ROUTER',
                    status: 'FAILED',
                    targetType: 'ROUTER',
                    targetId: String(router.id),
                    detail: {
                        routerName: router.name,
                        reason: 'SOCKET_ERROR',
                        error: err.message
                    }
                });
            }

            if (activeConnections[router.id]) {
                activeConnections[router.id].status = 'error';
                broadcastState();
            }
        });

        client.on('close', async (hadError) => {
            logger.info(
                scope,
                `Connection CLOSED. (Caused by error: ${hadError})`
            );

            if (activeConnections[router.id]) {
                clearInterval(
                    activeConnections[router.id].pollInterval
                );

                activeConnections[router.id].status = 'disconnected';
                broadcastState();

                delete activeConnections[router.id];
            }
        });
    }

    async function disconnectDevice(id) {
        const router =
            Object.values(activeConnections)
                .find(c => c === activeConnections[id]);

        await logActivity({
            category: 'ROUTER',
            action: 'DISCONNECT_ROUTER',
            status: 'INFO',
            targetType: 'ROUTER',
            targetId: String(id),
            detail: {
                reason: 'MANUAL_DISCONNECT'
            }
        });

        const conn = activeConnections[id];

        if (!conn) return;

        clearInterval(conn.pollInterval);

        if (conn.socket) {
            conn.socket.destroy();
        }

        delete activeConnections[id];
    }

    return {
        connectToDevice,
        disconnectDevice
    };
};
