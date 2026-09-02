import { store } from '../core/store.js';
import { openFormWindow } from '../components/windows.js';
import { openPingWindow } from '../components/pingTool.js';
import { showContextMenu } from '../components/contextMenu.js';
import { createDataTable } from '../components/dataTable.js';
import { hasAdminPrivileges } from '../utils/roles.js';

export function renderIpAddressesPage({ appView, routerId }) {
    if (!routerId) {
        appView.innerHTML = `<h3>Error: No Router ID provided.</h3>`;
        return;
    }

    const canEdit = hasAdminPrivileges(store.currentUser);

    appView.innerHTML = `
        <div class="container flex-col w-fill">
            <button id="btn-back-router" class="btn btn-muted w-hug mb-md">< Back to Router</button>

            <div class="wrapper justify-content flex-row mb-md">
                <h4 class="text-mono">IP Addresses</h4>
                ${canEdit ? '<button id="btn-add-ip" class="btn btn-primary text-small">Add IP Address</button>' : ''}
            </div>

            <!-- Controls container for tabs and pagination -->
            <div id="ip-controls" class="interface-controls flex-resp justify-content w-fill mb-md" style="align-items: center;"></div>

            <div class="table-container w-fill mb-md">
                <table class="data-table">
                    <thead>
                        <tr>
                            <th>Status</th>
                            <th>Address (CIDR)</th>
                            <th>Network</th>
                            <th>Comment</th>
                            <th class="align-right">Actions</th>
                        </tr>
                    </thead>
                    <tbody id="ip-table-body"></tbody>
                </table>
            </div>
        </div>
    `;

    const controlsEl = document.getElementById('ip-controls');

    const viewState = {
        activeGroup: null,
        currentPage: 1,
        itemsPerPage: 10
    };

    controlsEl.addEventListener('click', (e) => {
        const tabBtn = e.target.closest('.tab-btn');
        if (tabBtn) {
            viewState.activeGroup = tabBtn.getAttribute('data-group');
            viewState.currentPage = 1;
            updateView();
        }
        const prevBtn = e.target.closest('.prev-btn');
        if (prevBtn && !prevBtn.hasAttribute('disabled')) {
            viewState.currentPage = Math.max(1, viewState.currentPage - 1);
            updateView();
        }
        const nextBtn = e.target.closest('.next-btn');
        if (nextBtn && !nextBtn.hasAttribute('disabled')) {
            viewState.currentPage++;
            updateView();
        }
    });

    document.getElementById('btn-back-router').addEventListener('click', () => {
        window.location.hash = `#/router-details?id=${routerId}`;
    });

    document.getElementById('btn-add-ip')?.addEventListener('click', () => {
        openIpModal(routerId, null);
    });

    function buildRow() {
        return `
            <td class="flex-row" style="gap: 8px;">
                <div class="status-indicator"></div>
                <span class="dynamic-badge">D</span>
            </td>
            <td class="td-address" style="font-weight: 600; font-family: var(--font-mono);"></td>
            <td class="td-network" style="font-family: var(--font-mono); font-size: 13px;"></td>
            <td class="td-comment" style="color: var(--text-muted); font-size: 12px;"></td>
            <td class="td-actions table-actions">
                ${canEdit ? `
                    <button class="btn btn-muted btn-toggle-status"></button>
                    <button class="btn btn-muted btn-edit-ip">Edit</button>
                    <button class="btn btn-muted btn-danger btn-delete-ip">Del</button>
                ` : ''}
            </td>
        `;
    }

    function bindRow(tr, ipEntry) {
        tr.querySelector('.btn-toggle-status')?.addEventListener('click', () => {
            const currentIsDisabled = tr.querySelector('.btn-toggle-status').textContent.trim() === 'Enable';
            store.toggleIpAddressStatus(routerId, ipEntry['.id'], currentIsDisabled);
        });

        tr.querySelector('.btn-edit-ip')?.addEventListener('click', () => {
            const latestData = store.ipList.find(a => a['.id'] === ipEntry['.id']);
            openIpModal(routerId, latestData);
        });

        tr.querySelector('.btn-delete-ip')?.addEventListener('click', () => {
            const latestData = store.ipList.find(a => a['.id'] === ipEntry['.id']);
            if (confirm(`Delete IP Address '${latestData.address}'?`)) {
                store.removeIpAddress(routerId, ipEntry['.id']);
            }
        });

        tr.addEventListener('contextmenu', (e) => {
            const rawIp = ipEntry.address;
            if (!rawIp) return;
            const cleanIp = rawIp.split('/')[0];

            showContextMenu(e, [
                {
                    label: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="color: var(--text-muted);"><path d="M22 12h-4l-3 9L9 3l-3 9H2"></path></svg> Ping ${cleanIp}`,
                    action: () => openPingWindow({ mode: 'router', routerId, initialTarget: cleanIp })
                }
            ]);
        });
    }

    function updateRow(tr, ipEntry) {
        const isDisabled = ipEntry.disabled === 'true';
        const isDynamic = ipEntry.dynamic === 'true';
        const isInvalid = ipEntry.invalid === 'true';

        let statusColor = 'var(--status-up)';
        if (isDisabled) statusColor = 'var(--text-muted)';
        if (isInvalid) statusColor = 'var(--status-down)';

        tr.querySelector('.status-indicator').style.backgroundColor = statusColor;
        tr.querySelector('.td-address').textContent = ipEntry.address || '-';
        tr.querySelector('.td-network').textContent = ipEntry.network || '-';
        tr.querySelector('.td-comment').textContent = ipEntry.comment || '';

        const actionsContainer = tr.querySelector('.td-actions');
        const dynamicBadge = tr.querySelector('.dynamic-badge');

        if (isDynamic) {
            actionsContainer.classList.add('is-dimmed');
            dynamicBadge.classList.add('is-visible');
        } else {
            actionsContainer.classList.remove('is-dimmed');
            dynamicBadge.classList.remove('is-visible');
            const toggleButton = tr.querySelector('.btn-toggle-status');
            if (toggleButton) toggleButton.textContent = isDisabled ? 'Enable' : 'Disable';
        }
    }

    const tableConfig = {
        columns: 5,
        emptyMessage: 'No IP addresses found.',
        getId: (item) => item['.id'],
        getGroupKey: (item) => item._groupKey,
        groupLabel: (key) => `Interface: ${key}`,
        buildRow,
        bindRow,
        updateRow,
    };

    const dataTable = createDataTable({ tbody: document.getElementById('ip-table-body'), ...tableConfig });

    const updateView = () => {
        const data = store.ipList || [];
        const interfaces = store.routerDetails[routerId]?.interfaces;

        const ifaceMap = {};
        if (interfaces) {
            interfaces.forEach(i => {
                ifaceMap[i.name] = i.type;
            });
        }

        data.forEach(ipEntry => {
            const isDyn = ipEntry.dynamic === 'true';

            ipEntry._groupKey = ipEntry.interface || 'Unknown';

            if (isDyn) {
                ipEntry._tabKey = 'dynamic';
            } else {
                ipEntry._tabKey = ifaceMap[ipEntry.interface] || 'other';
            }
        });

        const tabs = [...new Set(data.map(i => i._tabKey))].sort();
        if (!tabs.includes(viewState.activeGroup) && tabs.length > 0) {
            viewState.activeGroup = tabs[0];
            viewState.currentPage = 1;
        }

        const tabData = data.filter(i => i._tabKey === viewState.activeGroup);
        const totalPages = Math.ceil(tabData.length / viewState.itemsPerPage) || 1;
        if (viewState.currentPage > totalPages) viewState.currentPage = totalPages;

        const controlsStateKey = `${tabs.join('-')}-${viewState.activeGroup}-${viewState.currentPage}-${totalPages}`;

        if (tabs.length > 0) {
            controlsEl.style.display = 'flex';

            if (controlsEl._lastStateKey !== controlsStateKey) {
                controlsEl.innerHTML = `
                    <div class="tabs flex-row" style="gap: 8px; flex-wrap: wrap;">
                        ${tabs.map(t => `<button class="btn ${t === viewState.activeGroup ? 'btn-primary' : 'btn-muted'} tab-btn text-small" data-group="${t}">${t.toUpperCase()}</button>`).join('')}
                    </div>
                    <div class="pagination flex-row items-center" style="gap: 8px;">
                        <button class="btn btn-muted prev-btn text-small" ${viewState.currentPage === 1 ? 'disabled' : ''}>&lt; Prev</button>
                        <span class="text-small text-muted">Page ${viewState.currentPage} of ${totalPages}</span>
                        <button class="btn btn-muted next-btn text-small" ${viewState.currentPage === totalPages ? 'disabled' : ''}>Next &gt;</button>
                    </div>
                `;
                controlsEl._lastStateKey = controlsStateKey;
            }
        } else {
            controlsEl.style.display = 'none';
            controlsEl._lastStateKey = null;
        }

        const startIndex = (viewState.currentPage - 1) * viewState.itemsPerPage;
        const endIndex = startIndex + viewState.itemsPerPage;
        const paginatedData = tabData.slice(startIndex, endIndex);

        dataTable.render(paginatedData);
    };

    store.init();
    store.subscribe(updateView);
    store.getIpAddress(routerId);
    store.getRouterDetail(routerId);

    return () => {
        store.unsubscribe(updateView);
    };
}

function openIpModal(routerId, ipData = null) {
    const isEdit = !!ipData;

    openFormWindow({
        title: isEdit ? 'Edit IP Address' : 'Add IP Address',
        fields: [
            { id: 'ip-id', type: 'hidden', value: isEdit ? ipData['.id'] : '' },
            { id: 'ip-address', label: 'Address (with subnet, e.g., 192.168.1.1/24)', placeholder: '192.168.1.1/24', value: isEdit ? ipData.address : '' },
            { id: 'ip-interface', label: 'Interface Name', placeholder: 'ether1', value: isEdit ? ipData.interface : '' },
            { id: 'ip-comment', label: 'Comment', value: isEdit ? (ipData.comment || '') : '' }
        ],
        onSave: (data) => {
            const payload = {
                address: data['ip-address'],
                interface: data['ip-interface'],
                comment: data['ip-comment']
            };

            if (!payload.address || !payload.interface) {
                alert("Address and Interface are required.");
                return false;
            }

            if (isEdit) {
                payload.id = data['ip-id'];
                store.editIpAddress(routerId, payload);
            } else {
                store.addIpAddress(routerId, payload);
            }
        }
    });
}
