const { pool } = require('../db/pool.js');
const logger = require('../utils/logger.js');

async function listAreas(oltId) {
    const result = await pool.query(
        `SELECT * FROM olt_areas WHERE olt_id = $1 ORDER BY name ASC`,
        [oltId]
    );
    return result.rows;
}

async function listLinkedRouterIds(oltId) {
    const result = await pool.query(
        `SELECT router_id FROM olt_router_links WHERE olt_id = $1 ORDER BY router_id`,
        [oltId]
    );
    return result.rows.map(row => row.router_id);
}

async function setLinkedRouterIds(oltId, routerIds) {
    const uniqueIds = [...new Set((routerIds || []).map(String).filter(Boolean))];
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await client.query(`DELETE FROM olt_router_links WHERE olt_id = $1`, [oltId]);
        if (uniqueIds.length) {
            await client.query(
                `INSERT INTO olt_router_links (olt_id, router_id)
                 SELECT $1, router_id FROM unnest($2::text[]) AS router_id`,
                [oltId, uniqueIds]
            );
        }
        await client.query('COMMIT');
        return uniqueIds;
    } catch (err) {
        await client.query('ROLLBACK');
        throw err;
    } finally {
        client.release();
    }
}

async function deleteRouterLinks({ oltId = null, routerId = null } = {}) {
    if (oltId) await pool.query(`DELETE FROM olt_router_links WHERE olt_id = $1`, [oltId]);
    if (routerId) await pool.query(`DELETE FROM olt_router_links WHERE router_id = $1`, [routerId]);
}

async function getArea(id) {
    const result = await pool.query(
        `SELECT * FROM olt_areas WHERE id = $1`,
        [id]
    );
    return result.rows[0] ?? null;
}

async function createArea({ oltId, name, description = null }) {
    const result = await pool.query(
        `
        INSERT INTO olt_areas (olt_id, name, description)
        VALUES ($1, $2, $3)
        RETURNING *
        `,
        [oltId, name, description]
    );
    return result.rows[0];
}

async function updateArea(id, updates) {
    const existing = await getArea(id);
    if (!existing) return null;

    const name = updates.name !== undefined ? updates.name : existing.name;
    const description = updates.description !== undefined ? updates.description : existing.description;

    const result = await pool.query(
        `
        UPDATE olt_areas
        SET name = $1, description = $2, updated_at = now()
        WHERE id = $3
        RETURNING *
        `,
        [name, description, id]
    );
    return result.rows[0];
}

async function deleteArea(id) {
    await pool.query(`DELETE FROM olt_areas WHERE id = $1`, [id]);
}

async function listOdps(areaId) {
    const result = await pool.query(
        `
        SELECT
            d.*,
            COUNT(o.id)::int AS assigned_count
        FROM odps d
        LEFT JOIN onus o ON o.odp_id = d.id
        WHERE d.area_id = $1
        GROUP BY d.id
        ORDER BY d.name ASC
        `,
        [areaId]
    );
    return result.rows;
}

async function getOdp(id) {
    const result = await pool.query(
        `SELECT * FROM odps WHERE id = $1`,
        [id]
    );
    return result.rows[0] ?? null;
}

async function createOdp({ areaId, name, description = null, latitude = null, longitude = null, splitterPorts = null }) {
    const result = await pool.query(
        `
        INSERT INTO odps (area_id, name, description, latitude, longitude, splitter_ports)
        VALUES ($1, $2, $3, $4, $5, $6)
        RETURNING *
        `,
        [areaId, name, description, latitude, longitude, splitterPorts]
    );
    return result.rows[0];
}

async function updateOdp(id, updates) {
    const existing = await getOdp(id);
    if (!existing) return null;

    const name = updates.name !== undefined ? updates.name : existing.name;
    const description = updates.description !== undefined ? updates.description : existing.description;
    const latitude = updates.latitude !== undefined ? updates.latitude : existing.latitude;
    const longitude = updates.longitude !== undefined ? updates.longitude : existing.longitude;
    const splitterPorts = updates.splitterPorts !== undefined ? updates.splitterPorts : existing.splitter_ports;

    const result = await pool.query(
        `
        UPDATE odps
        SET name = $1, description = $2, latitude = $3, longitude = $4, splitter_ports = $5, updated_at = now()
        WHERE id = $6
        RETURNING *
        `,
        [name, description, latitude, longitude, splitterPorts, id]
    );
    return result.rows[0];
}

