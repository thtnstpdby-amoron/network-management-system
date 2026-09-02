const express = require('express');
const authService = require('../../services/authService.js');
const areaService = require('../../services/areaService.js');
const loginThrottle = require('../../services/loginThrottle.js');
const { serializeCookie } = require('../../utils/cookies.js');
const { requireApiAuth } = require('../authMiddleware.js');
const logger = require('../../utils/logger.js');
const { logActivity } = require('../../services/activityLogger.js');

const router = express.Router();
const { ROLES, isSuperAdmin } = authService;

function secondsUntil(ms) {
    return Math.ceil(ms / 1000);
}

function requireAdminOrAbove(req, res, next) {
    if (req.session?.role === ROLES.ADMIN || isSuperAdmin(req.session?.role)) return next();
    return res.status(403).json({ error: 'Administrator permission is required.' });
}

function requireSuperAdmin(req, res, next) {
    if (isSuperAdmin(req.session?.role)) return next();
    return res.status(403).json({ error: 'SA(HAL) permission is required.' });
}

function validateUserInput({ username, password, role }, { passwordRequired = false, allowedRoles } = {}) {
    if (!username || !String(username).trim()) return 'Username is required.';
    if (passwordRequired && (!password || String(password).length < 6)) return 'Password must be at least 6 characters.';
    if (password && String(password).length < 6) return 'Password must be at least 6 characters.';
    if (!allowedRoles.includes(role)) return `Role must be one of: ${allowedRoles.join(', ')}.`;
    return null;
}

function assignableRoles(actor) {
    return isSuperAdmin(actor.role)
        ? [ROLES.VIEWER, ROLES.TECHNICIAN, ROLES.LEAD_TECHNICIAN, ROLES.ADMIN]
        : [ROLES.VIEWER, ROLES.TECHNICIAN, ROLES.LEAD_TECHNICIAN];
}

function adminCanManageTarget(actor, target) {
    if (target.role !== ROLES.TECHNICIAN && target.role !== ROLES.VIEWER && target.role !== ROLES.LEAD_TECHNICIAN) return false;
    return areaService.areasOverlap(actor.areas, target.areas);
}

router.post('/login', async (req, res) => {
    const { username, password } = req.body || {};
    const ip = req.ip;

    const ipStatus = loginThrottle.checkIpRateLimit(ip);
    if (ipStatus.limited) {
        logger.warn('AUTH', `Rate limit hit from ${ip}`);
        res.setHeader('Retry-After', secondsUntil(ipStatus.retryAfterMs));
        await logActivity({
            category: 'AUTH',
            action: 'LOGIN',
            status: 'FAILED',
            actorUsername: username || null,
            detail: {
                reason: 'IP_RATE_LIMIT'
            },
            ipAddress: ip
        });
        return res.status(429).json({ error: 'Too many login attempts from this address. Try again later.' });
    }

    const userStatus = loginThrottle.checkUserLockout(username);
    if (userStatus.locked) {
        logger.warn('AUTH', `Login attempt for locked account "${username || '(empty)'}"`);
        res.setHeader('Retry-After', secondsUntil(userStatus.retryAfterMs));
        await logActivity({
            category: 'AUTH',
            action: 'LOGIN',
            status: 'FAILED',
            actorUsername: username || null,
            detail: {
                reason: 'ACCOUNT_LOCKED'
            },
            ipAddress: ip
        });
        return res.status(429).json({ error: 'Too many failed attempts for this account. Try again later.' });
    }

    loginThrottle.recordIpAttempt(ip);

    const user = await authService.verifyCredentials(username, password);

    if (!user) {
        loginThrottle.recordFailedLogin(username);
        await logActivity({
            category: 'AUTH',
            action: 'LOGIN',
            status: 'FAILED',
            actorUsername: username || null,
            detail: {
                reason: 'INVALID_CREDENTIALS'
            },
            ipAddress: ip
        });
        logger.warn('AUTH', `Failed login attempt for user "${username || '(empty)'}" from ${ip}`);
        return res.status(401).json({ error: 'Invalid username or password.' });
    }

    loginThrottle.clearFailedLogins(username);

    const areas = await areaService.getAreasForUser(user.id);
    const token = authService.createSession({ ...user, areas });
    res.setHeader('Set-Cookie', serializeCookie(authService.COOKIE_NAME, token, {
        httpOnly: true,
        sameSite: 'Lax',
        secure: req.secure,
        maxAge: authService.SESSION_TTL_MS,
    }));
    res.json({
        ok: true,
        id: user.id,
        username: user.username,
        role: user.role,
        areas
    });

    logger.info('AUTH', `User "${username}" logged in from ${ip}`);
    await logActivity({
        category: 'AUTH',
        action: 'LOGIN',
        status: 'SUCCESS',
        actorId: user.id,
        actorUsername: user.username,
        actorRole: user.role,
        ipAddress: ip
    });
});

