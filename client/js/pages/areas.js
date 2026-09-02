

import { store } from '../core/store.js';
import { openFormWindow } from '../components/windows.js';
import { hasAdminPrivileges } from '../utils/roles.js';

function escapeHtml(value) {
    const element = document.createElement('div');
    element.textContent = value ?? '';
    return element.innerHTML;
}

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

export function renderAreasPage({ appView }) {
    const actor = store.currentUser;

    if (!hasAdminPrivileges(actor)) {
        window.location.hash = '#/';
        return;
    }

    appView.innerHTML = `
        <div class="container flex-col w-fill">
            <div class="wrapper justify-content flex-row mb-md">
                <div class="flex-row" style="gap: 8px;">
                    <button id="btn-back-dashboard" class="btn btn-muted"> Back </button>
                </div>
            </div>

            <div class="head-container flex-row justify-content w-fill">
                <h4 class="text-mono">Area Management</h4>
                <div class="flex-row" style="gap:8px;">
                    <button id="btn-add-area" class="btn btn-primary">Add Area</button>
                </div>
            </div>
            <p class="text-small text-muted mb-md">
                Areas group OLTs, routers, and users together. Renaming an area updates every
                device and user assigned to it; deleting one leaves those devices unassigned
                and removes it from any user's coverage.
            </p>
            <div id="areas-error" class="auth-error" role="alert"></div>
            <div class="table-container w-fill">
                <table class="data-table">
                    <thead><tr><th>Area</th><th>OLTs</th><th>Routers</th><th>Users</th><th class="align-right">Actions</th></tr></thead>
                    <tbody id="areas-table-body"></tbody>
                </table>
            </div>
        </div>
    `;

    const errorEl = document.getElementById('areas-error');
    const bodyEl = document.getElementById('areas-table-body');
    let areas = [];

    const showError = (message = '') => { errorEl.textContent = message; };

    const renderRows = () => {
        bodyEl.innerHTML = areas.length ? areas.map((area) => `
            <tr data-area-id="${area.id}">
                <td>${escapeHtml(area.name)}</td>
                <td class="text-small text-muted">${area.oltCount}</td>
                <td class="text-small text-muted">${area.routerCount}</td>
                <td class="text-small text-muted">${area.userCount}</td>
                <td class="table-actions">
                    <button class="btn btn-muted btn-edit-area">Rename</button>
                    <button class="btn btn-danger btn-delete-area">Delete</button>
                </td>
            </tr>
        `).join('') : '<tr><td colspan="5"><div class="empty-banner">No areas yet -- add one, or assign an area to a device or user and it will show up here.</div></td></tr>';
    };

    const loadAreas = async () => {
        try {
            showError();
            areas = (await request('/api/areas/manage')).areas || [];
            renderRows();
        } catch (error) {
            showError(error.message);
        }
    };

    const openAreaForm = (area = null) => {
        const isEdit = Boolean(area);

        openFormWindow({
            title: isEdit ? `Rename Area: ${area.name}` : 'Add Area',
            fields: [
                { id: 'area-name', label: 'Area Name', value: area?.name || '' },
            ],
            saveText: isEdit ? 'Save' : 'Create Area',
            onSave: async (data) => {
                try {
                    const name = data['area-name'];
                    if (isEdit) await request(`/api/areas/manage/${area.id}`, { method: 'PATCH', body: JSON.stringify({ name }) });
                    else await request('/api/areas/manage', { method: 'POST', body: JSON.stringify({ name }) });
                    await loadAreas();
                    await store.loadAreas().catch(() => {});
                } catch (error) {
                    showError(error.message);
                    return false;
                }
            }
        });
    };

    document.getElementById('btn-back-dashboard').addEventListener('click', () => { window.location.hash = '#/'; });
    document.getElementById('btn-add-area').addEventListener('click', () => openAreaForm());
    bodyEl.addEventListener('click', async (event) => {
        const row = event.target.closest('tr[data-area-id]');
        if (!row) return;
        const area = areas.find((entry) => entry.id === Number(row.dataset.areaId));
        if (!area) return;

        if (event.target.closest('.btn-edit-area')) openAreaForm(area);

        if (event.target.closest('.btn-delete-area')) {
            const usageParts = [];
            if (area.oltCount) usageParts.push(`${area.oltCount} OLT${area.oltCount === 1 ? '' : 's'}`);
            if (area.routerCount) usageParts.push(`${area.routerCount} router${area.routerCount === 1 ? '' : 's'}`);
            if (area.userCount) usageParts.push(`${area.userCount} user${area.userCount === 1 ? '' : 's'}`);
            const usageWarning = usageParts.length
                ? ` This will unassign it from ${usageParts.join(', ')}.`
                : '';

            if (!confirm(`Delete area "${area.name}"?${usageWarning}`)) return;

            try {
                await request(`/api/areas/manage/${area.id}`, { method: 'DELETE' });
                await loadAreas();
                await store.loadAreas().catch(() => {});
            } catch (error) {
                showError(error.message);
            }
        }
    });

    loadAreas();
}
