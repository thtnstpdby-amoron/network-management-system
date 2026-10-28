const deviceStore = require('../devices/deviceStore.js');
const oltStore = require('../olt/oltStore.js');
const logger = require('../utils/logger.js');
const { logActivity } = require('../services/activityLogger.js');
const { stopAllForSession: stopAllPingsForSession } = require('../services/pingService.js');
const commandHandlers = require('./commands/index.js');

const ADMIN_ONLY_ACTIONS = new Set([
    'add-router', 'delete-router', 'edit-router', 'get-router-credentials',
    'connect-router', 'disconnect-router',
    'add-ip', 'edit-ip', 'remove-ip', 'enable-ip', 'disable-ip',
    'add-pppoe', 'edit-pppoe', 'remove-pppoe', 'enable-pppoe', 'disable-pppoe', 'kick-pppoe',
    'edit-interface',
    'add-olt', 'delete-olt', 'edit-olt', 'get-olt-credentials', 'connect-olt', 'disconnect-olt',
    'olt-ssh-test', 'olt-get-cards', 'olt-get-uncfg', 'olt-get-pon-onus', 'olt-get-onu-config',
    'olt-get-onu-pppoe', 'olt-reveal-onu-pppoe', 'olt-register-onu', 'olt-edit-onu', 'olt-remove-onu',
    'olt-get-config-jobs', 'olt-get-profiles', 'olt-add-profile', 'olt-remove-profile',
]);

const LIST_AFFECTING_ROUTER_ACTIONS = new Set(['add-router', 'edit-router', 'delete-router']);
const LIST_AFFECTING_OLT_ACTIONS = new Set(['add-olt', 'edit-olt', 'delete-olt']);

function sanitizeForLog(value) {
    if (Array.isArray(value)) {
        return value.map(sanitizeForLog);
    }
    if (value && typeof value === 'object') {
        const out = {};
        for (const [key, val] of Object.entries(value)) {
            out[key] = /pass(word)?|secret|community/i.test(key) && val
                ? '[REDACTED]'
                : sanitizeForLog(val);
        }
        return out;
    }
    return value;
}

function categorizeAction(action) {
    if (/^(add|edit|delete|connect|disconnect)-router$|^get-router-credentials$/.test(action)) {
        return 'ROUTER';
    }
    if (/^(add|edit|delete|connect|disconnect)-olt$|^get-olt-credentials$/.test(action)) {
        return 'OLT';
    }
    if (/^olt-/.test(action)) {
        return 'OLT';
    }
    if (/pppoe|ppp-profile|ppp-active/.test(action)) {
        return 'PPPOE';
    }
    if (/^(add|edit|remove|enable|disable)-ip$/.test(action)) {
        return 'NETWORK';
    }
    if (/^ping/.test(action)) {
        return 'NETWORK';
    }
    if (/^edit-interface$|interface-history/.test(action)) {
        return 'INTERFACE';
    }
    return 'SYSTEM';
}

const UNAUDITED_ACTIONS = new Set([
    'get-interface-history',
    'get-pppoe', 'get-ppp-profiles', 'get-ppp-active',
    'get-ip',
    'get-notifications', 'mark-notification-read', 'mark-all-notifications-read',
    'get-router-detail', 'get-olt-detail',
    'olt-get-cards', 'olt-get-uncfg', 'olt-get-pon-onus', 'olt-get-onu-config',
    'olt-get-onu-pppoe', 'olt-get-config-jobs', 'olt-get-profiles',
]);

function shouldAudit(action) {
    if (UNAUDITED_ACTIONS.has(action)) return false;
    if (action.startsWith('ping')) return false;
    return true;
}

function resolveTargetDevice(cmd) {
    const action = cmd.action || '';

    if (/-router$/.test(action) || action === 'get-router-credentials' || action === 'get-router-detail') {
        return { deviceType: 'router', deviceId: cmd.id ?? null };
    }
    if (/-olt$/.test(action) || action === 'get-olt-credentials' || action === 'get-olt-detail') {
        return { deviceType: 'olt', deviceId: cmd.id ?? null };
    }

    if (action === 'start-device-ping' || action === 'stop-device-ping') {
        return { deviceType: cmd.deviceType === 'olt' ? 'olt' : 'router', deviceId: cmd.id ?? null };
    }
    if (cmd.oltId) {
        return { deviceType: 'olt', deviceId: cmd.oltId };
    }
    if (cmd.routerId) {
        return { deviceType: 'router', deviceId: cmd.routerId };
    }
    return { deviceType: null, deviceId: null };
}

function userHasArea(session, area) {
    if (!area) return false;
    return Array.isArray(session.areas) && session.areas.includes(area);
}