router.post('/logout', async (req, res) => {
    await logActivity({
        category: 'AUTH',
        action: 'LOGOUT',
        status: 'SUCCESS',
        actorId: req.session.id,
        actorUsername: req.session.username,
        actorRole: req.session.role,
        ipAddress: req.ip
    });
    authService.destroySession(req.sessionToken);
    res.setHeader('Set-Cookie', serializeCookie(authService.COOKIE_NAME, '', {
        httpOnly: true,
        secure: req.secure,
        maxAge: 0,
    }));
    res.json({ ok: true });
});

router.get('/session', (req, res) => {
    if (req.session) {
        res.json({
            authenticated: true,
            id: req.session.id,
            username: req.session.username,
            role: req.session.role,
            areas: req.session.areas
        });
    } else {
        res.json({ authenticated: false });
    }
});

router.get('/users', requireApiAuth, requireAdminOrAbove, async (req, res) => {
    try {
        const all = await authService.listUsers();
        const actor = req.session;

        const users = isSuperAdmin(actor.role)
            ? all
            : all.filter(u => adminCanManageTarget(actor, u));

        res.json({ users });
    } catch (err) {
        logger.error('AUTH', 'Failed to list users:', err.message);
        res.status(500).json({ error: 'Could not load users.' });
    }
});

router.post('/users', requireApiAuth, requireAdminOrAbove, async (req, res) => {
    const { username, password, role = ROLES.VIEWER, areas = [] } = req.body || {};
    const actor = req.session;
    const allowedRoles = assignableRoles(actor);

    const validationError = validateUserInput({ username, password, role }, { passwordRequired: true, allowedRoles });
    if (validationError) return res.status(400).json({ error: validationError });

    const scopedAreas = isSuperAdmin(actor.role)
        ? areas
        : (areas || []).filter(a => (actor.areas || []).includes(a));

    try {
        const user = await authService.createUser(String(username).trim(), password, role, { areas: scopedAreas });
        logger.info('AUTH', `User "${user.username}" created by "${actor.username}"`);
        await logActivity({
            category: 'USER',
            action: 'CREATE_USER',
            status: 'SUCCESS',

            actorId: actor.id,
            actorUsername: actor.username,
            actorRole: actor.role,

            targetType: 'USER',
            targetId: String(user.id),

            detail: {
                username: user.username,
                role: user.role,
                areas: user.areas
            },

            ipAddress: req.ip
        });
        res.status(201).json({ user });
    } catch (err) {
        if (err.code === '23505') return res.status(409).json({ error: 'That username is already in use.' });
        if (err.code === 'SUPER_ADMIN_EXISTS') return res.status(400).json({ error: err.message });
        logger.error('AUTH', 'Failed to create user:', err.message);
        res.status(500).json({ error: 'Could not create user.' });
    }
});

