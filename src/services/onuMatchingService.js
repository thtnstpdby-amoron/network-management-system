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
        candidates.push({ oltId: row.olt_id, onuIndex: row.onu_index, mac, origin: 'hsgq' });
    }

    for (const row of cdataRows.rows) {
        const mac = normalizeMac(row.mac);
        if (!mac) continue;
        candidates.push({ oltId: row.olt_id, onuIndex: row.onu_index, mac, origin: 'cdata' });
    }

    return candidates;
}

async function fetchPppoeCandidates() {
    const result = await pool.query(`
        SELECT DISTINCT ON (router_id, username) router_id, username, mac
        FROM pppoe_sessions
        WHERE mac IS NOT NULL AND recorded_at > now() - interval '${FRESHNESS_WINDOW}'
        ORDER BY router_id, username, recorded_at DESC
    `);

    return result.rows
        .map(row => ({
            routerId: row.router_id,
            username: row.username,
            mac: normalizeMac(row.mac)
        }))
        .filter(t => t.mac);
}

async function fetchArpCandidates() {
    const result = await pool.query(`
        SELECT DISTINCT ON (router_id, ip_address) router_id, ip_address, mac
        FROM arp_entries
        WHERE mac IS NOT NULL
          AND is_dynamic = FALSE
          AND recorded_at > now() - interval '${FRESHNESS_WINDOW}'
        ORDER BY router_id, ip_address, recorded_at DESC
    `);

    return result.rows
        .map(row => ({
            routerId: row.router_id,
            ip: row.ip_address,
            mac: normalizeMac(row.mac)
        }))
        .filter(t => t.mac);
}

async function fetchAllowedRoutersByOlt() {
    const result = await pool.query(`SELECT olt_id, router_id FROM olt_router_links`);
    const allowed = new Map();

    result.rows.forEach(({ olt_id, router_id }) => {
        if (!allowed.has(olt_id)) {
            allowed.set(olt_id, new Set());
        }

        allowed.get(olt_id).add(router_id);
    });

    return allowed;
}

function runMatchesForLinkedOlts(
    onuCandidates,
    targetCandidates,
    allowedRoutersByOlt,
    targetKeyFn
) {
    const byOlt = new Map();

    onuCandidates.forEach(onu => {
        if (!byOlt.has(onu.oltId)) {
            byOlt.set(onu.oltId, []);
        }

        byOlt.get(onu.oltId).push(onu);
    });

    const matches = [];

    for (const [oltId, onus] of byOlt.entries()) {
        const allowed = allowedRoutersByOlt.get(oltId);

        if (!allowed || allowed.size === 0) {
            continue;
        }

        matches.push(
            ...runAllTiers(
                onus,
                targetCandidates.filter(target => allowed.has(target.routerId)),
                targetKeyFn
            )
        );
    }

    return matches;
}

function runExactPass(onuPool, targetPool, targetKeyFn) {
    const onuByMac = new Map();
    const targetByMac = new Map();

    for (const onu of onuPool) {
        if (!onuByMac.has(onu.mac)) {
            onuByMac.set(onu.mac, new Set());
        }

        onuByMac.get(onu.mac).add(
            keyOf(onu.oltId, onu.onuIndex)
        );
    }

    for (const target of targetPool) {
        if (!targetByMac.has(target.mac)) {
            targetByMac.set(target.mac, new Set());
        }

        targetByMac.get(target.mac).add(
            targetKeyFn(target)
        );
    }

    const matches = [];
    const matchedOnuKeys = new Set();
    const matchedTargetKeys = new Set();

    for (const [mac, onuKeys] of onuByMac.entries()) {
        const targetKeys = targetByMac.get(mac);

        if (!targetKeys) {
            continue;
        }

        if (onuKeys.size === 1 && targetKeys.size === 1) {
            const [onuKey] = onuKeys;
            const [targetKey] = targetKeys;

            const onu = onuPool.find(
                o => keyOf(o.oltId, o.onuIndex) === onuKey
            );

            const target = targetPool.find(
                t => targetKeyFn(t) === targetKey
            );

            matches.push({
                onu,
                target,
                macSource:
                    onu.origin === 'cdata'
                        ? 'cdata_mac_table'
                        : 'hsgq_exact',
                macConfidence: 'exact'
            });

            matchedOnuKeys.add(onuKey);
            matchedTargetKeys.add(targetKey);
        }
    }

    const remainingOnus = onuPool.filter(
        o => !matchedOnuKeys.has(
            keyOf(o.oltId, o.onuIndex)
        )
    );

    const remainingTargets = targetPool.filter(
        t => !matchedTargetKeys.has(
            targetKeyFn(t)
        )
    );

    return {
        matches,
        remainingOnus,
        remainingTargets
    };
}

