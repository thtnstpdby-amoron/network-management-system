const logger = require('../utils/logger.js');
const { pool } = require('../db/pool.js');

let arpBuffer = [];

const MAX_BUFFER_SIZE = 5000;

function stripInvalidBytes(value) {
    if (typeof value !== 'string') return value;
    return value.replace(/\u0000/g, '');
}

function toBool(value) {
    return value === true || value === 'true' || value === 'yes';
}

function queueArpEntries(routerId, entries) {
    if (!entries || entries.length === 0) return;

    const now = new Date();

    entries.forEach(entry => {
        arpBuffer.push({
            router_id: routerId,
            ip_address: stripInvalidBytes(entry['address'] ?? null),
            mac: stripInvalidBytes(entry['mac-address'] ?? null),
            interface_name: stripInvalidBytes(entry['interface'] ?? null),
            is_dynamic: toBool(entry['dynamic']),
            is_complete: toBool(entry['complete']),
            recorded_at: now,
        });
    });

    if (arpBuffer.length > MAX_BUFFER_SIZE) {
        const dropped = arpBuffer.length - MAX_BUFFER_SIZE;
        logger.error('ROUTER-DB', `ARP buffer exceeded ${MAX_BUFFER_SIZE}, dropping oldest ${dropped} rows.`);
        arpBuffer = arpBuffer.slice(dropped);
    }
}

const COLUMNS = ['router_id', 'ip_address', 'mac', 'interface_name', 'is_dynamic', 'is_complete', 'recorded_at'];

function buildInsert(rows) {
    const values = [];
    const placeholders = rows.map((m, i) => {
        const base = i * COLUMNS.length;
        COLUMNS.forEach(col => values.push(m[col]));
        const params = COLUMNS.map((_, j) => `$${base + j + 1}`).join(', ');
        return `(${params})`;
    }).join(', ');

    return {
        text: `INSERT INTO arp_entries (${COLUMNS.join(', ')}) VALUES ${placeholders}`,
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
            logger.error('ROUTER-DB', `ARP row rejected (router_id=${row.router_id}, ip=${row.ip_address}): ${err.message}`);
        }
    }

    logger.warn('ROUTER-DB', `ARP per-row fallback finished: ${succeeded} inserted, ${failed} rejected.`);
}

async function flushArpEntries(batch) {
    if (batch.length === 0) return;

    const { text, values } = buildInsert(batch);

    try {
        await pool.query(text, values);
    } catch (err) {
        logger.error('ROUTER-DB', `ARP batch insert failed (${batch.length} rows): ${err.message}. Falling back to per-row insert.`);
        await insertOneByOne(batch);
    }
}

async function flush() {
    if (arpBuffer.length === 0) return;

    const batch = arpBuffer;
    arpBuffer = [];

    await flushArpEntries(batch);
}

setInterval(flush, 30000).unref();

module.exports = { queueArpEntries };
