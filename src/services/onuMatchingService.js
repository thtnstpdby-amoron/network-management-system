const logger = require('../utils/logger.js');
const { pool } = require('../db/pool.js');

const MATCH_INTERVAL_MS = 120000;
const FRESHNESS_WINDOW = '1 day';

function normalizeMac(mac) {
    if (!mac) return null;
    const clean = String(mac).replace(/[^0-9A-Fa-f]/g, '').toUpperCase();
    return clean.length === 12 ? clean : null;
}

function prefix5(mac) {
    return mac.slice(0, 10);
}

function lastByte(mac) {
    return mac.slice(10, 12);
}

function tier2Diff(a, b) {
    return a[0] !== b[0] && a[1] !== b[1];
}

function tier3Diff(a, b) {
    return a[0] === b[0] && a[1] !== b[1];
}

function keyOf(a, b) {
    return `${a}|${b}`;
}

async function fetchOnuCandidates() {
    const hsgqRows = await pool.query(`
        SELECT DISTINCT ON (olt_id, onu_index) olt_id, onu_index, mac
        FROM olt_onu_metrics
        WHERE mac IS NOT NULL AND recorded_at > now() - interval '${FRESHNESS_WINDOW}'
        ORDER BY olt_id, onu_index, recorded_at DESC
    `);

    const cdataRows = await pool.query(`
        SELECT DISTINCT olt_id, onu_index, mac
        FROM olt_onu_macs
        WHERE recorded_at > now() - interval '${FRESHNESS_WINDOW}'
    `);

    const candidates = [];

    for (const row of hsgqRows.rows) {
        const mac = normalizeMac(row.mac);
        if (!mac) continue;
        candidates.push({
            oltId: row.olt_id,
            onuIndex: row.onu_index,
            mac,
            origin: 'hsgq'
        });
    }

    for (const row of cdataRows.rows) {
        const mac = normalizeMac(row.mac);
        if (!mac) continue;
        candidates.push({
            oltId: row.olt_id,
            onuIndex: row.onu_index,
            mac,
            origin: 'cdata'
        });
    }

    return candidates;
}

async function fetchSessionCandidates() {
    const result = await pool.query(`
        SELECT DISTINCT ON (router_id, username) router_id, username, mac
        FROM pppoe_sessions
        WHERE mac IS NOT NULL AND recorded_at > now() - interval '${FRESHNESS_WINDOW}'
        ORDER BY router_id, username, recorded_at DESC
    `);

    const sessions = [];

    for (const row of result.rows) {
        const mac = normalizeMac(row.mac);
        if (!mac) continue;
        sessions.push({
            routerId: row.router_id,
            username: row.username,
            mac
        });
    }

    return sessions;
}

function runExactPass(onuPool, sessionPool) {
    const onuByMac = new Map();
    const sessionByMac = new Map();

    for (const onu of onuPool) {
        if (!onuByMac.has(onu.mac)) onuByMac.set(onu.mac, new Set());
        onuByMac.get(onu.mac).add(keyOf(onu.oltId, onu.onuIndex));
    }

    for (const session of sessionPool) {
        if (!sessionByMac.has(session.mac)) sessionByMac.set(session.mac, new Set());
        sessionByMac.get(session.mac).add(keyOf(session.routerId, session.username));
    }

    const matches = [];
    const matchedOnuKeys = new Set();
    const matchedSessionKeys = new Set();

    for (const [mac, onuKeys] of onuByMac.entries()) {
        const sessionKeys = sessionByMac.get(mac);
        if (!sessionKeys) continue;

        if (onuKeys.size === 1 && sessionKeys.size === 1) {
            const [onuKey] = onuKeys;
            const [sessionKey] = sessionKeys;
            const onu = onuPool.find(o => keyOf(o.oltId, o.onuIndex) === onuKey);

            matches.push({
                oltId: onu.oltId,
                onuIndex: onu.onuIndex,
                routerId: sessionPool.find(s => keyOf(s.routerId, s.username) === sessionKey).routerId,
                username: sessionPool.find(s => keyOf(s.routerId, s.username) === sessionKey).username,
                macSource: onu.origin === 'cdata' ? 'cdata_mac_table' : 'hsgq_exact',
                macConfidence: 'exact'
            });

            matchedOnuKeys.add(onuKey);
            matchedSessionKeys.add(sessionKey);
        }
    }

    const remainingOnus = onuPool.filter(o => !matchedOnuKeys.has(keyOf(o.oltId, o.onuIndex)));
    const remainingSessions = sessionPool.filter(s => !matchedSessionKeys.has(keyOf(s.routerId, s.username)));

    return { matches, remainingOnus, remainingSessions };
}