async function deleteOdp(id) {
    await pool.query(`DELETE FROM odps WHERE id = $1`, [id]);
}

async function listOnusForOlt(oltId) {
    const result = await pool.query(
        `
        SELECT
            o.id, o.olt_id, o.onu_index, o.odp_id, o.created_at, o.updated_at,
            o.pppoe_router_id, o.pppoe_username,
            o.pppoe_mac_source, o.pppoe_mac_confidence, o.pppoe_mac_updated_at,
            o.arp_router_id, o.arp_ip, o.arp_mac_source, o.arp_mac_confidence, o.arp_updated_at,
            d.name AS odp_name,
            d.splitter_ports AS odp_splitter_ports,
            d.area_id AS area_id,
            a.name AS area_name
        FROM onus o
        LEFT JOIN odps d ON d.id = o.odp_id
        LEFT JOIN olt_areas a ON a.id = d.area_id
        WHERE o.olt_id = $1
        ORDER BY o.onu_index ASC
        `,
        [oltId]
    );
    return result.rows;
}

async function listOnusForOdp(odpId) {
    const result = await pool.query(
        `SELECT * FROM onus WHERE odp_id = $1 ORDER BY onu_index ASC`,
        [odpId]
    );
    return result.rows;
}

async function assignOnuToOdp(oltId, onuIndex, odpId) {
    const result = await pool.query(
        `
        INSERT INTO onus (olt_id, onu_index, odp_id)
        VALUES ($1, $2, $3)
        ON CONFLICT (olt_id, onu_index)
        DO UPDATE SET odp_id = EXCLUDED.odp_id, updated_at = now()
        RETURNING *
        `,
        [oltId, onuIndex, odpId]
    );
    return result.rows[0];
}

async function bulkAssignOnusToOdp(oltId, onuIndexes, odpId) {
    if (!Array.isArray(onuIndexes) || onuIndexes.length === 0) return [];

    const result = await pool.query(
        `
        INSERT INTO onus (olt_id, onu_index, odp_id)
        SELECT $1, idx, $3
        FROM unnest($2::text[]) AS idx
        ON CONFLICT (olt_id, onu_index)
        DO UPDATE SET odp_id = EXCLUDED.odp_id, updated_at = now()
        RETURNING *
        `,
        [oltId, onuIndexes, odpId]
    );
    return result.rows;
}

// Links (or, passing both as null, unlinks) an ONU to a PPPoE secret
// living on a given router. This only records the association -- it
// doesn't touch the router itself (see pppoeCommands.js for that).
async function setOnuPppoeLink(oltId, onuIndex, { routerId = null, username = null } = {}) {
    const result = await pool.query(
        `
        INSERT INTO onus (olt_id, onu_index, pppoe_router_id, pppoe_username, pppoe_mac_source, pppoe_mac_confidence, pppoe_mac_updated_at)
        VALUES ($1, $2, $3, $4, CASE WHEN $3 IS NULL THEN NULL ELSE 'manual' END, CASE WHEN $3 IS NULL THEN NULL ELSE 'manual' END, CASE WHEN $3 IS NULL THEN NULL ELSE now() END)
        ON CONFLICT (olt_id, onu_index)
        DO UPDATE SET pppoe_router_id = EXCLUDED.pppoe_router_id, pppoe_username = EXCLUDED.pppoe_username,
                      pppoe_mac_source = EXCLUDED.pppoe_mac_source, pppoe_mac_confidence = EXCLUDED.pppoe_mac_confidence,
                      pppoe_mac_updated_at = EXCLUDED.pppoe_mac_updated_at, updated_at = now()
        RETURNING *
        `,
        [oltId, onuIndex, routerId, username]
    );
    return result.rows[0];
}

