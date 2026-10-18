const logger = require('../utils/logger.js');
const { pool } = require('../db/pool.js');

let onuBuffer = [];

const MAX_BUFFER_SIZE = 5000;

function stripInvalidBytes(value) {
    if (typeof value !== 'string') return value;
    return value.replace(/\u0000/g, '');
}

function sanitize(row) {
    const clean = {};
    for (const key of Object.keys(row)) {
        clean[key] = stripInvalidBytes(row[key]);
    }
    return clean;
}

function queueOnuMetrics(oltId, onus) {
    if (!onus || onus.length === 0) return;

    const now = new Date();
    onus.forEach(onu => {
        onuBuffer.push(sanitize({
            olt_id: oltId,
            onu_index: onu.index,
            serial: onu.serial,

            status: onu.status ?? 'unknown',
            rx_power_dbm: onu.rxPowerDbm,
            distance_meters: onu.distanceMeters,

            pon_id: onu.ponId ?? null,
            onu_number: onu.onuId ?? null,

            name: onu.name ?? null,
            vendor: onu.vendor ?? null,
            display_serial: onu.displaySerial ?? null,
            mac: onu.mac ?? null,
            model: onu.model ?? null,
            hardware_version: onu.hardwareVersion ?? null,
            last_online: onu.lastOnline ?? null,
            last_offline_reason: onu.lastOfflineReason ?? null,
            status_code: onu.statusCode ?? null,
            software_version: onu.softwareVersion ?? null,
            tx_power_dbm: onu.txPowerDbm ?? null,
            bias_current_ma: onu.biasCurrentmA ?? null,
            voltage_v: onu.voltageV ?? null,
            temperature_c: onu.temperatureC ?? null,
            description: onu.description ?? null,
            ip_address: onu.ipAddress ?? null,
            last_offline: onu.lastOffline ?? null,

            recorded_at: now,
        }));
    });

    if (onuBuffer.length > MAX_BUFFER_SIZE) {
        const dropped = onuBuffer.length - MAX_BUFFER_SIZE;
        logger.error('OLT-DB', `Buffer exceeded ${MAX_BUFFER_SIZE}, dropping oldest ${dropped} rows to prevent runaway growth.`);
        onuBuffer = onuBuffer.slice(dropped);
    }
}

const COLUMNS = [
    'olt_id',
    'onu_index',
    'serial',
    'status',
    'rx_power_dbm',
    'distance_meters',
    'pon_id',
    'onu_number',
    'name',
    'vendor',
    'display_serial',
    'mac',
    'model',
    'hardware_version',
    'last_online',
    'last_offline_reason',
    'status_code',
    'software_version',
    'tx_power_dbm',
    'bias_current_ma',
    'voltage_v',
    'temperature_c',
    'description',
    'ip_address',
    'last_offline',
    'recorded_at',
];

function buildInsert(rows) {
    const values = [];
    const placeholders = rows.map((m, i) => {
        const base = i * COLUMNS.length;
        COLUMNS.forEach(col => values.push(m[col]));
        const params = COLUMNS.map((_, j) => `$${base + j + 1}`).join(', ');
        return `(${params})`;
    }).join(', ');

    return {
        text: `INSERT INTO olt_onu_metrics (${COLUMNS.join(', ')}) VALUES ${placeholders}`,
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
            logger.error('OLT-DB', `Row rejected (olt_id=${row.olt_id}, onu_index=${row.onu_index}): ${err.message}`);
        }
    }

    logger.warn('OLT-DB', `Per-row fallback finished: ${succeeded} inserted, ${failed} rejected.`);
}

async function flushOnuMetrics(batch) {
    if (batch.length === 0) return;

    const { text, values } = buildInsert(batch);

    try {
        await pool.query(text, values);
    } catch (err) {
        logger.error('OLT-DB', `Batch insert failed (${batch.length} rows): ${err.message}. Falling back to per-row insert.`);
        await insertOneByOne(batch);
    }
}

async function flush() {
    if (onuBuffer.length === 0) return;

    const batch = onuBuffer;
    onuBuffer = [];

    await flushOnuMetrics(batch);
}

setInterval(flush, 30000).unref();

module.exports = { queueOnuMetrics };