function runHsgqFuzzyTier(onuPool, sessionPool, tierFn, macSource) {
    const candidates = [];

    for (const onu of onuPool) {
        if (onu.origin !== 'hsgq') continue;

        for (const session of sessionPool) {
            if (prefix5(onu.mac) !== prefix5(session.mac)) continue;
            if (!tierFn(lastByte(onu.mac), lastByte(session.mac))) continue;

            candidates.push({ onu, session });
        }
    }

    const onuCounts = new Map();
    const sessionCounts = new Map();

    for (const { onu, session } of candidates) {
        const onuKey = keyOf(onu.oltId, onu.onuIndex);
        const sessionKey = keyOf(session.routerId, session.username);

        onuCounts.set(onuKey, (onuCounts.get(onuKey) || 0) + 1);
        sessionCounts.set(sessionKey, (sessionCounts.get(sessionKey) || 0) + 1);
    }

    const matches = [];
    const matchedOnuKeys = new Set();
    const matchedSessionKeys = new Set();

    for (const { onu, session } of candidates) {
        const onuKey = keyOf(onu.oltId, onu.onuIndex);
        const sessionKey = keyOf(session.routerId, session.username);

        if (onuCounts.get(onuKey) === 1 && sessionCounts.get(sessionKey) === 1) {
            matches.push({
                oltId: onu.oltId,
                onuIndex: onu.onuIndex,
                routerId: session.routerId,
                username: session.username,
                macSource,
                macConfidence: 'inferred'
            });

            matchedOnuKeys.add(onuKey);
            matchedSessionKeys.add(sessionKey);
        }
    }

    const remainingOnus = onuPool.filter(o => !matchedOnuKeys.has(keyOf(o.oltId, o.onuIndex)));
    const remainingSessions = sessionPool.filter(s => !matchedSessionKeys.has(keyOf(s.routerId, s.username)));

    return { matches, remainingOnus, remainingSessions };
}

async function applyMatches(matches) {
    let applied = 0;
    let skipped = 0;

    for (const m of matches) {
        try {
            const result = await pool.query(`
                INSERT INTO onus (olt_id, onu_index, pppoe_router_id, pppoe_username, mac_source, mac_confidence, mac_updated_at)
                VALUES ($1, $2, $3, $4, $5, $6, now())
                ON CONFLICT (olt_id, onu_index) DO UPDATE SET
                    pppoe_router_id = EXCLUDED.pppoe_router_id,
                    pppoe_username = EXCLUDED.pppoe_username,
                    mac_source = EXCLUDED.mac_source,
                    mac_confidence = EXCLUDED.mac_confidence,
                    mac_updated_at = EXCLUDED.mac_updated_at,
                    updated_at = now()
                WHERE onus.mac_source IS DISTINCT FROM 'manual'
            `, [m.oltId, m.onuIndex, m.routerId, m.username, m.macSource, m.macConfidence]);

            if (result.rowCount > 0) {
                applied++;
            } else {
                skipped++;
            }
        } catch (err) {
            logger.error('ONU-MATCH', `Failed to apply match (olt_id=${m.oltId}, onu_index=${m.onuIndex}): ${err.message}`);
        }
    }

    return { applied, skipped };
}

async function runMatching() {
    const onuCandidates = await fetchOnuCandidates();
    const sessionCandidates = await fetchSessionCandidates();

    const exactPass = runExactPass(onuCandidates, sessionCandidates);

    const tier2Pass = runHsgqFuzzyTier(
        exactPass.remainingOnus,
        exactPass.remainingSessions,
        tier2Diff,
        'hsgq_last_byte_diff2'
    );

    const tier3Pass = runHsgqFuzzyTier(
        tier2Pass.remainingOnus,
        tier2Pass.remainingSessions,
        tier3Diff,
        'hsgq_last_char_diff1'
    );

    const allMatches = [
        ...exactPass.matches,
        ...tier2Pass.matches,
        ...tier3Pass.matches
    ];

    if (allMatches.length === 0) {
        return;
    }

    const { applied, skipped } = await applyMatches(allMatches);

    logger.info('ONU-MATCH', `Matching run complete: ${applied} applied, ${skipped} skipped (manual override present).`);
}

async function safeRunMatching() {
    try {
        await runMatching();
    } catch (err) {
        logger.error('ONU-MATCH', `Matching run failed: ${err.message}`);
    }
}

setInterval(safeRunMatching, MATCH_INTERVAL_MS).unref();

module.exports = { runMatching: safeRunMatching };
