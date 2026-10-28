import { oltSsh, escapeHtml } from '../utils/oltSsh.js';
// Import your modal/window builder if you want to use it for the "Add" forms
import { openFormWindow } from '../components/windows.js'; 

export function renderOltPonParametersPage({ appView, routerId: oltId }) {
    appView.innerHTML = `
        <div class="container flex-col">
            <div class="flex-row justify-content w-fill mb-sm" style="align-items:center;">
                <button id="btn-back-olt" class="btn btn-muted w-hug">&lt; Back to OLT Details</button>
                <h4 class="text-base text-mono">PON Parameters / Provisioning Templates</h4>
            </div>

            <div id="loading-spinner" class="text-muted text-small">Fetching live configuration from OLT... (This may take a few seconds)</div>
            <div id="error-banner" class="text-small" style="display:none; color:var(--status-down); padding:6px 0;"></div>

            <div id="content-container" style="display:none; flex-direction:column; gap:24px;">
                
                <!-- TCONT Profiles Section -->
                <div class="card-box flex-col">
                    <div class="flex-row justify-content" style="align-items:center; border-bottom:1px solid var(--border-color); padding-bottom:8px; margin-bottom:8px;">
                        <h5 class="text-base text-mono">T-CONT Profiles</h5>
                        <button id="btn-add-tcont" class="btn btn-primary text-small">Add T-CONT</button>
                    </div>
                    <table class="data-table">
                        <thead><tr><th>Name</th><th>Type</th><th>Fixed (kbps)</th><th>Assured</th><th>Max</th><th>Action</th></tr></thead>
                        <tbody id="tcont-table-body"></tbody>
                    </table>
                </div>

                <!-- You will add similar card-boxes here for VLANs, Traffic Profiles, and ONU Types -->

            </div>
        </div>
    `;

    document.getElementById('btn-back-olt').onclick = () => {
        window.location.hash = `#/olt/${encodeURIComponent(oltId)}`;
    };

    const loadingEl = document.getElementById('loading-spinner');
    const contentEl = document.getElementById('content-container');
    const errorEl = document.getElementById('error-banner');

    function showError(msg) {
        errorEl.textContent = msg;
        errorEl.style.display = msg ? 'block' : 'none';
    }

    // Main render function that fetches and builds the tables
    async function loadData() {
        loadingEl.style.display = 'block';
        contentEl.style.display = 'none';
        showError('');

        try {
            // Fetch live data directly using the Promise wrapper
            const data = await oltSsh('olt-get-profiles', { oltId });
            
            renderTconts(data.tconts);
            // renderTraffic(data.traffic);
            // renderVlans(data.vlans);
            // renderOnuTypes(data.onuTypes);
            
            loadingEl.style.display = 'none';
            contentEl.style.display = 'flex';
        } catch (err) {
            loadingEl.style.display = 'none';
            showError(`Failed to load profiles: ${err.message}`);
        }
    }

    function renderTconts(tconts) {
        const tbody = document.getElementById('tcont-table-body');
        tbody.innerHTML = tconts.map(t => `
            <tr>
                <td><strong>${escapeHtml(t.name)}</strong></td>
                <td>Type ${t.type}</td>
                <td>${t.fbw}</td>
                <td>${t.abw}</td>
                <td>${t.mbw}</td>
                <td>
                    <button class="btn btn-muted text-small btn-delete-tcont" data-name="${escapeHtml(t.name)}">Delete</button>
                </td>
            </tr>
        `).join('') || `<tr><td colspan="6" class="text-muted text-center">No T-CONT profiles found</td></tr>`;

        // Attach delete listeners
        tbody.querySelectorAll('.btn-delete-tcont').forEach(btn => {
            btn.onclick = () => handleDelete('tcont', btn.dataset.name);
        });
    }

    async function handleDelete(target, nameOrId) {
        if (!confirm(`Are you sure you want to delete ${target} "${nameOrId}"?`)) return;
        
        try {
            await oltSsh('olt-remove-profile', { oltId, target, nameOrId });
            loadData(); // Re-fetch the live data to refresh the UI
        } catch (err) {
            alert(`Delete failed: ${err.message}`);
        }
    }

    // Example Add Handler
    document.getElementById('btn-add-tcont').onclick = () => {
        openFormWindow({
            title: 'Add T-CONT Profile',
            fields: [
                { id: 'p-name', placeholder: 'Profile Name (e.g. UP-1G)' },
                { id: 'p-type', placeholder: 'Type (e.g. 4)', type: 'number', value: 4 },
                { id: 'p-bw', placeholder: 'Max Bandwidth (kbps)', type: 'number' }
            ],
            saveText: 'Save to OLT',
            onSave: async (data) => {
                if (!data['p-name'] || !data['p-bw']) return alert('Name and Bandwidth are required.');
                
                try {
                    await oltSsh('olt-add-profile', {
                        oltId,
                        target: 'tcont',
                        data: { name: data['p-name'], type: Number(data['p-type']), bw: Number(data['p-bw']) }
                    });
                    loadData(); // Re-fetch on success
                    return true; // Closes the form window
                } catch (err) {
                    alert(`Failed to add: ${err.message}`);
                    return false; // Keeps window open on error
                }
            }
        });
    };

    // Initial fetch
    loadData();

    return () => {
        // Cleanup if needed when navigating away
    };
}