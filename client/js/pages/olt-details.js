import { store } from '../core/store.js';
import { getStatusColor, formatMac } from '../utils/formatters.js';
import { createDataTable } from '../components/dataTable.js';
import { renderFilterNav } from '../components/filterNav.js';
import { createWindow } from '../components/windows.js';
import { createLocationPicker } from '../components/locationPicker.js';
import { showContextMenu } from '../components/contextMenu.js';
import { canEditTopology, hasAdminPrivileges } from '../utils/roles.js';
import { oltSsh } from '../utils/oltSsh.js';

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

export function renderOltDetailsPage({ appView, routerId: oltId }) {
    if (!oltId) {
        appView.innerHTML = `<h3>Error: No OLT ID provided.</h3>`;
        return () => {};
    }

    const canManage = canEditTopology(store.currentUser);
    const canManagePppoe = hasAdminPrivileges(store.currentUser);
    const isTouchDevice = (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) || navigator.maxTouchPoints > 0;

    const VIEW_STATE_KEY = `oltDetailsView:${oltId}`;

    function loadViewState() {
        let saved = {};
        try { saved = JSON.parse(localStorage.getItem(VIEW_STATE_KEY) || '{}'); } catch {  }
        return {
            filterMode: ['pon', 'area'].includes(saved.filterMode) ? saved.filterMode : 'pon',
            activeFilter: ['offline', 'weak', 'all'].includes(saved.activeFilter) ? saved.activeFilter : 'all',
            selectedPon: typeof saved.selectedPon === 'string' ? saved.selectedPon : 'all',
            selectedArea: typeof saved.selectedArea === 'string' ? saved.selectedArea : 'all',
            selectedOdp: typeof saved.selectedOdp === 'string' ? saved.selectedOdp : 'all',
            searchTerm: typeof saved.searchTerm === 'string' ? saved.searchTerm : '',
        };
    }

    function saveViewState() {
        try {
            localStorage.setItem(VIEW_STATE_KEY, JSON.stringify({
                filterMode, activeFilter, selectedPon, selectedArea, selectedOdp, searchTerm,
            }));
        } catch {  }
    }

    let { filterMode, activeFilter, selectedPon, selectedArea, selectedOdp, searchTerm } = loadViewState();

    if (!canManage) filterMode = 'area';

    let oltAreas = [];
    let odpsByArea = {};

    async function loadTopologyMeta() {
        try {
            const { areas } = await request(`/api/topology/olts/${oltId}/areas`);
            oltAreas = areas;
            const lists = await Promise.all(
                areas.map(a => request(`/api/topology/areas/${a.id}/odps`))
            );
            odpsByArea = {};
            areas.forEach((a, i) => { odpsByArea[a.id] = lists[i].odps; });
        } catch (err) {
            console.error('Failed to load topology metadata for', oltId, err);
        }
    }

    function buildOdpPickerOptions() {
        const options = [{ value: '', label: 'Unassigned' }];
        oltAreas.forEach(area => {
            (odpsByArea[area.id] || []).forEach(odp => {
                options.push({ value: String(odp.id), label: `${area.name} / ${odp.name}` });
            });
        });
        options.push({ value: '__new_odp__', label: '+ Create new ODP...' });
        return options;
    }

    function openAssignFlow(onuIndexes) {
        let currentPicker = null;

        const setCurrentPicker = (picker) => {
            if (currentPicker && currentPicker !== picker) currentPicker.destroy();
            currentPicker = picker;
        };

        const win = createWindow({
            title: onuIndexes.length > 1 ? `Assign ${onuIndexes.length} ONUs to ODP` : 'Assign ONU to ODP',
            extraClass: 'win-form',
            width: 460,
            onClose: () => currentPicker?.destroy(),
        });

        renderAssignStep(win, onuIndexes, setCurrentPicker);
    }

    function renderAssignStep(win, onuIndexes, setCurrentPicker) {
        setCurrentPicker(null);

        win.el.querySelector('.win-header-title').textContent =
            onuIndexes.length > 1 ? `Assign ${onuIndexes.length} ONUs to ODP` : 'Assign ONU to ODP';

        win.body.innerHTML = `
            <div class="win-form-scroll" style="max-height: 60vh; overflow-y: auto; overflow-x: hidden; padding-right: 8px;">
                <div class="input-group mb-sm w-fill">
                    <label class="text-small text-muted mb-xs" style="display:block;">ODP</label>
                    <select class="input-field w-fill step-odp-select">
                        ${buildOdpPickerOptions().map(o => `<option value="${o.value}">${escapeAttr(o.label)}</option>`).join('')}
                    </select>
                </div>
                <div class="step-error auth-error" role="alert"></div>
            </div>
            <div class="flex-row justify-end mt-sm" style="gap: 12px; width: 100%; padding-top: 12px; border-top: 1px solid var(--border-color); flex-shrink: 0;">
                <button type="button" class="btn btn-muted step-cancel">Cancel</button>
                <button type="button" class="btn btn-primary step-assign">Assign</button>
            </div>
        `;

        const select = win.body.querySelector('.step-odp-select');
        const errorEl = win.body.querySelector('.step-error');

        win.body.querySelector('.step-cancel').addEventListener('click', win.close);

        select.addEventListener('change', () => {
            if (select.value === '__new_odp__') {
                renderNewOdpStep(win, onuIndexes, setCurrentPicker);
            }
        });

        win.body.querySelector('.step-assign').addEventListener('click', () => {
            if (select.value === '__new_odp__') return;
            const odpId = select.value === '' ? null : Number(select.value);
            doAssign(win, onuIndexes, odpId, errorEl);
        });
    }

    async function doAssign(win, onuIndexes, odpId, errorEl) {
        try {
            if (onuIndexes.length === 1) {
                await request(`/api/topology/olts/${oltId}/onus/${encodeURIComponent(onuIndexes[0])}`, {
                    method: 'PATCH',
                    body: JSON.stringify({ odpId }),
                });
            } else {
                await request(`/api/topology/olts/${oltId}/onus/bulk-assign`, {
                    method: 'POST',
                    body: JSON.stringify({ onuIndexes, odpId }),
                });
            }

            clearSelection();
            store.getOltDetail(oltId);
            win.close();
        } catch (err) {
            errorEl.textContent = err.message;
        }
    }

    function renderNewOdpStep(win, onuIndexes, setCurrentPicker) {
        win.el.querySelector('.win-header-title').textContent = 'Create New ODP';

        const areaOptions = oltAreas.map(a => ({ value: String(a.id), label: a.name }));
        areaOptions.push({ value: '__new_area__', label: '+ Create new Area...' });

        const initialAreaValue = oltAreas.length > 0 ? areaOptions[0].value : '__new_area__';

        win.body.innerHTML = `
            <div class="win-form-scroll" style="max-height: 60vh; overflow-y: auto; overflow-x: hidden; padding-right: 8px;">
                <div class="input-group mb-sm w-fill">
                    <label class="text-small text-muted mb-xs" style="display:block;">Area</label>
                    <select class="input-field w-fill step-area-select">
                        ${areaOptions.map(o => `<option value="${o.value}" ${o.value === initialAreaValue ? 'selected' : ''}>${escapeAttr(o.label)}</option>`).join('')}
                    </select>
                </div>

                <div class="step-new-area-fields flex-col mb-sm" style="gap:8px; display:none; padding:8px; border:1px solid var(--border-color); border-radius:var(--radius-md);">
                    <div class="input-group w-fill">
                        <label class="text-small text-muted mb-xs" style="display:block;">New Area Name</label>
                        <input type="text" class="input-field w-fill step-area-name">
                    </div>
                    <div class="input-group w-fill">
                        <label class="text-small text-muted mb-xs" style="display:block;">New Area Description</label>
                        <input type="text" class="input-field w-fill step-area-description">
                    </div>
                </div>

                <div class="input-group mb-sm w-fill">
                    <label class="text-small text-muted mb-xs" style="display:block;">ODP Name</label>
                    <input type="text" class="input-field w-fill step-odp-name">
                </div>

                <div class="input-group mb-sm w-fill">
                    <label class="text-small text-muted mb-xs" style="display:block;">Description</label>
                    <input type="text" class="input-field w-fill step-odp-description">
                </div>

                <div class="input-group mb-sm w-fill">
                    <label class="text-small text-muted mb-xs" style="display:block;">Location</label>
                    <div class="step-location-picker"></div>
                </div>

                <div class="step-error auth-error" role="alert"></div>
            </div>

            <div class="flex-row justify-content mt-sm" style="width: 100%; padding-top: 12px; border-top: 1px solid var(--border-color); flex-shrink: 0;">
                <button type="button" class="btn btn-muted step-back">&lt; Back</button>
                <div class="flex-row" style="gap:8px;">
                    <button type="button" class="btn btn-muted step-cancel">Cancel</button>
                    <button type="button" class="btn btn-primary step-create">Create &amp; Assign</button>
                </div>
            </div>
        `;

        const areaSelect = win.body.querySelector('.step-area-select');
        const newAreaFields = win.body.querySelector('.step-new-area-fields');
        const areaNameInput = win.body.querySelector('.step-area-name');
        const areaDescInput = win.body.querySelector('.step-area-description');
        const odpNameInput = win.body.querySelector('.step-odp-name');
        const odpDescInput = win.body.querySelector('.step-odp-description');
        const errorEl = win.body.querySelector('.step-error');

        const picker = createLocationPicker({ latitude: null, longitude: null });
        win.body.querySelector('.step-location-picker').appendChild(picker.element);
        setCurrentPicker(picker);

        const syncNewAreaFieldsVisibility = () => {
            newAreaFields.style.display = areaSelect.value === '__new_area__' ? 'flex' : 'none';
        };

        syncNewAreaFieldsVisibility();
        areaSelect.addEventListener('change', syncNewAreaFieldsVisibility);

        win.body.querySelector('.step-back').addEventListener('click', () => renderAssignStep(win, onuIndexes, setCurrentPicker));
        win.body.querySelector('.step-cancel').addEventListener('click', win.close);

        win.body.querySelector('.step-create').addEventListener('click', async () => {
            const creatingNewArea = areaSelect.value === '__new_area__';
            const odpName = odpNameInput.value.trim();

            if (!odpName) {
                errorEl.textContent = 'ODP name is required.';
                return;
            }

            let areaId = areaSelect.value;

            if (creatingNewArea) {
                const areaName = areaNameInput.value.trim();

                if (!areaName) {
                    errorEl.textContent = 'New area name is required.';
                    return;
                }

                try {
                    const { area } = await request(`/api/topology/olts/${oltId}/areas`, {
                        method: 'POST',
                        body: JSON.stringify({
                            name: areaName,
                            description: areaDescInput.value.trim() || null
                        }),
                    });

                    oltAreas = [...oltAreas, area];
                    odpsByArea[area.id] = [];
                    areaId = area.id;
                } catch (err) {
                    errorEl.textContent = err.message;
                    return;
                }
            }

            const { latitude, longitude } = picker.getValue();

            try {
                const { odp } = await request(`/api/topology/areas/${areaId}/odps`, {
                    method: 'POST',
                    body: JSON.stringify({
                        name: odpName,
                        description: odpDescInput.value.trim() || null,
                        latitude,
                        longitude,
                    }),
                });

                odpsByArea[areaId] = [...(odpsByArea[areaId] || []), odp];
                await doAssign(win, onuIndexes, odp.id, errorEl);
            } catch (err) {
                errorEl.textContent = err.message;
            }
        });
    }

    appView.innerHTML = `
        <div class="container flex-col">
            <div class="flex-row justify-content w-fill" style="align-items:center; gap:8px;">
                <button id="btn-back" class="btn btn-muted w-hug">&lt; Back to Dashboard</button>
                <div class="flex-row" style="gap:8px;">
                    ${canManagePppoe ? '<button id="btn-save-flash" class="btn w-hug" style="display:none; background-color:var(--status-down); color:#fff; position:relative;">Save to Flash <span id="unsaved-badge" style="display:none; position:absolute; top:-6px; right:-6px; background:#ff4444; border:2px solid var(--bg-surface); border-radius:10px; padding:1px 6px; font-size:10px; font-weight:bold;">0</span></button>' : ''}
                    ${canManagePppoe ? '<button id="btn-open-config-log" class="btn btn-primary w-hug" style="display:none;">Config log</button>' : ''}
                    ${canManagePppoe ? '<button id="btn-open-discovery" class="btn btn-primary w-hug" style="display:none;">New ONUs</button>' : ''}
                    ${canManagePppoe ? '<button id="btn-open-bindings" class="btn btn-primary w-hug">Bindings</button>' : ''}
                    ${canManagePppoe ? '<button id="btn-open-pon-parameters" class="btn btn-primary w-hug">PON Parameters</button>' : ''}
                </div>
            </div>

            <div class="card-box flex-row">
                <div class="wrapper identity-wrapper w-hug flex-row">
                    <div id="olt-detail-status" class="status-pill h-fill"></div>
                    <div class="flex-col">
                        <span id="olt-detail-name" class="text-base text-mono text-truncate">Loading...</span>
                        <span id="olt-detail-ip" class="text-muted text-small"></span>
                    </div>
                </div>

                <div class="metrics-container flex-resp">
                    <span id="olt-detail-online" class="text-muted text-small"></span>
                    <span id="olt-detail-offline" class="text-muted text-small"></span>
                    <span id="olt-detail-weak" class="text-muted text-small"></span>
                    <span class="text-muted text-small" style="margin-left: 12px; border-left: 1px solid var(--border-color); padding-left: 12px;">CPU: <strong id="olt-detail-cpu">-</strong></span>
                    <span class="text-muted text-small">RAM: <strong id="olt-detail-ram">-</strong></span>
                    <span class="text-muted text-small">Uptime: <strong id="olt-detail-uptime">-</strong></span>
                </div>
            </div>

            <div id="reboot-alert-banner" class="text-small" style="display:none; color:#fff; background-color:var(--status-down); padding:10px 14px; border-radius:var(--radius-md); margin-bottom:12px; cursor:pointer; box-shadow: 0 2px 8px rgba(0,0,0,0.2);">
                <div class="flex-row" style="align-items:center; gap:8px;">
                    <span style="font-size: 16px;">!!!</span>
                    <div class="flex-col">
                        <strong>CRITICAL: OLT Unexpected Reboot Detected</strong> 
                        <span id="reboot-alert-text">Pending changes were lost from RAM. Click here to recover and re-apply them.</span>
                    </div>
                </div>
            </div>

            <div id="onu-error-banner" class="text-small" style="display:none; color:var(--status-down); padding:6px 0;"></div>

            <div class="wrapper flex-col w-fill">
                <div class="head-container flex-row justify-content w-fill mb-sm" style="align-items:center;">
                    <h4 class="text-base text-mono text-shadow">ONUs</h4>
                    <div class="flex-row" style="gap:6px;">
                        ${canManage ? '<button id="btn-filter-mode-pon" class="btn text-small">PON</button>' : ''}
                        <button id="btn-filter-mode-area" class="btn text-small">Area</button>
                        ${canManage ? '<button id="btn-open-topology" class="btn text-small">Topology</button>' : ''}
                    </div>
                </div>

                <div class="flex-resp w-fill" style="gap: var(--space-md);">
                    <div class="flex-col" style="gap:8px;">
                        <div id="onu-area-nav"></div>
                    </div>

                    <div class="table-container">
                        <div id="onu-bulk-bar" class="flex-row" style="display:none; position:fixed; left:50%; bottom:24px; transform:translateX(-50%); align-items:center; gap:10px; padding:10px 16px; background:var(--bg-surface); border-radius:var(--radius-md); border:1px solid var(--border-color); box-shadow:0 4px 16px rgba(0,0,0,0.25); z-index:200;">
                            <span id="onu-bulk-count" class="text-small"></span>
                            <button id="btn-bulk-assign" class="btn btn-primary text-small">Assign to ODP...</button>
                            ${canManagePppoe ? '<button id="btn-bulk-delete" class="btn text-small" style="background-color:var(--status-down); color:#fff;">Delete ONUs</button>' : ''}
                            <button id="btn-bulk-clear" class="btn btn-muted text-small">Clear selection</button>
                        </div>

                        <div class="flex-row" style="padding:10px 10px 0; gap:8px;">
                            <input id="onu-search" type="text" class="input-field h-fill" placeholder="Search by name, serial, or MAC..." style="margin-bottom: var(--space-sm); width: 100%;">
                            <select id="pon-filter" class="input-field" style="margin-bottom: var(--space-sm); width:200px;">
                                <option value="all">All PONs</option>
                            </select>
                            <select id="odp-filter" class="input-field" style="display:none; margin-bottom: var(--space-sm); width:220px;">
                                <option value="all">All ODPs</option>
                            </select>
                        </div>

                        <!-- Filter Nav Bar & Delete Button -->
                        <div class="flex-row justify-content w-fill" style="padding:0 10px 10px; align-items:center;">
                            <div id="onu-filter-nav" style="gap:8px;"></div>
                            ${canManagePppoe ? '<button id="btn-delete-selected" class="btn text-small" style="display:none; margin-left:auto; background-color:var(--status-down); color:#fff;">Delete Selected</button>' : ''}
                        </div>

                        <table class="data-table">
                            <thead>
                                <tr>
                                    ${canManage ? '<th class="td-select"><input type="checkbox" id="onu-select-all"></th>' : ''}
                                    <th>PON</th>
                                    <th>ONU ID</th>
                                    <th>ONU</th>
                                    <th>Status</th>
                                    <th>RX</th>
                                    <th>TX</th>
                                    <th>Serial</th>
                                    <th>MAC Address</th>
                                    <th>Area</th>
                                    <th>ODP</th>
                                </tr>
                            </thead>
                            <tbody id="onu-table-body"></tbody>
                        </table>
                    </div>
                </div>
            </div>
        </div>
    `;

    const errorEl = document.getElementById('onu-error-banner');

    const showError = (message = '') => {
        errorEl.textContent = message;
        errorEl.style.display = message ? 'block' : 'none';
    };

    const selected = new Set();
    let anchor = null;
    let visibleOrder = [];

    function clearSelection() {
        selected.clear();
        anchor = null;
        renderSelectionUI();
    }

    function toggleSelected(idx) {
        if (selected.has(idx)) selected.delete(idx);
        else selected.add(idx);
        anchor = idx;
    }

    function renderSelectionUI() {
        document.querySelectorAll('#onu-table-body tr[data-row-id]').forEach(tr => {
            const isSelected = selected.has(tr.getAttribute('data-row-id'));
            tr.classList.toggle('is-selected', isSelected);

            const checkbox = tr.querySelector('.row-select-checkbox');
            if (checkbox) checkbox.checked = isSelected;
        });

        const selectAll = document.getElementById('onu-select-all');

        if (selectAll) {
            const visibleSelectedCount = visibleOrder.filter(idx => selected.has(idx)).length;
            selectAll.checked = visibleOrder.length > 0 && visibleSelectedCount === visibleOrder.length;
            selectAll.indeterminate = visibleSelectedCount > 0 && visibleSelectedCount < visibleOrder.length;
        }

        const bar = document.getElementById('onu-bulk-bar');
        const btnDeleteSelected = document.getElementById('btn-delete-selected');

        if (canManage && selected.size > 0) {
            bar.style.display = 'flex';
            document.getElementById('onu-bulk-count').textContent = `${selected.size} selected`;
            
            if (btnDeleteSelected) {
                btnDeleteSelected.style.display = '';
                btnDeleteSelected.textContent = `Delete Selected (${selected.size})`;
            }
        } else {
            bar.style.display = 'none';
            if (btnDeleteSelected) {
                btnDeleteSelected.style.display = 'none';
            }
        }
    }

    async function handleBulkDelete() {
        if (selected.size === 0) return;
        const targets = Array.from(selected);
        const count = targets.length;

        if (!confirm(`Are you sure you want to delete ${count} selected ONU(s) from the OLT? This removes them from the running config; use "Save to Flash" afterwards to make it permanent.`)) {
            return;
        }

        showError('Deleting selected ONUs from OLT...');
        let successCount = 0;
        let failCount = 0;

        for (const onuIndex of targets) {
            try {
                const res = await oltSsh('olt-remove-onu', { oltId, onuIndex }, { timeoutMs: 120000 });
                if (res.result?.status === 'success' || res.result?.status === 'applied_unsaved') {
                    successCount++;
                } else {
                    failCount++;
                }
            } catch (err) {
                failCount++;
            }
        }

        clearSelection();
        store.getOltDetail(oltId);

        if (failCount > 0) {
            showError(`Bulk removal completed: ${successCount} removed, ${failCount} failed.`);
        } else {
            showError('');
        }
    }

    function handleRowClick(e, onu) {
        if (e.target.closest('select, button, a, input')) return;

        const idx = onu.index;

        if (e.shiftKey && anchor != null) {
            const from = visibleOrder.indexOf(anchor);
            const to = visibleOrder.indexOf(idx);

            if (from !== -1 && to !== -1) {
                const [lo, hi] = from < to ? [from, to] : [to, from];

                selected.clear();
                visibleOrder.slice(lo, hi + 1).forEach(i => selected.add(i));
            }
        } else if (e.ctrlKey || e.metaKey) {
            toggleSelected(idx);
        } else {
            selected.clear();
            selected.add(idx);
            anchor = idx;
        }

        renderSelectionUI();
    }

    document.getElementById('onu-select-all')?.addEventListener('change', (e) => {
        if (e.target.checked) visibleOrder.forEach(idx => selected.add(idx));
        else visibleOrder.forEach(idx => selected.delete(idx));

        renderSelectionUI();
    });

    const table = createDataTable({
        tbody: document.getElementById('onu-table-body'),
        columns: canManage ? 11 : 10,
        emptyMessage: 'No ONUs detected yet -- the OLT may still be completing its first poll.',
        getId: (onu) => onu.index,

        buildRow: () => `
            ${canManage ? '<td class="td-select"><input type="checkbox" class="row-select-checkbox"></td>' : ''}
            <td class="td-pon"></td>
            <td class="td-onu-id"></td>
            <td class="td-name"><span class="text-truncate"></span></td>
            <td class="td-status"></td>
            <td class="td-rx"></td>
            <td class="td-tx"></td>
            <td class="td-serial"></td>
            <td class="td-mac"></td>
            <td class="td-area"><span class="text-truncate"></span></td>
            <td class="td-odp"><span class="text-truncate"></span></td>
        `,

        bindRow: (tr, onu) => {
            tr.style.cursor = 'pointer';

            tr.addEventListener('click', (e) => {
                if (!canManage) return;
                handleRowClick(e, onu);
            });

            tr.addEventListener('dblclick', (e) => {
                if (e.target.closest('select, button, a, input')) return;
                window.location.hash = `#/olt/${oltId}/onu/${encodeURIComponent(onu.index)}`;
            });

            tr.querySelector('.row-select-checkbox')?.addEventListener('change', (e) => {
                if (e.target.checked) selected.add(onu.index);
                else selected.delete(onu.index);

                anchor = onu.index;
                renderSelectionUI();
            });

            tr.addEventListener('contextmenu', (e) => {
                if (!canManage) return;
                if (isTouchDevice) return;

                if (!selected.has(onu.index)) {
                    selected.clear();
                    selected.add(onu.index);
                    anchor = onu.index;
                    renderSelectionUI();
                }

                const targets = Array.from(selected);

                showContextMenu(e, [
                    {
                        label: `Assign to ODP${targets.length > 1 ? ` (${targets.length} ONUs)` : ''}`,
                        action: () => openAssignFlow(targets),
                    },
                    {
                        label: `Delete ONU${targets.length > 1 ? `s (${targets.length})` : ''}`,
                        action: () => handleBulkDelete(),
                    }
                ]);
            });
        },

        updateRow: (tr, onu) => {
            const weak = onu.status === 'online' && onu.rxPowerDbm != null && onu.rxPowerDbm < -27;

            const nameEl = tr.querySelector('.td-name .text-truncate');
            nameEl.textContent = onu.name ?? '-';
            nameEl.title = onu.name ?? '';

            const areaEl = tr.querySelector('.td-area .text-truncate');
            areaEl.textContent = onu.areaName ?? '-';
            areaEl.title = onu.areaName ?? '';

            const odpEl = tr.querySelector('.td-odp .text-truncate');
            odpEl.textContent = onu.odpName ?? '-';
            odpEl.title = onu.odpName ?? '';

            tr.querySelector('.td-pon').textContent = onu.ponLabel ?? onu.ponId ?? '-';
            tr.querySelector('.td-onu-id').textContent = onu.onuId ?? '-';
            tr.querySelector('.td-serial').textContent = onu.displaySerial ?? '-';

            tr.querySelector('.td-status').innerHTML =
                `<span style="color:${getStatusColor(onu.status === 'online' ? 'connected' : 'disconnected')}">${onu.status}</span>`;

            tr.querySelector('.td-rx').innerHTML = onu.rxPowerDbm != null
                ? `<span style="${weak ? 'color:var(--status-warn);font-weight:600;' : ''}">${onu.rxPowerDbm.toFixed(1)}</span>`
                : '-';

            tr.querySelector('.td-tx').innerHTML = onu.txPowerDbm != null
                ? `<span style="${weak ? 'color:var(--status-warn);font-weight:600;' : ''}">${onu.txPowerDbm.toFixed(1)}</span>`
                : '-';

            tr.querySelector('.td-mac').textContent = formatMac(onu.mac) ?? '-';

            tr.classList.toggle('is-selected', selected.has(onu.index));
        },
    });

    if (isTouchDevice && canManage) {
        const tbodyEl = document.getElementById('onu-table-body');
        const LONG_PRESS_MS = 450;
        const MOVE_CANCEL_PX = 10;

        let pressTimer = null;
        let touchOrigin = null;
        let dragging = false;
        let dragTouchedIds = new Set();

        const rowAtPoint = (x, y) =>
            document.elementFromPoint(x, y)?.closest('tr[data-row-id]') || null;

        const resetPress = () => {
            clearTimeout(pressTimer);
            pressTimer = null;
            touchOrigin = null;
        };

        const endDrag = () => {
            resetPress();
            dragging = false;
            dragTouchedIds.clear();
        };

        tbodyEl.addEventListener('touchstart', (e) => {
            if (e.target.closest('select, button, a, input')) return;

            const touch = e.touches[0];
            const row = rowAtPoint(touch.clientX, touch.clientY);

            if (!row) return;

            touchOrigin = {
                x: touch.clientX,
                y: touch.clientY
            };

            pressTimer = setTimeout(() => {
                pressTimer = null;
                dragging = true;
                dragTouchedIds.clear();

                const idx = row.getAttribute('data-row-id');

                selected.add(idx);
                dragTouchedIds.add(idx);
                anchor = idx;

                renderSelectionUI();
                navigator.vibrate?.(10);
            }, LONG_PRESS_MS);
        }, { passive: true });

        tbodyEl.addEventListener('touchmove', (e) => {
            if (!dragging) {
                if (touchOrigin && pressTimer) {
                    const touch = e.touches[0];
                    const dx = Math.abs(touch.clientX - touchOrigin.x);
                    const dy = Math.abs(touch.clientY - touchOrigin.y);

                    if (dx > MOVE_CANCEL_PX || dy > MOVE_CANCEL_PX) resetPress();
                }

                return;
            }

            e.preventDefault();

            const touch = e.touches[0];
            const row = rowAtPoint(touch.clientX, touch.clientY);

            if (!row) return;

            const idx = row.getAttribute('data-row-id');

            if (dragTouchedIds.has(idx)) return;

            dragTouchedIds.add(idx);
            selected.add(idx);
            anchor = idx;

            renderSelectionUI();
        }, { passive: false });

        tbodyEl.addEventListener('touchend', endDrag);
        tbodyEl.addEventListener('touchcancel', endDrag);
    }

    const filterNavEl = document.getElementById('onu-filter-nav');
    const areaNavEl = document.getElementById('onu-area-nav');

    function matchesSearch(onu) {
        if (!searchTerm) return true;

        const haystack = [onu.name, onu.displaySerial, onu.serial, onu.mac]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();

        if (haystack.includes(searchTerm)) return true;

        const queryHex = searchTerm.replace(/[^0-9a-f]/gi, '');

        if (queryHex.length >= 4 && onu.mac) {
            const macHex = String(onu.mac).replace(/[^0-9a-f]/gi, '').toLowerCase();

            if (macHex.includes(queryHex)) return true;
        }

        return false;
    }

    function isWeakSignal(onu) {
        return onu.status === 'online' &&
            onu.rxPowerDbm != null &&
            onu.rxPowerDbm < -27;
    }

    function filterOnus(onus) {
        let result = onus;

        if (activeFilter === 'offline') {
            result = result.filter(o => o.status !== 'online');
        } else if (activeFilter === 'weak') {
            result = result.filter(isWeakSignal);
        }

        if (filterMode === 'pon') {
            if (selectedPon !== 'all') {
                result = result.filter(o => String(o.ponId) === selectedPon);
            }
        } else {
            if (selectedArea === 'unassigned') {
                result = result.filter(o => o.odpId == null);
            } else if (selectedArea !== 'all') {
                result = result.filter(o => String(o.areaId) === selectedArea);

                if (selectedOdp === 'unassigned') {
                    result = result.filter(o => o.odpId == null);
                } else if (selectedOdp !== 'all') {
                    result = result.filter(o => String(o.odpId) === selectedOdp);
                }
            }
        }

        return result.filter(matchesSearch);
    }

    let unsavedChangesCount = 0;

    async function loadUnsavedChanges() {
        try {
            const changes = await oltSsh('olt-get-unsaved', { oltId });
            unsavedChangesCount = changes.length || 0;
            
            const badge = document.getElementById('unsaved-badge');
            if (badge) {
                if (unsavedChangesCount > 0) {
                    badge.textContent = unsavedChangesCount;
                    badge.style.display = 'block';
                } else {
                    badge.style.display = 'none';
                }
            }
            safeRender();
        } catch (err) {
            console.error('Failed to load unsaved changes:', err);
        }
    }

    function render() {
        const olt = (store.olts || []).find(o => o.id === oltId);

        const discoveryBtn = document.getElementById('btn-open-discovery');
        if (discoveryBtn) {
            discoveryBtn.style.display = olt?.vendorProfile === 'zte300' ? '' : 'none';
        }
        const configLogBtn = document.getElementById('btn-open-config-log');
        if (configLogBtn) {
            configLogBtn.style.display = olt?.vendorProfile === 'zte300' ? '' : 'none';
        }
        const ponParametersBtn = document.getElementById('btn-open-pon-parameters');
        if (ponParametersBtn) {
            ponParametersBtn.style.display = olt?.vendorProfile === 'zte300' ? '' : 'none';
        }
        const saveFlashBtn = document.getElementById('btn-save-flash');
        if (saveFlashBtn) {
            saveFlashBtn.style.display = olt?.vendorProfile === 'zte300' ? '' : 'none';
            if (olt?.vendorProfile === 'zte300' && typeof saveFlashBtn.dataset.loaded === 'undefined') {
                saveFlashBtn.dataset.loaded = 'true';
                loadUnsavedChanges();
            }
        }

        if (!olt) return;

        const summary = olt.summary || {
            onlineOnus: 0,
            offlineOnus: 0,
            weakSignalOnus: 0,
            totalOnus: 0
        };

        const allOnus = store.oltDetails[oltId]?.onus || [];

        document.getElementById('olt-detail-name').textContent = olt.name;
        document.getElementById('olt-detail-ip').textContent = olt.ip;
        document.getElementById('olt-detail-status').style.backgroundColor = getStatusColor(olt.status);
        document.getElementById('olt-detail-online').textContent = `Online: ${summary.onlineOnus}`;
        document.getElementById('olt-detail-offline').textContent = `Offline: ${summary.offlineOnus}`;
        document.getElementById('olt-detail-weak').textContent = `Weak: ${summary.weakSignalOnus}`;

        // Hardware Mapping
        const hw = olt.hardware || {};
        document.getElementById('olt-detail-cpu').textContent = hw.cpu != null ? `${hw.cpu}%` : '-';
        document.getElementById('olt-detail-ram').textContent = hw.ram != null ? `${hw.ram}%` : '-';
        
        if (hw.uptime != null) {
            const totalSeconds = Math.floor(hw.uptime / 100);
            const days = Math.floor(totalSeconds / 86400);
            const hours = Math.floor((totalSeconds % 86400) / 3600);
            const minutes = Math.floor((totalSeconds % 3600) / 60);
            document.getElementById('olt-detail-uptime').textContent = `${days}d ${hours}h ${minutes}m`;
        } else {
            document.getElementById('olt-detail-uptime').textContent = '-';
        }

        // Reboot Recovery Logic
        const rebootBanner = document.getElementById('reboot-alert-banner');
        if (olt.rebootAlert && unsavedChangesCount > 0) {
            rebootBanner.style.display = 'block';
            document.getElementById('reboot-alert-text').textContent = `${unsavedChangesCount} pending configurations were wiped from RAM. Click to review and re-apply.`;
        } else {
            rebootBanner.style.display = 'none';
        }

        renderFilterNav(filterNavEl, {
            options: [
                { key: 'all', label: 'All', count: summary.totalOnus },
                { key: 'offline', label: 'Offline', count: summary.offlineOnus },
                { key: 'weak', label: 'Weak', count: summary.weakSignalOnus },
            ],
            activeKey: activeFilter,
            onSelect: (key) => {
                if (key === activeFilter) return;

                activeFilter = key;
                saveViewState();
                safeRender();
            },
            layoutClass: 'flex-row',
        });

        const filterModePonBtn = document.getElementById('btn-filter-mode-pon');

        if (filterModePonBtn) {
            filterModePonBtn.className =
                `btn text-small ${filterMode === 'pon' ? 'btn-primary' : 'btn-muted'}`;
        }

        document.getElementById('btn-filter-mode-area').className =
            `btn text-small ${filterMode === 'area' ? 'btn-primary' : 'btn-muted'}`;

        const topologyBtn = document.getElementById('btn-open-topology');

        if (topologyBtn) {
            topologyBtn.className =
                `btn text-small ${filterMode === 'area' ? 'btn-primary' : 'btn-muted'}`;
        }

        const ponFilter = document.getElementById('pon-filter');
        const odpFilter = document.getElementById('odp-filter');

        ponFilter.style.display = filterMode === 'pon' ? '' : 'none';

        odpFilter.style.display =
            filterMode === 'area' &&
            selectedArea !== 'all' &&
            selectedArea !== 'unassigned'
                ? ''
                : 'none';

        areaNavEl.style.display = filterMode === 'area' ? '' : 'none';

        if (filterMode === 'pon') {
            const availablePons = [
                ...new Set(allOnus.map(o => o.ponId).filter(p => p != null))
            ].sort((a, b) => a - b);

            const ponLabels = new Map(
                allOnus.filter(o => o.ponId != null).map(o => [o.ponId, o.ponLabel ?? o.ponId])
            );

            const ponsKey = availablePons.map(p => `${p}:${ponLabels.get(p)}`).join(',');

            if (ponFilter._lastPonsKey !== ponsKey) {
                ponFilter._lastPonsKey = ponsKey;

                const current = ponFilter.value;

                ponFilter.innerHTML =
                    '<option value="all">All PONs</option>' +
                    availablePons.map(p => `<option value="${p}">PON ${ponLabels.get(p)}</option>`).join('');

                ponFilter.value =
                    availablePons.includes(Number(current))
                        ? current
                        : 'all';
            }
        } else {
            const areaCounts = new Map();

            allOnus.forEach(o => {
                const key = o.areaId != null ? String(o.areaId) : 'unassigned';
                const label = o.areaId != null ? (o.areaName ?? key) : 'Unassigned';
                const entry = areaCounts.get(key) || { label, count: 0 };

                entry.count++;
                areaCounts.set(key, entry);
            });

            const areaOptions = [
                { key: 'all', label: 'All Areas', count: allOnus.length },
                ...[...areaCounts.entries()]
                    .sort((a, b) => a[1].label.localeCompare(b[1].label))
                    .map(([key, v]) => ({
                        key,
                        label: v.label,
                        count: v.count
                    })),
            ];

            renderFilterNav(areaNavEl, {
                options: areaOptions,
                activeKey: selectedArea,
                onSelect: (key) => {
                    if (key === selectedArea) return;

                    selectedArea = key;
                    selectedOdp = 'all';
                    saveViewState();
                    safeRender();
                },
                layoutClass: 'flex-resp-rev',
            });

            if (selectedArea !== 'all' && selectedArea !== 'unassigned') {
                const odpCounts = new Map();

                allOnus
                    .filter(o => String(o.areaId) === selectedArea)
                    .forEach(o => {
                        const key = o.odpId != null ? String(o.odpId) : 'unassigned';
                        const label = o.odpId != null ? (o.odpName ?? key) : 'Unassigned';

                        odpCounts.set(key, label);
                    });

                const availableOdps =
                    [...odpCounts.entries()]
                        .sort((a, b) => a[1].localeCompare(b[1]));

                const odpsKey = availableOdps.map(([k]) => k).join(',');

                if (odpFilter._lastOdpsKey !== odpsKey) {
                    odpFilter._lastOdpsKey = odpsKey;

                    const current = odpFilter.value;

                    odpFilter.innerHTML =
                        '<option value="all">All ODPs</option>' +
                        availableOdps
                            .map(([key, label]) => `<option value="${key}">${label}</option>`)
                            .join('');

                    odpFilter.value =
                        availableOdps.some(([key]) => key === current)
                            ? current
                            : 'all';
                }
            }
        }

        const visibleOnus = filterOnus(allOnus);

        visibleOrder = visibleOnus.map(o => o.index);

        table.render(visibleOnus);
        renderSelectionUI();
    }

    document.getElementById('btn-back').onclick = () => {
        window.location.hash = '#/';
    };

    document.getElementById('btn-open-config-log')?.addEventListener('click', () => {
        window.location.hash = `#/olt/${encodeURIComponent(oltId)}/config-log`;
    });

    document.getElementById('btn-open-discovery')?.addEventListener('click', () => {
        window.location.hash = `#/olt/${encodeURIComponent(oltId)}/discovery`;
    });

    document.getElementById('btn-open-bindings')?.addEventListener('click', () => {
        window.location.hash = `#/olt/${encodeURIComponent(oltId)}/bindings`;
    });

    document.getElementById('btn-open-pon-parameters')?.addEventListener('click', () => {
        window.location.hash = `#/olt/${encodeURIComponent(oltId)}/pon-parameters`;
    });

    document.getElementById('onu-search').value = searchTerm;

    document.getElementById('onu-search').addEventListener('input', (e) => {
        searchTerm = e.target.value.trim().toLowerCase();
        saveViewState();
        safeRender();
    });

    document.getElementById('pon-filter').addEventListener('change', (e) => {
        selectedPon = e.target.value;
        saveViewState();
        safeRender();
    });

    document.getElementById('odp-filter').addEventListener('change', (e) => {
        selectedOdp = e.target.value;
        saveViewState();
        safeRender();
    });

    document.getElementById('btn-filter-mode-pon')?.addEventListener('click', () => {
        if (filterMode === 'pon') return;

        filterMode = 'pon';
        saveViewState();
        safeRender();
    });

    document.getElementById('btn-save-flash')?.addEventListener('click', async () => {
        if (unsavedChangesCount === 0) {
            showError('There are no unsaved configurations pending.');
            return;
        }

        if (!confirm(`Write ${unsavedChangesCount} pending changes to the OLT flash memory?`)) {
            return;
        }

        showError('Writing to flash memory... This may take up to 60 seconds.');
        document.getElementById('btn-save-flash').disabled = true;

        try {
            const res = await oltSsh('olt-write-flash', { oltId }, { timeoutMs: 70000 });
            
            if (res.status === 'success') {
                showError('Configurations successfully saved to flash.');
                loadUnsavedChanges(); 
            } else {
                showError('Write failed: ' + (res.failure?.error || 'Unknown error'));
            }
        } catch (err) {
            showError('Failed to write to flash: ' + err.message);
        } finally {
            document.getElementById('btn-save-flash').disabled = false;
        }
    });

    document.getElementById('reboot-alert-banner')?.addEventListener('click', async () => {
        if (!confirm(`Do you want to re-apply the ${unsavedChangesCount} lost configurations to the OLT now?`)) {
            return;
        }

        showError('Re-applying lost configurations... Please wait.');
        try {
            const res = await oltSsh('olt-recover-unsaved', { oltId }, { timeoutMs: 120000 });
            if (res.ok) {
                showError('Configurations successfully recovered and applied.');
                loadUnsavedChanges(); 
                
                const targetOlt = store.olts.find(o => o.id === oltId);
                if (targetOlt) targetOlt.rebootAlert = false;
                safeRender();
            } else {
                showError('Recovery failed: ' + (res.error || 'Unknown error'));
            }
        } catch (err) {
            showError('Recovery failed: ' + err.message);
        }
    });

    const topologyBtn = document.getElementById('btn-open-topology');

    if (topologyBtn) {
        topologyBtn.onclick = () => {
            window.location.hash = `#/olt/${encodeURIComponent(oltId)}/topology`;
        };
    }

    document.getElementById('btn-filter-mode-area').addEventListener('click', () => {
        if (filterMode === 'area') return;

        filterMode = 'area';
        saveViewState();
        safeRender();
    });

    document.getElementById('btn-bulk-assign').addEventListener('click', () => {
        if (selected.size === 0) return;

        openAssignFlow(Array.from(selected));
    });

    document.getElementById('btn-delete-selected')?.addEventListener('click', handleBulkDelete);
    document.getElementById('btn-bulk-delete')?.addEventListener('click', handleBulkDelete);
    document.getElementById('btn-bulk-clear').addEventListener('click', clearSelection);

    const safeRender = () => {
        try {
            render();
        } catch (err) {
            console.error('Failed to render OLT details for', oltId, err);
        }
    };

    store.init();

    const listener = () => safeRender();

    store.subscribe(listener);
    store.getOltDetail(oltId);

    if (canManage) {
        loadTopologyMeta().then(() => safeRender());
    }

    safeRender();

    return () => {
        store.unsubscribe(listener);
    };
}