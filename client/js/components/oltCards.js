import { store } from '../core/store.js';
import { getStatusColor } from '../utils/formatters.js';
import { hasAdminPrivileges } from '../utils/roles.js';
import { openFormWindow } from './windows.js';
import { openDeviceNotificationsWindow } from './deviceNotifications.js';
import { showContextMenu } from './contextMenu.js';
import { openPingWindow } from './pingTool.js';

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
            id: 'o-version', label: 'SNMP Version', type: 'select', value: olt.snmpVersion ?? '2c',
            options: [
                { value: '2c', label: 'SNMPv2c' },
                { value: '1', label: 'SNMPv1' },
            ],
        },
        { id: 'o-community', label: 'SNMP Community', placeholder: 'SNMP Community', type: 'text', value: olt.community },
        { id: 'o-area', label: 'Area', placeholder: 'Area', type: 'datalist', options: areaOptions, value: olt.area },
        { id: 'o-vendor', label: 'Vendor', type: 'select', value: olt.vendorProfile ?? 'cdata', options: [{ value: 'cdata', label: 'C-Data' }, { value: 'hsgq', label: 'HSGQ' }, { value: 'hsairpo', label: 'HSAIRPO' }, { value: 'hioso', label: 'HiOSO' }]},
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

function openEditOltWindow(olt) {
    openFormWindow({
        title: `Edit OLT: ${olt.name}`,
        fields: oltFormFields(olt),
        saveText: 'Save Changes',
        onSave: (data) => {
            if (!data['o-name'] || !data['o-ip']) {
                alert('Name and IP are required!');
                return false;
            }
            store.editOlt(data['o-id'], {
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

export function renderOlts() {
    const listEl = document.getElementById('olt-list');
    if (!listEl) return;

    const canEdit = hasAdminPrivileges(store.currentUser);
    const olts = store.olts || [];
    const currentIds = new Set(olts.map(o => o.id));

    Array.from(listEl.children).forEach(child => {
        const id = child.id.replace('olt-card-', '');
        if (child.id === 'olt-list-empty-banner') return;
        if (!currentIds.has(id)) child.remove();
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
    } else if (emptyBanner) {
        emptyBanner.remove();
    }

    olts.forEach(olt => {
        const summary = olt.summary || { totalOnus: 0, onlineOnus: 0, offlineOnus: 0, weakSignalOnus: 0 };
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
                            <div class= "status-pill h-fill w-hug"></div>
                            <div class= "flex-col">
                                <span class="olt-name text-base"></span>
                                ${canEdit ? `<span class="olt-ip text-small text-muted"></span>` : ''}
                            </div>
                        </div>
                    </div>
                    <div class="flex-row" style="align-items:flex-end; gap:6px;">
                            <button class="btn btn-notifications-olt flex-row btn-desktop-only" style="background-color: transparent; border: 1px solid var(--text-muted); color: var(--text-muted); padding: 6px 12px; gap: 6px; cursor: pointer;" aria-label="Notifications">
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path><path d="M13.73 21a2 2 0 0 1-3.46 0"></path></svg>
                            </button>
                            ${canEdit ? `
                                <button class="btn btn-edit-olt flex-row btn-desktop-only" style="background-color: transparent; border: 1px solid var(--text-muted); color: var(--text-muted); padding: 6px 12px; gap: 6px; cursor: pointer;">
                                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg>
                                </button>
                                <button class="btn btn-delete-olt flex-row btn-desktop-only" style="background-color: transparent; border: 1px solid var(--status-down); color: var(--status-down); padding: 6px 12px; gap: 6px; cursor: pointer;">
                                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path><line x1="10" y1="11" x2="10" y2="17"></line><line x1="14" y1="11" x2="14" y2="17"></line></svg>
                                </button>
                            ` : ''}
                    </div>
                </div>
                <div class="metrics-container flex-row justify-content w-fill" style="padding:10px 14px;">
                    <div class="flex-col"><span class="text-small text-muted">ONUs Online</span><span class="olt-online text-mono"></span></div>
                    <div class="flex-col"><span class="text-small text-muted">ONUs Offline</span><span class="olt-offline text-mono"></span></div>
                    <div class="flex-col"><span class="text-small text-muted">Weak Signal</span><span class="olt-weak text-mono"></span></div>
                </div>
            `;
            listEl.appendChild(card);

            card.addEventListener('click', (e) => {
                if (e.target.closest('button')) return;
                window.location.hash = `#/olt-details?id=${olt.id}`;
            });

            card.addEventListener('contextmenu', (e) => {
                e.preventDefault();
                const items = [
                    { label: 'View Details', action: () => { window.location.hash = `#/olt-details?id=${olt.id}`; } },
                    { label: 'Notifications', action: () => notifBtn.click() },
                ];
                if (canEdit) {
                    items.push(
                        { label: 'Edit OLT', action: () => requestEditOlt(olt.id) },
                        { label: olt.status === 'connected' || olt.status === 'degraded' ? 'Disconnect' : 'Connect', action: () => {
                            if (olt.status === 'connected' || olt.status === 'degraded') store.disconnectOlt(olt.id);
                            else store.connectOlt(olt.id);
                        }},
                        { label: 'Delete OLT', action: () => {
                            if (confirm(`Delete OLT "${olt.name}"?`)) store.deleteOlt(olt.id);
                        }},
                        { label: 'Ping',
                            action: () => {
                                openPingWindow({ mode: 'vps', deviceType: 'olt', deviceId: olt.id, initialTarget: olt.ip });
                        }},
                    );
                }
                showContextMenu(e, items);
            });

            const notifBtn = card.querySelector('.btn-notifications-olt');
            if (notifBtn) notifBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                openDeviceNotificationsWindow('olt', olt.id, olt.name);
            });

            const editBtn = card.querySelector('.btn-edit-olt');
            if (editBtn) editBtn.addEventListener('click', (e) => { e.stopPropagation(); requestEditOlt(olt.id); });

            const deleteBtn = card.querySelector('.btn-delete-olt');
            if (deleteBtn) deleteBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                if (confirm(`Delete OLT "${olt.name}"?`)) store.deleteOlt(olt.id);
            });
        }

        card.querySelector('.olt-name').textContent = olt.name;
        card.dataset.area = olt.area || '';
        if (canEdit) card.querySelector('.olt-ip').textContent = olt.ip;
        card.querySelector('.status-pill').style.backgroundColor = statusColor;
        card.querySelector('.olt-online').textContent = summary.onlineOnus;
        card.querySelector('.olt-offline').textContent = summary.offlineOnus;
        card.querySelector('.olt-weak').textContent = summary.weakSignalOnus;
    });
}
