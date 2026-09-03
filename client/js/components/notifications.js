import { store } from '../core/store.js';
import { playNotificationSound } from '../core/sound.js';
import { labelNotificationCategory, notificationCategoryMeta, formatDowntime } from '../utils/formatters.js';

export function createNotificationBell() {
    const wrapper = document.createElement('div');
    wrapper.className = 'notification-bell';

    wrapper.innerHTML = `
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path>
            <path d="M13.73 21a2 2 0 0 1-3.46 0"></path>
        </svg>
        <div class="unread-badge" style="display: none;"></div>
        <div class="notification-dropdown" style="display: none;"></div>
    `;

    const badge = wrapper.querySelector('.unread-badge');
    const dropdown = wrapper.querySelector('.notification-dropdown');

    wrapper.addEventListener('click', () => {
        const isOpening = dropdown.style.display === 'none';
        dropdown.style.display = isOpening ? 'block' : 'none';

        if (isOpening) {
            renderDropdown();

            store.markAllNotificationsRead();
        }
    });

    function renderDropdown() {
        dropdown.innerHTML = store.notifications.length
            ? store.notifications.map(n => {
                const meta = notificationCategoryMeta(n.category);
                const isResolved = !!n.resolved_at;
                const rowColor = isResolved ? 'var(--text-muted)' : meta.color;
                const downtime = formatDowntime(n.downtime_ms);

                return `
                <div class="notif-item ${n.read ? '' : 'unread'} ${isResolved ? 'resolved' : ''}">
                    <div class="notif-icon" style="color:${rowColor};">${meta.icon}</div>
                    <div class="notif-body">
                        <div class="text-small" style="font-weight:600;color:${rowColor};">${labelNotificationCategory(n.category)}</div>
                        <div>${n.message}</div>
                        ${isResolved
                            ? `<div class="text-small" style="color:var(--status-up);">Back online${downtime ? ` &middot; down for ${downtime}` : ''}</div>`
                            : ''
                        }
                        <div class="text-small text-muted">
                            ${new Date(n.occurred_at || n.created_at).toLocaleTimeString()}
                        </div>
                    </div>
                </div>
            `;
            }).join('')
            : '<div class="empty-banner">No notifications yet.</div>';
    }

    function updateBell() {
        if (!wrapper.isConnected) {
            store.unsubscribe(updateBell);
            return;
        }

        if (store.unreadCount > 0) {
            badge.textContent = store.unreadCount > 99 ? '99+' : String(store.unreadCount);
            badge.style.display = 'flex';
        } else {
            badge.style.display = 'none';
        }

        if (dropdown.style.display === 'block') {
            renderDropdown();
        }
    }

    store.subscribe(updateBell);

    return wrapper;
}

window.addEventListener('trigger-toast-alert', async (e) => {

    playNotificationSound();

    const container = document.getElementById('toast-container');

    if (!container) return;

    const toast = document.createElement('div');
    toast.className = 'toast';

    const meta = notificationCategoryMeta(e.detail.category);

    toast.innerHTML = `
        <div class="notif-icon" style="color:${meta.color};">${meta.icon}</div>
        <div>
            <div style="font-weight:600;color:${meta.color};">${labelNotificationCategory(e.detail.category)}</div>
            <span>${e.detail.message}</span>
        </div>
    `;

    container.appendChild(toast);

    setTimeout(() => {
        toast.remove();
    }, 5000);
});