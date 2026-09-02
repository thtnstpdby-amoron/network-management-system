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
            recorded_at: now,
        });
    });
}

async function flushOnuMetrics(batch) {
    if (batch.length === 0) return;

    const values = [];
    const placeholders = batch.map((m, i) => {
        const base = i * 6;
        values.push(m.olt_id, m.onu_index, m.serial, m.status, m.rx_power_dbm, m.distance_meters);
        return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6})`;
    }).join(', ');

    await pool.query(
        `INSERT INTO olt_onu_metrics (olt_id, onu_index, serial, status, rx_power_dbm, distance_meters) VALUES ${placeholders}`,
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
