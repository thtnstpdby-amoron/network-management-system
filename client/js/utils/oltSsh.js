import { store } from '../core/store.js';

let seq = 0;

// Sends an OLT SSH/CLI action over the WebSocket and resolves with its data.
// Replies are matched by reqId, so several requests can be in flight.
export function oltSsh(action, payload = {}, { timeoutMs = 90000 } = {}) {
    return new Promise((resolve, reject) => {
        const reqId = `${Date.now()}-${++seq}`;

        const cleanup = () => {
            clearTimeout(timer);
            window.removeEventListener('olt-ssh-result', onResult);
        };

        const timer = setTimeout(() => {
            cleanup();
            reject(new Error('The OLT did not answer in time.'));
        }, timeoutMs);

        const onResult = (e) => {
            const msg = e.detail;
            if (msg.reqId !== reqId) return;
            cleanup();
            msg.ok ? resolve(msg.data) : reject(new Error(msg.error || 'Request failed.'));
        };

        window.addEventListener('olt-ssh-result', onResult);
        store.send(action, { ...payload, reqId }, { waitForOpen: true });
    });
}

export function escapeHtml(value) {
    const el = document.createElement('div');
    el.textContent = value ?? '';
    return el.innerHTML;
}

export function formatTime(value) {
    if (!value) return '-';
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleString();
}