router.patch('/users/me', requireApiAuth, async (req, res) => {
    const actor = req.session;
    const body = req.body || {};

    const patch = {};
    if (body.username !== undefined) patch.username = String(body.username).trim();
    if (body.password) patch.password = body.password;

    if (patch.username !== undefined && !patch.username) {
        return res.status(400).json({ error: 'Username is required.' });
    }
    if (patch.password !== undefined && String(patch.password).length < 6) {
        return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    }
    if (Object.keys(patch).length === 0) {
        return res.status(400).json({ error: 'Nothing to update.' });
    }

    try {
        const user = await authService.updateUser(actor.id, patch, { actorAreas: null });
        if (!user) return res.status(404).json({ error: 'User not found.' });

        logger.info('AUTH', `User "${actor.username}" updated their own account.`);
        await logActivity({
            category: 'USER',
            action: 'UPDATE_USER',
            status: 'SUCCESS',

            actorId: actor.id,
            actorUsername: actor.username,
            actorRole: actor.role,

            targetType: 'USER',
            targetId: String(user.id),

            detail: {
                username: user.username,
                selfService: true
            },

            ipAddress: req.ip
        });

        res.json({ user });
    } catch (err) {
        if (err.code === '23505') return res.status(409).json({ error: 'That username is already in use.' });
        logger.error('AUTH', 'Failed to update own account:', err.message);
        res.status(500).json({ error: 'Could not update your account.' });
    }
});

router.patch('/users/:id', requireApiAuth, requireAdminOrAbove, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid user id.' });

    const actor = req.session;
    const actorIsSuperAdmin = isSuperAdmin(actor.role);
    const isSelf = actor.id === id;

    const target = await authService.getUserById(id);
    if (!target) return res.status(404).json({ error: 'User not found.' });

    if (!actorIsSuperAdmin && !isSelf && !adminCanManageTarget(actor, target)) {
        return res.status(404).json({ error: 'User not found.' });
    }

    const body = req.body || {};
    const patch = {};
    if (body.username !== undefined) patch.username = String(body.username).trim();
    if (body.password) patch.password = body.password;

    if (!isSelf) {
        if (body.role !== undefined) patch.role = body.role;
        if (body.areas !== undefined) patch.areas = body.areas;
    }

    if (patch.username !== undefined && !patch.username) {
        return res.status(400).json({ error: 'Username is required.' });
    }
    if (patch.password !== undefined && String(patch.password).length < 6) {
        return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    }
    if (patch.role !== undefined && !assignableRoles(actor).includes(patch.role)) {
        return res.status(400).json({ error: `Role must be one of: ${assignableRoles(actor).join(', ')}.` });
    }

    const actorAreas = actorIsSuperAdmin ? null : (actor.areas || []);

    try {
        const user = await authService.updateUser(id, patch, { actorAreas });
        if (!user) return res.status(404).json({ error: 'User not found.' });
        logger.info('AUTH', `User "${user.username}" updated by "${actor.username}"`);
        await logActivity({
            category: 'USER',
            action: 'UPDATE_USER',
            status: 'SUCCESS',

            actorId: actor.id,
            actorUsername: actor.username,
            actorRole: actor.role,

            targetType: 'USER',
            targetId: String(user.id),

            detail: {
                username: user.username,
                role: user.role,
                areas: user.areas
            },

            ipAddress: req.ip
        });
        res.json({ user });
    } catch (err) {
        if (err.code === '23505') return res.status(409).json({ error: 'That username is already in use.' });
        if (err.code === 'LAST_ADMIN') return res.status(400).json({ error: err.message });
        if (err.code === 'SUPER_ADMIN_IMMUTABLE' || err.code === 'SUPER_ADMIN_SINGLETON') return res.status(400).json({ error: err.message });
        logger.error('AUTH', 'Failed to update user:', err.message);
        res.status(500).json({ error: 'Could not update user.' });
    }
});

