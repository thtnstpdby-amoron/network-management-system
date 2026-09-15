const express = require('express');
const pool = require('../config/db');
const { getOltById, getAllOlts } = require('../utils/oltList');

const router = express.Router();

const BASE_QUERY = `
  SELECT DISTINCT ON (m.olt_id, m.onu_index)
    m.olt_id,
    m.onu_index,
    m.serial,
    m.status,
    m.rx_power_dbm,
    m.distance_meters,
    m.pon_id,
    m.onu_number,
    m.name AS onu_name,
    m.vendor,
    m.display_serial,
    m.mac,
    m.model,
    m.hardware_version,
    m.last_online,
    m.last_offline_reason,
    m.status_code,
    m.software_version,
    m.tx_power_dbm,
    m.bias_current_ma,
    m.voltage_v,
    m.temperature_c,
    m.recorded_at AS metrics_recorded_at,
    o.id AS onu_id,
    o.pppoe_router_id,
    o.pppoe_username,
    o.created_at,
    o.updated_at,
    odp.id   AS odp_id,
    odp.name AS odp_name,
    odp.latitude,
    odp.longitude,
    odp.splitter_ports,
    area.id   AS area_id,
    area.name AS area_name
  FROM olt_onu_metrics m
  LEFT JOIN onus o          ON o.olt_id = m.olt_id AND o.onu_index = m.onu_index
  LEFT JOIN odps odp        ON o.odp_id = odp.id
  LEFT JOIN olt_areas area  ON odp.area_id = area.id
`;

function withOltName(row) {
  const olt = getOltById(row.olt_id);
  return {
    ...row,
    olt: olt || { id: row.olt_id, name: null },
  };
}

router.get('/', async (req, res) => {
  try {
    const { olt_id } = req.query;
    let query = BASE_QUERY;
    const params = [];

    if (olt_id) {
      query += ` WHERE m.olt_id = $1`;
      params.push(olt_id);
    }

    query += ` ORDER BY m.olt_id, m.onu_index, m.recorded_at DESC`;

    const { rows } = await pool.query(query, params);
    res.json({ count: rows.length, data: rows.map(withOltName) });
  } catch (err) {
    console.error('[GET /onus]', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.get('/:olt_id/:onu_index', async (req, res) => {
  try {
    const { olt_id, onu_index } = req.params;
    const query = `${BASE_QUERY} WHERE m.olt_id = $1 AND m.onu_index = $2 ORDER BY m.olt_id, m.onu_index, m.recorded_at DESC`;
    const { rows } = await pool.query(query, [olt_id, onu_index]);

    if (rows.length === 0) {
      return res.status(404).json({ error: 'ONU not found' });
    }

    res.json({ data: withOltName(rows[0]) });
  } catch (err) {
    console.error('[GET /onus/:olt_id/:onu_index]', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

module.exports = router;
