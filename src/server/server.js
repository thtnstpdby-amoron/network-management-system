const express = require('express');
const http = require('http');
const path = require('path');
const WebSocket = require('ws');
const logger = require('../utils/logger.js');
const activityLogRoutes = require('./routes/activityLog.js');
const deviceNotificationRoutes = require('./routes/notifications.js');
const deviceStore = require('../devices/deviceStore.js');
const createConnectionManager = require('../devices/connectionManager.js');
const oltStore = require('../olt/oltStore.js');
const createOltConnectionManager = require('../olt/oltConnectionManager.js');
const attachWsController = require('./wsController.js');
const { HTTP_PORT, HTTP_HOST, BROADCAST_INTERVAL_MS } = require('../config/constants.js');
const authService = require('../services/authService.js');
const { parseCookies } = require('../utils/cookies.js');
const { attachSession, requirePageAuth } = require('./authMiddleware.js');
const authRoutes = require('./routes/auth.js');
const pushRoutes = require('./routes/push.js');
const areasRoutes = require('./routes/areas.js');
const topologyRoutes = require('./routes/topology.js');
const setupRoutes = require('./routes/setup.js');
require('../services/dataRetention.js');
require('../services/onuMatchingService.js');

const activeConnections = {};
const activeOltConnections = {};

function buildRouterListState() {
    return deviceStore.getRouters().map(router => {
        const conn = activeConnections[router.id];
        return {
            id: router.id,
            name: router.name,
            ip: router.ip,
            area: router.area ?? null,
            status: conn ? conn.status : 'disconnected',
            stats: conn ? conn.latestStats : null
        };
    });
}

function buildOltListState() {
    return oltStore.getOlts().map(olt => {
        const conn = activeOltConnections[olt.id];
        return {
            id: olt.id,
            name: olt.name,
            ip: olt.ip,
            area: olt.area ?? null,
            vendorProfile: olt.vendorProfile ?? null,
            status: conn ? conn.status : 'disconnected',
            summary: conn ? conn.summary : null,
            hardware: conn ? conn.hardware : null,
            rebootAlert: conn ? conn.rebootAlert : false
        };
    });
}

function filterDevicesForSession(devices, session) {
    if (!session) return [];
    if (session.role === 'SA(HAL)') return devices;

    const areas = Array.isArray(session.areas) ? session.areas : [];
    return devices.filter(d => d.area && areas.includes(d.area));
}

function broadcastState() {
    const fullList = buildRouterListState();
    wss.clients.forEach(client => {
        if (client.readyState !== WebSocket.OPEN || !client.session) return;

        const data = (client.session.role === 'technician' || client.session.role === 'lead-technician') ? [] : filterDevicesForSession(fullList, client.session);
        client.send(JSON.stringify({ type: 'router-list', data }));
    });
}

function broadcastOltState() {
    const fullList = buildOltListState();
    wss.clients.forEach(client => {
        if (client.readyState !== WebSocket.OPEN || !client.session) return;
        client.send(JSON.stringify({ type: 'olt-list', data: filterDevicesForSession(fullList, client.session) }));
    });
}

const CLIENT_DIR = path.join(__dirname, '../../client');
const DIST_DIR = path.join(__dirname, '../../dist');
const isProduction = process.env.NODE_ENV === 'production';

const app = express();

app.set('trust proxy', 1);
app.use(express.json());
app.use(attachSession);

app.use('/api', authRoutes);
app.use('/api/push', pushRoutes);
app.use('/api/activity-log', activityLogRoutes);
app.use('/api/device-notifications', deviceNotificationRoutes);
app.use('/api/areas', areasRoutes);
app.use('/api/topology', topologyRoutes);
app.use('/setup/api', setupRoutes);

app.get('/setup', (req, res) => {
    res.sendFile(path.join(__dirname, 'wizard', 'index.html'));
});

if (isProduction) {
    app.get(['/', '/index.html'], requirePageAuth, (req, res) => {
        res.sendFile(path.join(DIST_DIR, 'index.html'));
    });

    app.get('/login.html', (req, res) => {
        res.sendFile(path.join(DIST_DIR, 'login.html'));
    });

    app.use(express.static(DIST_DIR));
} else {
    app.get(['/', '/index.html'], requirePageAuth, (req, res) => {
        res.sendFile(path.join(CLIENT_DIR, 'index.html'));
    });

    app.get('/login.html', (req, res) => {
        res.sendFile(path.join(CLIENT_DIR, 'login.html'));
    });

    app.use(express.static(CLIENT_DIR));
}

const server = http.createServer(app);
const wss = new WebSocket.Server({
    server,
    verifyClient: (info, done) => {
        const cookies = parseCookies(info.req);
        const session = authService.getSession(cookies[authService.COOKIE_NAME]);
        if (!session) {
            logger.warn('WEBSOCKET', 'Rejected WebSocket connection with no valid session');
            return done(false, 401, 'Unauthorized');
        }
        info.req.session = session;
        done(true);
    }
});

global.wss = wss;

wss.on('connection', (ws, req) => {
    ws.session = req.session;
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });

    const routerData = (ws.session.role === 'technician' || ws.session.role === 'lead-technician')
        ? []
        : filterDevicesForSession(buildRouterListState(), ws.session);
    ws.send(JSON.stringify({ type: 'router-list', data: routerData }));

    const oltData = filterDevicesForSession(buildOltListState(), ws.session);
    ws.send(JSON.stringify({ type: 'olt-list', data: oltData }));
});

const heartbeatInterval = setInterval(() => {
    wss.clients.forEach((ws) => {
        if (ws.isAlive === false) return ws.terminate();
        ws.isAlive = false;
        ws.ping();
    });
}, 30000);

wss.on('close', () => clearInterval(heartbeatInterval));

const connectionManager = createConnectionManager(activeConnections, broadcastState, wss);
const oltConnectionManager = createOltConnectionManager(activeOltConnections, broadcastOltState);

server.listen(HTTP_PORT, HTTP_HOST, () => {
    logger.info('SERVER', `Web UI and WebSocket running together on port ${HTTP_PORT}`);
});

attachWsController(wss, activeConnections, broadcastState, connectionManager.connectToDevice, connectionManager.disconnectDevice, {
    activeOltConnections,
    connectToOlt: oltConnectionManager.connectToOlt,
    disconnectOlt: oltConnectionManager.disconnectOlt,
    broadcastOltState
});

deviceStore.getRouters().forEach(router => connectionManager.connectToDevice(router));
oltStore.getOlts().forEach(olt => oltConnectionManager.connectToOlt(olt));
require('../olt/oltPppoeSync.js').start(activeOltConnections);
setInterval(broadcastState, BROADCAST_INTERVAL_MS);

module.exports = server;
