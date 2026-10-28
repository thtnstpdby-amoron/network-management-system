import { oltSsh } from '../utils/oltSsh.js';
import { openFormWindow } from '../components/windows.js';
import { createDataTable } from '../components/dataTable.js';

export function renderOltPonParametersPage({ appView, routerId: oltId }) {
    let activeTab = 'bandwidth'; // Default active tab: 'bandwidth' | 'vlans' | 'onutypes'

    appView.innerHTML = `
        <div class="container flex-col">
            <div class="flex-row justify-content w-fill mb-sm" style="align-items:center;">
                <button id="btn-back-olt" class="btn btn-muted w-hug">&lt; Back to OLT Details</button>
                <h4 class="text-base text-mono">PON Parameters / Provisioning Templates</h4>
            </div>

            <!-- Tab Navigation Bar -->
            <div id="param-nav-tabs" class="flex-row mb-md" style="gap:8px;">
                <button id="tab-btn-bandwidth" class="btn ${activeTab === 'bandwidth' ? 'btn-primary' : 'btn-muted'}">Bandwidth Profiles</button>
                <button id="tab-btn-vlans" class="btn ${activeTab === 'vlans' ? 'btn-primary' : 'btn-muted'}">VLAN Config</button>
                <button id="tab-btn-onutypes" class="btn ${activeTab === 'onutypes' ? 'btn-primary' : 'btn-muted'}">ONU Types</button>
            </div>

            <div id="loading-spinner" class="text-muted text-small" style="padding: 20px 0;">
                Fetching live configuration from OLT... (This may take a few seconds)
            </div>
            <div id="error-banner" class="text-small" style="display:none; color:var(--status-down); padding:6px 0;"></div>

            <div id="content-container" style="display:none; flex-direction:column; gap:24px;">
                
                <!-- TAB 1: Bandwidth Profiles (Upstream T-CONT & Downstream Traffic) -->
                <div id="tab-content-bandwidth" class="flex-resp w-fill" style="gap:24px;">
                    <!-- T-CONT Profiles (Upstream) -->
                    <div class="card-box flex-col h-fill w-fill">
                        <div class="flex-row justify-content" style="align-items:center; border-bottom:1px solid var(--border-color); padding-bottom:8px; margin-bottom:8px;">
                            <h5 class="text-base text-mono">T-CONT Profiles (Upstream)</h5>
                            <button id="btn-add-tcont" class="btn btn-primary text-small">Add T-CONT</button>
                        </div>
                        <table class="data-table">
                            <thead><tr><th>Name</th><th>Type</th><th>Fixed (kbps)</th><th>Assured</th><th>Max</th><th>Action</th></tr></thead>
                            <tbody id="tcont-table-body"></tbody>
                        </table>
                    </div>

                    <!-- Traffic Profiles (Downstream) -->
                    <div class="card-box flex-col h-fill w-fill">
                        <div class="flex-row justify-content" style="align-items:center; border-bottom:1px solid var(--border-color); padding-bottom:8px; margin-bottom:8px;">
                            <h5 class="text-base text-mono">Traffic Profiles (Downstream)</h5>
                            <button id="btn-add-traffic" class="btn btn-primary text-small">Add Traffic</button>
                        </div>
                        <table class="data-table">
                            <thead><tr><th>Name</th><th>SIR (kbps)</th><th>PIR (kbps)</th><th>Action</th></tr></thead>
                            <tbody id="traffic-table-body"></tbody>
                        </table>
                    </div>
                </div>

                <!-- TAB 2: VLANs (VLAN IDs & VLAN Profiles Side-by-Side) -->
                <div id="tab-content-vlans" class="flex-resp w-fill" style="gap:24px; display:none;">
                    <!-- VLAN IDs -->
                    <div class="card-box flex-col h-fill w-fill">
                        <div class="flex-row justify-content" style="align-items:center; border-bottom:1px solid var(--border-color); padding-bottom:8px; margin-bottom:8px;">
                            <h5 class="text-base text-mono">VLAN IDs</h5>
                            <button id="btn-add-vlan" class="btn btn-primary text-small">Add VLAN</button>
                        </div>
                        <table class="data-table">
                            <thead><tr><th>VLAN ID</th><th>Action</th></tr></thead>
                            <tbody id="vlan-table-body"></tbody>
                        </table>
                    </div>

                    <!-- VLAN Profiles -->
                    <div class="card-box flex-col h-fill w-fill">
                        <div class="flex-row justify-content" style="align-items:center; border-bottom:1px solid var(--border-color); padding-bottom:8px; margin-bottom:8px;">
                            <h5 class="text-base text-mono">VLAN Profiles (HSI/PPPoE)</h5>
                            <button id="btn-add-vlan-profile" class="btn btn-primary text-small">Add Profile</button>
                        </div>
                        <table class="data-table">
                            <thead><tr><th>Profile Name</th><th>Tag Mode</th><th>CVLAN</th><th>Action</th></tr></thead>
                            <tbody id="vlan-profile-table-body"></tbody>
                        </table>
                    </div>
                </div>

                <!-- TAB 3: ONU Types -->
                <div id="tab-content-onutypes" class="card-box flex-col w-fill" style="display:none;">
                    <div class="flex-row justify-content" style="align-items:center; border-bottom:1px solid var(--border-color); padding-bottom:8px; margin-bottom:8px;">
                        <h5 class="text-base text-mono">ONU Types (Hardware Templates)</h5>
                        <button id="btn-add-onu-type" class="btn btn-primary text-small">Add ONU Type</button>
                    </div>
                    <table class="data-table">
                        <thead><tr><th>Type Name</th><th>Description</th><th>T-CONTs</th><th>GEMs</th><th>Switches</th><th>IP Hosts</th><th>Action</th></tr></thead>
                        <tbody id="onu-type-table-body"></tbody>
                    </table>
                </div>

            </div>
        </div>
    `;

    document.getElementById('btn-back-olt').onclick = () => window.location.hash = `#/olt/${encodeURIComponent(oltId)}`;

    const loadingEl = document.getElementById('loading-spinner');
    const contentEl = document.getElementById('content-container');
    const errorEl = document.getElementById('error-banner');
    
    // Tab Switching Logic
    const tabBtnBandwidth = document.getElementById('tab-btn-bandwidth');
    const tabBtnVlans = document.getElementById('tab-btn-vlans');
    const tabBtnOnuTypes = document.getElementById('tab-btn-onutypes');

    const tabContentBandwidth = document.getElementById('tab-content-bandwidth');
    const tabContentVlans = document.getElementById('tab-content-vlans');
    const tabContentOnuTypes = document.getElementById('tab-content-onutypes');

    function switchTab(tabKey) {
        activeTab = tabKey;

        // Button States
        tabBtnBandwidth.className = `btn ${activeTab === 'bandwidth' ? 'btn-primary' : 'btn-muted'}`;
        tabBtnVlans.className = `btn ${activeTab === 'vlans' ? 'btn-primary' : 'btn-muted'}`;
        tabBtnOnuTypes.className = `btn ${activeTab === 'onutypes' ? 'btn-primary' : 'btn-muted'}`;

        // Panel Visibility
        tabContentBandwidth.style.display = activeTab === 'bandwidth' ? 'flex' : 'none';
        tabContentVlans.style.display = activeTab === 'vlans' ? 'flex' : 'none';
        tabContentOnuTypes.style.display = activeTab === 'onutypes' ? 'flex' : 'none';
    }

    tabBtnBandwidth.onclick = () => switchTab('bandwidth');
    tabBtnVlans.onclick = () => switchTab('vlans');
    tabBtnOnuTypes.onclick = () => switchTab('onutypes');

    function showError(msg) {
        errorEl.textContent = msg;
        errorEl.style.display = msg ? 'block' : 'none';
    }

    // --- Delete Handler ---
    async function handleDelete(target, nameOrId) {
        if (!confirm(`Are you sure you want to delete ${target} "${nameOrId}"?`)) return;
        try {
            await oltSsh('olt-remove-profile', { oltId, target, nameOrId });
            loadData();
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
            tr.querySelector('.btn-delete').onclick = () => handleDelete('tcont', item.name);
        },
        updateRow: (tr, item) => {
            tr.querySelector('.td-name strong').textContent = item.name;
            tr.querySelector('.td-type').textContent = `Type ${item.type}`;
            tr.querySelector('.td-fbw').textContent = item.fbw ?? '-';
            tr.querySelector('.td-abw').textContent = item.abw ?? '-';
            tr.querySelector('.td-mbw').textContent = item.mbw ?? '-';
        }
    });

    const trafficTable = createDataTable({
        tbody: document.getElementById('traffic-table-body'),
        columns: 4,
        emptyMessage: 'No Traffic profiles found.',
        getId: (t) => t.name,
        buildRow: () => `
            <td class="td-name"><strong></strong></td>
            <td class="td-sir"></td>
            <td class="td-pir"></td>
            <td><button class="btn btn-muted text-small btn-delete">Delete</button></td>
        `,
        bindRow: (tr, item) => {
            tr.querySelector('.btn-delete').onclick = () => handleDelete('traffic', item.name);
        },
        updateRow: (tr, item) => {
            tr.querySelector('.td-name strong').textContent = item.name;
            tr.querySelector('.td-sir').textContent = item.sir ?? '-';
            tr.querySelector('.td-pir').textContent = item.pir ?? '-';
        }
    });

    const vlanTable = createDataTable({
        tbody: document.getElementById('vlan-table-body'),
        columns: 2,
        emptyMessage: 'No VLANs found.',
        getId: (vlanId) => vlanId,
        buildRow: () => `
            <td class="td-id"><strong></strong></td>
            <td><button class="btn btn-muted text-small btn-delete">Delete</button></td>
        `,
        bindRow: (tr, vlanId) => {
            tr.querySelector('.btn-delete').onclick = () => handleDelete('vlan', vlanId);
        },
        updateRow: (tr, vlanId) => {
            tr.querySelector('.td-id strong').textContent = vlanId;
        }
    });

    const vlanProfileTable = createDataTable({
        tbody: document.getElementById('vlan-profile-table-body'),
        columns: 4,
        emptyMessage: 'No VLAN profiles found.',
        getId: (p) => p.name,
        buildRow: () => `
            <td class="td-name"><strong></strong></td>
            <td class="td-mode"></td>
            <td class="td-cvlan"></td>
            <td><button class="btn btn-muted text-small btn-delete">Delete</button></td>
        `,
        bindRow: (tr, item) => {
            tr.querySelector('.btn-delete').onclick = () => handleDelete('vlan-profile', item.name);
        },
        updateRow: (tr, item) => {
            tr.querySelector('.td-name strong').textContent = item.name;
            tr.querySelector('.td-mode').textContent = item.tagMode ?? '-';
            tr.querySelector('.td-cvlan').textContent = item.cvlan ?? '-';
        }
    });

    const onuTypeTable = createDataTable({
        tbody: document.getElementById('onu-type-table-body'),
        columns: 7,
        emptyMessage: 'No ONU Types configured.',
        getId: (t) => t.name,
        buildRow: () => `
            <td class="td-name"><strong></strong></td>
            <td class="td-desc"></td>
            <td class="td-tcont"></td>
            <td class="td-gem"></td>
            <td class="td-switch"></td>
            <td class="td-iphost"></td>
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
            tr.querySelector('.td-iphost').textContent = item.maxIphost ?? '-';
        }
    });

    // --- Main Fetch Function ---
    async function loadData() {
        loadingEl.style.display = 'block';
        contentEl.style.display = 'none';
        showError('');

        try {
            const data = await oltSsh('olt-get-profiles', { oltId });
            
            tcontTable.render(data.tconts || []);
            trafficTable.render(data.traffic || []);
            vlanTable.render(data.vlans || []);
            vlanProfileTable.render(data.vlanProfiles || []);
            onuTypeTable.render(data.onuTypes || []);
            
            loadingEl.style.display = 'none';
            contentEl.style.display = 'flex';
        } catch (err) {
            loadingEl.style.display = 'none';
            showError(`Failed to load profiles: ${err.message}`);
        }
    }

    // --- Add Modal Forms ---
    document.getElementById('btn-add-tcont').onclick = () => {
        openFormWindow({
            title: 'Add T-CONT Profile',
            fields: [
                { id: 'f-name', placeholder: 'Name (e.g. UP-1G)' },
                { id: 'f-type', placeholder: 'Type (Usually 4)', type: 'number', value: 4 },
                { id: 'f-bw', placeholder: 'Max Bandwidth (kbps)', type: 'number' }
            ],
            saveText: 'Save to OLT',
            onSave: async (data) => {
                if (!data['f-name'] || !data['f-bw']) return alert('Name and Bandwidth are required.');
                try {
                    await oltSsh('olt-add-profile', {
                        oltId, target: 'tcont',
                        data: { name: data['f-name'], type: Number(data['f-type']), bw: Number(data['f-bw']) }
                    });
                    loadData(); return true; 
                } catch (err) { alert(err.message); return false; }
            }
        });
    };

    document.getElementById('btn-add-traffic').onclick = () => {
        openFormWindow({
            title: 'Add Downstream Traffic Profile',
            fields: [
                { id: 'f-name', placeholder: 'Name (e.g. 50M-DOWN)' },
                { id: 'f-sir', placeholder: 'SIR / Assured (kbps)', type: 'number' },
                { id: 'f-pir', placeholder: 'PIR / Max (kbps)', type: 'number' }
            ],
            saveText: 'Save to OLT',
            onSave: async (data) => {
                if (!data['f-name'] || !data['f-pir']) return alert('Name and Max Bandwidth (PIR) are required.');
                try {
                    await oltSsh('olt-add-profile', {
                        oltId, target: 'traffic',
                        data: { name: data['f-name'], sir: Number(data['f-sir'] || 0), pir: Number(data['f-pir']) }
                    });
                    loadData(); return true; 
                } catch (err) { alert(err.message); return false; }
            }
        });
    };

    document.getElementById('btn-add-vlan').onclick = () => {
        openFormWindow({
            title: 'Create VLAN',
            fields: [
                { id: 'f-id', placeholder: 'VLAN ID (1-4094)', type: 'number' }
            ],
            saveText: 'Save to OLT',
            onSave: async (data) => {
                if (!data['f-id']) return alert('VLAN ID is required.');
                try {
                    await oltSsh('olt-add-profile', {
                        oltId, target: 'vlan', data: { id: Number(data['f-id']) }
                    });
                    loadData(); return true; 
                } catch (err) { alert(err.message); return false; }
            }
        });
    };

    document.getElementById('btn-add-vlan-profile').onclick = () => {
        openFormWindow({
            title: 'Add VLAN Profile (PPPoE/HSI)',
            fields: [
                { id: 'f-name', placeholder: 'Profile Name (e.g. PPPoE118)' },
                { id: 'f-vlan', placeholder: 'CVLAN ID', type: 'number' }
            ],
            saveText: 'Save to OLT',
            onSave: async (data) => {
                if (!data['f-name'] || !data['f-vlan']) return alert('Name and CVLAN are required.');
                try {
                    await oltSsh('olt-add-profile', {
                        oltId, target: 'vlan-profile',
                        data: { name: data['f-name'], vlan: Number(data['f-vlan']) }
                    });
                    loadData(); return true; 
                } catch (err) { alert(err.message); return false; }
            }
        });
    };

    document.getElementById('btn-add-onu-type').onclick = () => {
        openFormWindow({
            title: 'Add Hardware ONU Type',
            fields: [
                { id: 'f-name', placeholder: 'Type Name (e.g. ZTE-F660)' },
                { id: 'f-desc', placeholder: 'Description (e.g. 4ETH, 2POTS)' },
                { id: 'f-tcont', placeholder: 'Max T-CONTs (Default: 7)', type: 'number' },
                { id: 'f-gem', placeholder: 'Max GEM Ports (Default: 32)', type: 'number' },
                { id: 'f-sw', placeholder: 'Max Switch per Slot (Default: 1)', type: 'number' },
                { id: 'f-flow', placeholder: 'Max Flow per Switch (Default: 8)', type: 'number' },
                { id: 'f-ip', placeholder: 'Max IP Hosts (Default: 2)', type: 'number' }
            ],
            saveText: 'Save to OLT',
            onSave: async (data) => {
                if (!data['f-name']) return alert('Type Name is required.');
                const parseNum = (val) => val ? Number(val) : undefined;
                try {
                    await oltSsh('olt-add-profile', {
                        oltId, target: 'onu-type',
                        data: { 
                            name: data['f-name'], 
                            description: data['f-desc'],
                            maxTcont: parseNum(data['f-tcont']),
                            maxGemport: parseNum(data['f-gem']),
                            maxSwitch: parseNum(data['f-sw']),
                            maxFlow: parseNum(data['f-flow']),
                            maxIphost: parseNum(data['f-ip'])
                        }
                    });
                    loadData(); return true; 
                } catch (err) { alert(err.message); return false; }
            }
        });
    };

    loadData();

    return () => {};
}