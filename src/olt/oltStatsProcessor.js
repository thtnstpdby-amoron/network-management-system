const vendors = require('./vendors');

function groupByRow(varbinds, baseOid, profile) {

    const rows = {};

    if (!Array.isArray(varbinds)) {
        return rows;
    }

    for (const vb of varbinds) {

        if (
            !vb ||
            typeof vb !== 'object' ||
            typeof vb.oid !== 'string'
        ) {
            continue;
        }

        if (!vb.oid.startsWith(baseOid + '.')) {
            continue;
        }

        const suffix = vb.oid.substring(baseOid.length + 1);

        const parts = suffix.split('.');

        if (parts.length < 2) {
            continue;
        }

        const column = parts.shift();

        let row = parts.join('.');

        if (
            baseOid === profile.ONU.OPTICAL.BASE &&
            row.endsWith('.0.0')
        ) {
            row = row.slice(0, -4);
        }

        rows[row] ??= {};

        rows[row][column] = vb.value;
    }

    return rows;
}

function asString(value) {

    if (value === undefined || value === null) {
        return null;
    }

    return String(value);
}

function asNumber(value) {

    if (value === undefined || value === null) {
        return null;
    }

    const n = Number(value);

    return Number.isFinite(n)
        ? n
        : null;
}

function hexString(value) {

    if (value === undefined || value === null) {
        return null;
    }

    try {

        if (Buffer.isBuffer(value)) {
            return value
                .toString('hex')
                .toUpperCase();
        }

        if (Array.isArray(value)) {
            return Buffer
                .from(value)
                .toString('hex')
                .toUpperCase();
        }

        if (
            value instanceof Uint8Array
        ) {
            return Buffer
                .from(value)
                .toString('hex')
                .toUpperCase();
        }

        return String(value);
    } catch {

        return String(value);
    }
}

function scaled(value, divisor) {

    const n = asNumber(value);

    if (n === null) {
        return null;
    }

    return n / divisor;
}

function buildIdentity(rows, profile) {

    const C = profile.ONU.IDENTITY.COLUMNS;

    const result = {};

    for (const [index, cols] of Object.entries(rows)) {

        const serial = hexString(cols[C.SERIAL]);
        const vendor = asString(cols[C.VENDOR]);

        result[index] = {

            index,

            name: asString(cols[C.NAME]),

            serial,

            vendor,

            displaySerial: profile.getDisplaySerial(vendor, serial),

            mac: hexString(cols[C.MAC]),

            model: asString(cols[C.MODEL]),

            distanceMeters: asNumber(cols[C.DISTANCE]),

            hardwareVersion: asString(cols[C.HARDWARE_VERSION]),

            lastOnline: asString(cols[C.LAST_ONLINE]),

            lastOfflineReason: asString(
                cols[C.LAST_OFFLINE_REASON]
            )
        };
    }

    return result;
}

function buildStatus(rows, profile) {

    const C = profile.ONU.STATUS.COLUMNS;

    const result = {};

    for (const [index, cols] of Object.entries(rows)) {

        const code = asNumber(
            cols[C.ONLINE_STATUS]
        );

        result[index] = {

            statusCode: code,

            status:
                profile.ONU_STATUS[code] ??
                'unknown',

            softwareVersion: asString(
                cols[C.SOFTWARE_VERSION]
            )
        };
    }

    return result;
}

function buildOptical(rows, profile) {

    const C = profile.ONU.OPTICAL.COLUMNS;

    const result = {};

    for (const [index, cols] of Object.entries(rows)) {

        result[index] = {

            rxPowerDbm:
                scaled(
                    cols[C.RX_POWER],
                    100
                ),

            txPowerDbm:
                scaled(
                    cols[C.TX_POWER],
                    100
                ),

            biasCurrentmA:
                scaled(
                    cols[C.BIAS_CURRENT],
                    100
                ),

            voltageV:
                scaled(
                    cols[C.VOLTAGE],
                    100
                ),

            temperatureC:
                scaled(
                    cols[C.TEMPERATURE],
                    100
                )
        };
    }

    return result;
}

function processOnuTables(
    profile,
    identityVB,
    statusVB,
    opticalVB
) {

    const identity =
        buildIdentity(
            groupByRow(
                identityVB,
                profile.ONU.IDENTITY.BASE,
                profile
            ),
            profile
        );

    const status =
        buildStatus(
            groupByRow(
                statusVB,
                profile.ONU.STATUS.BASE,
                profile
            ),
            profile
        );

    const optical =
        buildOptical(
            groupByRow(
                opticalVB,
                profile.ONU.OPTICAL.BASE,
                profile
            ),
            profile
        );

    const indexes = new Set([

        ...Object.keys(identity),

        ...Object.keys(status),

        ...Object.keys(optical)
    ]);

    const onus = [];

    for (const index of indexes) {

        const onu = {

            ponId: profile.getPonId(index),

            onuId: profile.getOnuId ? profile.getOnuId(index) : null,

            index,

            ...(identity[index] || {}),

            ...(status[index] || {}),

            ...(optical[index] || {})
        };
        onu.status ??= 'unknown';
        onu.rxPowerDbm ??= null;
        onu.txPowerDbm ??= null;
        onu.biasCurrentmA ??= null;
        onu.voltageV ??= null;
        onu.temperatureC ??= null;

        onus.push(onu);
    }

    return onus.sort((a, b) =>
        a.index.localeCompare(
            b.index,
            undefined,
            {
                numeric: true
            }
        )
    );
}

function summarize(onus) {

    const online =
        onus.filter(
            o => o.status === 'online'
        );

    const weak =
        online.filter(
            o =>
                typeof o.rxPowerDbm === 'number' &&
                o.rxPowerDbm < -27
        );

    return {

        totalOnus: onus.length,

        onlineOnus: online.length,

        offlineOnus:
            onus.length - online.length,

        weakSignalOnus:
            weak.length
    };
}

module.exports = {

    processOnuTables,

    summarize,

    groupByRow,

    buildIdentity,

    buildStatus,

    buildOptical,

    scaled
};
