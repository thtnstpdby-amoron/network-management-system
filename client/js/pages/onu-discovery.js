import { store } from '../core/store.js';
import { hasAdminPrivileges } from '../utils/roles.js';
import { createDataTable } from '../components/dataTable.js';
import { oltSsh } from '../utils/oltSsh.js';

const AUTO_REFRESH_MS = 30000;

export function renderOnuDiscoveryPage({ appView, routerId: oltId }) {
    if (!oltId || !hasAdminPrivileges(store.currentUser)) {
        appView.innerHTML = `<div class="container"><h3>Not available.</h3></div>`;
        return () => {};
    }

    appView.innerHTML = `
        <div class="container flex-col">

            <button id="btn-back" class="btn btn-muted w-hug">
                &lt; Back to OLT
            </button>

            <div class="head-container flex-row justify-content w-fill">
                <h4 id="discovery-title" class="text-mono"> New ONUs </h4>
                <div class="flex-row" style="gap:8px; align-items:center;">
                    <span id="discovery-status" class="text-muted text-small"></span>
                    <button id="btn-refresh" class="btn btn-primary"> Refresh </button>
                </div>
            </div>

            <div id="discovery-error" class="text-small" style="display:none; color:var(--status-down); padding:6px 0;"></div>

            <div class="table-container">
                <table class="data-table">
                    <thead>
                        <tr>
                            <th>PON</th>
                            <th>Serial</th>
                            <th>State</th>
                        </tr>
                    </thead>
                    <tbody id="discovery-rows"></tbody>
                </table>
            </div>

        </div>
    `;

    const $ = (id) => document.getElementById(id);
    let alive = true;
    let loading = false;

    const table = createDataTable({
        tbody: $('discovery-rows'),
        columns: 3,
        emptyMessage: 'No unconfigured ONUs found.',
        getId: (onu) => `${onu.slot}/${onu.pon}/${onu.serial}`,

        buildRow: () => `
            <td class="td-pon"></td>
            <td class="td-serial"></td>
            <td class="td-state"></td>
        `,

        bindRow: (tr) => {
            tr.style.cursor = 'pointer';
            tr.onclick = () => {
                const onu = tr._onu;
                const q = new URLSearchParams({ slot: onu.slot, pon: onu.pon, serial: onu.serial });
                window.location.hash = `#/olt/${encodeURIComponent(oltId)}/register?${q}`;
            };
        },

        updateRow: (tr, onu) => {
            tr._onu = onu;
            tr.querySelector('.td-pon').textContent = `${onu.slot}/${onu.pon}`;
            tr.querySelector('.td-serial').textContent = onu.serial;
            tr.querySelector('.td-state').textContent = onu.state ?? '-';
        }
    });

    function showError(message) {
        const el = $('discovery-error');
        el.textContent = message || '';
        el.style.display = message ? '' : 'none';
    }

    function setTitle() {
        const olt = (store.olts || []).find(o => o.id === oltId);
        $('discovery-title').textContent = olt ? ` New ONUs · ${olt.name} ` : ' New ONUs ';
    }

    async function load() {
        if (loading || !alive) return;
        loading = true;
        showError('');

        try {
            const data = await oltSsh('olt-get-uncfg', { oltId });
            if (!alive) return;

            table.render(data.onus);
            $('discovery-status').textContent = `Updated ${new Date().toLocaleTimeString()}`;

            if (data.raw) {
                showError('The OLT answered, but the list could not be read. Raw output: ' + data.raw.slice(0, 300));
            }
        } catch (err) {
            if (!alive) return;
            showError(err.message);
            $('discovery-status').textContent = '';
        } finally {
            loading = false;
        }
    }

    $('btn-back').onclick = () => {
        window.location.hash = `#/olt-details?id=${encodeURIComponent(oltId)}`;
    };
    $('btn-refresh').onclick = load;

    store.init();
    setTitle();
    const listener = () => setTitle();
    store.subscribe(listener);

    load();
    const timer = setInterval(load, AUTO_REFRESH_MS);

    return () => {
        alive = false;
        clearInterval(timer);
        store.unsubscribe(listener);
    };
}
