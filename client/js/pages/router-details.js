import { store } from '../core/store.js';
import { formatBytes, getStatusColor } from '../utils/formatters.js';
import { mountTimeSeriesChart, updateTimeSeriesChart } from '../components/charts.js';
import { renderInterfaceCards } from '../components/cards.js';
import { openPingWindow } from '../components/pingTool.js';
import { createWindow } from '../components/windows.js';

export function renderRouterDetailsPage({ appView, routerId }) {
    if (!routerId) {
        appView.innerHTML = `<h3>Error: No Router ID provided.</h3>`;
        return;
    }

    appView.innerHTML = `
        <div class="container flex-col">
            <button id="btn-back" class="btn btn-muted w-hug">< Back to Dashboard</button>

            <div class="card-box flex-row">
                <div class="wrapper identity-wrapper w-hug flex-row">
                    <div id="detail-status" class="status-pill h-fill"></div>
                    <div class="flex-col">
                        <span id="detail-name" class="text-base text-mono text-truncate">Loading...</span>
                        <span id="detail-ip" class="text-muted text-small"></span>
                    </div>
                </div>

                <div class="metrics-container flex-col">
                    <span id="detail-rx" class="text-muted text-small">RX: 0 b/s</span>
                    <span id="detail-tx" class="text-muted text-small">TX: 0 b/s</span>
                </div>
            </div>

            <div class="desktop-graph w-fill">
                <div class="graph-wrapper"><canvas id="chart-ts-${routerId}"></canvas></div>
            </div>

            <div class="wrapper flex-col w-fill">
                <div class="head-container flex-row justify-content w-fill mb-sm" style="align-items: center;">
                    <h4 class="text-base text-mono text-shadow">Interfaces</h4>
                    <div class="flex-row" style="gap: 8px;">
                        <button id="btn-nav-ping" class="btn btn-muted text-small">Ping Tool</button>
                        <button id="btn-nav-ip" class="btn btn-muted text-small">Manage IPs</button>
                        <button id="btn-nav-pppoe" class="btn btn-primary text-small">Manage PPPoE</button>
                        <button id="btn-nav-arp" class="btn btn-muted text-small">ARP Table</button>
                    </div>
                </div>

                <div id="interface-root" class="flex-resp w-fill" style="gap: var(--space-md);"></div>
            </div>
        </div>
    `;

    document.getElementById('btn-back').addEventListener('click', () => {
        window.location.hash = '#/';
    });

    document.getElementById('btn-nav-pppoe').addEventListener('click', () => {
        window.location.hash = `#/pppoe?id=${routerId}`;
    });

    document.getElementById('btn-nav-ip').addEventListener('click', () => {
        window.location.hash = `#/ip-addresses?id=${routerId}`;
    });

    document.getElementById('btn-nav-ping').addEventListener('click', () => {
        openPingWindow({ mode: 'router', routerId });
    });

    document.getElementById('btn-nav-arp').addEventListener('click', () => {
        let render;
        const win = createWindow({
            title: 'ARP Table', width: 760, height: 520, resizable: true,
            onClose: () => store.unsubscribe(render),
        });
        win.body.innerHTML = `<div class="table-container w-fill"><table class="data-table"><thead><tr><th>IP Address</th><th>MAC Address</th><th>Interface</th><th>Type</th><th>Complete</th></tr></thead><tbody></tbody></table></div>`;
        const body = win.body.querySelector('tbody');
        render = () => renderArp(store.arpList[routerId] || [], body);
        store.subscribe(render);
        render();
    });

    store.init();
    mountTimeSeriesChart(routerId);
    store.getRouterDetail(routerId);

    let requestedHistory = false;

    function renderArp(entries = [], body) {
        if (!body) return;
        body.replaceChildren();
        if (entries.length === 0) {
            const row = document.createElement('tr');
            row.innerHTML = '<td colspan="5" class="text-muted">No ARP entries reported yet.</td>';
            body.appendChild(row);
            return;
        }
        [...entries]
            .sort((a, b) => String(a.address || '').localeCompare(String(b.address || ''), undefined, { numeric: true }))
            .forEach(entry => {
                const row = document.createElement('tr');
                [entry.address, entry['mac-address'], entry.interface, entry.dynamic === 'true' || entry.dynamic === true ? 'Dynamic' : 'Static', entry.complete === 'true' || entry.complete === true ? 'Yes' : 'No']
                    .forEach(value => {
                        const cell = document.createElement('td');
                        cell.textContent = value ?? '-';
                        row.appendChild(cell);
                    });
                body.appendChild(row);
            });
    }

    const handleStoreUpdate = () => {
        const router = store.routers.find(r => r.id === routerId);
        if (!router) return;

        const isConnected = router.status === 'connected';

        document.getElementById('detail-name').textContent = router.name;
        document.getElementById('detail-ip').textContent = router.ip;
        document.getElementById('detail-status').style.backgroundColor = getStatusColor(router.status);

        if (isConnected && router.stats) {
            document.getElementById('detail-rx').textContent = `RX: ${formatBytes(router.stats.rx)}`;
            document.getElementById('detail-tx').textContent = `TX: ${formatBytes(router.stats.tx)}`;
        } else {
            document.getElementById('detail-rx').textContent = 'RX: 0 b/s';
            document.getElementById('detail-tx').textContent = 'TX: 0 b/s';
        }

        const interfaces = store.routerDetails[routerId]?.interfaces;
        if (interfaces) {
            const primaryInterface = interfaces.find(i =>
                !i.name.toLowerCase().includes('pppoe') &&
                !i.type.toLowerCase().includes('pppoe') &&
                !i.name.toLowerCase().includes('sstp') &&
                !i.type.toLowerCase().includes('sstp')
            );

            if (primaryInterface) {
                if (!requestedHistory) {
                    requestedHistory = true;
                    store.requestHistory(routerId, primaryInterface.name, '1 Hour');
                }

                const historyData = store.historyCache[`${routerId}-${primaryInterface.name}`];
                if (historyData) {
                    updateTimeSeriesChart(routerId, historyData);
                }
            }

            const interfaceContainer = document.getElementById('interface-root');
            renderInterfaceCards(interfaceContainer, interfaces, routerId);
        }
    };

    store.subscribe(handleStoreUpdate);
    handleStoreUpdate();

    return () => {
        store.unsubscribe(handleStoreUpdate);
    };
}
