import { store } from '../core/store.js';
import { openFormWindow, createWindow } from '../components/windows.js';
import { createLocationPicker } from '../components/locationPicker.js';
import { canEditTopology } from '../utils/roles.js';
import { formatMac } from '../utils/formatters.js';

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

function escapeHtml(value) {
    const element = document.createElement('div');
    element.textContent = value ?? '';
    return element.innerHTML;
}

function odpCapacityLabel(odp) {
    if (odp.splitter_ports == null) return '<span class="text-muted">No limit</span>';
    const used = odp.assigned_count ?? '?';
    const full = odp.assigned_count != null && odp.assigned_count >= odp.splitter_ports;
    return `<span${full ? ' style="color:var(--status-warn);font-weight:600;"' : ''}>${used}/${odp.splitter_ports}</span>`;
}

export function renderOltTopologyPage({ appView, routerId: oltId }) {
    if (!oltId) {
        appView.innerHTML = `<h3>Error: No OLT ID provided.</h3>`;
        return () => {};
    }

    const canEdit = canEditTopology(store.currentUser);

    appView.innerHTML = `
        <div class="container flex-col w-fill">
            <button id="btn-back-olt" class="btn btn-muted w-hug">&lt; Back to OLT</button>

            <div class="head-container flex-row justify-content w-fill mb-sm" style="align-items:center;">
                <h4 class="text-base text-mono text-shadow">Topology <span id="topo-olt-name" class="text-muted text-small"></span></h4>
            </div>

            <div id="topo-error" class="auth-error" role="alert"></div>

            <div class="flex-resp w-fill" style="gap: var(--space-md); align-items:flex-start;">

                <div class="wrapper flex-col w-fill">
                    <div class="head-container flex-row justify-content w-fill mb-sm" style="align-items:center;">
                        <h4 class="text-base text-mono">Areas</h4>
                        ${canEdit ? '<button id="btn-add-area" class="btn btn-primary">+ Add Area</button>' : ''}
                    </div>
                    <div class="table-container w-fill">
                        <table class="data-table">
                            <thead>
                                <tr><th>Name</th><th>Description</th>${canEdit ? '<th class="align-right">Actions</th>' : ''}</tr>
                            </thead>
                            <tbody id="areas-table-body"></tbody>
                        </table>
                    </div>
                </div>

                <div class="wrapper flex-col w-fill">
                    <div class="head-container flex-row justify-content w-fill mb-sm" style="align-items:center;">
                        <h4 class="text-base text-mono">ODPs <span id="odps-area-label" class="text-muted text-small"></span></h4>
                        ${canEdit ? '<button id="btn-add-odp" class="btn btn-primary" disabled>+ Add ODP</button>' : ''}
                    </div>
                    <div class="table-container w-fill">
                        <table class="data-table">
                            <thead>
                                <tr><th>Name</th><th>Description</th><th>Lat</th><th>Long</th><th>Splitter</th>${canEdit ? '<th class="align-right">Actions</th>' : ''}</tr>
                            </thead>
                            <tbody id="odps-table-body"><tr><td colspan="6" class="text-muted">Select an area to see its ODPs.</td></tr></tbody>
                        </table>
                    </div>
                </div>

                <div class="wrapper flex-col w-fill">
                    <div class="head-container flex-row justify-content w-fill mb-sm" style="align-items:center;">
                        <h4 class="text-base text-mono">ONUs on ODP <span id="onus-odp-label" class="text-muted text-small"></span></h4>
                        ${canEdit ? `
                        <div class="flex-row" style="gap:6px;">
                            <button id="btn-remove-from-odp" class="btn btn-danger text-small" disabled>Remove from ODP</button>
                            <button id="btn-add-onus" class="btn btn-primary text-small" disabled>+ Add ONUs</button>
                        </div>` : ''}
                    </div>
                    <div class="table-container w-fill">
                        <table class="data-table">
                            <thead>
                                <tr>
                                    <th>Name</th><th>Serial</th>
                                </tr>
                            </thead>
                            <tbody id="odp-onus-table-body"><tr><td colspan="2" class="text-muted">Select an ODP to see its assigned ONUs.</td></tr></tbody>
                        </table>
                    </div>
                </div>

            </div>
        </div>
    `;

    const errorEl = document.getElementById('topo-error');
    const showError = (message = '') => { errorEl.textContent = message; };

    let areas = [];
    let odps = [];
    let selectedAreaId = null;
    let selectedOdpId = null;

    const areasBody = document.getElementById('areas-table-body');

    function renderAreaRows() {
        areasBody.innerHTML = areas.length ? areas.map(area => `
            <tr data-area-id="${area.id}" class="data-row${String(area.id) === String(selectedAreaId) ? ' row-selected' : ''}" style="cursor:pointer;">
                <td>${escapeHtml(area.name)}</td>
                <td class="text-muted">${escapeHtml(area.description) || '-'}</td>
                ${canEdit ? `
                <td class="table-actions">
                    <button class="btn btn-muted btn-edit-area">Edit</button>
                    <button class="btn btn-danger btn-delete-area">Delete</button>
                </td>` : ''}
            </tr>
        `).join('') : `<tr><td colspan="${canEdit ? 3 : 2}"><div class="empty-banner">No areas defined yet for this OLT.</div></td></tr>`;
    }

    async function loadAreas() {
        try {
            showError();
            areas = (await request(`/api/topology/olts/${oltId}/areas`)).areas || [];
            renderAreaRows();
        } catch (err) {
            showError(err.message);
        }
    }

    function openAreaForm(area = null) {
        openFormWindow({
            title: area ? `Edit Area: ${area.name}` : 'Add Area',
            fields: [
                { id: 'area-name', label: 'Name', value: area?.name || '' },
                { id: 'area-description', label: 'Description', value: area?.description || '' },
            ],
            saveText: area ? 'Save Area' : 'Create Area',
            onSave: async (data) => {
                try {
                    const payload = { name: data['area-name'], description: data['area-description'] || null };
                    if (area) await request(`/api/topology/areas/${area.id}`, { method: 'PATCH', body: JSON.stringify(payload) });
                    else await request(`/api/topology/olts/${oltId}/areas`, { method: 'POST', body: JSON.stringify(payload) });
                    await loadAreas();
                } catch (err) {
                    showError(err.message);
                    return false;
                }
            }
        });
    }

    if (canEdit) {
        document.getElementById('btn-add-area').addEventListener('click', () => openAreaForm());
    }

    function resetOnusPane() {
        selectedOdpId = null;
        document.getElementById('onus-odp-label').textContent = '';
        document.getElementById('odp-onus-table-body').innerHTML =
            `<tr><td colspan="2" class="text-muted">Select an ODP to see its assigned ONUs.</td></tr>`;
        clearOnuSelection();
        if (canEdit) {
            document.getElementById('btn-add-onus').disabled = true;
            document.getElementById('btn-remove-from-odp').disabled = true;
        }
    }

    areasBody.addEventListener('click', async (event) => {
        const row = event.target.closest('tr[data-area-id]');
        if (!row) return;
        const area = areas.find(a => String(a.id) === row.dataset.areaId);
        if (!area) return;

        if (event.target.closest('.btn-edit-area')) return openAreaForm(area);

        if (event.target.closest('.btn-delete-area')) {
            const confirmed = confirm(
                `Delete area "${area.name}"? This also deletes every ODP inside it. ONUs assigned to those ODPs will fall back to Unassigned -- they are NOT deleted.`
            );
            if (!confirmed) return;
            try {
                await request(`/api/topology/areas/${area.id}`, { method: 'DELETE' });
                if (String(selectedAreaId) === String(area.id)) {
                    selectedAreaId = null;
                    resetOnusPane();
                    document.getElementById('odps-area-label').textContent = '';
                    if (canEdit) document.getElementById('btn-add-odp').disabled = true;
                    renderOdpRows();
                }
                await loadAreas();
            } catch (err) {
                showError(err.message);
            }
            return;
        }

        selectedAreaId = area.id;
        resetOnusPane();
        document.getElementById('odps-area-label').textContent = `— ${area.name}`;
        if (canEdit) document.getElementById('btn-add-odp').disabled = false;
        renderAreaRows();
        await loadOdps();
    });

    const odpsBody = document.getElementById('odps-table-body');

    function renderOdpRows() {
        if (!selectedAreaId) {
            odpsBody.innerHTML = `<tr><td colspan="${canEdit ? 6 : 5}" class="text-muted">Select an area to see its ODPs.</td></tr>`;
            return;
        }
        odpsBody.innerHTML = odps.length ? odps.map(odp => `
            <tr data-odp-id="${odp.id}" class="data-row${String(odp.id) === String(selectedOdpId) ? ' row-selected' : ''}" style="cursor:pointer;">
                <td>${escapeHtml(odp.name)}</td>
                <td class="text-muted">${escapeHtml(odp.description) || '-'}</td>
                <td class="text-small">${odp.latitude ?? '-'}</td>
                <td class="text-small">${odp.longitude ?? '-'}</td>
                <td class="text-small">${odpCapacityLabel(odp)}</td>
                ${canEdit ? `
                <td class="table-actions">
                    <button class="btn btn-muted btn-edit-odp">Edit</button>
                    <button class="btn btn-danger btn-delete-odp">Delete</button>
                </td>` : ''}
            </tr>
        `).join('') : `<tr><td colspan="${canEdit ? 6 : 5}"><div class="empty-banner">No ODPs in this area yet.</div></td></tr>`;
    }

    async function loadOdps() {
        try {
            showError();
            odps = (await request(`/api/topology/areas/${selectedAreaId}/odps`)).odps || [];
            renderOdpRows();
        } catch (err) {
            showError(err.message);
        }
    }

    function openOdpForm(odp = null) {
        const win = createWindow({
            title: odp ? `Edit ODP: ${odp.name}` : 'Add ODP',
            extraClass: 'win-form',
            width: 460,
            onClose: () => picker?.destroy(),
        });

        win.body.innerHTML = `
            <div class="win-form-scroll" style="max-height: 60vh; overflow-y: auto; overflow-x: hidden; padding-right: 8px;">
                <div class="input-group mb-sm w-fill">
                    <label class="text-small text-muted mb-xs" style="display:block;">Name</label>
                    <input type="text" class="input-field w-fill step-odp-name" value="${escapeHtml(odp?.name || '')}">
                </div>
                <div class="input-group mb-sm w-fill">
                    <label class="text-small text-muted mb-xs" style="display:block;">Description</label>
                    <input type="text" class="input-field w-fill step-odp-description" value="${escapeHtml(odp?.description || '')}">
                </div>
                <div class="input-group mb-sm w-fill">
                    <label class="text-small text-muted mb-xs" style="display:block;">Splitter</label>
                    <select class="input-field w-fill step-odp-splitter" style="cursor:pointer;">
                        <option value="">No limit / not set</option>
                        ${[2, 4, 8, 16, 32, 64].map(n => `
                            <option value="${n}" ${String(odp?.splitter_ports) === String(n) ? 'selected' : ''}>1:${n} (${n} ports)</option>
                        `).join('')}
                    </select>
                </div>
                <div class="input-group mb-sm w-fill">
                    <label class="text-small text-muted mb-xs" style="display:block;">Location</label>
                    <div class="step-location-picker"></div>
                </div>
                <div class="step-error auth-error" role="alert"></div>
            </div>
            <div class="flex-row justify-end mt-sm" style="gap: 12px; width: 100%; padding-top: 12px; border-top: 1px solid var(--border-color); flex-shrink: 0;">
                <button type="button" class="btn btn-muted step-cancel">Cancel</button>
                <button type="button" class="btn btn-primary step-save">${odp ? 'Save ODP' : 'Create ODP'}</button>
            </div>
        `;

        const nameInput = win.body.querySelector('.step-odp-name');
        const descInput = win.body.querySelector('.step-odp-description');
        const splitterInput = win.body.querySelector('.step-odp-splitter');
        const errorEl = win.body.querySelector('.step-error');

        const picker = createLocationPicker({
            latitude: odp?.latitude ?? null,
            longitude: odp?.longitude ?? null,
        });
        win.body.querySelector('.step-location-picker').appendChild(picker.element);

        win.body.querySelector('.step-cancel').addEventListener('click', win.close);

        win.body.querySelector('.step-save').addEventListener('click', async () => {
            const name = nameInput.value.trim();
            if (!name) { errorEl.textContent = 'ODP name is required.'; return; }

            const { latitude, longitude } = picker.getValue();
            const payload = {
                name,
                description: descInput.value.trim() || null,
                latitude,
                longitude,
                splitterPorts: splitterInput.value === '' ? null : Number(splitterInput.value),
            };

            try {
                if (odp) await request(`/api/topology/odps/${odp.id}`, { method: 'PATCH', body: JSON.stringify(payload) });
                else await request(`/api/topology/areas/${selectedAreaId}/odps`, { method: 'POST', body: JSON.stringify(payload) });
                await loadOdps();
                win.close();
            } catch (err) {
                errorEl.textContent = err.message;
            }
        });
    }

    if (canEdit) {
        document.getElementById('btn-add-odp').addEventListener('click', () => {
            if (!selectedAreaId) return;
            openOdpForm();
        });
    }

    odpsBody.addEventListener('click', async (event) => {
        const row = event.target.closest('tr[data-odp-id]');
        if (!row) return;
        const odp = odps.find(o => String(o.id) === row.dataset.odpId);
        if (!odp) return;

        if (event.target.closest('.btn-edit-odp')) return openOdpForm(odp);

        if (event.target.closest('.btn-delete-odp')) {
            const confirmed = confirm(
                `Delete ODP "${odp.name}"? ONUs currently assigned to it will fall back to Unassigned -- they are NOT deleted.`
            );
            if (!confirmed) return;
            try {
                await request(`/api/topology/odps/${odp.id}`, { method: 'DELETE' });
                if (String(selectedOdpId) === String(odp.id)) resetOnusPane();
                await loadOdps();
            } catch (err) {
                showError(err.message);
            }
            return;
        }

        selectedOdpId = odp.id;
        document.getElementById('onus-odp-label').textContent = `— ${odp.name}`;
        clearOnuSelection();
        if (canEdit) {
            document.getElementById('btn-add-onus').disabled = false;
            document.getElementById('btn-remove-from-odp').disabled = true;
        }
        renderOdpRows();
        await loadOdpOnus();
    });

    const odpOnusBody = document.getElementById('odp-onus-table-body');
    const selectedOnus = new Set();
    let onuSelectionAnchor = null;
    let odpOnusOrder = [];

    function clearOnuSelection() {
        selectedOnus.clear();
        onuSelectionAnchor = null;
        renderOnuSelectionUI();
    }

    function renderOnuSelectionUI() {
        odpOnusBody.querySelectorAll('tr[data-onu-index]').forEach(tr => {
            tr.classList.toggle('is-selected', selectedOnus.has(tr.getAttribute('data-onu-index')));
        });
        if (canEdit) {
            document.getElementById('btn-remove-from-odp').disabled = selectedOnus.size === 0;
        }
    }

    function handleOnuRowClick(e, onuIndex) {
        if (e.target.closest('button, a, input, select')) return;

        if (e.shiftKey && onuSelectionAnchor != null) {
            const from = odpOnusOrder.indexOf(onuSelectionAnchor);
            const to = odpOnusOrder.indexOf(onuIndex);
            if (from !== -1 && to !== -1) {
                const [lo, hi] = from < to ? [from, to] : [to, from];
                selectedOnus.clear();
                odpOnusOrder.slice(lo, hi + 1).forEach(i => selectedOnus.add(i));
            }
        } else if (e.ctrlKey || e.metaKey) {
            if (selectedOnus.has(onuIndex)) selectedOnus.delete(onuIndex); else selectedOnus.add(onuIndex);
            onuSelectionAnchor = onuIndex;
        } else {
            selectedOnus.clear();
            selectedOnus.add(onuIndex);
            onuSelectionAnchor = onuIndex;
        }

        renderOnuSelectionUI();
    }

    async function loadOdpOnus() {
        try {
            showError();
            const { onus } = await request(`/api/topology/odps/${selectedOdpId}/onus`);

            const liveOnus = store.oltDetails[oltId]?.onus || [];
            const liveByIndex = new Map(liveOnus.map(o => [String(o.index), o]));

            odpOnusOrder = onus.map(onu => String(onu.onu_index));

            odpOnusBody.innerHTML = onus.length ? onus.map(onu => {
                const live = liveByIndex.get(String(onu.onu_index));
                return `
                    <tr data-onu-index="${escapeHtml(onu.onu_index)}"${canEdit ? ' class="data-row" style="cursor:pointer;"' : ''}>
                        <td>${live ? escapeHtml(live.name) : '<span class="text-muted">-</span>'}</td>
                        <td>${live ? escapeHtml(live.displaySerial ?? formatMac(live.mac) ?? '-') : '<span class="text-muted">-</span>'}</td>
                    </tr>
                `;
            }).join('') : `<tr><td colspan="2"><div class="empty-banner">No ONUs assigned to this ODP yet.</div></td></tr>`;

            clearOnuSelection();
        } catch (err) {
            showError(err.message);
        }
    }

    function openAddOnusWindow() {
        const liveOnus = store.oltDetails[oltId]?.onus || [];
        const eligible = liveOnus.filter(o => String(o.odpId) !== String(selectedOdpId));
        const order = eligible.map(o => o.index);

        const selectedOdp = odps.find(o => String(o.id) === String(selectedOdpId));
        const capacity = selectedOdp?.splitter_ports ?? null;
        const currentCount = odpOnusOrder.length;
        const freeSlots = capacity == null ? Infinity : Math.max(0, capacity - currentCount);

        const picked = new Set();
        let anchor = null;

        const { body, close } = createWindow({
            title: 'Add ONUs to ODP',
            extraClass: 'win-form',
            width: 720,
            resizable: true,
            minWidth: 480,
            minHeight: 480,
            height: 620,
        });

        body.innerHTML = `
            <div class="win-form-scroll" style="max-height: 70vh; overflow-y: auto; overflow-x: hidden;">
                ${freeSlots !== Infinity ? `
                    <div class="text-small text-muted mb-sm">This ODP's splitter has ${capacity} ports -- ${currentCount} in use, ${freeSlots} free.</div>
                ` : ''}
                ${eligible.length ? `
                    <div class="table-container w-fill">
                        <table class="data-table w-fill">
                            <thead><tr><th>Name</th><th>Serial</th></tr></thead>
                            <tbody id="add-onus-list"></tbody>
                        </table>
                    </div>
                ` : `<div class="text-small text-muted" style="padding: 12px 0;">No eligible ONUs to add.</div>`}
            </div>
            <div class="flex-row justify-end mt-sm" style="gap: 12px; width: 100%; padding-top: 12px; border-top: 1px solid var(--border-color); flex-shrink: 0; align-items:center;">
                <span id="add-onus-count" class="text-small text-muted" style="margin-right:auto;"></span>
                <button class="btn-cancel btn btn-muted">Cancel</button>
                <button class="btn-save btn btn-primary">Assign</button>
            </div>
        `;

        const listBody = body.querySelector('#add-onus-list');
        const countEl = body.querySelector('#add-onus-count');
        const saveBtn = body.querySelector('.btn-save');

        function renderPickerRows() {
            if (!listBody) return;
            listBody.innerHTML = eligible.map(o => `
                <tr data-onu-index="${escapeHtml(o.index)}" class="data-row${picked.has(o.index) ? ' is-selected' : ''}" style="cursor:pointer;">
                    <td>${escapeHtml(o.name || o.index)}</td>
                    <td class="text-muted">${escapeHtml(o.displaySerial ?? formatMac(o.mac) ?? '-')}</td>
                </tr>
            `).join('');
        }

        function updateSelectionUI() {
            listBody?.querySelectorAll('tr[data-onu-index]').forEach(tr => {
                tr.classList.toggle('is-selected', picked.has(tr.getAttribute('data-onu-index')));
            });

            const overLimit = freeSlots !== Infinity && picked.size > freeSlots;

            if (picked.size > 0) {
                countEl.textContent = overLimit
                    ? `${picked.size} selected -- only ${freeSlots} port(s) free, deselect some`
                    : `${picked.size} selected`;
            } else {
                countEl.textContent = freeSlots !== Infinity ? `${freeSlots} port(s) free` : '';
            }
            countEl.style.color = overLimit ? 'var(--status-warn)' : '';

            saveBtn.disabled = picked.size === 0 || overLimit;
        }

        renderPickerRows();
        updateSelectionUI();

        listBody?.addEventListener('click', (e) => {
            const row = e.target.closest('tr[data-onu-index]');
            if (!row) return;
            const idx = row.getAttribute('data-onu-index');

            if (e.shiftKey && anchor != null) {
                const from = order.indexOf(anchor);
                const to = order.indexOf(idx);
                if (from !== -1 && to !== -1) {
                    const [lo, hi] = from < to ? [from, to] : [to, from];
                    picked.clear();
                    order.slice(lo, hi + 1).forEach(i => picked.add(i));
                }
            } else if (e.ctrlKey || e.metaKey) {
                if (picked.has(idx)) picked.delete(idx); else picked.add(idx);
                anchor = idx;
            } else {
                picked.clear();
                picked.add(idx);
                anchor = idx;
            }

            updateSelectionUI();
        });

        body.querySelector('.btn-cancel').onclick = () => close();

        body.querySelector('.btn-save').onclick = async () => {
            const targets = Array.from(picked);
            if (targets.length === 0) { showError('Pick at least one ONU.'); return; }
            if (freeSlots !== Infinity && targets.length > freeSlots) {
                showError(`This ODP only has ${freeSlots} port(s) free.`);
                return;
            }
            try {
                await request(`/api/topology/olts/${oltId}/onus/bulk-assign`, {
                    method: 'POST',
                    body: JSON.stringify({ onuIndexes: targets, odpId: selectedOdpId }),
                });
                close();
                await loadOdpOnus();
            } catch (err) {
                showError(err.message);
            }
        };
    }

    if (canEdit) {
        document.getElementById('btn-add-onus').addEventListener('click', () => {
            if (!selectedOdpId) return;
            openAddOnusWindow();
        });

        odpOnusBody.addEventListener('click', (e) => {
            const row = e.target.closest('tr[data-onu-index]');
            if (!row) return;
            handleOnuRowClick(e, row.getAttribute('data-onu-index'));
        });

        document.getElementById('btn-remove-from-odp').addEventListener('click', async () => {
            const targets = Array.from(selectedOnus);
            if (targets.length === 0) return;
            if (!confirm(`Remove ${targets.length} ONU(s) from this ODP? They'll fall back to Unassigned.`)) return;
            try {
                await request(`/api/topology/olts/${oltId}/onus/bulk-assign`, {
                    method: 'POST',
                    body: JSON.stringify({ onuIndexes: targets, odpId: null }),
                });
                await loadOdpOnus();
            } catch (err) {
                showError(err.message);
            }
        });
    }

    document.getElementById('btn-back-olt').addEventListener('click', () => {
        window.location.hash = `#/olt-details?id=${encodeURIComponent(oltId)}`;
    });

    store.init();
    store.getOltDetail(oltId);

    const listener = () => {
        const olt = (store.olts || []).find(o => o.id === oltId);
        if (olt) document.getElementById('topo-olt-name').textContent = `— ${olt.name}`;
    };
    store.subscribe(listener);
    listener();

    loadAreas();

    return () => {
        store.unsubscribe(listener);
    };
}