import { store } from '../core/store.js';
import { openFormWindow } from '../components/windows.js';
import { openPingWindow } from '../components/pingTool.js';
import { showContextMenu } from '../components/contextMenu.js';
import { createDataTable } from '../components/dataTable.js';
import { renderFilterNav } from '../components/filterNav.js';
import { hasAdminPrivileges } from '../utils/roles.js';

export function renderPppoePage({ appView, routerId }) {
    if (!routerId) {
        appView.innerHTML = `<h3>Error: No Router ID provided.</h3>`;
        return;
    }

    const canEdit = hasAdminPrivileges(store.currentUser);

    appView.innerHTML = `
        <div class="container flex-col w-fill">
            <button id="btn-back-router" class="btn btn-muted w-hug mb-md">< Back to Router</button>

            <div class="wrapper justify-content flex-row mb-md">
                <h4 class="text-mono">PPPoE Secrets</h4>
                ${canEdit ? '<button id="btn-add-pppoe" class="btn btn-primary text-small">Add Account</button>' : ''}
            </div>

            <div class="flex-resp w-fill" style="gap: var(--space-md);">
                <div id="pppoe-filter-nav"></div>

                <div class="table-container w-fill">
                    <table class="data-table">
                        <thead>
                            <tr>
                                <th>Status</th>
                                <th>Name</th>
                                <th>Assigned IP</th>
                                <th>Caller ID</th>
                                <th>Uptime</th>
                                <th>Last Logged Out</th>
                                <th class="align-right">Actions</th>
                            </tr>
                        </thead>
                        <tbody id="pppoe-table-body"></tbody>
                    </table>
                </div>
            </div>
        </div>
    `;

    document.getElementById('btn-back-router').addEventListener('click', () => {
        window.location.hash = `#/router-details?id=${routerId}`;
    });

    document.getElementById('btn-add-pppoe')?.addEventListener('click', () => {
        openPppoeModal(routerId, null);
    });

    const table = createDataTable({
        tbody: document.getElementById('pppoe-table-body'),
        columns: 7,
        emptyMessage: 'No PPPoE accounts found.',
        getId: (item) => item['.id'],
        getGroupKey: (item) => item.profile || 'default',
        groupLabel: (key) => `Profile: ${key}`,

        buildRow: () => `
            <td><div class="status-indicator"></div></td>
            <td class="td-name" style="font-weight: 600;"></td>
            <td class="td-ip" style="font-family: var(--font-mono); font-size: 13px;"></td>
            <td class="td-caller-id" style="font-family: var(--font-mono); font-size: 13px;"></td>
            <td class="td-uptime" style="font-family: var(--font-mono); font-size: 13px; color: var(--text-primary);"></td>
            <td class="td-last-out" style="color: var(--text-muted); font-size: 12px;"></td>
            <td class="table-actions" style="display: flex; gap: 4px; justify-content: flex-end;">
                ${canEdit ? `
                    <button class="btn btn-muted btn-toggle-status btn-desktop-only"></button>
                    <button class="btn btn-muted btn-edit-pppoe btn-desktop-only">Edit</button>
                    <button class="btn btn-muted btn-danger btn-delete-pppoe btn-desktop-only">Del</button>
                ` : ''}
                <button class="btn btn-mobile-menu btn-muted" style="padding: 4px; border: none; background: transparent; cursor: pointer;">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="1"></circle><circle cx="12" cy="5" r="1"></circle><circle cx="12" cy="19" r="1"></circle></svg>
                </button>
            </td>
        `,

        bindRow: (tr, account) => {
            tr.querySelector('.btn-toggle-status')?.addEventListener('click', (e) => {
                e.stopPropagation();
                const latestData = (store.pppoeList[routerId] || []).find(a => a['.id'] === account['.id']);
                const currentIsDisabled = latestData.disabled === 'true';
                store.togglePppoeStatus(routerId, account['.id'], currentIsDisabled);
            });

            tr.querySelector('.btn-edit-pppoe')?.addEventListener('click', (e) => {
                e.stopPropagation();
                const latestData = (store.pppoeList[routerId] || []).find(a => a['.id'] === account['.id']);
                openPppoeModal(routerId, latestData);
            });

            tr.querySelector('.btn-delete-pppoe')?.addEventListener('click', (e) => {
                e.stopPropagation();
                const latestData = (store.pppoeList[routerId] || []).find(a => a['.id'] === account['.id']);
                if (confirm(`Delete PPPoE account '${latestData.name}'?`)) {
                    store.removePppoe(routerId, account['.id']);

                    const activeConn = (store.pppActive[routerId] || []).find(active => active.name === latestData.name);
                    if (activeConn) store.kickPppoe(routerId, activeConn['.id']);
                }
            });

            const triggerMenu = (e) => {
                const latestData = (store.pppoeList[routerId] || []).find(a => a['.id'] === account['.id']);
                if (!latestData) return;

                const targetIp = latestData['remote-address'];
                const isDisabled = latestData.disabled === 'true';
                const activeConn = (store.pppActive[routerId] || []).find(active => active.name === latestData.name);

                const menuItems = [];

                if (canEdit) {
                    menuItems.push({
                        label: isDisabled
                            ? `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--status-up)" stroke-width="2" style="margin-right:8px;"><polyline points="20 6 9 17 4 12"></polyline></svg> Enable Account`
                            : `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--status-down)" stroke-width="2" style="margin-right:8px;"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg> Disable Account`,
                        action: () => store.togglePppoeStatus(routerId, latestData['.id'], isDisabled)
                    }, {
                        label: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="margin-right:8px;"><polygon points="16 3 21 8 8 21 3 21 3 16 16 3"></polygon></svg> Edit Account`,
                        action: () => openPppoeModal(routerId, latestData)
                    });
                }

                if (canEdit && activeConn) {
                    menuItems.push({
                        label: `<span style="color: var(--status-down); display:flex; align-items:center;"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="margin-right:8px;"><polygon points="7.86 2 16.14 2 22 7.86 22 16.14 16.14 22 7.86 22 2 16.14 2 7.86 7.86 2"></polygon><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg> Disconnect Active Session</span>`,
                        action: () => {
                            if (confirm(`Kick ${latestData.name} off the network immediately?`)) {
                                store.kickPppoe(routerId, activeConn['.id']);
                            }
                        }
                    });
                }

                if (targetIp) {
                    menuItems.push({
                        label: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="margin-right:8px;"><path d="M22 12h-4l-3 9L9 3l-3 9H2"></path></svg> Ping Target (${targetIp})`,
                        action: () => openPingWindow({ mode: 'router', routerId, initialTarget: targetIp })
                    });
                }

                if (canEdit) {
                    menuItems.push({
                        label: `<span style="color: var(--status-down); display:flex; align-items:center;"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="margin-right:8px;"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg> Delete Account</span>`,
                        action: () => {
                            if (confirm(`Delete PPPoE account '${latestData.name}'?`)) {
                                store.removePppoe(routerId, latestData['.id']);
                                if (activeConn) store.kickPppoe(routerId, activeConn['.id']);
                            }
                        }
                    });
                }

                showContextMenu(e, menuItems);
            };

            tr.addEventListener('contextmenu', triggerMenu);
            tr.querySelector('.btn-mobile-menu').addEventListener('click', (e) => {
                e.stopPropagation();
                triggerMenu(e);
            });
        },

        updateRow: (tr, account) => {
            const isDisabled = account.disabled === 'true';
            const activeConn = (store.pppActive[routerId] || []).find(active => active.name === account.name);
            const isActive = !!activeConn;
            const statusColor = isDisabled ? 'var(--status-down)' : (isActive ? 'var(--status-up)' : 'var(--text-muted)');

            const lastOutRaw = account['last-logged-out'];
            const lastOutDisplay = (lastOutRaw && lastOutRaw.includes('1970')) ? 'Never' : (lastOutRaw || 'Never');

            tr.querySelector('.status-indicator').style.backgroundColor = statusColor;
            tr.querySelector('.td-name').textContent = account.name || '-';
            tr.querySelector('.td-ip').textContent = account['remote-address'] || 'Dynamic';
            tr.querySelector('.td-caller-id').textContent = isActive ? (activeConn['caller-id'] || '-') : '-';
            tr.querySelector('.td-uptime').textContent = isActive ? activeConn.uptime : '-';
            tr.querySelector('.td-last-out').textContent = lastOutDisplay;
            const toggleButton = tr.querySelector('.btn-toggle-status');
            if (toggleButton) toggleButton.textContent = isDisabled ? 'Enable' : 'Disable';
        },
    });

    const navEl = document.getElementById('pppoe-filter-nav');

    let activeFilter = 'all';
    let lastPppoeState = '';
    let lastActiveState = '';
    let lastFilterKey = null;

    function filterAccounts(list, activeList) {
        if (activeFilter === 'all') return list;
        return list.filter(account => {
            const isOnline = activeList.some(a => a.name === account.name);
            return activeFilter === 'online' ? isOnline : !isOnline;
        });
    }

    const updateView = () => {
        const currentList = store.pppoeList[routerId] || [];
        const currentActive = store.pppActive[routerId] || [];

        const currentPppoeState = JSON.stringify(currentList);
        const currentActiveState = JSON.stringify(currentActive);

        const onlineCount = currentList.filter(a => currentActive.some(x => x.name === a.name)).length;

        renderFilterNav(navEl, {
            options: [
                { key: 'online', label: 'Online', count: onlineCount },
                { key: 'offline', label: 'Offline', count: currentList.length - onlineCount },
                { key: 'all', label: 'All', count: currentList.length },
            ],
            activeKey: activeFilter,
            onSelect: (key) => {
                if (key === activeFilter) return;
                activeFilter = key;
                lastFilterKey = null;
                updateView();
            }
        });

        if (currentPppoeState !== lastPppoeState || currentActiveState !== lastActiveState || lastFilterKey !== activeFilter) {
            table.render(filterAccounts(currentList, currentActive));
            lastPppoeState = currentPppoeState;
            lastActiveState = currentActiveState;
            lastFilterKey = activeFilter;
        }
    };

    store.init();
    store.subscribe(updateView);
    store.getPppoe(routerId);
    store.getPppProfiles(routerId);
    store.getPppActive(routerId);

    return () => {
        store.unsubscribe(updateView);
    };
}

