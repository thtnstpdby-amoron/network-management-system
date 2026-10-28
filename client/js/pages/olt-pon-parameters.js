import { oltSsh } from '../core/oltSsh.js';
import { openFormWindow } from '../components/windows.js';
import { createDataTable } from '../components/dataTable.js'; // Import your component

export function renderOltPonParametersPage({ appView, routerId: oltId }) {
    appView.innerHTML = `
        <div class="container flex-col">
            <div class="flex-row justify-content w-fill mb-sm" style="align-items:center;">
                <button id="btn-back-olt" class="btn btn-muted w-hug">&lt; Back to OLT Details</button>
                <h4 class="text-base text-mono">PON Parameters / Provisioning Templates</h4>
            </div>

            <div id="loading-spinner" class="text-muted text-small">Fetching live configuration from OLT...</div>
            <div id="error-banner" class="text-small" style="display:none; color:var(--status-down); padding:6px 0;"></div>

            <div id="content-container" style="display:none; flex-direction:column; gap:24px;">
                
                <!-- T-CONT Profiles -->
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

                <!-- ONU Types -->
                <div class="card-box flex-col">
                    <div class="flex-row justify-content" style="align-items:center; border-bottom:1px solid var(--border-color); padding-bottom:8px; margin-bottom:8px;">
                        <h5 class="text-base text-mono">ONU Types</h5>
                        <button id="btn-add-onutype" class="btn btn-primary text-small">Add ONU Type</button>
                    </div>
                    <table class="data-table">
                        <thead><tr><th>Name</th><th>Desc</th><th>T-CONTs</th><th>GEMs</th><th>Switches</th><th>Action</th></tr></thead>
                        <tbody id="onutype-table-body"></tbody>
                    </table>
                </div>
            </div>
        </div>
    `;

    document.getElementById('btn-back-olt').onclick = () => window.location.hash = `#/olt/${encodeURIComponent(oltId)}`;

    const loadingEl = document.getElementById('loading-spinner');
    const contentEl = document.getElementById('content-container');
    const errorEl = document.getElementById('error-banner');
    
    function showError(msg) {
        errorEl.textContent = msg;
        errorEl.style.display = msg ? 'block' : 'none';
    }

    // --- Delete Handler ---
    async function handleDelete(target, nameOrId) {
        if (!confirm(`Delete ${target} "${nameOrId}"?`)) return;
        try {
            await oltSsh('olt-remove-profile', { oltId, target, nameOrId });
            loadData(); // Refresh on success
        } catch (err) {
            alert(`Delete failed: ${err.message}`);
        }
    }

    // --- Data Table Configurations ---
    
    const tcontTable = createDataTable({
        tbody: document.getElementById('tcont-table-body'),
        columns: 6,
        emptyMessage: 'No T-CONT profiles found.',
        getId: (t) => t.name,
        buildRow: () => `
            <td class="td-name"><strong></strong></td>
            <td class="td-type"></td>
            <td class="td-fbw"></td>
            <td class="td-abw"></td>
            <td class="td-mbw"></td>
            <td><button class="btn btn-muted text-small btn-delete">Delete</button></td>
        `,
        bindRow: (tr, item) => {
            // Attach click listener once when row is created
            tr.querySelector('.btn-delete').onclick = () => handleDelete('tcont', item.name);
        },
        updateRow: (tr, item) => {
            // Update text content safely
            tr.querySelector('.td-name strong').textContent = item.name;
            tr.querySelector('.td-type').textContent = `Type ${item.type}`;
            tr.querySelector('.td-fbw').textContent = item.fbw;
            tr.querySelector('.td-abw').textContent = item.abw;
            tr.querySelector('.td-mbw').textContent = item.mbw;
        }
    });

    const onuTypeTable = createDataTable({
        tbody: document.getElementById('onutype-table-body'),
        columns: 6,
        emptyMessage: 'No ONU Types configured.',
        getId: (t) => t.name,
        buildRow: () => `
            <td class="td-name"><strong></strong></td>
            <td class="td-desc"></td>
            <td class="td-tcont"></td>
            <td class="td-gem"></td>
            <td class="td-switch"></td>
            <td><button class="btn btn-muted text-small btn-delete">Delete</button></td>
        `,
        bindRow: (tr, item) => {
            tr.querySelector('.btn-delete').onclick = () => handleDelete('onu-type', item.name);
        },
        updateRow: (tr, item) => {
            tr.querySelector('.td-name strong').textContent = item.name;
            tr.querySelector('.td-desc').textContent = item.description || '-';
            tr.querySelector('.td-tcont').textContent = item.maxTcont ?? '-';
            tr.querySelector('.td-gem').textContent = item.maxGemport ?? '-';
            tr.querySelector('.td-switch').textContent = item.maxSwitch ?? '-';
        }
    });

    // --- Main Fetch Function ---
    async function loadData() {
        loadingEl.style.display = 'block';
        contentEl.style.display = 'none';
        showError('');

        try {
            const data = await oltSsh('olt-get-profiles', { oltId });
            
            // Send data directly to the table components
            tcontTable.render(data.tconts);
            onuTypeTable.render(data.onuTypes);
            // trafficTable.render(data.trafficProfiles);
            
            loadingEl.style.display = 'none';
            contentEl.style.display = 'flex';
        } catch (err) {
            loadingEl.style.display = 'none';
            showError(`Failed to load profiles: ${err.message}`);
        }
    }

    // --- Add Button Listeners ---
    document.getElementById('btn-add-tcont').onclick = () => {
        openFormWindow({
            title: 'Add T-CONT',
            fields: [
                { id: 'p-name', placeholder: 'Name (e.g. UP-1G)' },
                { id: 'p-type', placeholder: 'Type', type: 'number', value: 4 },
                { id: 'p-bw', placeholder: 'Max Bandwidth (kbps)', type: 'number' }
            ],
            saveText: 'Save to OLT',
            onSave: async (data) => {
                try {
                    await oltSsh('olt-add-profile', {
                        oltId,
                        target: 'tcont',
                        data: { name: data['p-name'], type: Number(data['p-type']), bw: Number(data['p-bw']) }
                    });
                    loadData(); 
                    return true; 
                } catch (err) {
                    alert(`Failed to add: ${err.message}`);
                    return false;
                }
            }
        });
    };

    loadData();

    return () => {};
}