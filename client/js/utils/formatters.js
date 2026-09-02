// Some ONU vendors (seen so far on HSGQ and HSairpo models) report the
// MAC address as one bare 12-hex-digit run with no separators. Every
// place that displays a MAC should look the same regardless of which
// vendor it came from, so this normalizes to the usual AA:BB:CC:DD:EE:FF
// form. Anything that isn't a clean 12-hex-digit value (already
// colon/dash-separated, or just not a MAC) is returned unchanged.
export function formatMac(mac) {
    if (!mac) return mac;
    const hex = String(mac).replace(/[^0-9a-fA-F]/g, '');
    if (hex.length !== 12) return mac;
    return hex.match(/.{1,2}/g).join(':').toUpperCase();
}

export function formatBytes(bits) {
    if (bits === 0 || !bits || isNaN(bits)) return '0 b/s';
    const k = 1000;
    const sizes = ['b/s', 'Kb/s', 'Mb/s', 'Gb/s', 'Tb/s'];
    let i = 0;
    let val = bits;

    while (val >= k && i < sizes.length - 1) {
        val /= k;
        i++;
    }
    return parseFloat(val.toFixed(2)) + ' ' + sizes[i];
}

export function parseMikrotikUptime(uptimeStr) {
    if (!uptimeStr || uptimeStr === '-') return 0;
    let seconds = 0;

    const weeks = uptimeStr.match(/(\d+)w/);
    const days = uptimeStr.match(/(\d+)d/);
    const hours = uptimeStr.match(/(\d+)h/);
    const minutes = uptimeStr.match(/(\d+)m/);
    const secs = uptimeStr.match(/(\d+)s/);

    if (weeks) seconds += parseInt(weeks[1]) * 604800;
    if (days) seconds += parseInt(days[1]) * 86400;
    if (hours) seconds += parseInt(hours[1]) * 3600;
    if (minutes) seconds += parseInt(minutes[1]) * 60;
    if (secs) seconds += parseInt(secs[1]);

    return seconds;
}

export function formatUptime(totalSeconds) {
    if (totalSeconds === 0) return '0s';

    const w = Math.floor(totalSeconds / 604800);
    let rem = totalSeconds % 604800;
    const d = Math.floor(rem / 86400);
    rem = rem % 86400;
    const h = Math.floor(rem / 3600);
    rem = rem % 3600;
    const m = Math.floor(rem / 60);
    const s = rem % 60;

    let str = '';
    if (w > 0) str += `${w}w`;
    if (d > 0) str += `${d}d`;
    if (h > 0) str += `${h}h`;
    if (m > 0) str += `${m}m`;
    if (s > 0 || str === '') str += `${s}s`;

    return str;
}

export function getStatusColor(status) {
    switch(status) {
        case 'connected': return 'var(--status-up)';
        case 'error':
        case 'disconnected': return 'var(--status-down)';
        case 'authenticating':
        case 'degraded':
        case 'connecting': return 'var(--status-warn)';
        default: return 'var(--bg-surface)';
    }
}

const NOTIFICATION_CATEGORY_LABEL = {
    PPPOE_DISCONNECT: 'PPPoE Disconnect',
    ONU_OFFLINE: 'ONU Offline',
};

export function labelNotificationCategory(category) {
    return NOTIFICATION_CATEGORY_LABEL[category] ?? category ?? 'Notification';
}

// PPPoE and ONU disconnects look identical if left as plain text, but they
// mean different things operationally: PPPoE dropping while the ONU stays
// online usually points at the customer's router/credentials/session --
// something you can troubleshoot remotely. ONU going offline points at the
// physical fiber path -- usually a truck roll. Different icon + severity
// color makes that distinction scannable at a glance instead of requiring
// someone to read the label text every time.
const NOTIFICATION_CATEGORY_META = {
    PPPOE_DISCONNECT: {
        color: 'var(--status-warn)',
        icon: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <circle cx="12" cy="8" r="4"></circle>
            <path d="M4 21v-1a8 8 0 0 1 16 0v1"></path>
            <line x1="2" y1="2" x2="22" y2="22"></line>
        </svg>`,
    },
    ONU_OFFLINE: {
        color: 'var(--status-down)',
        icon: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <rect x="4" y="9" width="16" height="6" rx="1"></rect>
            <line x1="7" y1="4" x2="7" y2="9"></line>
            <line x1="12" y1="4" x2="12" y2="9"></line>
            <line x1="17" y1="4" x2="17" y2="9"></line>
            <line x1="2" y1="20" x2="22" y2="20"></line>
        </svg>`,
    },
};

const DEFAULT_NOTIFICATION_META = {
    color: 'var(--text-muted)',
    icon: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path>
        <path d="M13.73 21a2 2 0 0 1-3.46 0"></path>
    </svg>`,
};

export function formatDowntime(ms) {
    if (!ms || ms < 0) return null;
    const totalSeconds = Math.max(1, Math.round(ms / 1000));
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    if (minutes === 0) return `${seconds}s`;
    return `${minutes}m ${seconds}s`;
}

export function notificationCategoryMeta(category) {
    return NOTIFICATION_CATEGORY_META[category] ?? DEFAULT_NOTIFICATION_META;
}