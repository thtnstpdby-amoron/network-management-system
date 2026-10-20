import { store } from '../core/store.js';
import { getStatusColor, formatMac } from '../utils/formatters.js';
import { hasAdminPrivileges } from '../utils/roles.js';
import { mountOnuPppoeSection } from '../components/onuPppoeSection.js';

let marqueeStylesInjected = false;
const MARQUEE_GAP_PX = 48;
const MARQUEE_PX_PER_SECOND = 40;

function ensureMarqueeStyles() {
    if (marqueeStylesInjected) return;
    marqueeStylesInjected = true;
    const style = document.createElement('style');
    style.textContent = `
        .name-marquee {
            overflow: hidden;
            white-space: nowrap;
            min-width: 0;
            max-width: 100%;
        }
        .name-marquee-track {
            display: inline-flex;
            gap: ${MARQUEE_GAP_PX}px;
        }
        .name-marquee-item {
            white-space: nowrap;
        }
        
        .name-marquee:not(.is-overflowing) .name-marquee-track {
            gap: 0;
        }
        .name-marquee:not(.is-overflowing) .name-marquee-item:last-child {
            display: none;
        }
        
        .name-marquee.is-overflowing .name-marquee-track {
            animation: onu-name-marquee-scroll var(--marquee-duration, 8s) linear infinite;
        }
        @keyframes onu-name-marquee-scroll {
            from { transform: translateX(0); }
            to { transform: translateX(calc(-1 * var(--marquee-distance, 0px))); }
        }
    `;
    document.head.appendChild(style);
}

function updateNameMarquee(name) {
    const wrap = document.getElementById('onu-name-marquee');
    if (!wrap) return;

    const text = name || '-';
    const items = wrap.querySelectorAll('.name-marquee-item');
    items.forEach(el => { el.textContent = text; });

    const track = wrap.querySelector('.name-marquee-track');
    const itemWidth = items[0].getBoundingClientRect().width;
    const overflowing = itemWidth > wrap.clientWidth + 1;

    wrap.classList.toggle('is-overflowing', overflowing);

    if (overflowing) {
        const distance = itemWidth + MARQUEE_GAP_PX;
        track.style.setProperty('--marquee-distance', `${distance}px`);
        track.style.setProperty('--marquee-duration', `${distance / MARQUEE_PX_PER_SECOND}s`);
    }
}

function getRxColor(rxPowerDbm, status) {
    if (status !== 'online' || rxPowerDbm == null) return '';
    if (rxPowerDbm < -27) return 'var(--status-down, #e74c3c)';
    if (rxPowerDbm < -23) return 'var(--status-warn, #f1c40f)';
    return 'var(--status-up, #2ecc71)';
}

