import { clientsClaim } from 'workbox-core';
import { cleanupOutdatedCaches, precacheAndRoute } from 'workbox-precaching';

self.skipWaiting();
clientsClaim();
precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();

self.addEventListener('activate', (event) => {
    event.waitUntil(caches.delete('nms-shell-v1'));
});

const CATEGORY_ICON = {
    PPPOE_DISCONNECT: '/assets/notifications/pppoe.png',
    ONU_OFFLINE: '/assets/notifications/onu.png',
    ROUTER_DISCONNECT: '/assets/notifications/router.png',
};

const CATEGORY_VIBRATE = {
    PPPOE_DISCONNECT: [200, 100, 200],
    ONU_OFFLINE: [300, 120, 300, 120, 300],
    ROUTER_DISCONNECT: [300, 120, 300, 120, 300],
};

self.addEventListener('push', (event) => {
    if (!event.data) return;

    let payload;
    try {
        payload = event.data.json();
    } catch {
        payload = { title: 'Network Management System', body: event.data.text() };
    }

    const icon = CATEGORY_ICON[payload.category] || '/assets/notifications/default.png';
    const vibrate = CATEGORY_VIBRATE[payload.category] || [300, 150, 300];

    event.waitUntil(self.registration.showNotification(payload.title || 'Network Management System', {
        body: payload.body || '',
        icon,
        badge: '/assets/icons/icon-192.png',
        vibrate,
        tag: payload.tag || 'nms-alert',
        renotify: true,
        requireInteraction: true,
        data: { url: payload.url || '/', notificationId: payload.id ?? null }
    }));
});

self.addEventListener('notificationclick', (event) => {
    event.notification.close();
    const targetUrl = event.notification.data?.url || '/';

    event.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
        for (const client of clientList) {
            if ('focus' in client) {
                client.navigate(targetUrl);
                return client.focus();
            }
        }
        return clients.openWindow(targetUrl);
    }));
});
