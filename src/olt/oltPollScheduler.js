const logger = require('../utils/logger.js');

const {
    walkTable,
    getOids
} = require('./oltSnmpClient.js');

const {
    groupByRow,
    buildIdentity,
    buildStatus,
    buildOptical,
    scaled
} = require('./oltStatsProcessor.js');

const {
    OLT_FAST_POLL_INTERVAL_MS,
    OLT_SLOW_POLL_TICK_MS,
    OLT_SLOW_POLL_BATCH_SIZE,
    OLT_FAST_POLL_OPTICAL_FIELDS,
    OLT_MAC_POLL_INTERVAL_MS
} = require('./oltConstants.js');

function oidsForIndex(table, index) {

    return Object.values(table.COLUMNS).map(
        (col) => `${table.BASE}.${col}.${index}${table.INDEX_SUFFIX || ''}`
    );
}

function createPoller(session, profile, scope = 'OLT-POLLER') {

    const rows = new Map();
    const macs = new Map();
    let cursor = 0;

    let fastTimer = null;
    let slowTimer = null;
    let macTimer = null;
    let fastRunning = false;
    let slowRunning = false;
    let macRunning = false;

    const supportsMacTable = Boolean(
        profile.ONU.MAC_TABLE &&
        profile.ONU.MAC_TABLE.BASE &&
        typeof profile.decodeMacBinding === 'function'
    );

    let consecutiveFastFailures = 0;
    let lastFastSuccess = null;

    async function refreshRows(indices) {

        if (!indices || indices.length === 0) {
            return;
        }

        const identityOids = [];
        const statusOids = [];
        const opticalOids = [];

        for (const index of indices) {
            identityOids.push(...oidsForIndex(profile.ONU.IDENTITY, index));
            statusOids.push(...oidsForIndex(profile.ONU.STATUS, index));
            opticalOids.push(...oidsForIndex(profile.ONU.OPTICAL, index));
        }

        const [identityVb, statusVb, opticalVb] = await Promise.all([
            getOids(session, identityOids),
            getOids(session, statusOids),
            getOids(session, opticalOids)
        ]);

        const identity = buildIdentity(
            groupByRow(identityVb, profile.ONU.IDENTITY.BASE, profile),
            profile
        );

        const status = buildStatus(
            groupByRow(statusVb, profile.ONU.STATUS.BASE, profile),
            profile
        );

        const optical = buildOptical(
            groupByRow(opticalVb, profile.ONU.OPTICAL.BASE, profile),
            profile
        );

        for (const index of indices) {

            const prior = rows.get(index) || {};

            rows.set(index, {
                ...prior,
                ponId: profile.getPonId(index),
                onuId: profile.getOnuId ? profile.getOnuId(index) : null,
                index,
                ...(identity[index] || {}),
                ...(status[index] || {}),
                ...(optical[index] || {})
            });
        }
    }

    async function fastTick() {

        const statusTable = profile.ONU.STATUS;
        const statusCol = statusTable.COLUMNS.ONLINE_STATUS;
        const statusColumnBase = `${statusTable.BASE}.${statusCol}`;

        const opticalTable = profile.ONU.OPTICAL;

        const fastOpticalFieldNames = OLT_FAST_POLL_OPTICAL_FIELDS.filter(
            (name) => opticalTable.COLUMNS[name]
        );

        const fastOpticalColumnBases = fastOpticalFieldNames.map(
            (name) => `${opticalTable.BASE}.${opticalTable.COLUMNS[name]}`
        );

        const [statusVarbinds, ...opticalColumnResults] = await Promise.all([
            walkTable(session, statusColumnBase),
            ...fastOpticalColumnBases.map((base) => walkTable(session, base))
        ]);

        const opticalVarbinds = opticalColumnResults.flat();

        const seen = new Set();
        const newIndices = [];

        for (const vb of statusVarbinds) {

            if (
                typeof vb.oid !== 'string' ||
                !vb.oid.startsWith(statusColumnBase + '.')
            ) {
                continue;
            }

            const index = vb.oid.substring(statusColumnBase.length + 1);
            seen.add(index);

            const code = Number(vb.value);
            const status = profile.ONU_STATUS[code] ?? 'unknown';

            const existing = rows.get(index);

            if (!existing) {

                newIndices.push(index);

                rows.set(index, {
                    ponId: profile.getPonId(index),
                    onuId: profile.getOnuId ? profile.getOnuId(index) : null,
                    index,
                    statusCode: code,
                    status,
                    rxPowerDbm: null,
                    txPowerDbm: null,
                    biasCurrentmA: null,
                    voltageV: null,
                    temperatureC: null
                });
            } else {

                existing.statusCode = code;
                existing.status = status;
            }
        }

        for (const index of [...rows.keys()]) {
            if (!seen.has(index)) {
                rows.delete(index);
            }
        }

        if (opticalVarbinds.length > 0) {

            const opticalRaw = groupByRow(
                opticalVarbinds,
                opticalTable.BASE,
                profile
            );

            for (const [index, cols] of Object.entries(opticalRaw)) {

                const row = rows.get(index);

                if (!row) {
                    continue;
                }

                if (opticalTable.COLUMNS.RX_POWER in cols) {
                    row.rxPowerDbm = scaled(cols[opticalTable.COLUMNS.RX_POWER], 100);
                }

                if (opticalTable.COLUMNS.TX_POWER in cols) {
                    row.txPowerDbm = scaled(cols[opticalTable.COLUMNS.TX_POWER], 100);
                }
            }
        }

        if (newIndices.length > 0) {

            logger.debug?.(
                scope,
                `Fast tick found ${newIndices.length} new ONU(s), fetching identity/optical immediately.`
            );

            await refreshRows(newIndices);
        }
    }

    async function slowTick() {

        const indices = [...rows.keys()];

        if (indices.length === 0) {
            return;
        }

        const batch = [];

        for (let i = 0; i < OLT_SLOW_POLL_BATCH_SIZE && i < indices.length; i++) {

            if (cursor >= indices.length) {
                cursor = 0;
            }

            batch.push(indices[cursor]);
            cursor++;
        }

        await refreshRows(batch);
    }

    async function safeFastTick() {

        if (fastRunning) {
            return;
        }

        fastRunning = true;

        try {
            await fastTick();
            consecutiveFastFailures = 0;
            lastFastSuccess = Date.now();
        } catch (err) {
            consecutiveFastFailures++;
            logger.warn(scope, `Fast poll tick failed (${consecutiveFastFailures}): ${err.message}`);
        } finally {
            fastRunning = false;
        }
    }

    async function safeSlowTick() {

        if (slowRunning) {
            return;
        }

        slowRunning = true;

        try {
            await slowTick();
        } catch (err) {
            logger.warn(scope, `Slow poll tick failed: ${err.message}`);
        } finally {
            slowRunning = false;
        }
    }

    async function macTick() {

        if (!supportsMacTable) {
            return;
        }

        const varbinds = await walkTable(session, profile.ONU.MAC_TABLE.BASE);

        const fresh = new Map();

        for (const vb of varbinds) {

            const decoded = profile.decodeMacBinding(vb);

            if (!decoded) {
                continue;
            }

            const { onuIndex, mac, vlan } = decoded;

            if (!fresh.has(onuIndex)) {
                fresh.set(onuIndex, []);
            }

            fresh.get(onuIndex).push({ mac, vlan });
        }

        macs.clear();

        for (const [onuIndex, entries] of fresh.entries()) {
            macs.set(onuIndex, entries);
        }
    }

    async function safeMacTick() {

        if (macRunning || !supportsMacTable) {
            return;
        }

        macRunning = true;

        try {
            await macTick();
        } catch (err) {
            logger.warn(scope, `MAC table poll failed: ${err.message}`);
        } finally {
            macRunning = false;
        }
    }

    function start() {

        fastTimer = setInterval(safeFastTick, OLT_FAST_POLL_INTERVAL_MS);
        slowTimer = setInterval(safeSlowTick, OLT_SLOW_POLL_TICK_MS);

        if (supportsMacTable) {
            macTimer = setInterval(safeMacTick, OLT_MAC_POLL_INTERVAL_MS);
            safeMacTick();
        }

        return safeFastTick();
    }

    function stop() {

        clearInterval(fastTimer);
        clearInterval(slowTimer);
        clearInterval(macTimer);

        fastTimer = null;
        slowTimer = null;
        macTimer = null;
    }

    function getOnus() {
        return [...rows.values()].map(onu => {
            const entries = macs.get(onu.index) || [];
            // C-Data exposes learned MAC bindings in a separate table. Keep
            // the first deterministic binding in the same `mac` field used
            // by HSGQ, while all bindings remain available to the DB writer.
            const primary = [...entries].sort((a, b) => a.mac.localeCompare(b.mac) || a.vlan - b.vlan)[0];
            return primary ? { ...onu, mac: primary.mac } : onu;
        }).sort((a, b) =>
            a.index.localeCompare(b.index, undefined, { numeric: true })
        );
    }

    function getMacs() {

        const flat = [];

        for (const [onuIndex, entries] of macs.entries()) {
            for (const entry of entries) {
                flat.push({
                    onuIndex,
                    mac: entry.mac,
                    vlan: entry.vlan
                });
            }
        }

        return flat;
    }

    function getHealth() {

        return {
            consecutiveFastFailures,
            lastFastSuccess
        };
    }

    return {
        start,
        stop,
        getOnus,
        getMacs,
        getHealth,

        forceFastTick: safeFastTick,
        forceSlowTick: safeSlowTick,
        forceMacTick: safeMacTick
    };
}

module.exports = { createPoller };