function runHsgqFuzzyTier(
    onuPool,
    targetPool,
    targetKeyFn,
    tierFn,
    macSource
) {
    const candidates = [];

    for (const onu of onuPool) {
        if (onu.origin !== 'hsgq') {
            continue;
        }

        for (const target of targetPool) {
            if (prefix5(onu.mac) !== prefix5(target.mac)) {
                continue;
            }

            if (!tierFn(lastByte(onu.mac), lastByte(target.mac))) {
                continue;
            }

            candidates.push({ onu, target });
        }
    }

    const onuCounts = new Map();
    const targetCounts = new Map();

    for (const { onu, target } of candidates) {
        const onuKey = keyOf(onu.oltId, onu.onuIndex);
        const targetKey = targetKeyFn(target);

        onuCounts.set(
            onuKey,
            (onuCounts.get(onuKey) || 0) + 1
        );

        targetCounts.set(
            targetKey,
            (targetCounts.get(targetKey) || 0) + 1
        );
    }

    const matches = [];
    const matchedOnuKeys = new Set();
    const matchedTargetKeys = new Set();

    for (const { onu, target } of candidates) {
        const onuKey = keyOf(onu.oltId, onu.onuIndex);
        const targetKey = targetKeyFn(target);

        if (
            onuCounts.get(onuKey) === 1 &&
            targetCounts.get(targetKey) === 1
        ) {
            matches.push({
                onu,
                target,
                macSource,
                macConfidence: 'inferred'
            });

            matchedOnuKeys.add(onuKey);
            matchedTargetKeys.add(targetKey);
        }
    }

    const remainingOnus = onuPool.filter(
        o => !matchedOnuKeys.has(
            keyOf(o.oltId, o.onuIndex)
        )
    );

    const remainingTargets = targetPool.filter(
        t => !matchedTargetKeys.has(
            targetKeyFn(t)
        )
    );

    return {
        matches,
        remainingOnus,
        remainingTargets
    };
}

function runAllTiers(onuPool, targetPool, targetKeyFn) {
    const exactPass = runExactPass(
        onuPool,
        targetPool,
        targetKeyFn
    );

    const tier2Pass = runHsgqFuzzyTier(
        exactPass.remainingOnus,
        exactPass.remainingTargets,
        targetKeyFn,
        tier2Diff,
        'hsgq_last_byte_diff2'
    );

    const tier3Pass = runHsgqFuzzyTier(
        tier2Pass.remainingOnus,
        tier2Pass.remainingTargets,
        targetKeyFn,
        tier3Diff,
        'hsgq_last_char_diff1'
    );

    return [
        ...exactPass.matches,
        ...tier2Pass.matches,
        ...tier3Pass.matches
    ];
}

async function applyPppoeMatches(matches) {
    let applied = 0;
    let skipped = 0;

    for (const m of matches) {
        try {
            const result = await pool.query(`
                INSERT INTO onus (
                    olt_id,
                    onu_index,
                    pppoe_router_id,
                    pppoe_username,
                    pppoe_mac_source,
                    pppoe_mac_confidence,
                    pppoe_mac_updated_at
                )
                VALUES ($1, $2, $3, $4, $5, $6, now())
                ON CONFLICT (olt_id, onu_index) DO UPDATE SET
                    pppoe_router_id = EXCLUDED.pppoe_router_id,
                    pppoe_username = EXCLUDED.pppoe_username,
                    pppoe_mac_source = EXCLUDED.pppoe_mac_source,
                    pppoe_mac_confidence = EXCLUDED.pppoe_mac_confidence,
                    pppoe_mac_updated_at = EXCLUDED.pppoe_mac_updated_at,
                    updated_at = now()
                WHERE onus.pppoe_mac_source IS DISTINCT FROM 'manual'
            `, [
                m.onu.oltId,
                m.onu.onuIndex,
                m.target.routerId,
                m.target.username,
                m.macSource,
                m.macConfidence
            ]);

            result.rowCount > 0 ? applied++ : skipped++;
        } catch (err) {
            logger.error(
                'ONU-MATCH',
                `Failed to apply PPPoE match (olt_id=${m.onu.oltId}, onu_index=${m.onu.onuIndex}): ${err.message}`
            );
        }
    }

    return { applied, skipped };
}

