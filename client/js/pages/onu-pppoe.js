

import { store } from '../core/store.js';
import { hasAdminPrivileges } from '../utils/roles.js';
import { openPingWindow } from '../components/pingTool.js';
import { openPppoeModal } from './pppoe.js';

function escapeHtml(value) {
    const el = document.createElement('div');
    el.textContent = value ?? '';
    return el.innerHTML;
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

// Per-ONU view onto a PPPoE secret: which router/username this ONU's
// subscriber logs in with, its live status, and (for admins/SA(HAL))
// the same edit/enable/disable/kick/delete controls the router-wide
// PPPoE Secrets page has. Editing here is gated the same way that page
// already is -- hasAdminPrivileges -- not requireTopologyEditor, since
// this is a router-management action rather than an OLT-topology one;
// technician/lead-technician never reach it because they have no router
// access at all.
export function renderOnuPppoePage({ appView, routerId: oltId, onuIndex }) {
    if (!oltId || !onuIndex) {
        appView.innerHTML = `<div class="container"><h3>ONU not found.</h3></div>`;
        return () => {};
    }

    const canEdit = hasAdminPrivileges(store.currentUser);

    appView.innerHTML = `
        <div class="container flex-col w-fill">
            <button id="btn-back-onu" class="btn btn-muted w-hug mb-md">&lt; Back to ONU</button>

            <div class="wrapper justify-content flex-row mb-md">
                <h4 class="text-mono">PPPoE Client</h4>
            </div>

            <div id="pppoe-client-error" class="auth-error" role="alert"></div>
            <div id="pppoe-client-body"></div>
        </div>
    `;

    document.getElementById('btn-back-onu').addEventListener('click', () => {
        window.location.hash = `#/olt/${encodeURIComponent(oltId)}/onu/${encodeURIComponent(onuIndex)}`;
    });

    const errorEl = document.getElementById('pppoe-client-error');
    const bodyEl = document.getElementById('pppoe-client-body');
    const showError = (msg = '') => { errorEl.textContent = msg; };

    let lastRenderKey = null;
    let loadedRouterId = null;

    function findOnu() {
        const detail = store.oltDetails[oltId];
        if (!detail) return null;
        return (detail.onus || []).find(o => String(o.index) === String(onuIndex)) || null;
    }

    async function doLink(routerId, username) {
        await request(`/api/topology/olts/${encodeURIComponent(oltId)}/onus/${encodeURIComponent(onuIndex)}/pppoe`, {
            method: 'PUT',
            body: JSON.stringify({ routerId, username })
        });
        store.getOltDetail(oltId);
    }

    async function doUnlink({ silent = false } = {}) {
        try {
            await request(`/api/topology/olts/${encodeURIComponent(oltId)}/onus/${encodeURIComponent(onuIndex)}/pppoe`, {
                method: 'PUT',
                body: JSON.stringify({})
            });
            store.getOltDetail(oltId);
        } catch (error) {
            if (!silent) showError(error.message);
        }
    }

    function renderLinkForm(onu) {
        const routerOptions = (store.routers || [])
            .map(r => `<option value="${escapeHtml(r.id)}">${escapeHtml(r.name)}</option>`)
            .join('');

        bodyEl.innerHTML = `
            <div class="card-box flex-col" style="gap:10px; max-width:420px;">
                <p class="text-small text-muted">Link this ONU to a PPPoE secret so its subscriber session shows up here.</p>
                <div class="input-group w-fill">
                    <label class="text-small text-muted mb-xs" style="display:block;">Router</label>
                    <select id="link-router" class="input-field w-fill">
                        <option value="">Select a router...</option>
                        ${routerOptions}
                    </select>
                </div>
                <div class="input-group w-fill">
                    <label class="text-small text-muted mb-xs" style="display:block;">PPPoE Username</label>
                    <input type="text" id="link-username" class="input-field w-fill" list="link-username-options" placeholder="e.g. customer123">
                    <datalist id="link-username-options"></datalist>
                </div>
                <div class="flex-row" style="gap:8px;">
                    <button id="btn-do-link" class="btn btn-primary">Link Account</button>
                    ${onu.pppoeUsername ? '<button id="btn-cancel-link" class="btn btn-muted">Cancel</button>' : ''}
                </div>
            </div>
        `;

        const routerSelect = document.getElementById('link-router');
        const usernameInput = document.getElementById('link-username');
        const usernameOptions = document.getElementById('link-username-options');

        routerSelect.value = onu.pppoeRouterId || '';
        usernameInput.value = onu.pppoeUsername || '';

        const refreshUsernameOptions = () => {
            const rId = routerSelect.value;
            usernameOptions.innerHTML = (store.pppoeList[rId] || [])
                .map(a => `<option value="${escapeHtml(a.name)}"></option>`)
                .join('');
        };
        refreshUsernameOptions();

        routerSelect.addEventListener('change', () => {
            const rId = routerSelect.value;
            if (rId) { store.getPppoe(rId); store.getPppActive(rId); }
            refreshUsernameOptions();
        });

        document.getElementById('btn-do-link').addEventListener('click', async () => {
            const rId = routerSelect.value;
            const username = usernameInput.value.trim();
            if (!rId || !username) { showError('Choose a router and enter a username.'); return; }
            try {
                showError();
                await doLink(rId, username);
            } catch (error) {
                showError(error.message);
            }
        });

        document.getElementById('btn-cancel-link')?.addEventListener('click', () => update(true));
    }

    function renderLinked(onu) {
        const routerInfo = (store.routers || []).find(r => r.id === onu.pppoeRouterId);
        const routerName = routerInfo?.name || onu.pppoeRouterId;
        const account = (store.pppoeList[onu.pppoeRouterId] || []).find(a => a.name === onu.pppoeUsername);
        const activeConn = account
            ? (store.pppActive[onu.pppoeRouterId] || []).find(a => a.name === account.name)
            : null;

        if (!account) {
            bodyEl.innerHTML = `
                <div class="card-box flex-col" style="gap:12px;">
                    <p>Linked to <strong>${escapeHtml(onu.pppoeUsername)}</strong> on router <strong>${escapeHtml(routerName)}</strong>,
                    but that account wasn't found there right now -- it may have been deleted, or the router hasn't reported back yet.</p>
                    ${canEdit ? `
                        <div class="flex-row" style="gap:8px;">
                            <button id="btn-create-pppoe" class="btn btn-primary">Create It Now</button>
                            <button id="btn-unlink-pppoe" class="btn btn-muted">Unlink</button>
                        </div>
                    ` : ''}
                </div>
            `;
            document.getElementById('btn-create-pppoe')?.addEventListener('click', () => {
                openPppoeModal(onu.pppoeRouterId, null, { prefillName: onu.pppoeUsername });
            });
            document.getElementById('btn-unlink-pppoe')?.addEventListener('click', () => doUnlink());
            return;
        }

        const isDisabled = account.disabled === 'true';
        const isActive = !!activeConn;
        const statusColor = isDisabled ? 'var(--status-down)' : (isActive ? 'var(--status-up)' : 'var(--text-muted)');
        const statusLabel = isDisabled ? 'Disabled' : (isActive ? 'Online' : 'Offline');
        const lastOutRaw = account['last-logged-out'];
        const lastOutDisplay = (lastOutRaw && lastOutRaw.includes('1970')) ? 'Never' : (lastOutRaw || 'Never');

        bodyEl.innerHTML = `
            <div class="card-box flex-col" style="gap:4px;">
                <div class="wrapper flex-row" style="align-items:center; gap:8px;">
                    <div style="background-color:${statusColor}; width:10px; height:10px; border-radius:50%; flex-shrink:0;"></div>
                    <span class="text-base text-mono">${escapeHtml(account.name)}</span>
                    <span class="text-small text-muted">${statusLabel}</span>
                </div>
                <span class="text-small text-muted">Router: ${escapeHtml(routerName)}</span>

                <table class="data-table mt-sm">
                    <tbody>
                        <tr><th>Assigned IP</th><td>${escapeHtml(account['remote-address'] || 'Dynamic')}</td></tr>
                        <tr><th>Profile</th><td>${escapeHtml(account.profile || 'default')}</td></tr>
                        <tr><th>Rate Limit</th><td>${escapeHtml(account['rate-limit'] || '-')}</td></tr>
                        <tr><th>Uptime</th><td>${isActive ? escapeHtml(activeConn.uptime) : '-'}</td></tr>
                        <tr><th>Last Logged Out</th><td>${escapeHtml(lastOutDisplay)}</td></tr>
                        <tr><th>Comment</th><td>${escapeHtml(account.comment || '-')}</td></tr>
                    </tbody>
                </table>

                ${canEdit ? `
                    <div class="flex-row mt-md" style="gap:8px; flex-wrap:wrap;">
                        <button id="btn-edit-pppoe" class="btn btn-muted">Edit Account</button>
                        <button id="btn-toggle-pppoe" class="btn btn-muted">${isDisabled ? 'Enable' : 'Disable'}</button>
                        ${isActive ? '<button id="btn-kick-pppoe" class="btn btn-muted">Disconnect Session</button>' : ''}
                        ${account['remote-address'] ? '<button id="btn-ping-pppoe" class="btn btn-muted">Ping</button>' : ''}
                        <button id="btn-relink-pppoe" class="btn btn-muted">Change Link</button>
                        <button id="btn-delete-pppoe" class="btn btn-danger">Delete Account</button>
                    </div>
                ` : ''}
            </div>
        `;

        document.getElementById('btn-edit-pppoe')?.addEventListener('click', () => openPppoeModal(onu.pppoeRouterId, account));
        document.getElementById('btn-toggle-pppoe')?.addEventListener('click', () => {
            store.togglePppoeStatus(onu.pppoeRouterId, account['.id'], isDisabled);
        });
        document.getElementById('btn-kick-pppoe')?.addEventListener('click', () => {
            if (activeConn && confirm(`Kick ${account.name} off the network immediately?`)) {
                store.kickPppoe(onu.pppoeRouterId, activeConn['.id']);
            }
        });
        document.getElementById('btn-ping-pppoe')?.addEventListener('click', () => {
            openPingWindow({ mode: 'router', routerId: onu.pppoeRouterId, initialTarget: account['remote-address'] });
        });
        document.getElementById('btn-relink-pppoe')?.addEventListener('click', () => renderLinkForm(onu));
        document.getElementById('btn-delete-pppoe')?.addEventListener('click', async () => {
            if (!confirm(`Delete PPPoE account '${account.name}'? This also unlinks it from this ONU.`)) return;
            store.removePppoe(onu.pppoeRouterId, account['.id']);
            if (activeConn) store.kickPppoe(onu.pppoeRouterId, activeConn['.id']);
            await doUnlink({ silent: true });
        });
    }

    function update(force = false) {
        const onu = findOnu();
        if (!onu) {
            bodyEl.innerHTML = `<p class="text-muted">Loading ONU...</p>`;
            return;
        }

        if (onu.pppoeRouterId && onu.pppoeRouterId !== loadedRouterId) {
            loadedRouterId = onu.pppoeRouterId;
            store.getPppoe(loadedRouterId);
            store.getPppActive(loadedRouterId);
        }

        const key = JSON.stringify({
            link: `${onu.pppoeRouterId}|${onu.pppoeUsername}`,
            pppoe: store.pppoeList[onu.pppoeRouterId],
            active: store.pppActive[onu.pppoeRouterId],
            routerCount: (store.routers || []).length,
        });
        if (!force && key === lastRenderKey) return;
        lastRenderKey = key;

        if (onu.pppoeUsername && onu.pppoeRouterId) {
            renderLinked(onu);
        } else if (canEdit) {
            renderLinkForm(onu);
        } else {
            bodyEl.innerHTML = `<div class="card-box"><p class="text-muted">No PPPoE account is linked to this ONU yet.</p></div>`;
        }
    }

    store.init();
    const listener = () => update();
    store.subscribe(listener);
    store.getOltDetail(oltId);
    update(true);

    return () => {
        store.unsubscribe(listener);
    };
}
