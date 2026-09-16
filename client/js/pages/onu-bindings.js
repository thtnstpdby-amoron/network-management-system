import { store } from '../core/store.js';
import { formatMac } from '../utils/formatters.js';
import { createWindow } from '../components/windows.js';
import { hasAdminPrivileges } from '../utils/roles.js';

async function request(url, options = {}) {
    const response = await fetch(url, {
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
        ...options
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || 'Request failed.');
    return body;
}

function escapeAttr(value) {
    const el = document.createElement('div');
    el.textContent = value ?? '';
    return el.innerHTML;
}

export function renderOnuBindingsPage({ appView, routerId: oltId }) {
    if (!oltId) {
        appView.innerHTML = `<div class="container"><h3>Error: No OLT ID provided.</h3></div>`;
        return () => {};
    }

    const canEdit = hasAdminPrivileges(store.currentUser);
    let activeFilter = 'all';
    let searchTerm = '';
    let requestedRouterIds = new Set();

    appView.innerHTML = `
        <div class="container flex-col w-fill">
            <div class="flex-row justify-content w-fill" style="align-items:center; gap:8px;">
                <button id="btn-back-bindings" class="btn btn-muted w-hug">&lt; Back to OLT</button>
                <div class="wrapper flex-row w-hug">
                    <h4 class="text-base text-mono">ONU Bindings</h4>
                </div>
            </div>

            <div id="bindings-error" class="auth-error" role="alert"></div>

            <div class="wrapper flex-col w-fill">
                <div class="flex-row" style="gap:8px; flex-wrap:wrap; align-items:center; margin-bottom:10px;">
                    <input
                        id="bindings-search"
                        type="text"
                        class="input-field"
                        placeholder="Search ONU, serial, MAC, PPPoE, or ARP..."
                        style="flex:1 1 260px; min-width:180px;"
                    >
                    <div id="bindings-filter-nav" class="flex-row" style="gap:6px; flex-wrap:wrap;"></div>
                </div>

                <div class="table-container w-fill">
                    <table class="data-table">
                        <thead>
                            <tr>
                                <th>ONU</th>
                                <th>Status</th>
                                <th>ONU MAC</th>
                                <th>PPPoE</th>
                                <th>ARP</th>
                                <th>Match</th>
                                ${canEdit ? '<th>Action</th>' : ''}
                            </tr>
                        </thead>
                        <tbody id="bindings-table-body"></tbody>
                    </table>
                </div>
            </div>
        </div>
    `;

    const tableBody = document.getElementById('bindings-table-body');
    const filterNav = document.getElementById('bindings-filter-nav');
    const searchInput = document.getElementById('bindings-search');
    const errorEl = document.getElementById('bindings-error');

    const showError = (message = '') => {
        errorEl.textContent = message;
        errorEl.style.display = message ? 'block' : 'none';
    };

    function getOnus() {
        return store.oltDetails[oltId]?.onus || [];
    }

    function ensureRouterData() {
        (store.routers || []).forEach(router => {
            if (requestedRouterIds.has(router.id)) return;
            requestedRouterIds.add(router.id);
            store.getPppoe(router.id);
            store.getPppActive(router.id);
        });
    }

    function getBindingType(onu) {
        if (onu.pppoeUsername && onu.arpIp) return 'both';
        if (onu.pppoeUsername) return 'pppoe';
        if (onu.arpIp) return 'arp';
        return 'unassigned';
    }

    function matchesSearch(onu) {
        if (!searchTerm) return true;

        const haystack = [
            onu.name,
            onu.displaySerial,
            onu.serial,
            onu.mac,
            onu.pppoeUsername,
            onu.pppoeRouterId,
            onu.arpIp,
            onu.arpRouterId
        ].filter(Boolean).join(' ').toLowerCase();

        if (haystack.includes(searchTerm)) return true;

        const queryHex = searchTerm.replace(/[^0-9a-f]/gi, '');
        if (queryHex.length >= 4 && onu.mac) {
            const macHex = String(onu.mac).replace(/[^0-9a-f]/gi, '').toLowerCase();
            if (macHex.includes(queryHex)) return true;
        }

        return false;
    }

    function filterOnus(onus) {
        let result = onus;

        if (activeFilter !== 'all') {
            result = result.filter(onu => {
                const type = getBindingType(onu);
                if (activeFilter === 'pppoe') return type === 'pppoe' || type === 'both';
                if (activeFilter === 'arp') return type === 'arp' || type === 'both';
                if (activeFilter === 'unassigned') return type === 'unassigned';
                return true;
            });
        }

        return result.filter(matchesSearch);
    }

    function renderFilters(onus) {
        const counts = {
            all: onus.length,
            pppoe: onus.filter(o => o.pppoeUsername).length,
            arp: onus.filter(o => o.arpIp).length,
            unassigned: onus.filter(o => !o.pppoeUsername && !o.arpIp).length
        };

        const options = [
            ['all', 'All'],
            ['pppoe', 'PPPoE'],
            ['arp', 'ARP'],
            ['unassigned', 'Unassigned']
        ];

        filterNav.innerHTML = options.map(([key, label]) => `
            <button class="btn text-small ${activeFilter === key ? 'btn-primary' : 'btn-muted'}" data-filter="${key}">
                ${label} (${counts[key]})
            </button>
        `).join('');

        filterNav.querySelectorAll('[data-filter]').forEach(button => {
            button.addEventListener('click', () => {
                activeFilter = button.dataset.filter;
                render();
            });
        });
    }

    function openSubscriberAssignment(onu) {
        const win = createWindow({
            title: `Assign subscriber: ${onu.name || onu.index}`,
            extraClass: 'win-form',
            width: 460
        });

        const routerOptions = (store.routers || [])
            .map(router => `<option value="${escapeAttr(router.id)}">${escapeAttr(router.name)}</option>`)
            .join('');

        win.body.innerHTML = `
            <div class="flex-col" style="gap:12px; padding:8px;">
                <div class="input-group">
                    <label>Source</label>
                    <select class="input-field w-fill assignment-kind">
                        <option value="pppoe">PPPoE client</option>
                        <option value="arp">ARP entry</option>
                    </select>
                </div>
                <div class="input-group">
                    <label>Router</label>
                    <select class="input-field w-fill assignment-router">
                        <option value="">Select router...</option>
                        ${routerOptions}
                    </select>
                </div>
                <div class="input-group">
                    <label class="assignment-label">PPPoE client</label>
                    <select class="input-field w-fill assignment-target">
                        <option value="">Select router first...</option>
                    </select>
                </div>
                <div class="auth-error assignment-error" role="alert"></div>
                <div class="flex-row justify-end" style="gap:8px;">
                    <button class="btn btn-muted assignment-cancel">Cancel</button>
                    <button class="btn btn-primary assignment-save">Assign</button>
                </div>
            </div>
        `;

        const kind = win.body.querySelector('.assignment-kind');
        const router = win.body.querySelector('.assignment-router');
        const target = win.body.querySelector('.assignment-target');
        const label = win.body.querySelector('.assignment-label');
        const error = win.body.querySelector('.assignment-error');

        const refreshTargets = () => {
            const routerId = router.value;
            const isArp = kind.value === 'arp';

            label.textContent = isArp ? 'ARP IP address' : 'PPPoE client';

            const values = isArp
                ? (store.arpList?.[routerId] || [])
                    .filter(entry => entry.address)
                    .map(entry => ({
                        value: entry.address,
                        label: `${entry.address} — ${entry['mac-address'] || 'no MAC'}${entry.interface ? ` (${entry.interface})` : ''}`
                    }))
                : (store.pppoeList[routerId] || [])
                    .map(account => ({ value: account.name, label: account.name }));

            target.innerHTML =
                `<option value="">${routerId ? (values.length ? 'Select...' : 'No entries reported yet') : 'Select router first...'}</option>` +
                values.map(value => `<option value="${escapeAttr(value.value)}">${escapeAttr(value.label)}</option>`).join('');
        };

        router.addEventListener('change', () => {
            const routerId = router.value;
            if (routerId) {
                store.getPppoe(routerId);
                store.getPppActive(routerId);
            }
            refreshTargets();
        });

        kind.addEventListener('change', refreshTargets);

        win.body.querySelector('.assignment-cancel').addEventListener('click', win.close);

        win.body.querySelector('.assignment-save').addEventListener('click', async () => {
            if (!router.value || !target.value) {
                error.textContent = 'Choose a router and subscriber entry.';
                return;
            }

            try {
                error.textContent = '';

                await request(`/api/topology/olts/${encodeURIComponent(oltId)}/onus/${encodeURIComponent(onu.index)}/pppoe`, {
                    method: 'PUT',
                    body: JSON.stringify(
                        kind.value === 'arp'
                            ? { routerId: router.value, arpIp: target.value }
                            : { routerId: router.value, username: target.value }
                    )
                });

                store.getOltDetail(oltId);
                win.close();
            } catch (err) {
                error.textContent = err.message;
            }
        });

        refreshTargets();
    }

    function renderRows(onus) {
        tableBody.replaceChildren();

        if (!onus.length) {
            const row = document.createElement('tr');
            const cell = document.createElement('td');
            cell.colSpan = canEdit ? 7 : 6;
            cell.className = 'text-muted';
            cell.textContent = 'No ONUs match this filter.';
            row.appendChild(cell);
            tableBody.appendChild(row);
            return;
        }

        onus.forEach(onu => {
            const row = document.createElement('tr');
            row.style.cursor = 'pointer';

            const status = onu.status === 'online' ? 'Online' : 'Offline';
            const statusColor = onu.status === 'online' ? 'var(--status-up)' : 'var(--status-down)';
            const pppoe = onu.pppoeUsername
                ? `${onu.pppoeUsername} (${onu.pppoeRouterId || '-'})`
                : '-';
            const arp = onu.arpIp
                ? `${onu.arpIp} (${onu.arpRouterId || '-'})`
                : '-';

            const match = [
                onu.pppoeMacConfidence ? `PPPoE: ${onu.pppoeMacConfidence}` : '',
                onu.arpMacConfidence ? `ARP: ${onu.arpMacConfidence}` : ''
            ].filter(Boolean).join(' · ') || '-';

            const values = [
                onu.name || `ONU ${onu.index}`,
                status,
                formatMac(onu.mac) || '-',
                pppoe,
                arp,
                match
            ];

            values.forEach((value, index) => {
                const cell = document.createElement('td');

                if (index === 0) {
                    const name = document.createElement('span');
                    name.className = 'text-truncate';
                    name.textContent = value;
                    name.title = value;
                    cell.appendChild(name);
                } else if (index === 1) {
                    const statusEl = document.createElement('span');
                    statusEl.style.color = statusColor;
                    statusEl.textContent = value;
                    cell.appendChild(statusEl);
                } else {
                    cell.textContent = value;
                }

                row.appendChild(cell);
            });

            if (canEdit) {
                const action = document.createElement('td');
                const button = document.createElement('button');
                button.className = 'btn btn-muted text-small';
                button.textContent = onu.pppoeUsername || onu.arpIp ? 'Change' : 'Assign';
                button.addEventListener('click', event => {
                    event.stopPropagation();
                    openSubscriberAssignment(onu);
                });
                action.appendChild(button);
                row.appendChild(action);
            }

            row.addEventListener('click', event => {
                if (event.target.closest('button, a, input, select')) return;
                window.location.hash = `#/olt/${encodeURIComponent(oltId)}/onu/${encodeURIComponent(onu.index)}`;
            });

            tableBody.appendChild(row);
        });
    }

    function render() {
        const allOnus = getOnus();
        ensureRouterData();
        renderFilters(allOnus);
        renderRows(filterOnus(allOnus));
    }

    document.getElementById('btn-back-bindings').addEventListener('click', () => {
        window.location.hash = `#/olt-details?id=${encodeURIComponent(oltId)}`;
    });

    searchInput.addEventListener('input', event => {
        searchTerm = event.target.value.trim().toLowerCase();
        render();
    });

    store.init();
    const listener = () => render();
    store.subscribe(listener);
    store.getOltDetail(oltId);
    render();

    return () => {
        store.unsubscribe(listener);
    };
}