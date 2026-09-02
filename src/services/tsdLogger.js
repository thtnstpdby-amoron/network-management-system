

const logger = require('../utils/logger.js');
const { pool } = require('../db/pool.js');
const { HISTORY_WINDOWS } = require('../config/constants.js');
const { downsampleHistory } = require('../utils/downsampleHistory.js');

const HOURLY_ROLLUP_THRESHOLD_MS = 60 * 60 * 1000;

async function queryHistory(routerId, interfaceName, windowString) {
    const now = Date.now();
    const window = HISTORY_WINDOWS[windowString];
    const cutoffMs = window ? now - window.cutoffMs : now;
    const groupMs = window ? window.groupMs : 1000;
    const useHourlyRollup = groupMs >= HOURLY_ROLLUP_THRESHOLD_MS;

    const query = useHourlyRollup ? `
        SELECT
            ((CAST(EXTRACT(EPOCH FROM bucket_at) * 1000 AS BIGINT) / $1) * $1)::double precision AS t,
            AVG(rx_speed) AS rx,
            AVG(tx_speed) AS tx
        FROM interface_metrics_hourly
        WHERE router_id = $2
          AND interface_name = $3
          AND bucket_at >= to_timestamp($4 / 1000.0)
        GROUP BY t
        ORDER BY t ASC
    ` : `
        SELECT
            ((CAST(EXTRACT(EPOCH FROM recorded_at) * 1000 AS BIGINT) / $1) * $1)::double precision AS t,
            AVG(rx_speed) AS rx,
            AVG(tx_speed) AS tx
        FROM interface_metrics
        WHERE router_id = $2
          AND interface_name = $3
          AND recorded_at >= to_timestamp($4 / 1000.0)
        GROUP BY t
        ORDER BY t ASC
    `;

    try {
        const res = await pool.query(query, [groupMs, routerId, interfaceName, cutoffMs]);
        return downsampleHistory(res.rows);
    } catch (err) {
        logger.error('DB', 'Failed to fetch history:', err.message);
        return [];
    }
}

module.exports = {
    queryHistory,
};