export function openPppoeModal(routerId, accountData = null, { prefillName = '' } = {}) {
    const isEdit = !!accountData;

    const profileOptions = (store.pppProfiles[routerId] || []).map(p => ({
        value: p.name,
        label: p.name
    }));

    if (profileOptions.length === 0) {
        profileOptions.push({ value: 'default', label: 'default' });
    }

    openFormWindow({
        title: isEdit ? 'Edit PPPoE Account' : 'Add PPPoE Account',
        mobileBehavior: 'modal',
        fields: [
            { id: 'pppoe-id', type: 'hidden', value: isEdit ? accountData['.id'] : '' },
            { id: 'pppoe-name', label: 'Name (User)', value: isEdit ? accountData.name : prefillName },
            { id: 'pppoe-pass', label: 'Password', placeholder: isEdit ? '(Leave blank to keep current)' : 'Required', value: '' },
            { id: 'pppoe-profile', type: 'select', label: 'Profile', options: profileOptions, value: isEdit ? (accountData.profile || 'default') : 'default' },
            { id: 'pppoe-service', type: 'select', label: 'Service Type', options: [{ value: 'any', label: 'Any' }, { value: 'pppoe', label: 'PPPoE' }], value: isEdit ? (accountData.service || 'pppoe') : 'pppoe' },
            { id: 'pppoe-ip', label: 'Static IP (Remote Address)', placeholder: 'Leave blank for dynamic', value: isEdit ? (accountData['remote-address'] || '') : '' },
            { id: 'pppoe-limit', label: 'Rate Limit / IP Queue (Rx/Tx)', placeholder: 'e.g. 10M/20M', value: isEdit ? (accountData['rate-limit'] || '') : '' },
            { id: 'pppoe-comment', label: 'Comment', value: isEdit ? accountData.comment : '' }
        ],
        onSave: (data) => {
            const payload = {
                name: data['pppoe-name'],
                profile: data['pppoe-profile'],
                service: data['pppoe-service'],
                comment: data['pppoe-comment']
            };

            if (data['pppoe-pass'].trim() !== '') payload.password = data['pppoe-pass'];
            if (data['pppoe-ip'].trim() !== '') payload['remote-address'] = data['pppoe-ip'];
            if (data['pppoe-limit'].trim() !== '') payload['rate-limit'] = data['pppoe-limit'];

            if (isEdit) {
                payload.id = data['pppoe-id'];
                store.editPppoe(routerId, payload);
            } else {
                if (!payload.password) { alert("A password is required for new accounts."); return false; }
                store.addPppoe(routerId, payload);
            }
        }
    });
}
