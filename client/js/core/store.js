function getCurrentUser() {
    try {
        return JSON.parse(sessionStorage.getItem('currentUser') || 'null');
    } catch {
        sessionStorage.removeItem('currentUser');
        return null;
    }
}

export const store = {
    routers: [],
    olts: [],
    areas: [],
    historyCache: {},
    ipList: [],
    pppoeList: {},
    pppProfiles: {},
    pppActive: {},
    arpList: {},

    routerDetails: {},
    oltDetails: {},

    notifications: [],
    unreadCount: 0,

    activityLogs: [],

    ws: null,
    listeners: [],
    pingHandlers: {},
    _hasOpened: false,

    lastRequestedRouterId: null,

    _historyQueue: [],
    _historyInFlight: 0,
    _HISTORY_CONCURRENCY: 4,

    currentUser: getCurrentUser(),

    init() {
        if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
            return;
        }
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const wsUrl = `${protocol}//${window.location.host}/ws`;

        this.ws = new WebSocket(wsUrl);
        this._hasOpened = false;

        this._historyInFlight = 0;

        this.ws.onopen = () => {
            this._hasOpened = true;
            this._reconnectAttempts = 0;

            this.getNotifications();
            this._pumpHistoryQueue();
        };

        this.ws.onmessage = (event) => {
            try {
                this.processPayload(JSON.parse(event.data));
            } catch (err) {
                console.error('payload parsing error: ', err);
            }
        };

        this.ws.onclose = () => {
            if (!this._hasOpened) {
                console.warn("WebSocket failed to open. Redirecting to login...");
                setTimeout(() => { window.location.href = './login.html'; }, 3000);
                return;
            }
            this._scheduleReconnect();
        };

        this.ws.onerror = () => {
            this.ws.close();
        };
    },

    _reconnectAttempts: 0,
    _reconnectTimer: null,

    _scheduleReconnect() {
        this._reconnectAttempts += 1;
        const delay = Math.min(1000 * 2 ** this._reconnectAttempts, 15000);
        this._reconnectTimer = setTimeout(() => this.init(), delay);
    },

    send(action, payload = {}, { waitForOpen = false } = {}) {
        if (!this.ws) return;

        const dispatch = () => this.ws.send(JSON.stringify({ action, ...payload }));

        if (this.ws.readyState === WebSocket.OPEN) {
            dispatch();
        } else if (waitForOpen && this.ws.readyState === WebSocket.CONNECTING) {
            this.ws.addEventListener('open', dispatch, { once: true });
        }
    },

    processPayload(payload) {
        if (this._routeIfPing(payload)) return;

        if (payload.type === 'router-list') {
            this.routers = payload.data;
            this.notify();
        } else if (payload.type === 'olt-list') {
            this.olts = payload.data;
            this.notify();
        } else if (payload.type === 'router-detail') {
            this.routerDetails[payload.id] = payload.data;
            this.notify();
        } else if (payload.type === 'olt-detail') {
            this.oltDetails[payload.id] = payload.data;
            this.notify();
        } else if (payload.type === 'olt-credentials') {
            window.dispatchEvent(new CustomEvent('olt-credentials-received', {
                detail: { id: payload.id, data: payload.data }
            }));
        } else if (payload.type === 'olt-ssh') {
            window.dispatchEvent(new CustomEvent('olt-ssh-result', { detail: payload }));
        } else if (payload.type === 'interface-history') {

            const rId = payload.routerId ?? this.lastRequestedRouterId;
            this.historyCache[`${rId}-${payload.interface}`] = payload.data;
            this._historyInFlight = Math.max(0, this._historyInFlight - 1);
            this._pumpHistoryQueue();
            this.notify();
        } else if (payload.type === 'ip-list') {
            this.ipList = payload.data;
            this.notify();
        } else if (payload.type === 'pppoe-list') {
            this.pppoeList[payload.routerId] = payload.data;
            this.notify();
        } else if (payload.type === 'ppp-profiles') {
            this.pppProfiles[payload.routerId] = payload.data;
            this.notify();
        } else if (payload.type === 'ppp-active') {
            this.pppActive[payload.routerId] = payload.data;
            this.notify();
        } else if (payload.type === 'arp-list') {
            this.arpList[payload.routerId] = payload.data;
            this.notify();
        } else if (payload.type === 'notification-list') {
            this.notifications = payload.data || [];
            this._updateUnreadCount();
            this.notify();
        } else if (payload.type === 'notification-new') {

            this.notifications.unshift(payload.data);
            if (this.notifications.length > 10) {
                this.notifications.length = 10;
            }
            this._updateUnreadCount();
            this.notify();

            window.dispatchEvent(new CustomEvent('trigger-toast-alert', {
                detail: payload.data
            }));
        } else if (payload.type === 'notification-resolved') {

            const existing = this.notifications.find(n => n.id === payload.data.id);
            if (existing) {
                existing.resolved_at = payload.data.resolved_at;
                existing.downtime_ms = payload.data.downtime_ms;
            }
            this._updateUnreadCount();
            this.notify();
        } else if (payload.type === 'activity-log-new') {
            this.activityLogs.unshift(payload.data);

            if (this.activityLogs.length > 500) {
                this.activityLogs.pop();
            }

            this.notify();
        } else if (payload.type === 'router-credentials') {
            window.dispatchEvent(new CustomEvent('router-credentials-received', {
                detail: { id: payload.id, data: payload.data }
            }));
        }
    },

    _routeIfPing(payload) {
        if (!payload) return false;

        let pData = null;
        let explicitTarget = payload.targetIp;

        if (payload.type && payload.type.toLowerCase().includes('ping')) {
            pData = payload.data || payload;
        } else {
            const findTag = (obj) => {
                if (!obj || typeof obj !== 'object') return null;
                const tag = obj['.tag'] || obj.tag;
                if (typeof tag === 'string' && tag.startsWith('ping-')) {
                    explicitTarget = tag.replace('ping-', '');
                    return obj.data || obj;
                }
                for (const key in obj) {
                    const found = findTag(obj[key]);
                    if (found) return found;
                }
                return null;
            };
            pData = findTag(payload);
        }

        if (!pData) return false;

        const actualData = Array.isArray(pData) ? pData[0] : pData;
        if (!actualData) return true;

        const targetIp = explicitTarget || actualData.host || actualData.address;

        if (targetIp && this.pingHandlers[targetIp]) {
            this.pingHandlers[targetIp].forEach(handler => handler(actualData));
        } else {
            Object.values(this.pingHandlers).flat().forEach(handler => handler(actualData));
        }

        return true;
    },

    subscribe(callback) {
        if (!this.listeners.includes(callback)) {
            this.listeners.push(callback);
        }
    },

    unsubscribe(callback) {
        this.listeners = this.listeners.filter(listener => listener !== callback);
    },

    notify() {
        this.listeners.forEach(callback => callback(this));
    },

    requestHistory(routerId, interfaceName, windowString) {
        this.lastRequestedRouterId = routerId;
        this._historyQueue.push({ routerId, interfaceName, windowString });
        this._pumpHistoryQueue();
    },

    _pumpHistoryQueue() {
        while (this._historyInFlight < this._HISTORY_CONCURRENCY && this._historyQueue.length > 0) {
            const { routerId, interfaceName, windowString } = this._historyQueue.shift();
            this._historyInFlight += 1;
            this.send('get-interface-history', { routerId, interface: interfaceName, window: windowString }, { waitForOpen: true });
        }
    },

    _updateUnreadCount() {
        this.unreadCount = this.notifications.filter(n => !n.read && !n.resolved_at).length;
    },
    getNotifications() {
        this.send('get-notifications', {}, { waitForOpen: true });
    },
    markNotificationRead(id) {

        const notif = this.notifications.find(n => n.id === id);
        if (notif && !notif.read) {
            notif.read = true;
            this._updateUnreadCount();
            this.notify();

            this.send('mark-notification-read', { id });
        }
    },
    markAllNotificationsRead() {
        this.notifications.forEach(n => n.read = true);
        this._updateUnreadCount();
        this.notify();
        this.send('mark-all-notifications-read');
    },

    async loadActivityLogs(filters = {}) {
        const params = new URLSearchParams(filters);

        const response = await fetch(`/api/activity-log?${params.toString()}`);

        if (!response.ok) {
            throw new Error('Failed to load activity log.');
        }

        const data = await response.json();

        this.activityLogs = data.logs;

        this.notify();

        return data;
    },

    async loadAreas() {
        const response = await fetch('/api/areas');

        if (!response.ok) {
            throw new Error('Failed to load areas.');
        }

        const data = await response.json();
        this.areas = data.areas;
        this.notify();
        return data.areas;
    },

    async loadDeviceNotifications(deviceType, deviceId) {
        const params = new URLSearchParams({ deviceType, deviceId });

        const response = await fetch(`/api/device-notifications?${params.toString()}`);

        if (!response.ok) {
            throw new Error('Failed to load device notifications.');
        }

        const data = await response.json();
        return data.notifications;
    },

    addRouter(data) { this.send('add-router', { data }); },
    editRouter(routerId, data) { this.send('edit-router', { id: routerId, data }); },
    getRouterCredentials(routerId) { this.send('get-router-credentials', { id: routerId }); },
    connectRouter(routerId) { this.send('connect-router', { id: routerId }); },
    disconnectRouter(routerId) { this.send('disconnect-router', { id: routerId }); },
    deleteRouter(routerId) { this.send('delete-router', { id: routerId }); },
    getRouterDetail(routerId) { this.send('get-router-detail', { id: routerId }, { waitForOpen: true }); },

    addOlt(data) { this.send('add-olt', { data }); },
    editOlt(oltId, data) { this.send('edit-olt', { id: oltId, data }); },
    getOltCredentials(oltId) { this.send('get-olt-credentials', { id: oltId }); },
    connectOlt(oltId) { this.send('connect-olt', { id: oltId }); },
    disconnectOlt(oltId) { this.send('disconnect-olt', { id: oltId }); },
    deleteOlt(oltId) { this.send('delete-olt', { id: oltId }); },
    getOltDetail(oltId) { this.send('get-olt-detail', { id: oltId }, { waitForOpen: true }); },

    kickPppoe(routerId, id) { this.send('kick-pppoe', { routerId, id }); },
    getPppoe(routerId) { this.send('get-pppoe', { routerId }, { waitForOpen: true }); },
    getPppProfiles(routerId) { this.send('get-ppp-profiles', { routerId }, { waitForOpen: true }); },
    getPppActive(routerId) { this.send('get-ppp-active', { routerId }, { waitForOpen: true }); },

    addPppoe(routerId, data) { this.send('add-pppoe', { routerId, ...data }); },
    editPppoe(routerId, data) { this.send('edit-pppoe', { routerId, ...data }); },
    removePppoe(routerId, id) { this.send('remove-pppoe', { routerId, id }); },
    togglePppoeStatus(routerId, id, enable) {
        this.send(enable ? 'enable-pppoe' : 'disable-pppoe', { routerId, id });
    },

    getIpAddress(routerId) { this.send('get-ip', { routerId }, { waitForOpen: true }); },
    addIpAddress(routerId, data) { this.send('add-ip', { routerId, ...data }); },
    editIpAddress(routerId, data) { this.send('edit-ip', { routerId, ...data }); },
    removeIpAddress(routerId, id) { this.send('remove-ip', { routerId, id }); },
    toggleIpAddressStatus(routerId, id, enable) {
        this.send(enable ? 'enable-ip' : 'disable-ip', { routerId, id });
    },

    editInterface(routerId, data) { this.send('edit-interface', { routerId, ...data }); },

    startPing(routerId, target) { this.send('start-ping', { routerId, target }); },
    stopPing(routerId, target) { this.send('stop-ping', { routerId, target }); },
    startDevicePing(deviceType, id) {
        this.send('start-device-ping', {
            deviceType,
            id
        });
    },

    stopDevicePing(deviceType, id) {
        this.send('stop-device-ping', {
            deviceType,
            id
        });
    },

    // Fetch the live profiles
    getOltProfiles(oltId) {
        this.send('olt-get-profiles', { oltId }, { waitForOpen: true });
    },

    // Add a new profile
    // target: 'tcont' | 'traffic' | 'vlan' | 'vlan-profile' | 'onu-type'
    // data: { name: 'UP-1G', type: 4, bw: 1000000, ... }
    addOltProfile(oltId, target, data) {
        this.send('olt-add-profile', { oltId, target, data }, { waitForOpen: true });
    },

    // Remove a profile
    // target: 'tcont' | 'traffic' | 'vlan' | 'vlan-profile' | 'onu-type'
    // nameOrId: 'UP-1G' or 118
    removeOltProfile(oltId, target, nameOrId) {
        this.send('olt-remove-profile', { oltId, target, nameOrId }, { waitForOpen: true });
    }
};
