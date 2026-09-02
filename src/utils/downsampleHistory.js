

const STEP_MS_BY_SPAN = [
    { maxHours: 2, stepMs: 24000 },
    { maxHours: 24, stepMs: 288000 },
    { maxHours: Infinity, stepMs: 8064000 }
];

function downsampleHistory(historyArray) {
    if (!historyArray || historyArray.length <= 1) return historyArray || [];

    const tStart = Number(historyArray[0].t);
    const tEnd = Number(historyArray[historyArray.length - 1].t);
    const spanHours = (tEnd - tStart) / 3600000;

    const match = STEP_MS_BY_SPAN.find(s => spanHours <= s.maxHours) || STEP_MS_BY_SPAN[0];
    const stepMs = match.stepMs;

    const filtered = [];
    let lastGridT = 0;

    for (let i = 0; i < historyArray.length; i++) {
        const point = historyArray[i];
        const t = Number(point.t);
        const gridT = Math.floor(t / stepMs) * stepMs;

        if (gridT > lastGridT || i === historyArray.length - 1) {
            filtered.push({ t, rx: Number(point.rx), tx: Number(point.tx) });
            lastGridT = gridT;
        }
    }
    return filtered;
}

module.exports = { downsampleHistory };
