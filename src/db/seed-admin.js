require('dotenv').config({
    path: process.env.NODE_ENV === 'production' ? '.env.production' : '.env.development'
});
const { pool, testConnection } = require('./pool.js');
const authService = require('../services/authService.js');

async function main() {
    const username = process.argv[2] || 'sapoke';
    const password = process.argv[3] || 'sahalpoke';

    const ok = await testConnection();
    if (!ok) {
        console.error('[SEED] Cannot reach Postgres -- check your .env DB_* values and that schema.sql has been applied.');
        process.exit(1);
    }

    try {

        await authService.createUser(username, password, authService.ROLES.SUPER_ADMIN);
        console.log(`[SEED] Created SA(HAL) user "${username}". ${process.argv[3] ? '' : 'Using default password -- change it after logging in.'}`);
    } catch (err) {
        if (err.code === '23505') {
            console.log(`[SEED] User "${username}" already exists, nothing to do.`);
        } else if (err.code === 'SUPER_ADMIN_EXISTS') {
            console.log('[SEED] A SA(HAL) account already exists -- nothing to do. Use the promote endpoint if you need to hand off the seat.');
        } else {
            console.error('[SEED] Failed:', err.message);
            process.exit(1);
        }
    }

    await pool.end();
}

main();
