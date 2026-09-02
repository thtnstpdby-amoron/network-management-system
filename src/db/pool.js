const { Pool } = require('pg');
const logger = require('../utils/logger.js');

const requiredVars = ['DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER', 'DB_PASSWORD'];
const missing = requiredVars.filter(key => !process.env[key]);

if (missing.length > 0) {
    logger.error('DB', `Missing required env vars: ${missing.join(', ')}. Set these in .env (see .env.example). The app will start, but anything touching the database will fail until this is fixed.`);
}

const pool = new Pool({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT) || 5432,
    database: process.env.DB_NAME,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    max: 10,
    idleTimeoutMillis: 30000,
});

pool.on('error', (err) => {
    logger.error('DB', 'Unexpected error on idle client:', err.message);
});

async function testConnection() {
    try {
        await pool.query('SELECT 1');
        logger.info('DB', `Connected to PostgreSQL at ${process.env.DB_HOST}:${process.env.DB_PORT || 5432}/${process.env.DB_NAME}`);
        return true;
    } catch (err) {
        logger.error('DB', `Could not connect to PostgreSQL: ${err.message}`);
        return false;
    }
}

module.exports = { pool, testConnection };
