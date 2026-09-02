const { spawn } = require('child_process');

const activePings = new Map();

function startPing(key, ip, onData, onClose = () => {}) {
    stopPing(key);

    const child = spawn('ping', [ip]);

    activePings.set(key, child);

    child.stdout.on('data', (buf) => {
        const lines = buf
            .toString()
            .split('\n')
            .filter(Boolean);

        for (const line of lines) {
            onData(line);
        }
    });

    child.stderr.on('data', (buf) => {
        onData(buf.toString());
    });

    child.on('close', () => {
        activePings.delete(key);
        onClose();
    });

    child.on('error', (err) => {
        onData(err.message);
        activePings.delete(key);
        onClose();
    });
}

function stopPing(key) {
    const child = activePings.get(key);

    if (!child) return;

    child.kill('SIGINT');
    activePings.delete(key);
}

function stopAllForSession(sessionId) {
    if (sessionId === undefined || sessionId === null) return;

    const prefix = `${sessionId}:`;

    for (const key of activePings.keys()) {
        if (key.startsWith(prefix)) {
            stopPing(key);
        }
    }
}

module.exports = {
    startPing,
    stopPing,
    stopAllForSession
};