const logger = require('../utils/logger.js');
const oltStore = require('./oltStore.js');
const oltSsh = require('./ssh/oltSshManager.js');
const configStore = require('./oltConfigStore.js');
const cli = require('./ssh/zteCli.js');

// Slowly reads PPPoE usernames from ZTE ONU configs (SSH is slow on this
// firmware, so: a few ONUs per minute, never while the session is in use) and
// caches them in olt_onu_pppoe for the username-based ONU matching.

const CYCLE_MS = 60 * 1000;
const START_DELAY_MS = 90 * 1000;
const BATCH = 5;
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

let running = false;

async function syncOlt(olt, conn) {
    if (oltSsh.isBusy(olt.id)) return;

    const ages = await configStore.listPppoeAges(olt.id);
    const now = Date.now();

    const due = (conn.onus || [])
        .filter(o => o.index && (!ages.has(o.index) || now - ages.get(o.index) > MAX_AGE_MS))
        .sort((a, b) => (ages.get(a.index) ?? 0) - (ages.get(b.index) ?? 0))
        .slice(0, BATCH);

    for (const onu of due) {
        if (oltSsh.isBusy(olt.id) && onu !== due[0]) return;   // an admin started something: back off

        try {
            const { slot, pon, onuId } = cli.parseOnuIndex(onu.index);
            await oltSsh.getOnuPppoe(olt, slot, pon, onuId);
        } catch (err) {
            logger.warn('OLT-PPPOE-SYNC', `${olt.name} ${onu.index}: ${err.message}`);
            if (/connect failed|dropped|closed|timed out/i.test(err.message)) return;   // OLT unreachable: stop this round
        }
    }
}

async function tick(activeOltConnections) {
    if (running) return;
    running = true;

    try {
        for (const olt of oltStore.getOlts()) {
            if (olt.vendorProfile !== 'zte300' || !olt.sshUsername || !olt.sshPassword) continue;

            const conn = activeOltConnections[olt.id];
            if (!conn || !conn.onus?.length) continue;

            await syncOlt(olt, conn);
        }
    } catch (err) {
        logger.error('OLT-PPPOE-SYNC', err.message);
    } finally {
        running = false;
    }
}

function start(activeOltConnections) {
    if (process.env.OLT_PPPOE_SYNC === '0') return;

    setTimeout(() => {
        tick(activeOltConnections);
        setInterval(() => tick(activeOltConnections), CYCLE_MS).unref();
    }, START_DELAY_MS).unref();
}

module.exports = { start };
