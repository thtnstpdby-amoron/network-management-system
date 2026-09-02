const { EMA_ALPHA, MIN_SAMPLE_INTERVAL_SEC } = require('../config/constants.js');

const EMA_ZERO_THRESHOLD_BPS = 1;

function computeInterfaceSpeed(conn, face, now) {
    const name = face.name;
    let rx = parseInt(face['rx-byte'] || 0);
    let tx = parseInt(face['tx-byte'] || 0);
    let liveRx = 0;
    let liveTx = 0;
    let updateTime = now;

    const prev = conn.prevInterfaces[name];

    if (prev) {
        const timeDiff = (now - prev.time) / 1000;

        if (timeDiff >= MIN_SAMPLE_INTERVAL_SEC) {
            let rawRx = Math.max(0, ((rx - prev.rx) * 8) / timeDiff);
            let rawTx = Math.max(0, ((tx - prev.tx) * 8) / timeDiff);

            if (!isFinite(rawRx) || isNaN(rawRx)) rawRx = 0;
            if (!isFinite(rawTx) || isNaN(rawTx)) rawTx = 0;

            liveRx =
                prev.emaRx !== undefined
                    ? (rawRx * EMA_ALPHA) + (prev.emaRx * (1 - EMA_ALPHA))
                    : rawRx;

            liveTx =
                prev.emaTx !== undefined
                    ? (rawTx * EMA_ALPHA) + (prev.emaTx * (1 - EMA_ALPHA))
                    : rawTx;

            if (liveRx < EMA_ZERO_THRESHOLD_BPS) liveRx = 0;
            if (liveTx < EMA_ZERO_THRESHOLD_BPS) liveTx = 0;
        } else {
            liveRx = prev.emaRx || 0;
            liveTx = prev.emaTx || 0;
            updateTime = prev.time;
            rx = prev.rx;
            tx = prev.tx;
        }
    }

    conn.prevInterfaces[name] = {
        rx,
        tx,
        time: updateTime,
        emaRx: liveRx,
        emaTx: liveTx
    };

    return {
        name,
        type: face.type || 'unknown',
        running: face.running === 'true',
        disabled: face.disabled === 'true',
        rxSpeed: liveRx,
        txSpeed: liveTx
    };
}

function processInterfaces(conn, rawInterfaces, now) {
    const coreInterfaces = rawInterfaces.filter(face => face.type !== 'pppoe-in');

    conn.interfaces = coreInterfaces.map(face => computeInterfaceSpeed(conn, face, now));

    let aggRx = 0;
    let aggTx = 0;

    for (const iface of conn.interfaces) {
        if (iface.type === 'ether') {
            aggRx += iface.rxSpeed;
            aggTx += iface.txSpeed;
        }
    }

    conn.latestStats.rx = aggRx;
    conn.latestStats.tx = aggTx;

    return conn.interfaces;
}

module.exports = { processInterfaces, computeInterfaceSpeed };