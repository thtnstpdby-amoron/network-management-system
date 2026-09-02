const { sendToClient } = require('../broadcast.js');
const notificationService = require('../../services/notificationService.js');

async function handleGetNotifications(cmd, ctx) {
    try {
        const notifications = await notificationService.getRecentNotifications(ctx.session);
        sendToClient(ctx.ws, { type: 'notification-list', data: notifications });
    } catch (err) {
        console.error('[NOTIFICATIONS] Failed to load notification history:', err);
        sendToClient(ctx.ws, { type: 'notification-list', data: [] });
    }
}

async function handleMarkNotificationRead(cmd, ctx) {
    if (cmd.id == null) return;
    try {
        await notificationService.markNotificationRead(cmd.id, ctx.session);
    } catch (err) {
        console.error('[NOTIFICATIONS] Failed to mark notification read:', err);
    }
}

async function handleMarkAllNotificationsRead(cmd, ctx) {
    try {
        await notificationService.markAllNotificationsRead(ctx.session);
    } catch (err) {
        console.error('[NOTIFICATIONS] Failed to mark all notifications read:', err);
    }
}

module.exports = {
    'get-notifications': handleGetNotifications,
    'mark-notification-read': handleMarkNotificationRead,
    'mark-all-notifications-read': handleMarkAllNotificationsRead,
};
