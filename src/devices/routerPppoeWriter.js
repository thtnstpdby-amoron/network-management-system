const logger = require('../utils/logger.js');
const { pool } = require('../db/pool.js');

let sessionBuffer = [];

const MAX_BUFFER_SIZE = 5000;

function stripInvalidBytes(value) {
    if (typeof value !== 'string') return value;
    return value.replace(/\u0000/g, '');
}

function queuePppoeSessions(routerId, sessions) {
    if (!sessions || sessions.length === 0) return;

    const now = new Date();

    sessions.forEach(session => {
        sessionBuffer.push({
            router_id: routerId,
            username: stripInvalidBytes(session['name'] ?? null),
            mac: stripInvalidBytes(session['caller-id'] ?? null),
            ip_address: stripInvalidBytes(session['address'] ?? null),
            uptime: stripInvalidBytes(session['uptime'] ?? null),
            recorded_at: now,
        });
    });

    if (sessionBuffer.length > MAX_BUFFER_SIZE) {
        const dropped = sessionBuffer.length - MAX_BUFFER_SIZE;
        logger.error('ROUTER-DB', `PPPoE buffer exceeded ${MAX_BUFFER_SIZE}, dropping oldest ${dropped} rows.`);
        sessionBuffer = sessionBuffer.slice(dropped);
    }
}

const COLUMNS = ['router_id', 'username', 'mac', 'ip_address', 'uptime', 'recorded_at'];

function buildInsert(rows) {
    const values = [];
    const placeholders = rows.map((m, i) => {
        const base = i * COLUMNS.length;
        COLUMNS.forEach(col => values.push(m[col]));
        const params = COLUMNS.map((_, j) => `$${base + j + 1}`).join(', ');
        return `(${params})`;
    }).join(', ');

    return {
        text: `INSERT INTO pppoe_sessions (${COLUMNS.join(', ')}) VALUES ${placeholders}`,
        values,
    };
}

async function insertOneByOne(rows) {
    let succeeded = 0;
    let failed = 0;

    for (const row of rows) {
        const { text, values } = buildInsert([row]);
        try {
            await pool.query(text, values);
            succeeded++;
        } catch (err) {
            failed++;
            logger.error('ROUTER-DB', `PPPoE row rejected (router_id=${row.router_id}, username=${row.username}): ${err.message}`);
        }
    }

    logger.warn('ROUTER-DB', `PPPoE per-row fallback finished: ${succeeded} inserted, ${failed} rejected.`);
}

async function flushPppoeSessions(batch) {
    if (batch.length === 0) return;

    const { text, values } = buildInsert(batch);

    try {
        await pool.query(text, values);
    } catch (err) {
        logger.error('ROUTER-DB', `PPPoE batch insert failed (${batch.length} rows): ${err.message}. Falling back to per-row insert.`);
        await insertOneByOne(batch);
    }
}

async function flush() {
    if (sessionBuffer.length === 0) return;

    const batch = sessionBuffer;
    sessionBuffer = [];

    await flushPppoeSessions(batch);
}

setInterval(flush, 30000).unref();

module.exports = { queuePppoeSessions };
