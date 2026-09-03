import { store } from '../core/store.js';
import { createWindow } from './windows.js';
import { createDataTable } from './dataTable.js';
import { labelNotificationCategory, notificationCategoryMeta } from '../utils/formatters.js';

export function openDeviceNotificationsWindow(deviceType, deviceId, deviceName) {
    const { body } = createWindow({
        title: `Notifications: ${deviceName}`,
        width: 480,
        height: 420,
        resizable: true,
        minWidth: 320,
        minHeight: 240,
    });

    body.innerHTML = `
        <div class="table-container">
            <table class="data-table">
                <thead>
                    <tr>
                        <th>Time</th>
                        <th>Type</th>
                        <th>Message</th>
                    </tr>
                </thead>
                <tbody id="device-notif-body"></tbody>
            </table>
        </div>
        <div class="text-small text-muted mt-sm" id="device-notif-loading">Loading...</div>
    `;

    const table = createDataTable({
        tbody: body.querySelector('#device-notif-body'),
        columns: 3,
        emptyMessage: 'No notifications for this device yet.',
        getId: (n) => n.id,

        buildRow: () => `
            <td class="td-time"></td>
            <td class="td-category"></td>
            <td class="td-message"></td>
        `,

        updateRow: (tr, n) => {
            tr.querySelector('.td-time').textContent = new Date(n.occurred_at || n.created_at).toLocaleString();

            const meta = notificationCategoryMeta(n.category);
            const categoryCell = tr.querySelector('.td-category');
            categoryCell.innerHTML = `
                <span class="notif-icon" style="color:${meta.color};">${meta.icon}</span>
                <span style="color:${meta.color};">${labelNotificationCategory(n.category)}</span>
            `;
            categoryCell.style.display = 'flex';
            categoryCell.style.alignItems = 'center';
            categoryCell.style.gap = '6px';

            tr.querySelector('.td-message').textContent = n.message;
        },
    });

    const loadingLabel = body.querySelector('#device-notif-loading');

    store.loadDeviceNotifications(deviceType, deviceId)
        .then(notifications => {
            loadingLabel.remove();
            table.render(notifications);
        })
        .catch(err => {
            loadingLabel.textContent = 'Failed to load notifications.';
            console.error(err);
        });
}
