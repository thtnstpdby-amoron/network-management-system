import { formatBytes } from '../utils/formatters.js';

export const activeCharts = {
    liveBandwidth: {},
    livePercent: {},
    timeSeries: {}
};

const MAX_LIVE_POINTS = 20;
const RX_COLOR = '#FF7C7C';
const TX_COLOR = '#66BB6A';

const baseChartOptions = {
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    spanGaps: true,
    plugins: { legend: { display: false }, tooltip: { enabled: false } },
    scales: {
        x: {
            display: true,
            grid: { color: 'rgba(128,128,128,0.15)' },
            ticks: { font: { size: 11 }, maxRotation: 0, maxTicksLimit: 6, autoSkip: true }
        },
        y: {
            display: true,
            beginAtZero: true,
            grid: { color: 'rgba(128,128,128,0.15)' },
            ticks: { font: { size: 10 }, maxTicksLimit: 5 }
        }
    },

    elements: { point: { radius: 0 }, line: { borderWidth: 1.5, tension: 0 } }
};

function mountLineChart(canvasId, { labels, pointCount, yAxis = {} }) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return null;

    const ctx = canvas.getContext('2d');
    return new Chart(ctx, {
        type: 'line',
        data: {
            labels: labels ?? Array(pointCount).fill(''),
            datasets: [
                { data: Array(pointCount).fill(0), borderColor: RX_COLOR, spanGaps: true },
                { data: Array(pointCount).fill(0), borderColor: TX_COLOR, spanGaps: true }
            ]
        },
        options: {
            ...baseChartOptions,
            scales: {
                x: { ...baseChartOptions.scales.x },
                y: { ...baseChartOptions.scales.y, ...yAxis, ticks: { ...baseChartOptions.scales.y.ticks, ...(yAxis.ticks || {}) } }
            }
        }
    });
}

function shiftPush(chart, rx, tx, label) {
    if (!chart) return;
    if (label !== undefined) {
        chart.data.labels.shift();
        chart.data.labels.push(label);
    }
    chart.data.datasets[0].data.shift();
    chart.data.datasets[0].data.push(rx);
    chart.data.datasets[1].data.shift();
    chart.data.datasets[1].data.push(tx);

    chart.update('none');
}

export function renderLiveBandwidthHtml(id) {
    return `<div class="graph-wrapper"><canvas id="chart-bw-${id}"></canvas></div>`;
}
export function mountLiveBandwidthChart(id) {
    activeCharts.liveBandwidth[id] = mountLineChart(`chart-bw-${id}`, {
        labels: Array.from({ length: MAX_LIVE_POINTS }, (_, i) => (i + 1).toString()),
        pointCount: MAX_LIVE_POINTS,
        yAxis: { ticks: { callback: (value) => formatBytes(value) } }
    });
}
export function updateLiveBandwidthChart(id, rx, tx) {
    shiftPush(activeCharts.liveBandwidth[id], rx, tx);
}

export function renderLivePercentHtml(id) {
    return `<div class="graph-wrapper"><canvas id="chart-percent-${id}"></canvas></div>`;
}
export function mountLivePercentChart(id) {
    activeCharts.livePercent[id] = mountLineChart(`chart-percent-${id}`, {
        labels: Array.from({ length: MAX_LIVE_POINTS }, (_, i) => (i + 1).toString()),
        pointCount: MAX_LIVE_POINTS,
        yAxis: { min: 0, max: 100, ticks: { callback: (value) => `${value}%` } }
    });
}
export function updateLivePercentChart(id, cpu, mem) {
    shiftPush(activeCharts.livePercent[id], cpu, mem);
}

export function renderTimeSeriesHtml(id) {
    return `<div class="graph-wrapper"><canvas id="chart-ts-${id}"></canvas></div>`;
}
export function mountTimeSeriesChart(id) {
    activeCharts.timeSeries[id] = mountLineChart(`chart-ts-${id}`, {
        pointCount: MAX_LIVE_POINTS,
        yAxis: { ticks: { callback: (value) => formatBytes(value) } }
    });
}
export function tickLiveTimeSeriesChart(id, rx, tx) {
    const chart = activeCharts.timeSeries[id];
    if (!chart) return;
    const now = new Date();
    const hh = now.getHours().toString().padStart(2, '0');
    const mm = now.getMinutes().toString().padStart(2, '0');
    const ss = now.getSeconds().toString().padStart(2, '0');
    shiftPush(chart, rx, tx, `${hh}:${mm}:${ss}`);
}
export function resetTimeSeriesChart(id) {
    const chart = activeCharts.timeSeries[id];
    if (!chart) return;
    chart.data.labels = Array(MAX_LIVE_POINTS).fill('');
    chart.data.datasets[0].data = Array(MAX_LIVE_POINTS).fill(0);
    chart.data.datasets[1].data = Array(MAX_LIVE_POINTS).fill(0);
    chart.update('none');
}
export function updateTimeSeriesChart(id, historyArray) {
    const chart = activeCharts.timeSeries[id];
    if (!chart) return;

    if (!historyArray || historyArray.length === 0) {
        chart._lastDataSignature = null;
        chart.data.labels = [];
        chart.data.datasets[0].data = [];
        chart.data.datasets[1].data = [];
        chart.update('none');
        return;
    }

    const latestT = historyArray[historyArray.length - 1].t;
    const signature = `${historyArray.length}-${latestT}`;
    if (chart._lastDataSignature === signature) return;
    chart._lastDataSignature = signature;

    let filtered = historyArray;
    if (filtered.length === 1) filtered = [filtered[0], filtered[0]];

    const tStart = filtered[0].t;
    const tEnd = filtered[filtered.length - 1].t;
    const spanHours = (tEnd - tStart) / 3600000;

    chart.data.labels = filtered.map(d => {
        const dt = new Date(d.t);
        const hh = dt.getHours().toString().padStart(2, '0');
        const mm = dt.getMinutes().toString().padStart(2, '0');

        if (spanHours > 48) {
            const mo = (dt.getMonth() + 1).toString().padStart(2, '0');
            const dd = dt.getDate().toString().padStart(2, '0');
            return `${mo}/${dd} ${hh}:${mm}`;
        }

        return `${hh}:${mm}`;
    });

    chart.data.datasets[0].data = filtered.map(d => d.rx);
    chart.data.datasets[1].data = filtered.map(d => d.tx);

    chart.update('none');
}

export function toggleDataset(type, id, datasetIndex) {
    const chart = activeCharts[type][id];
    if (!chart) return true;
    const isVisible = chart.isDatasetVisible(datasetIndex);
    chart.setDatasetVisibility(datasetIndex, !isVisible);
    chart.update('none');
    return !isVisible;
}

export function destroyChart(type, id) {
    if (activeCharts[type] && activeCharts[type][id]) {
        activeCharts[type][id].destroy();
        delete activeCharts[type][id];
    }
}