async function setOnuArpLink(oltId, onuIndex, { routerId = null, ip = null } = {}) {
    const result = await pool.query(
        `
        INSERT INTO onus (olt_id, onu_index, arp_router_id, arp_ip, arp_mac_source, arp_mac_confidence, arp_updated_at)
        VALUES ($1, $2, $3, $4, CASE WHEN $3 IS NULL THEN NULL ELSE 'manual' END, CASE WHEN $3 IS NULL THEN NULL ELSE 'manual' END, CASE WHEN $3 IS NULL THEN NULL ELSE now() END)
        ON CONFLICT (olt_id, onu_index)
        DO UPDATE SET arp_router_id = EXCLUDED.arp_router_id, arp_ip = EXCLUDED.arp_ip,
                      arp_mac_source = EXCLUDED.arp_mac_source, arp_mac_confidence = EXCLUDED.arp_mac_confidence,
                      arp_updated_at = EXCLUDED.arp_updated_at, updated_at = now()
        RETURNING *
        `,
        [oltId, onuIndex, routerId, ip]
    );
    return result.rows[0];
}

async function attachTopologyToOnus(oltId, onus) {
    if (!Array.isArray(onus) || onus.length === 0) return onus ?? [];

    try {
        const registryRows = await listOnusForOlt(oltId);
        const byIndex = new Map(registryRows.map(r => [r.onu_index, r]));

        const missing = onus.filter(o => !byIndex.has(o.index));
        if (missing.length > 0) {
            const values = [];
            const placeholders = missing.map((o, i) => {
                values.push(oltId, o.index);
                return `($${i * 2 + 1}, $${i * 2 + 2})`;
            }).join(', ');

            await pool.query(
                `INSERT INTO onus (olt_id, onu_index) VALUES ${placeholders} ON CONFLICT (olt_id, onu_index) DO NOTHING`,
                values
            );
        }

        return onus.map(onu => {
            const row = byIndex.get(onu.index);
            return {
                ...onu,
                odpId: row?.odp_id ?? null,
                odpName: row?.odp_name ?? null,
                odpSplitterPorts: row?.odp_splitter_ports ?? null,
                areaId: row?.area_id ?? null,
                areaName: row?.area_name ?? null,
                pppoeRouterId: row?.pppoe_router_id ?? null,
                pppoeUsername: row?.pppoe_username ?? null,
                pppoeMacSource: row?.pppoe_mac_source ?? null,
                pppoeMacConfidence: row?.pppoe_mac_confidence ?? null,
                pppoeMacUpdatedAt: row?.pppoe_mac_updated_at ?? null,
                arpRouterId: row?.arp_router_id ?? null,
                arpIp: row?.arp_ip ?? null,
                arpMacSource: row?.arp_mac_source ?? null,
                arpMacConfidence: row?.arp_mac_confidence ?? null,
                arpUpdatedAt: row?.arp_updated_at ?? null,
            };
        });
    } catch (err) {
        logger.error('TOPOLOGY', `Failed to attach ODP/area info for OLT ${oltId}: ${err.message}`);
        return onus.map(onu => ({
            ...onu,
            odpId: null,
            odpName: null,
            odpSplitterPorts: null,
            areaId: null,
            areaName: null,
            pppoeRouterId: null,
            pppoeUsername: null,
            pppoeMacSource: null,
            pppoeMacConfidence: null,
            pppoeMacUpdatedAt: null,
            arpRouterId: null,
            arpIp: null,
            arpMacSource: null,
            arpMacConfidence: null,
            arpUpdatedAt: null,
        }));
    }
}

async function deleteTopologyForOlt(oltId) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await client.query(`DELETE FROM onus WHERE olt_id = $1`, [oltId]);
        await client.query(`DELETE FROM olt_areas WHERE olt_id = $1`, [oltId]);
        await client.query(`DELETE FROM olt_router_links WHERE olt_id = $1`, [oltId]);
        await client.query('COMMIT');
    } catch (err) {
        await client.query('ROLLBACK');
        logger.error('TOPOLOGY', `Failed to clean up topology for deleted OLT ${oltId}: ${err.message}`);
    } finally {
        client.release();
    }
}

module.exports = {
    listLinkedRouterIds,
    setLinkedRouterIds,
    deleteRouterLinks,
    listAreas,
    getArea,
    createArea,
    updateArea,
    deleteArea,

    listOdps,
    getOdp,
    createOdp,
    updateOdp,
    deleteOdp,

    listOnusForOlt,
    listOnusForOdp,
    assignOnuToOdp,
    bulkAssignOnusToOdp,
    attachTopologyToOnus,
    setOnuPppoeLink,
    setOnuArpLink,

    deleteTopologyForOlt,
};
