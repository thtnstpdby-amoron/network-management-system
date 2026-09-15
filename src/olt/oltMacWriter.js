const logger = require('../utils/logger.js');
const { pool } = require('../db/pool.js');

let macBuffer = [];

const MAX_BUFFER_SIZE = 5000;

function stripInvalidBytes(value) {
    if (typeof value !== 'string') return value;
    return value.replace(/\u0000/g, '');
}

function queueOnuMacs(oltId, entries) {
    if (!entries || entries.length === 0) return;

    const now = new Date();

    entries.forEach(entry => {
        macBuffer.push({
            olt_id: oltId,
            onu_index: stripInvalidBytes(entry.onuIndex),
            mac: stripInvalidBytes(entry.mac),
            vlan: entry.vlan,
            recorded_at: now,
        });
    });

    if (macBuffer.length > MAX_BUFFER_SIZE) {
        const dropped = macBuffer.length - MAX_BUFFER_SIZE;
        logger.error(
            'OLT-DB',
            `MAC buffer exceeded ${MAX_BUFFER_SIZE}, dropping oldest ${dropped} rows.`
        );
        macBuffer = macBuffer.slice(dropped);
    }
}

const COLUMNS = [
    'olt_id',
    'onu_index',
    'mac',
    'vlan',
    'recorded_at'
];

function deduplicateRows(rows) {
    const unique = new Map();

    for (const row of rows) {
        const key = [
            row.olt_id,
            row.onu_index,
            row.mac,
            row.vlan
        ].join('\x1f');

        unique.set(key, row);
    }

    return Array.from(unique.values());
}

function buildUpsert(rows) {
    const values = [];

    const placeholders = rows.map((m, i) => {
        const base = i * COLUMNS.length;

        COLUMNS.forEach(col => values.push(m[col]));

        const params = COLUMNS
            .map((_, j) => `$${base + j + 1}`)
            .join(', ');

        return `(${params})`;
    }).join(', ');

    return {
        text: `
            INSERT INTO olt_onu_macs (${COLUMNS.join(', ')})
            VALUES ${placeholders}
            ON CONFLICT (olt_id, onu_index, mac, vlan)
            DO UPDATE SET recorded_at = EXCLUDED.recorded_at
        `,
        values,
    };
}

async function insertOneByOne(rows) {
    let succeeded = 0;
    let failed = 0;

    for (const row of rows) {
        const { text, values } = buildUpsert([row]);

        try {
            await pool.query(text, values);
            succeeded++;
        } catch (err) {
            failed++;

            logger.error(
                'OLT-DB',
                `MAC row rejected (olt_id=${row.olt_id}, onu_index=${row.onu_index}, mac=${row.mac}): ${err.message}`
            );
        }
    }

    logger.warn(
        'OLT-DB',
        `MAC per-row fallback finished: ${succeeded} upserted, ${failed} rejected.`
    );
}

async function flushOnuMacs(batch) {
    if (batch.length === 0) return;

    const uniqueBatch = deduplicateRows(batch);

    if (uniqueBatch.length < batch.length) {
        logger.warn(
            'OLT-DB',
            `MAC batch deduplicated: ${batch.length} rows -> ${uniqueBatch.length} unique rows.`
        );
    }

    const { text, values } = buildUpsert(uniqueBatch);

    try {
        await pool.query(text, values);
    } catch (err) {
        logger.error(
            'OLT-DB',
            `MAC batch upsert failed (${uniqueBatch.length} rows): ${err.message}. Falling back to per-row.`
        );

        await insertOneByOne(uniqueBatch);
    }
}

async function flush() {
    if (macBuffer.length === 0) return;

    const batch = macBuffer;
    macBuffer = [];

    await flushOnuMacs(batch);
}

setInterval(flush, 30000).unref();

module.exports = { queueOnuMacs };