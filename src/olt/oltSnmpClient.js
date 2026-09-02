const snmp = require('net-snmp');
const logger = require('../utils/logger.js');
const {
    OID,
    SNMP_TIMEOUT_MS,
    SNMP_RETRIES,
    OLT_MAX_OIDS_PER_GET
} = require('./oltConstants.js');

function openSession(olt) {

    const version =
        olt.snmpVersion === '1'
            ? snmp.Version1
            : snmp.Version2c;

    return snmp.createSession(
        olt.ip,
        olt.community,
        {
            port: Number(olt.port),
            version,
            timeout: SNMP_TIMEOUT_MS,
            retries: SNMP_RETRIES
        }
    );
}

function checkAlive(session) {

    return new Promise((resolve, reject) => {

        session.get(
            [OID.SYS_DESCR, OID.SYS_UPTIME],
            (err, varbinds) => {

                if (err) {
                    return reject(err);
                }

                if (!Array.isArray(varbinds) || varbinds.length < 2) {
                    return reject(
                        new Error('Invalid SNMP response.')
                    );
                }

                for (const vb of varbinds) {

                    if (!vb) {
                        return reject(
                            new Error('Undefined varbind received.')
                        );
                    }

                    if (snmp.isVarbindError(vb)) {
                        return reject(
                            new Error(snmp.varbindError(vb))
                        );
                    }
                }

                resolve({

                    sysDescr: String(varbinds[0].value),

                    sysUptimeTicks: Number(varbinds[1].value)
                });
            }
        );
    });
}

function walkTable(session, baseOid) {

    return new Promise((resolve, reject) => {

        const results = [];

        session.subtree(

            baseOid,

            20,

            function feedCb(varbinds) {

                for (const vb of varbinds) {

                    if (!vb) {
                        continue;
                    }

                    if (snmp.isVarbindError(vb)) {

                        logger.warn(
                            'OLT-SNMP',
                            `Varbind error while walking ${baseOid}: ${snmp.varbindError(vb)}`
                        );

                        continue;
                    }

                    results.push(vb);
                }
            },

            function doneCb(err) {

                if (err) {
                    return reject(err);
                }

                resolve(results);
            }
        );
    });
}

function getOids(session, oids) {

    if (!oids || oids.length === 0) {
        return Promise.resolve([]);
    }

    const chunks = [];

    for (let i = 0; i < oids.length; i += OLT_MAX_OIDS_PER_GET) {
        chunks.push(oids.slice(i, i + OLT_MAX_OIDS_PER_GET));
    }

    return chunks.reduce(

        (chain, chunk) => chain.then(async (acc) => {

            const varbinds = await new Promise((resolve, reject) => {

                session.get(chunk, (err, vbs) => {

                    if (err) {
                        return reject(err);
                    }

                    resolve(vbs || []);
                });
            });

            for (const vb of varbinds) {

                if (!vb) {
                    continue;
                }

                if (snmp.isVarbindError(vb)) {

                    continue;
                }

                acc.push(vb);
            }

            return acc;
        }),

        Promise.resolve([])
    );
}

function closeSession(session) {

    try {

        session.close();
    } catch {
    }
}

module.exports = {

    openSession,

    checkAlive,

    walkTable,

    getOids,

    closeSession
};
