function urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding)
        .replace(/-/g, '+')
        .replace(/_/g, '/');

    const rawData = atob(base64);
    const outputArray = new Uint8Array(rawData.length);

    for (let i = 0; i < rawData.length; ++i) {
        outputArray[i] = rawData.charCodeAt(i);
    }

    return outputArray;
}

export async function initializePushNotifications() {
    if (!('serviceWorker' in navigator)) {
        return;
    }

    if (!('PushManager' in window)) {
        return;
    }

    if (!('Notification' in window)) {
        return;
    }

    try {

        const registration = await navigator.serviceWorker.ready;

        let permission = Notification.permission;

        if (permission === 'default') {
            permission = await Notification.requestPermission();
        }

        if (permission !== 'granted') {
            console.log('Push notification permission denied.');
            return;
        }

        const keyResponse = await fetch('/api/push/public-key', {
            credentials: 'same-origin',
        });

        if (!keyResponse.ok) {
            throw new Error('Failed to retrieve VAPID public key.');
        }

        const { publicKey } = await keyResponse.json();
        const desiredKey = urlBase64ToUint8Array(publicKey);

        let subscription = await registration.pushManager.getSubscription();

        if (subscription) {
            const currentKey = new Uint8Array(subscription.options?.applicationServerKey || []);
            const keyMatches = currentKey.length === desiredKey.length
                && currentKey.every((byte, i) => byte === desiredKey[i]);

            if (!keyMatches) {
                console.log('Push subscription key is stale, resubscribing.');
                await subscription.unsubscribe();
                subscription = null;
            }
        }

        if (!subscription) {
            subscription = await registration.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey: desiredKey,
            });
        }

        const saveResponse = await fetch('/api/push/subscribe', {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(subscription),
        });

        if (!saveResponse.ok) {
            throw new Error('Failed to save Push subscription.');
        }

        console.log('Push Notifications successfully enabled.');
    } catch (err) {
        console.error('Push Notification initialization failed:', err);
    }
}