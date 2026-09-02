

let notificationAudio = null;
let lastPlayed = 0;

const SOUND_COOLDOWN = 2000;

function getAudio() {
    if (!notificationAudio) {
        notificationAudio = new Audio('/assets/sounds/notification.mp3');
        notificationAudio.preload = 'auto';
        notificationAudio.volume = 0.6;
    }

    return notificationAudio;
}

export async function playNotificationSound() {
    const now = Date.now();

    if (now - lastPlayed < SOUND_COOLDOWN) {
        return;
    }

    lastPlayed = now;

    try {
        const audio = getAudio();

        audio.pause();
        audio.currentTime = 0;

        await audio.play();
    } catch (err) {

        console.debug('Notification sound unavailable:', err.message);
    }
}