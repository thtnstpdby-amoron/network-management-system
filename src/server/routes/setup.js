const express = require('express');
const crypto = require('crypto');
const { pool } = require('../../db/pool.js');
const authService = require('../../services/authService.js');
const logger = require('../../utils/logger.js');

const router = express.Router();

async function setupAlreadyComplete() {
    try {
        const result = await pool.query(
            'SELECT id FROM users WHERE role = $1 LIMIT 1',
            [authService.ROLES.SUPER_ADMIN]
        );
        return result.rows.length > 0;
    } catch (err) {
        return false;
    }
}

router.use(async (req, res, next) => {
    if (await setupAlreadyComplete()) {
        return res.status(410).json({ error: 'Setup has already been completed on this install.' });
    }
    next();
});

router.get('/status', async (req, res) => {
    res.json({ complete: false });
});

router.get('/db-check', async (req, res) => {
    try {
        await pool.query('SELECT 1');
        res.json({ ok: true });
    } catch (err) {
        res.status(500).json({ ok: false, error: err.message });
    }
});

router.post('/create-admin', async (req, res) => {
    const { username, password, domain } = req.body || {};

    if (!username || String(username).trim().length < 3) {
        return res.status(400).json({ error: 'Username must be at least 3 characters.' });
    }
    if (!password || String(password).length < 8) {
        return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    }

    try {
        const user = await authService.createUser(
            String(username).trim(),
            password,
            authService.ROLES.SUPER_ADMIN,
            { areas: [] }
        );

        logger.info('SETUP', `Initial SA(HAL) account "${user.username}" created via setup wizard.`);

        res.json({ ok: true, user: { id: user.id, username: user.username, role: user.role } });
    } catch (err) {
        if (err.code === 'SUPER_ADMIN_EXISTS') {
            return res.status(410).json({ error: 'Setup has already been completed on this install.' });
        }
        if (err.code === '23505') {
            return res.status(409).json({ error: 'That username is already in use.' });
        }
        logger.error('SETUP', 'Failed to create initial admin account:', err.message);
        res.status(500).json({ error: 'Could not create the account. Check server logs.' });
    }
});

router.get('/generate-secret', (req, res) => {
    res.json({ value: crypto.randomBytes(32).toString('hex') });
});

module.exports = router;
