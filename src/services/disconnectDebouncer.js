const { DISCONNECT_GRACE_MS } = require('../config/constants.js');

function createDebouncer(graceMs = DISCONNECT_GRACE_MS) {
    const pending = new Map();
    const confirmed = new Map();

    function markMissing(key, onConfirmed) {
        if (pending.has(key) || confirmed.has(key)) return;

        const missingSince = Date.now();

        const timer = setTimeout(() => {
            pending.delete(key);
            confirmed.set(key, missingSince);
            onConfirmed(missingSince);
        }, graceMs);

        pending.set(key, timer);
    }

    function markPresent(key, onReconnectAfterConfirmed) {
        if (pending.has(key)) {
            clearTimeout(pending.get(key));
            pending.delete(key);
            return;
        }

        if (confirmed.has(key)) {
            const missingSince = confirmed.get(key);
            confirmed.delete(key);
            if (onReconnectAfterConfirmed) onReconnectAfterConfirmed(missingSince);
        }
    }

    function clear(key) {
        if (pending.has(key)) {
            clearTimeout(pending.get(key));
            pending.delete(key);
        }
        confirmed.delete(key);
    }

    return { markMissing, markPresent, clear };
}

module.exports = { createDebouncer };