async function authorizeCommand(cmd, session) {
    const { deviceType, deviceId } = resolveTargetDevice(cmd);
    if (!deviceType) return { allowed: true };

    if (deviceType === 'router' && (session.role === 'technician' || session.role === 'lead-technician')) {
        return { allowed: false, reason: 'TECHNICIAN_NO_ROUTER_ACCESS' };
    }

    if (session.role === 'SA(HAL)') {
        return { allowed: true };
    }

    if (cmd.action === 'add-router' || cmd.action === 'add-olt') {
        const ownAreas = Array.isArray(session.areas) ? session.areas : [];
        if (ownAreas.length === 1) {
            cmd.data = { ...(cmd.data || {}), area: ownAreas[0] };
            return { allowed: true };
        }
        if (!userHasArea(session, cmd.data?.area)) {
            return { allowed: false, reason: 'AREA_NOT_ASSIGNED' };
        }
        return { allowed: true };
    }

    if ((cmd.action === 'edit-router' || cmd.action === 'edit-olt') && cmd.data?.area) {
        if (!userHasArea(session, cmd.data.area)) {
            return { allowed: false, reason: 'AREA_NOT_ASSIGNED' };
        }
    }

    if (!deviceId) return { allowed: true };

    const device = deviceType === 'router' ? deviceStore.findRouter(deviceId) : oltStore.findOlt(deviceId);
    if (!device) return { allowed: true };

    if (!userHasArea(session, device.area)) {
        return { allowed: false, reason: 'OUTSIDE_ASSIGNED_AREA' };
    }

    return { allowed: true };
}

module.exports = function(wss, activeConnections, broadcastState, connectToRouter, disconnectRouter, olt = {}) {
    const { activeOltConnections = {}, connectToOlt = () => {}, disconnectOlt = () => {}, broadcastOltState = () => {} } = olt;

    wss.on('connection', (ws) => {
        ws.on('close', () => {
            stopAllPingsForSession(ws.session?.id);
        });

        ws.on('message', async (message) => {
            try {
                if (!ws.session || ws.session.expiresAt <= Date.now()) {
                    ws.close(1008, 'Session expired');
                    return;
                }

                const cmd = JSON.parse(message.toString());
                const handler = commandHandlers[cmd.action];

                if (ADMIN_ONLY_ACTIONS.has(cmd.action) && ws.session?.role !== 'admin' && ws.session?.role !== 'SA(HAL)') {
                    logger.warn('WEBSOCKET', `Denied admin action "${cmd.action}" for "${ws.session?.username || 'unknown'}"`);
                    await logActivity({
                        category: 'SECURITY',
                        action: cmd.action,
                        status: 'FAILED',

                        actorId: ws.session?.id ?? null,
                        actorUsername: ws.session?.username ?? null,
                        actorRole: ws.session?.role ?? null,

                        detail: {
                            reason: 'INSUFFICIENT_PERMISSION'
                        }
                    });
                    ws.send(JSON.stringify({ type: 'error', error: 'Administrator permission is required.' }));
                    return;
                }

                const authResult = await authorizeCommand(cmd, ws.session);
                if (!authResult.allowed) {
                    logger.warn('WEBSOCKET', `Denied "${cmd.action}" for "${ws.session?.username || 'unknown'}" (${authResult.reason})`);
                    await logActivity({
                        category: 'SECURITY',
                        action: cmd.action,
                        status: 'FAILED',

                        actorId: ws.session?.id ?? null,
                        actorUsername: ws.session?.username ?? null,
                        actorRole: ws.session?.role ?? null,

                        detail: {
                            reason: authResult.reason
                        }
                    });
                    ws.send(JSON.stringify({ type: 'error', error: 'You do not have access to this device.' }));
                    return;
                }

                if (handler) {
                    if ((ws.session?.role === 'admin' || ws.session?.role === 'SA(HAL)') && shouldAudit(cmd.action)) {
                        const { action: _omit, ...rest } = cmd;

                        await logActivity({
                            category: categorizeAction(cmd.action),
                            action: cmd.action,
                            status: 'INFO',

                            actorId: ws.session.id,
                            actorUsername: ws.session.username,
                            actorRole: ws.session.role,

                            targetType: cmd.routerId ? 'router' : (cmd.oltId || cmd.action?.endsWith('-olt') || cmd.action === 'get-olt-credentials' ? 'olt' : null),
                            targetId: cmd.routerId ?? cmd.oltId ?? cmd.id ?? null,

                            detail: sanitizeForLog(rest)
                        });
                    }
                    await handler(cmd, {
                        ws, wss, activeConnections, deviceStore, connectToRouter, disconnectRouter,
                        activeOltConnections, connectToOlt, disconnectOlt,
                        session: ws.session
                    });
                }

                if (LIST_AFFECTING_ROUTER_ACTIONS.has(cmd.action)) broadcastState();
                if (LIST_AFFECTING_OLT_ACTIONS.has(cmd.action)) broadcastOltState();
            } catch (err) {
                logger.error('WEBSOCKET', 'Error handling message', err);
            }
        });
    });
};
