import { store } from '../core/store.js';
import { getStatusColor } from '../utils/formatters.js';
import { hasAdminPrivileges } from '../utils/roles.js';
import { createWindow, openFormWindow } from './windows.js';
import { openDeviceNotificationsWindow } from './deviceNotifications.js';
import { showContextMenu } from './contextMenu.js';
import { openPingWindow } from './pingTool.js';

async function request(url, options = {}) {
    const response = await fetch(url, {
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
        ...options,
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

function requestEditOlt(oltId) {
    const handleCredentials = (e) => {
        if (e.detail.id !== oltId) return;
        window.removeEventListener('olt-credentials-received', handleCredentials);
        openEditOltWindow(e.detail.data);
    };
    window.addEventListener('olt-credentials-received', handleCredentials);
    store.getOltCredentials(oltId);
}

function oltFormFields(olt = {}) {
    const areaOptions = store.areas;

    return [
        ...(olt.id ? [{ id: 'o-id', type: 'hidden', value: olt.id }] : []),
        { id: 'o-name', label: 'OLT Name', placeholder: 'OLT Name', value: olt.name },
        { id: 'o-ip', label: 'Management IP', placeholder: 'Management IP', value: olt.ip },
        { id: 'o-port', label: 'SNMP Port', placeholder: 'SNMP Port', type: 'number', value: olt.port ?? 161 },
        {
            id: 'o-version',
            label: 'SNMP Version',
            type: 'select',
            value: olt.snmpVersion ?? '2c',
            options: [
                { value: '2c', label: 'SNMPv2c' },
                { value: '1', label: 'SNMPv1' },
            ],
        },
        { id: 'o-community', label: 'SNMP Community', placeholder: 'SNMP Community', type: 'text', value: olt.community },
        { id: 'o-area', label: 'Area', placeholder: 'Area', type: 'datalist', options: areaOptions, value: olt.area },
        {
            id: 'o-vendor',
            label: 'Vendor',
            type: 'select',
            value: olt.vendorProfile ?? 'cdata',
            options: [
                { value: 'cdata', label: 'C-Data' },
                { value: 'hsgq', label: 'HSGQ' },
                { value: 'hsairpo', label: 'HSAIRPO' },
                { value: 'hioso', label: 'HiOSO' },
                { value: 'zte300', label: 'ZTE C300' },
            ],
        },
    ];
}

export function openAddOltWindow() {
    openFormWindow({
        title: 'Add OLT',
        fields: oltFormFields({ port: 161, snmpVersion: '2c', community: 'public' }),
        saveText: 'Add OLT',
        onSave: (data) => {
            if (!data['o-name'] || !data['o-ip']) {
                alert('Name and IP are required!');
                return false;
            }

            store.addOlt({
                name: data['o-name'],
                ip: data['o-ip'],
                port: data['o-port'],
                snmpVersion: data['o-version'],
                community: data['o-community'],
                area: data['o-area'],
                vendorProfile: data['o-vendor'],
            });
        },
    });
}

async function openEditOltWindow(olt) {
    const win = createWindow({
        title: `Edit OLT: ${olt.name}`,
        extraClass: 'win-form',
        width: 460,
    });

    win.body.innerHTML = `
        <div class="win-form-scroll" style="max-height:60vh; overflow-y:auto; overflow-x:hidden; padding-right:8px;">
            <input type="hidden" class="o-id" value="${escapeAttr(olt.id)}">

            <div class="input-group mb-sm w-fill">
                <label class="text-small text-muted mb-xs" style="display:block;">OLT Name</label>
                <input class="input-field w-fill o-name" value="${escapeAttr(olt.name)}">
            </div>

            <div class="input-group mb-sm w-fill">
                <label class="text-small text-muted mb-xs" style="display:block;">Management IP</label>
                <input class="input-field w-fill o-ip" value="${escapeAttr(olt.ip)}">
            </div>

            <div class="input-group mb-sm w-fill">
                <label class="text-small text-muted mb-xs" style="display:block;">SNMP Port</label>
                <input type="number" class="input-field w-fill o-port" value="${escapeAttr(olt.port ?? 161)}">
            </div>

            <div class="input-group mb-sm w-fill">
                <label class="text-small text-muted mb-xs" style="display:block;">SNMP Version</label>
                <select class="input-field w-fill o-version">
                    <option value="2c" ${olt.snmpVersion === '2c' || !olt.snmpVersion ? 'selected' : ''}>SNMPv2c</option>
                    <option value="1" ${olt.snmpVersion === '1' ? 'selected' : ''}>SNMPv1</option>
                </select>
            </div>

            <div class="input-group mb-sm w-fill">
                <label class="text-small text-muted mb-xs" style="display:block;">SNMP Community</label>
                <input class="input-field w-fill o-community" value="${escapeAttr(olt.community)}">
            </div>

            <div class="input-group mb-sm w-fill">
                <label class="text-small text-muted mb-xs" style="display:block;">Area</label>
                <input class="input-field w-fill o-area" list="olt-edit-areas-${escapeAttr(olt.id)}" value="${escapeAttr(olt.area)}">
                <datalist id="olt-edit-areas-${escapeAttr(olt.id)}">
                    ${(store.areas || []).map(a => `<option value="${escapeAttr(a)}"></option>`).join('')}
                </datalist>
            </div>

            <div class="input-group mb-sm w-fill">
                <label class="text-small text-muted mb-xs" style="display:block;">Vendor</label>
                <select class="input-field w-fill o-vendor">
                    <option value="cdata">C-Data</option>
                    <option value="hsgq">HSGQ</option>
                    <option value="hsairpo">HSAIRPO</option>
                    <option value="hioso">HiOSO</option>
                    <option value="zte300">ZTE C300</option>
                </select>
            </div>

            <div style="margin-top:16px; padding-top:12px; border-top:1px solid var(--border-color);">
                <div class="text-small text-muted mb-xs">Routers for automatic matching</div>
                <div class="text-small text-muted mb-sm">
                    Only selected routers can automatically match this OLT’s ONUs with PPPoE and ARP data.
                    With none selected, automatic matching is disabled.
                </div>
                <div class="flex-col o-router-options" style="gap:8px;">
                    <span class="text-small text-muted">Loading routers…</span>
                </div>
                <div class="auth-error o-router-error" role="alert"></div>
            </div>
        </div>

        <div class="flex-row justify-end mt-sm" style="gap:12px; width:100%; padding-top:12px; border-top:1px solid var(--border-color); flex-shrink:0;">
            <button class="btn-cancel btn btn-muted">Cancel</button>
            <button class="btn-save btn btn-primary">Save Changes</button>
        </div>
    `;

    const vendor = win.body.querySelector('.o-vendor');
    vendor.value = olt.vendorProfile ?? 'cdata';

    const routerList = win.body.querySelector('.o-router-options');
    const routerError = win.body.querySelector('.o-router-error');

    try {
        const [{ routerIds }, routers] = await Promise.all([
            request(`/api/topology/olts/${encodeURIComponent(olt.id)}/routers`),
            Promise.resolve(store.routers || []),
        ]);

        const selectedRouterIds = new Set(routerIds);

        routerList.replaceChildren();

        if (!routers.length) {
            routerList.textContent = 'No routers are available in your assigned areas.';
        } else {
            routers.forEach(router => {
                const label = document.createElement('label');
                label.className = 'text-small';

                const input = document.createElement('input');
                input.type = 'checkbox';
                input.value = router.id;
                input.checked = selectedRouterIds.has(router.id);

                label.append(input, ` ${router.name} (${router.ip})`);
                routerList.appendChild(label);
            });
        }
    } catch (err) {
        routerList.textContent = 'Failed to load routers.';
        routerError.textContent = err.message;
    }

    win.body.querySelector('.btn-cancel').onclick = win.close;

    win.body.querySelector('.btn-save').onclick = async () => {
        const data = {
            'o-id': olt.id,
            'o-name': win.body.querySelector('.o-name').value.trim(),
            'o-ip': win.body.querySelector('.o-ip').value.trim(),
            'o-port': Number(win.body.querySelector('.o-port').value),
            'o-version': win.body.querySelector('.o-version').value,
            'o-community': win.body.querySelector('.o-community').value,
            'o-area': win.body.querySelector('.o-area').value,
            'o-vendor': win.body.querySelector('.o-vendor').value,
        };

        if (!data['o-name'] || !data['o-ip']) {
            alert('Name and IP are required!');
            return;
        }

        const nextRouterIds = [...routerList.querySelectorAll('input:checked')]
            .map(input => input.value);

        try {
            await Promise.all([
                Promise.resolve(store.editOlt(data['o-id'], {
                    name: data['o-name'],
                    ip: data['o-ip'],
                    port: data['o-port'],
                    snmpVersion: data['o-version'],
                    community: data['o-community'],
                    area: data['o-area'],
                    vendorProfile: data['o-vendor'],
                })),
                request(`/api/topology/olts/${encodeURIComponent(olt.id)}/routers`, {
                    method: 'PUT',
                    body: JSON.stringify({ routerIds: nextRouterIds }),
                }),
            ]);

            win.close();
        } catch (err) {
            routerError.textContent = err.message;
        }
    };
}

export function renderOlts() {
    const listEl = document.getElementById('olt-list');
    if (!listEl) return;

    const canEdit = hasAdminPrivileges(store.currentUser);
    const olts = store.olts || [];
    const currentIds = new Set(olts.map(o => o.id));

    Array.from(listEl.children).forEach(child => {
        const id = child.id.replace('olt-card-', '');

        if (child.id === 'olt-list-empty-banner') return;

        if (!currentIds.has(id)) {
            child.remove();
        }
    });

    let emptyBanner = document.getElementById('olt-list-empty-banner');

    if (olts.length === 0) {
        if (!emptyBanner) {
            emptyBanner = document.createElement('div');
            emptyBanner.id = 'olt-list-empty-banner';
            emptyBanner.className = 'empty-banner';

            emptyBanner.innerHTML = `
                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                    <rect x="4" y="9" width="16" height="6" rx="1"></rect>
                    <line x1="7" y1="4" x2="7" y2="9"></line>
                    <line x1="12" y1="4" x2="12" y2="9"></line>
                    <line x1="17" y1="4" x2="17" y2="9"></line>
                    <line x1="2" y1="20" x2="22" y2="20"></line>
                </svg>
                <span>No OLTs here yet.</span>
            `;

            listEl.appendChild(emptyBanner);
        }

        return;
    }

    if (emptyBanner) {
        emptyBanner.remove();
    }

    olts.forEach(olt => {
        const summary = olt.summary || {
            totalOnus: 0,
            onlineOnus: 0,
            offlineOnus: 0,
            weakSignalOnus: 0,
        };

        const statusColor = getStatusColor(olt.status);
        const cardId = `olt-card-${olt.id}`;
        let card = document.getElementById(cardId);

        if (!card) {
            card = document.createElement('div');
            card.id = cardId;
            card.className = 'card-box card-hover flex-col w-fill';

            card.innerHTML = `
                <div class="flex-row justify-content w-fill">
                    <div class="identity-wrapper w-hug">
                        <div class="wrapper flex-row w-fill">
                            <div class="status-pill h-fill w-hug"></div>
                            <div class="flex-col">
                                <span class="olt-name text-base"></span>
                                ${canEdit ? '<span class="olt-ip text-small text-muted"></span>' : ''}
                            </div>
                        </div>
                    </div>

                    <div class="flex-row" style="align-items:flex-end;">
                        <button
                            class="btn btn-olt-menu flex-row"
                            style="background-color:transparent; border:none; color:var(--text-muted); padding:6px; cursor:pointer;"
                            aria-label="OLT actions"
                            title="OLT actions"
                        >
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <circle cx="12" cy="5" r="1"></circle>
                                <circle cx="12" cy="12" r="1"></circle>
                                <circle cx="12" cy="19" r="1"></circle>
                            </svg>
                        </button>
                    </div>
                </div>

                <div class="metrics-container flex-row justify-content w-fill" style="padding:10px 14px;">
                    <div class="flex-col">
                        <span class="text-small text-muted">ONUs Online</span>
                        <span class="olt-online text-mono"></span>
                    </div>
                    <div class="flex-col">
                        <span class="text-small text-muted">ONUs Offline</span>
                        <span class="olt-offline text-mono"></span>
                    </div>
                    <div class="flex-col">
                        <span class="text-small text-muted">Weak Signal</span>
                        <span class="olt-weak text-mono"></span>
                    </div>
                </div>
            `;

            listEl.appendChild(card);

            card.addEventListener('click', (e) => {
                if (e.target.closest('button')) return;
                window.location.hash = `#/olt-details?id=${olt.id}`;
            });

            const showOltActions = (e) => {
                e?.preventDefault();
                e?.stopPropagation();

                const isConnected =
                    olt.status === 'connected' ||
                    olt.status === 'degraded';

                const items = [
                    {
                        label: 'View Details',
                        action: () => {
                            window.location.hash = `#/olt-details?id=${olt.id}`;
                        },
                    },
                    {
                        label: 'Notifications',
                        action: () => {
                            openDeviceNotificationsWindow('olt', olt.id, olt.name);
                        },
                    },
                ];

                if (canEdit) {
                    items.push(
                        {
                            label: 'Edit OLT',
                            action: () => requestEditOlt(olt.id),
                        },
                        {
                            label: isConnected ? 'Disconnect' : 'Connect',
                            action: () => {
                                if (isConnected) {
                                    store.disconnectOlt(olt.id);
                                } else {
                                    store.connectOlt(olt.id);
                                }
                            },
                        },
                        {
                            label: 'Delete OLT',
                            action: () => {
                                if (confirm(`Delete OLT "${olt.name}"?`)) {
                                    store.deleteOlt(olt.id);
                                }
                            },
                        },
                        {
                            label: 'Ping',
                            action: () => {
                                openPingWindow({
                                    mode: 'vps',
                                    deviceType: 'olt',
                                    deviceId: olt.id,
                                    initialTarget: olt.ip,
                                });
                            },
                        },
                    );
                }

                showContextMenu(e, items);
            };

            card.addEventListener('contextmenu', showOltActions);

            const menuBtn = card.querySelector('.btn-olt-menu');

            if (menuBtn) {
                menuBtn.addEventListener('click', showOltActions);
            }
        }

        card.querySelector('.olt-name').textContent = olt.name;
        card.dataset.area = olt.area || '';

        const ipEl = card.querySelector('.olt-ip');
        if (ipEl) {
            ipEl.textContent = olt.ip;
        }

        card.querySelector('.status-pill').style.backgroundColor = statusColor;
        card.querySelector('.olt-online').textContent = summary.onlineOnus;
        card.querySelector('.olt-offline').textContent = summary.offlineOnus;
        card.querySelector('.olt-weak').textContent = summary.weakSignalOnus;
    });
}