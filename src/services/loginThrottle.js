

const { LOGIN_MAX_FAILURES_PER_USER, LOGIN_USER_LOCKOUT_MS, LOGIN_MAX_ATTEMPTS_PER_IP, LOGIN_IP_WINDOW_MS } = require('../config/constants.js');

const failuresByUser = new Map();
const attemptsByIp = new Map();

function normalizeUsername(username) {
    return String(username || '').trim().toLowerCase();
}

function checkUserLockout(username) {
    const key = normalizeUsername(username);
    const entry = failuresByUser.get(key);
    if (!entry || !entry.lockedUntil) return { locked: false };

    if (Date.now() >= entry.lockedUntil) {
        failuresByUser.delete(key);
        return { locked: false };
    }

    return { locked: true, retryAfterMs: entry.lockedUntil - Date.now() };
}

function recordFailedLogin(username) {
    const key = normalizeUsername(username);
    const entry = failuresByUser.get(key) || { count: 0, lockedUntil: null };
    entry.count += 1;

    if (entry.count >= LOGIN_MAX_FAILURES_PER_USER) {
        entry.lockedUntil = Date.now() + LOGIN_USER_LOCKOUT_MS;
    }

    failuresByUser.set(key, entry);
}

function clearFailedLogins(username) {
    failuresByUser.delete(normalizeUsername(username));
}

function checkIpRateLimit(ip) {
    const entry = attemptsByIp.get(ip);
    if (!entry) return { limited: false };

    if (Date.now() - entry.windowStart > LOGIN_IP_WINDOW_MS) {
        attemptsByIp.delete(ip);
        return { limited: false };
    }

    if (entry.count >= LOGIN_MAX_ATTEMPTS_PER_IP) {
        return { limited: true, retryAfterMs: LOGIN_IP_WINDOW_MS - (Date.now() - entry.windowStart) };
    }

    return { limited: false };
}

function recordIpAttempt(ip) {
    const entry = attemptsByIp.get(ip);
    if (!entry || Date.now() - entry.windowStart > LOGIN_IP_WINDOW_MS) {
        attemptsByIp.set(ip, { count: 1, windowStart: Date.now() });
    } else {
        entry.count += 1;
    }
}

setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of failuresByUser) {
        if (entry.lockedUntil && now >= entry.lockedUntil) failuresByUser.delete(key);
    }
    for (const [key, entry] of attemptsByIp) {
        if (now - entry.windowStart > LOGIN_IP_WINDOW_MS) attemptsByIp.delete(key);
    }
}, 5 * 60 * 1000).unref();

module.exports = {
    checkUserLockout,
    recordFailedLogin,
    clearFailedLogins,
    checkIpRateLimit,
    recordIpAttempt,
};