function formatDuration(ms) {
    const totalSeconds = Math.max(0, Math.floor(ms / 1000));
    const days = Math.floor(totalSeconds / 86400);
    const hours = Math.floor((totalSeconds % 86400) / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;

    const parts = [];
    if (days) parts.push(`${days}d`);
    if (days || hours) parts.push(`${hours}h`);
    if (days || hours || minutes) parts.push(`${minutes}m`);
    parts.push(`${seconds}s`);
    return parts.join(' ');
}

export function renderOnuDetailsPage({
    appView,
    routerId: oltId,
    onuIndex
}) {

    if (!oltId || !onuIndex) {
        appView.innerHTML = `
            <div class="container">
                <h3>ONU not found.</h3>
            </div>
        `;
        return () => {};
    }

    ensureMarqueeStyles();

    const canManagePppoe = hasAdminPrivileges(store.currentUser);

    appView.innerHTML = `
        <div class="container flex-col">

            <div class="flex-row justify-content w-fill" style="align-items:center;">
                <button id="btn-back" class="btn btn-muted w-hug">
                    &lt; Back to OLT
                </button>
                ${canManagePppoe ? '<button id="btn-onu-config" class="btn btn-primary w-hug" style="display:none;">Config</button>' : ''}
            </div>

            <div class="container flex-resp">
                <div class="card-box flex-col">

                    <div class="wrapper flex-row">
                        <div class="wrapper identity-wrapper flex-row" style="flex:1 1 auto; min-width:0;">
                            <div id="onu-status" class="status-pill h-fill"></div>
                            <div class="flex-col" style="min-width:0;">
                                <div id="onu-name-marquee" class="name-marquee">
                                    <span class="name-marquee-track">
                                        <span id="onu-name" class="text-base text-mono name-marquee-item">Loading...</span>
                                        <span class="text-base text-mono name-marquee-item" aria-hidden="true"></span>
                                    </span>
                                </div>
                                <span id="onu-display-serial" class="text-muted text-small"></span>
                            </div>
                        </div>
                        <div class="identity-wrapper flex-col w-hug">
                            <span class="text-small">RX Power</span>
                            <span id="onu-rx" class="text-base"></span>
                        </div>

                    </div>


                    
                    <div class="container">
                        <div class="wrapper identity-wrapper flex-row justify-content">
                            <span class="text-base">ONU Details</span>
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                <circle cx="12" cy="12" r="10"></circle>
                                <line x1="12" y1="16" x2="12" y2="12"></line>
                                <line x1="12" y1="8" x2="12.01" y2="8"></line>
                            </svg>
                        </div>
                        <div class="wrapper flex-col">
                            <table class="data-table">
                                <tbody>
                                    <tr>
                                        <th>TX Power</th>
                                        <td id="onu-tx"></td>
                                    </tr>
                                    <tr>
                                        <th>PON</th>
                                        <td id="onu-pon"></td>
                                    </tr>
                                    <tr>
                                        <th>ONU ID</th>
                                        <td id="onu-id"></td>
                                    </tr>
                                    <tr>
                                        <th>Area</th>
                                        <td id="onu-area"></td>
                                    </tr>
                                    <tr>
                                        <th>ODP</th>
                                        <td id="onu-odp"></td>
                                    </tr>
                                    <tr>
                                        <th>Distance</th>
                                        <td id="onu-distance"></td>
                                    </tr>
                                </tbody>
                            </table>
                        </div>
                    </div>

                </div>

                <div class="card-box">
                    <div class="wrapper identity-wrapper flex-row justify-content">
                        <span class="text-base">PLN</span>
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                            <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"></polygon>
                        </svg>
                    </div>
                    <div class="wrapper flex-col">
                        <table class="data-table">
                            <tbody>
                                <tr>
                                    <th>Bias Current</th>
                                    <td id="onu-bias"></td>
                                </tr>
                                <tr>
                                    <th>Voltage</th>
                                    <td id="onu-voltage"></td>
                                </tr>
                                <tr>
                                    <th>Temperature</th>
                                    <td id="onu-temperature"></td>
                                </tr>
                            </tbody>
                        </table>
                    </div>
                </div>

                <div class="card-box">
                    <div class="wrapper identity-wrapper flex-row justify-content">
                        <span class="text-base">Hardware Information</span>
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                            <rect x="2" y="2" width="20" height="8" rx="2" ry="2"></rect>
                            <rect x="2" y="14" width="20" height="8" rx="2" ry="2"></rect>
                            <line x1="6" y1="6" x2="6.01" y2="6"></line>
                            <line x1="6" y1="18" x2="6.01" y2="18"></line>
                        </svg>
                    </div>
                    <div class="wrapper flex-col">
                        <table class="data-table">
                            <tbody>
                                <tr>
                                    <th>Vendor</th>
                                    <td id="onu-vendor"></td>
                                </tr>
                                <tr>
                                    <th>Model</th>
                                    <td id="onu-model"></td>
                                </tr>
                                <tr>
                                    <th>Software Version</th>
                                    <td id="onu-software"></td>
                                </tr>
                                <tr>
                                    <th>Hardware Version</th>
                                    <td id="onu-hardware"></td>
                                </tr>
                            </tbody>
                        </table>
                    </div>
                </div>

                <div id="pppoe-section" class="card-box"></div>
            </div>

            <div class="wrapper flex-col">
                <table class="data-table">
                    <tbody>
                        <tr>
                            <th>Last Online</th>
                            <td id="onu-last-online"></td>
                        </tr>
                        <tr>
                            <th id="onu-uptime-label">Uptime</th>
                            <td id="onu-uptime"></td>
                        </tr>
                        <tr>
                            <th>Last Offline Reason</th>
                            <td id="onu-last-offline"></td>
                        </tr>
                        <tr id="row-onu-last-offline-at" style="display:none;">
                            <th>Last Offline</th>
                            <td id="onu-last-offline-at"></td>
                        </tr>
                        <tr id="row-onu-description" style="display:none;">
                            <th>Description</th>
                            <td id="onu-description"></td>
                        </tr>
                        <tr id="row-onu-ip" style="display:none;">
                            <th>IP Address</th>
                            <td id="onu-ip"></td>
                        </tr>
                    </tbody>
                </table>
            </div>
        </div>
    `;

    function render() {

        const olt = (store.olts || []).find(o => o.id === oltId);

        if (!olt)
            return;

        const detail = store.oltDetails[oltId];

        if (!detail)
            return;

        const onu = (detail.onus || []).find(
            o => String(o.index) === String(onuIndex)
        );

        if (!onu) {

            appView.innerHTML = `
                <div class="container">
                    <h3>ONU not found.</h3>
                </div>
            `;

            return;
        }

        updateNameMarquee(onu.name ?? '-');

        document.getElementById('onu-display-serial').textContent =
            onu.displaySerial ?? formatMac(onu.mac);

        document.getElementById('onu-status').style.backgroundColor =
            getStatusColor(
                onu.status === 'online'
                    ? 'connected'
                    : 'disconnected'
            );

        document.getElementById('onu-vendor').textContent =
            onu.vendor ?? '-';

        document.getElementById('onu-pon').textContent =
            onu.ponLabel ?? onu.ponId ?? '-';

        document.getElementById('onu-id').textContent =
            onu.onuId ?? '-';

        document.getElementById('onu-area').textContent =
            onu.areaName ?? 'Unassigned';

        document.getElementById('onu-odp').textContent =
            onu.odpName ?? 'Unassigned';

        document.getElementById('onu-model').textContent =
            onu.model ?? '-';

        document.getElementById('onu-software').textContent =
            onu.softwareVersion ?? '-';

        document.getElementById('onu-hardware').textContent =
            onu.hardwareVersion ?? '-';

        document.getElementById('onu-distance').textContent =
            onu.distanceMeters != null
                ? `${onu.distanceMeters} m`
                : '-';

        const rxEl = document.getElementById('onu-rx');
        rxEl.textContent = onu.rxPowerDbm != null
            ? `${onu.rxPowerDbm.toFixed(2)} dBm`
            : '-';
        rxEl.style.color = getRxColor(onu.rxPowerDbm, onu.status);
        rxEl.style.fontWeight = (onu.rxPowerDbm != null && onu.status === 'online') ? '600' : '';

        document.getElementById('onu-tx').textContent =
            onu.txPowerDbm != null
                ? `${onu.txPowerDbm.toFixed(2)} dBm`
                : '-';

        document.getElementById('onu-bias').textContent =
            onu.biasCurrentmA != null
                ? `${onu.biasCurrentmA.toFixed(2)} mA`
                : '-';

        document.getElementById('onu-voltage').textContent =
            onu.voltageV != null
                ? `${onu.voltageV.toFixed(2)} V`
                : '-';

        document.getElementById('onu-temperature').textContent =
            onu.temperatureC != null
                ? `${onu.temperatureC.toFixed(2)} °C`
                : '-';

        document.getElementById('onu-last-online').textContent =
            onu.lastOnline ?? '-';

        document.getElementById('onu-last-offline').textContent =
            onu.lastOfflineReason ?? '-';

        const showExtra = (rowId, cellId, value) => {
            document.getElementById(rowId).style.display = value ? '' : 'none';
            document.getElementById(cellId).textContent = value ?? '';
        };
        showExtra('row-onu-last-offline-at', 'onu-last-offline-at', onu.lastOffline);
        showExtra('row-onu-description', 'onu-description', onu.description);
        showExtra('row-onu-ip', 'onu-ip', onu.ipAddress);

        // ZTE (admin only): configuration over SSH. PPPoE is shown for every OLT.
        const isZte = olt.vendorProfile === 'zte300';
        const configBtn = document.getElementById('btn-onu-config');
        if (configBtn) configBtn.style.display = isZte ? '' : 'none';

        pppoeSection.update(onu, { isZte });

        currentOnu = onu;
        updateUptimeDisplay();
    }

    let currentOnu = null;
    let frozenUptimeText = null;

    function updateUptimeDisplay() {
        const labelEl = document.getElementById('onu-uptime-label');
        const valueEl = document.getElementById('onu-uptime');
        if (!labelEl || !valueEl || !currentOnu) return;

        labelEl.textContent = 'Uptime';

        const lastOnlineDate = currentOnu.lastOnline ? new Date(currentOnu.lastOnline) : null;
        const hasValidTimestamp = lastOnlineDate && !Number.isNaN(lastOnlineDate.getTime());

        if (currentOnu.status === 'online') {

            frozenUptimeText = null;
            valueEl.textContent = hasValidTimestamp
                ? formatDuration(Date.now() - lastOnlineDate.getTime())
                : '-';
            return;
        }

        valueEl.textContent = '-';
    }

    const pppoeSection = mountOnuPppoeSection(document.getElementById('pppoe-section'), { oltId, onuIndex, canAdmin: canManagePppoe });

    store.init();
    const listener = () => render();

    store.subscribe(listener);
    store.getOltDetail(oltId);

    render();

    const uptimeTimer = setInterval(updateUptimeDisplay, 1000);

    document.getElementById('btn-back').onclick = () => {
        window.location.hash = `#/olt-details?id=${encodeURIComponent(oltId)}`;
    };

    const configBtnEl = document.getElementById('btn-onu-config');
    if (configBtnEl) {
        configBtnEl.onclick = () => {
            window.location.hash = `#/olt/${encodeURIComponent(oltId)}/onu/${encodeURIComponent(onuIndex)}/config`;
        };
    }

    return () => {
        store.unsubscribe(listener);
        clearInterval(uptimeTimer);
        pppoeSection.destroy();
    };
}
