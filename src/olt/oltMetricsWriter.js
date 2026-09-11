const logger = require('../utils/logger.js');
const { pool } = require('../db/pool.js');

let onuBuffer = [];

function queueOnuMetrics(oltId, onus) {
    if (!onus || onus.length === 0) return;

    const now = new Date();
    onus.forEach(onu => {
        onuBuffer.push({
            olt_id: oltId,
            onu_index: onu.index,
            serial: onu.serial,

            status: onu.status ?? 'unknown',
            rx_power_dbm: onu.rxPowerDbm,
            distance_meters: onu.distanceMeters,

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

            recorded_at: now,
        });
    });
}

const COLUMNS = [
    'olt_id',
    'onu_index',
    'serial',
    'status',
    'rx_power_dbm',
    'distance_meters',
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
];

async function flushOnuMetrics(batch) {
    if (batch.length === 0) return;

    const values = [];
    const placeholders = batch.map((m, i) => {
        const base = i * COLUMNS.length;
        COLUMNS.forEach(col => values.push(m[col]));
        const params = COLUMNS.map((_, j) => `$${base + j + 1}`).join(', ');
        return `(${params})`;
    }).join(', ');

    await pool.query(
        `INSERT INTO olt_onu_metrics (${COLUMNS.join(', ')}) VALUES ${placeholders}`,
        values
    );
}

async function flush() {
    if (onuBuffer.length === 0) return;

    const batch = onuBuffer;
    onuBuffer = [];

    try {
        await flushOnuMetrics(batch);
    } catch (err) {
        logger.error('OLT-DB', 'Batch insert failed:', err.message);
        onuBuffer = [...batch, ...onuBuffer];
    }
}

setInterval(flush, 30000).unref();

module.exports = { queueOnuMetrics };