router.delete('/users/:id', requireApiAuth, requireAdminOrAbove, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid user id.' });
    if (id === req.session.id) return res.status(400).json({ error: 'You cannot delete your own account.' });

    const actor = req.session;
    const actorIsSuperAdmin = isSuperAdmin(actor.role);

    const target = await authService.getUserById(id);
    if (!target) return res.status(404).json({ error: 'User not found.' });

    if (!actorIsSuperAdmin && !adminCanManageTarget(actor, target)) {
        return res.status(404).json({ error: 'User not found.' });
    }

    try {
        const deleted = await authService.deleteUser(id);
        if (!deleted) return res.status(404).json({ error: 'User not found.' });
        logger.info('AUTH', `User ${id} deleted by "${actor.username}"`);
        await logActivity({
            category: 'USER',
            action: 'DELETE_USER',
            status: 'SUCCESS',

            actorId: actor.id,
            actorUsername: actor.username,
            actorRole: actor.role,

            targetType: 'USER',
            targetId: String(id),

            ipAddress: req.ip
        });
        res.json({ ok: true });
    } catch (err) {
        if (err.code === 'LAST_ADMIN') return res.status(400).json({ error: err.message });
        if (err.code === 'SUPER_ADMIN_UNDELETABLE') return res.status(400).json({ error: err.message });
        logger.error('AUTH', 'Failed to delete user:', err.message);
        res.status(500).json({ error: 'Could not delete user.' });
    }
});

router.post('/users/:id/promote-super-admin', requireApiAuth, requireSuperAdmin, async (req, res) => {
    const targetId = Number(req.params.id);
    if (!Number.isInteger(targetId) || targetId < 1) return res.status(400).json({ error: 'Invalid user id.' });

    const actorId = req.session.id;
    const actorUsername = req.session.username;
    const actorRole = req.session.role;

    try {
        const result = await authService.promoteSuperAdmin(actorId, targetId);
        logger.info('AUTH', `SA(HAL) seat handed from user ${result.demoted} to user ${result.promoted} by "${actorUsername}"`);
        await logActivity({
            category: 'USER',
            action: 'PROMOTE_SUPER_ADMIN',
            status: 'SUCCESS',

            actorId,
            actorUsername,
            actorRole,

            targetType: 'USER',
            targetId: String(targetId),

            detail: { demoted: result.demoted, promoted: result.promoted },

            ipAddress: req.ip
        });
        res.json({ ok: true, demoted: result.demoted, promoted: result.promoted });
    } catch (err) {
        if (['NOT_SUPER_ADMIN', 'NOT_FOUND', 'INVALID_PROMOTION_TARGET', 'ALREADY_SUPER_ADMIN'].includes(err.code)) {
            return res.status(400).json({ error: err.message });
        }
        logger.error('AUTH', 'Failed to promote SA(HAL):', err.message);
        res.status(500).json({ error: 'Could not complete promotion.' });
    }
});

router.post('/change-password', requireApiAuth, async (req, res) => {
    const { currentPassword, newPassword } = req.body || {};
    const username = req.session.username;

    const isCurrentValid = await authService.verifyCredentials(username, currentPassword);

    if (!isCurrentValid) {
        await logActivity({
            category: 'AUTH',
            action: 'CHANGE_PASSWORD',
            status: 'FAILED',

            actorId: req.session.id,
            actorUsername: req.session.username,
            actorRole: req.session.role,

            detail: {
                reason: 'CURRENT_PASSWORD_INCORRECT'
            },

            ipAddress: req.ip
        });
        return res.status(401).json({ error: 'Current password is incorrect.' });
    }

    if (!newPassword || String(newPassword).length < 6) {
        await logActivity({
            category: 'AUTH',
            action: 'CHANGE_PASSWORD',
            status: 'FAILED',

            actorId: req.session.id,
            actorUsername: req.session.username,
            actorRole: req.session.role,

            detail: {
                reason: 'PASSWORD_TOO_SHORT'
            },

            ipAddress: req.ip
        });
        return res.status(400).json({ error: 'New password must be at least 6 characters.' });
    }

    await authService.changePassword(username, newPassword);
    logger.info('AUTH', `User "${username}" changed their password`);
    await logActivity({
        category: 'AUTH',
        action: 'CHANGE_PASSWORD',
        status: 'SUCCESS',

        actorId: req.session.id,
        actorUsername: req.session.username,
        actorRole: req.session.role,

        ipAddress: req.ip
    });
    res.json({ ok: true });
});

module.exports = router;
