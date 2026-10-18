import { store } from '../core/store.js';
import { hasAdminPrivileges } from '../utils/roles.js';
import { oltSsh, escapeHtml, formatTime } from '../utils/oltSsh.js';

const AUTO_REFRESH_MS = 30000;

export function renderOnuDiscoveryPage({ appView, routerId: oltId }) {
    if (!oltId || !hasAdminPrivileges(store.currentUser)) {
        appView.innerHTML = `<div class="container"><h3>Not available.</h3></div>`;
        return () => {};
    }

    appView.innerHTML = `
        <div class="container flex-col w-fill">
            <button id="btn-back-olt" class="btn btn-muted w-hug mb-md">&lt; Back to OLT</button>

            <div class="wrapper justify-content flex-row mb-md">
                <h4 class="text-mono" id="discovery-title">New ONUs</h4>
                <button id="btn-refresh" class="btn btn-muted text-small">Refresh</button>
            </div>

            <div id="discovery-error" class="auth-error" role="alert"></div>

            <div class="card-box flex-col">
                <div class="text-small text-muted mb-sm" id="discovery-status">Connecting to the OLT…</div>
                <table class="data-table">
                    <thead>
                        <tr><th>PON</th><th>Serial</th><th>State</th><th></th></tr>
                    </thead>
                    <tbody id="discovery-rows"></tbody>
                </table>
            </div>

            <div class="wrapper mt-sm mb-sm"><span class="text-base">Recent configuration changes</span></div>
            <div class="card-box flex-col">
                <table class="data-table">
                    <thead>
                        <tr><th>Time</th><th>Admin</th><th>Action</th><th>ONU</th><th>Result</th></tr>
                    </thead>
                    <tbody id="jobs-rows"></tbody>
                </table>
            </div>
        </div>
    `;

    const errorEl = document.getElementById('discovery-error');
    const statusEl = document.getElementById('discovery-status');
    const rowsEl = document.getElementById('discovery-rows');
    const jobsEl = document.getElementById('jobs-rows');
    let alive = true;
    let loading = false;

    const olt = () => (store.olts || []).find(o => o.id === oltId);

    function setTitle() {
        const o = olt();
        document.getElementById('discovery-title').textContent = o ? `New ONUs · ${o.name}` : 'New ONUs';
    }

    function renderRows(onus) {
        rowsEl.innerHTML = '';

        if (!onus.length) {
            rowsEl.innerHTML = `<tr><td colspan="4" class="text-muted">No unconfigured ONUs found.</td></tr>`;
            return;
        }

        for (const onu of onus) {
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td>${onu.slot}/${onu.pon}</td>
                <td class="text-mono">${escapeHtml(onu.serial)}</td>
                <td>${escapeHtml(onu.state ?? '-')}</td>
                <td><button class="btn btn-primary text-small">Configure</button></td>
            `;
            tr.querySelector('button').onclick = () => {
                const q = new URLSearchParams({ slot: onu.slot, pon: onu.pon, serial: onu.serial });
                window.location.hash = `#/olt/${encodeURIComponent(oltId)}/register?${q}`;
            };
            rowsEl.appendChild(tr);
        }
    }

    async function load() {
        if (loading || !alive) return;
        loading = true;
        errorEl.textContent = '';

        try {
            const data = await oltSsh('olt-get-uncfg', { oltId });
            if (!alive) return;

            renderRows(data.onus);
            statusEl.textContent = `Updated ${new Date().toLocaleTimeString()}`;

            if (data.raw) {
                errorEl.textContent = 'The OLT answered, but the list could not be read. Raw output: ' + data.raw.slice(0, 300);
            }
        } catch (err) {
            if (!alive) return;
            errorEl.textContent = err.message;
            statusEl.textContent = 'Could not read the OLT.';
        } finally {
            loading = false;
        }
    }

    async function loadJobs() {
        try {
            const jobs = await oltSsh('olt-get-config-jobs', { oltId, limit: 15 });
            if (!alive) return;

            jobsEl.innerHTML = jobs.length ? '' : `<tr><td colspan="5" class="text-muted">Nothing yet.</td></tr>`;

            for (const j of jobs) {
                const tr = document.createElement('tr');
                tr.innerHTML = `
                    <td>${escapeHtml(formatTime(j.started_at))}</td>
                    <td>${escapeHtml(j.requested_by ?? '-')}</td>
                    <td>${escapeHtml(j.kind)}</td>
                    <td class="text-mono">${escapeHtml(j.onu_index ?? '-')}</td>
                    <td title="${escapeHtml(j.error ?? '')}">${escapeHtml(j.status)}</td>
                `;
                jobsEl.appendChild(tr);
            }
        } catch {
            /* history is optional */
        }
    }

    document.getElementById('btn-back-olt').onclick = () => {
        window.location.hash = `#/olt-details?id=${encodeURIComponent(oltId)}`;
    };
    document.getElementById('btn-refresh').onclick = () => { load(); loadJobs(); };

    store.init();
    setTitle();
    const listener = () => setTitle();
    store.subscribe(listener);

    load();
    loadJobs();
    const timer = setInterval(load, AUTO_REFRESH_MS);

    return () => {
        alive = false;
        clearInterval(timer);
        store.unsubscribe(listener);
    };
}