async function applyArpMatches(matches) {
    let applied = 0;
    let skipped = 0;

    for (const m of matches) {
        try {
            const result = await pool.query(`
                INSERT INTO onus (
                    olt_id,
                    onu_index,
                    arp_router_id,
                    arp_ip,
                    arp_mac_source,
                    arp_mac_confidence,
                    arp_updated_at
                )
                VALUES ($1, $2, $3, $4, $5, $6, now())
                ON CONFLICT (olt_id, onu_index) DO UPDATE SET
                    arp_router_id = EXCLUDED.arp_router_id,
                    arp_ip = EXCLUDED.arp_ip,
                    arp_mac_source = EXCLUDED.arp_mac_source,
                    arp_mac_confidence = EXCLUDED.arp_mac_confidence,
                    arp_updated_at = now()
                WHERE onus.arp_mac_source IS DISTINCT FROM 'manual'
            `, [
                m.onu.oltId,
                m.onu.onuIndex,
                m.target.routerId,
                m.target.ip,
                m.macSource,
                m.macConfidence
            ]);

            result.rowCount > 0 ? applied++ : skipped++;
        } catch (err) {
            logger.error(
                'ONU-MATCH',
                `Failed to apply ARP match (olt_id=${m.onu.oltId}, onu_index=${m.onu.onuIndex}): ${err.message}`
            );
        }
    }

    return { applied, skipped };
}

// ONUs whose PPPoE username was read from the OLT's own config (ZTE over SSH).
// A match needs exactly one ONU and exactly one allowed router session with
// that username, otherwise it is skipped as ambiguous.
async function fetchOltConfigUsernames() {
    const result = await pool.query(`
        SELECT olt_id, onu_index, username
        FROM olt_onu_pppoe
        WHERE username IS NOT NULL AND username <> ''
    `);

    return result.rows.map(r => ({ oltId: r.olt_id, onuIndex: r.onu_index, username: r.username }));
}

function runUsernameMatches(onus, pppoeSessions, allowedRoutersByOlt) {
    const sessionsByUser = new Map();
    for (const s of pppoeSessions) {
        if (!s.username) continue;
        if (!sessionsByUser.has(s.username)) sessionsByUser.set(s.username, []);
        sessionsByUser.get(s.username).push(s);
    }

    const onusByUser = new Map();
    for (const o of onus) {
        const k = keyOf(o.oltId, o.username);
        onusByUser.set(k, (onusByUser.get(k) || 0) + 1);
    }

    const matches = [];

    for (const onu of onus) {
        if (onusByUser.get(keyOf(onu.oltId, onu.username)) !== 1) continue;

        const allowed = allowedRoutersByOlt.get(onu.oltId);
        if (!allowed || allowed.size === 0) continue;

        const candidates = (sessionsByUser.get(onu.username) || []).filter(s => allowed.has(s.routerId));
        if (candidates.length !== 1) continue;

        matches.push({
            onu: { oltId: onu.oltId, onuIndex: onu.onuIndex },
            target: { routerId: candidates[0].routerId, username: onu.username },
            macSource: 'olt_config_username',
            macConfidence: 'exact'
        });
    }

    return matches;
}

async function runMatching() {
    const onuCandidates = await fetchOnuCandidates();
    const allowedRoutersByOlt = await fetchAllowedRoutersByOlt();

    const pppoeCandidates = await fetchPppoeCandidates();

    const pppoeMatches = runMatchesForLinkedOlts(
        onuCandidates,
        pppoeCandidates,
        allowedRoutersByOlt,
        t => keyOf(t.routerId, t.username)
    );

    const usernameMatches = runUsernameMatches(
        await fetchOltConfigUsernames(),
        (await pool.query(`
            SELECT DISTINCT ON (router_id, username) router_id, username
            FROM pppoe_sessions
            WHERE username IS NOT NULL AND recorded_at > now() - interval '${FRESHNESS_WINDOW}'
            ORDER BY router_id, username, recorded_at DESC
        `)).rows.map(r => ({ routerId: r.router_id, username: r.username })),
        allowedRoutersByOlt
    );

    const arpCandidates = await fetchArpCandidates();

    const arpMatches = runMatchesForLinkedOlts(
        onuCandidates,
        arpCandidates,
        allowedRoutersByOlt,
        t => keyOf(t.routerId, t.ip)
    );

    // Exact MAC matches (other vendors) keep priority; username matches fill the rest.
    const taken = new Set(pppoeMatches.map(m => keyOf(m.onu.oltId, m.onu.onuIndex)));
    const extra = usernameMatches.filter(m => !taken.has(keyOf(m.onu.oltId, m.onu.onuIndex)));

    if (pppoeMatches.length + extra.length > 0) {
        await applyPppoeMatches([...pppoeMatches, ...extra]);
    }

    if (arpMatches.length > 0) {
        await applyArpMatches(arpMatches);
    }
}

async function safeRunMatching() {
    try {
        await runMatching();
    } catch (err) {
        logger.error(
            'ONU-MATCH',
            `Matching run failed: ${err.message}`
        );
    }
}

setInterval(safeRunMatching, MATCH_INTERVAL_MS).unref();

module.exports = {
    runMatching: safeRunMatching
};