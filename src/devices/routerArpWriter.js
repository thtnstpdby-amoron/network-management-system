const logger = require('../utils/logger.js');
const { pool } = require('../db/pool.js');

let arpBuffer = new Map();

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
        const ipAddress = stripInvalidBytes(entry['address'] ?? null);

        if (!ipAddress) {
            logger.warn('ROUTER-DB', `ARP entry skipped (router_id=${routerId}): missing ip_address.`);
            return;
        }

        arpBuffer.set(`${routerId}::${ipAddress}`, {
            router_id: routerId,
            ip_address: ipAddress,
            mac: stripInvalidBytes(entry['mac-address'] ?? null),
            interface_name: stripInvalidBytes(entry['interface'] ?? null),
            is_dynamic: toBool(entry['dynamic']),
            is_complete: toBool(entry['complete']),
            recorded_at: now,
        });
    });

    if (arpBuffer.size > MAX_BUFFER_SIZE) {
        const overflow = arpBuffer.size - MAX_BUFFER_SIZE;
        const oldestKeys = Array.from(arpBuffer.keys()).slice(0, overflow);
        oldestKeys.forEach(key => arpBuffer.delete(key));
        logger.error('ROUTER-DB', `ARP buffer exceeded ${MAX_BUFFER_SIZE}, dropping oldest ${overflow} entries.`);
    }
}

const COLUMNS = ['router_id', 'ip_address', 'mac', 'interface_name', 'is_dynamic', 'is_complete', 'recorded_at'];

function buildUpsert(rows) {
    const values = [];
    const placeholders = rows.map((m, i) => {
        const base = i * COLUMNS.length;
        COLUMNS.forEach(col => values.push(m[col]));
        const params = COLUMNS.map((_, j) => `$${base + j + 1}`).join(', ');
        return `(${params})`;
    }).join(', ');

    return {
        text: `INSERT INTO arp_entries (${COLUMNS.join(', ')}) VALUES ${placeholders}
            ON CONFLICT (router_id, ip_address) DO UPDATE SET
                mac = EXCLUDED.mac,
                interface_name = EXCLUDED.interface_name,
                is_dynamic = EXCLUDED.is_dynamic,
                is_complete = EXCLUDED.is_complete,
                recorded_at = EXCLUDED.recorded_at`,
        values,
    };
}

async function upsertOneByOne(rows) {
    let succeeded = 0;
    let failed = 0;

    for (const row of rows) {
        const { text, values } = buildUpsert([row]);
        try {
            await pool.query(text, values);
            succeeded++;
        } catch (err) {
            failed++;
            logger.error('ROUTER-DB', `ARP row rejected (router_id=${row.router_id}, ip=${row.ip_address}): ${err.message}`);
        }
    }

    logger.warn('ROUTER-DB', `ARP per-row fallback finished: ${succeeded} upserted, ${failed} rejected.`);
}

async function flushArpEntries(batch) {
    if (batch.length === 0) return;

    const { text, values } = buildUpsert(batch);

    try {
        await pool.query(text, values);
    } catch (err) {
        logger.error('ROUTER-DB', `ARP batch upsert failed (${batch.length} rows): ${err.message}. Falling back to per-row upsert.`);
        await upsertOneByOne(batch);
    }
}

async function flush() {
    if (arpBuffer.size === 0) return;

    const batch = Array.from(arpBuffer.values());
    arpBuffer = new Map();

    await flushArpEntries(batch);
}

setInterval(flush, 30000).unref();

module.exports = { queueArpEntries };
