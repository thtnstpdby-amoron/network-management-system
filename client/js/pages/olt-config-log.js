import { store } from '../core/store.js';
import { hasAdminPrivileges } from '../utils/roles.js';
import { mountConfigLog } from '../components/configLog.js';

// Configuration history of the whole OLT.
export function renderOltConfigLogPage({ appView, routerId: oltId }) {
    if (!oltId || !hasAdminPrivileges(store.currentUser)) {
        appView.innerHTML = `<div class="container"><h3>Not available.</h3></div>`;
        return () => {};
    }

    appView.innerHTML = `
        <div class="container flex-col w-fill">
            <button id="btn-back-olt" class="btn btn-muted w-hug mb-md">&lt; Back to OLT</button>
            <div class="wrapper justify-content flex-row mb-md">
                <h4 class="text-mono" id="log-title">Configuration log</h4>
            </div>
            <div id="olt-log"></div>
        </div>
    `;

    const setTitle = () => {
        const olt = (store.olts || []).find(o => o.id === oltId);
        document.getElementById('log-title').textContent = olt ? `Configuration log · ${olt.name}` : 'Configuration log';
    };

    document.getElementById('btn-back-olt').onclick = () => {
        window.location.hash = `#/olt-details?id=${encodeURIComponent(oltId)}`;
    };

    store.init();
    setTitle();
    const listener = () => setTitle();
    store.subscribe(listener);

    const log = mountConfigLog(document.getElementById('olt-log'), { oltId, limit: 100, hideable: false, showOnu: true });

    return () => { log.destroy(); store.unsubscribe(listener); };
}
