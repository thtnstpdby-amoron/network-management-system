const logger = require('../utils/logger.js');
const { pool } = require('../db/pool.js');
const {
    RAW_METRICS_RETENTION_MS,
    HOURLY_METRICS_RETENTION_MS,
    OLT_RAW_METRICS_RETENTION_MS,
    OLT_HOURLY_METRICS_RETENTION_MS,
    ACTIVITY_LOG_RETENTION_MS,
    SYSTEM_ALERTS_RETENTION_MS,
    DATA_RETENTION_INTERVAL_MS
} = require('../config/constants.js');

async function rollupInterfaceMetrics() {

    await pool.query(`
        INSERT INTO interface_metrics_hourly (router_id, interface_name, bucket_at, rx_speed, tx_speed)
        SELECT
            router_id,
            interface_name,
            date_trunc('hour', recorded_at) AS bucket_at,
            AVG(rx_speed) AS rx_speed,
            AVG(tx_speed) AS tx_speed
        FROM interface_metrics
        WHERE recorded_at < date_trunc('hour', now())
        GROUP BY router_id, interface_name, date_trunc('hour', recorded_at)
        ON CONFLICT (router_id, interface_name, bucket_at)
        DO UPDATE SET rx_speed = EXCLUDED.rx_speed, tx_speed = EXCLUDED.tx_speed
    `);
}

async function rollupOnuMetrics() {

    await pool.query(`
        INSERT INTO olt_onu_metrics_hourly (olt_id, onu_index, bucket_at, rx_power_dbm)
        SELECT
            olt_id,
            onu_index,
            date_trunc('hour', recorded_at) AS bucket_at,
            AVG(rx_power_dbm) AS rx_power_dbm
        FROM olt_onu_metrics
        WHERE recorded_at < date_trunc('hour', now())
        GROUP BY olt_id, onu_index, date_trunc('hour', recorded_at)
        ON CONFLICT (olt_id, onu_index, bucket_at)
        DO UPDATE SET rx_power_dbm = EXCLUDED.rx_power_dbm
    `);
}

async function purgeOldRows() {

    await pool.query(
        `DELETE FROM interface_metrics WHERE recorded_at < now() - ($1 * interval '1 millisecond')`,
        [RAW_METRICS_RETENTION_MS]
    );

    await pool.query(
        `DELETE FROM system_metrics WHERE recorded_at < now() - ($1 * interval '1 millisecond')`,
        [RAW_METRICS_RETENTION_MS]
    );

    await pool.query(
        `DELETE FROM interface_metrics_hourly WHERE bucket_at < now() - ($1 * interval '1 millisecond')`,
        [HOURLY_METRICS_RETENTION_MS]
    );

    await pool.query(
        `DELETE FROM olt_onu_metrics WHERE recorded_at < now() - ($1 * interval '1 millisecond')`,
        [OLT_RAW_METRICS_RETENTION_MS]
    );

    await pool.query(
        `DELETE FROM olt_onu_metrics_hourly WHERE bucket_at < now() - ($1 * interval '1 millisecond')`,
        [OLT_HOURLY_METRICS_RETENTION_MS]
    );

    await pool.query(
        `DELETE FROM activity_log WHERE created_at < now() - ($1 * interval '1 millisecond')`,
        [ACTIVITY_LOG_RETENTION_MS]
    );

    await pool.query(
        `DELETE FROM system_alerts WHERE created_at < now() - ($1 * interval '1 millisecond')`,
        [SYSTEM_ALERTS_RETENTION_MS]
    );
}

async function reclaimSpace() {
    await pool.query('VACUUM (ANALYZE) interface_metrics');
    await pool.query('VACUUM (ANALYZE) system_metrics');
    await pool.query('VACUUM (ANALYZE) interface_metrics_hourly');
    await pool.query('VACUUM (ANALYZE) olt_onu_metrics');
    await pool.query('VACUUM (ANALYZE) olt_onu_metrics_hourly');
    await pool.query('VACUUM (ANALYZE) activity_log');
    await pool.query('VACUUM (ANALYZE) system_alerts');
}

async function runDataRetention() {
    try {
        await rollupInterfaceMetrics();
        await rollupOnuMetrics();
        await purgeOldRows();
        await reclaimSpace();
        logger.info('DB', 'Data retention run completed.');
    } catch (err) {
        logger.error('DB', 'Data retention run failed:', err.message);
    }
}

setTimeout(runDataRetention, 15000).unref();
setInterval(runDataRetention, DATA_RETENTION_INTERVAL_MS).unref();

module.exports = { runDataRetention };
