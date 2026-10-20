import { store } from '../core/store.js';
import { hasAdminPrivileges } from '../utils/roles.js';
import { mountConfigLogTable } from '../components/configLog.js';

// Configuration history of the whole OLT.
export function renderOltConfigLogPage({ appView, routerId: oltId }) {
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
                <h4 id="log-title" class="text-mono"> Config Log </h4>
                <div class="flex-row" style="gap:8px;">
                    <button id="btn-refresh" class="btn btn-primary"> Refresh </button>
                </div>
            </div>

            <div id="olt-log"></div>

        </div>
    `;

    const setTitle = () => {
        const olt = (store.olts || []).find(o => o.id === oltId);
        document.getElementById('log-title').textContent = olt ? ` Config Log · ${olt.name} ` : ' Config Log ';
    };

    store.init();
    setTitle();
    const listener = () => setTitle();
    store.subscribe(listener);

    const log = mountConfigLogTable(document.getElementById('olt-log'), { oltId, limit: 100, showOnu: true });

    document.getElementById('btn-back').onclick = () => {
        window.location.hash = `#/olt-details?id=${encodeURIComponent(oltId)}`;
    };
    document.getElementById('btn-refresh').onclick = () => log.reload();

    return () => { log.destroy(); store.unsubscribe(listener); };
}
