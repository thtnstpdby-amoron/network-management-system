import { oltSsh } from '../utils/oltSsh.js';
import { openFormWindow, createWindow } from '../components/windows.js';
import { createDataTable } from '../components/dataTable.js';

export function renderOltPonParametersPage({ appView, routerId: oltId }) {
    let activeTab = 'bandwidth';

    appView.innerHTML = `
        <div class="container flex-col">
            <div class="flex-row justify-content w-fill mb-sm" style="align-items:center;">
                <button id="btn-back-olt" class="btn btn-muted w-hug">&lt; Back to OLT Details</button>
                <h4 class="text-base text-mono">PON Parameters / Provisioning Templates</h4>
            </div>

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
                
                <!-- TAB 1: Bandwidth Profiles -->
                <div id="tab-content-bandwidth" class="flex-resp w-fill" style="gap:24px;">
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

                <!-- TAB 2: VLANs -->
                <div id="tab-content-vlans" class="flex-resp w-fill" style="gap:24px; display:none;">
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

    document.getElementById('btn-back-olt').onclick = () => window.location.hash = `#/olt-details?id=${encodeURIComponent(oltId)}`;

    const loadingEl = document.getElementById('loading-spinner');
    const contentEl = document.getElementById('content-container');
    const errorEl = document.getElementById('error-banner');
    
    const tabBtnBandwidth = document.getElementById('tab-btn-bandwidth');
    const tabBtnVlans = document.getElementById('tab-btn-vlans');
    const tabBtnOnuTypes = document.getElementById('tab-btn-onutypes');
    const tabContentBandwidth = document.getElementById('tab-content-bandwidth');
    const tabContentVlans = document.getElementById('tab-content-vlans');
    const tabContentOnuTypes = document.getElementById('tab-content-onutypes');

    function switchTab(tabKey) {
        activeTab = tabKey;
        tabBtnBandwidth.className = `btn ${activeTab === 'bandwidth' ? 'btn-primary' : 'btn-muted'}`;
        tabBtnVlans.className = `btn ${activeTab === 'vlans' ? 'btn-primary' : 'btn-muted'}`;
        tabBtnOnuTypes.className = `btn ${activeTab === 'onutypes' ? 'btn-primary' : 'btn-muted'}`;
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
            <td>
                <div class="flex-row" style="gap:6px;">
                    <button class="btn btn-muted text-small btn-edit">Edit</button>
                    <button class="btn text-small btn-delete" style="background-color:var(--status-down); color:#fff;">Delete</button>
                </div>
            </td>
        `,
        bindRow: (tr, item) => {
            tr.querySelector('.btn-edit').onclick = () => openTcontForm(item);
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
            <td>
                <div class="flex-row" style="gap:6px;">
                    <button class="btn btn-muted text-small btn-edit">Edit</button>
                    <button class="btn text-small btn-delete" style="background-color:var(--status-down); color:#fff;">Delete</button>
                </div>
            </td>
        `,
        bindRow: (tr, item) => {
            tr.querySelector('.btn-edit').onclick = () => openTrafficForm(item);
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
            <td><button class="btn text-small btn-delete" style="background-color:var(--status-down); color:#fff;">Delete</button></td>
        `,
        bindRow: (tr, vlanId) => tr.querySelector('.btn-delete').onclick = () => handleDelete('vlan', vlanId),
        updateRow: (tr, vlanId) => tr.querySelector('.td-id strong').textContent = vlanId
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
            <td>
                <div class="flex-row" style="gap:6px;">
                    <button class="btn btn-muted text-small btn-edit">Edit</button>
                    <button class="btn text-small btn-delete" style="background-color:var(--status-down); color:#fff;">Delete</button>
                </div>
            </td>
        `,
        bindRow: (tr, item) => {
            tr.querySelector('.btn-edit').onclick = () => openVlanProfileForm(item);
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
            <td>
                <div class="flex-row" style="gap:6px;">
                    <button class="btn btn-muted text-small btn-edit">Edit</button>
                    <button class="btn text-small btn-delete" style="background-color:var(--status-down); color:#fff;">Delete</button>
                </div>
            </td>
        `,
        bindRow: (tr, item) => {
            tr.querySelector('.btn-edit').onclick = () => openOnuTypeForm(item);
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

    // --- Add/Edit Form Handlers ---

    function openTcontForm(item = null) {
        const win = createWindow({ title: item ? 'Edit T-CONT' : 'Add Dynamic T-CONT', extraClass: 'win-form', width: 420 });
        
        const unitOpts = item 
            ? `<option value="1" selected>Kbps</option><option value="1024">Mbps</option><option value="1048576">Gbps</option>`
            : `<option value="1">Kbps</option><option value="1024" selected>Mbps</option><option value="1048576">Gbps</option>`;

        win.body.innerHTML = `
            <div class="flex-col" style="gap:12px; padding-right:8px;">
                <div class="input-group">
                    <label class="text-small text-muted mb-xs">Profile Name</label>
                    <input id="tc-name" class="input-field w-fill" placeholder="e.g. UP-100M">
                </div>
                <div class="input-group">
                    <label class="text-small text-muted mb-xs">T-CONT Type</label>
                    <select id="tc-type" class="input-field w-fill">
                        <option value="1">Type 1 (Fixed - Delay Sensitive/VoIP)</option>
                        <option value="2">Type 2 (Assured - Video/IPTV)</option>
                        <option value="3">Type 3 (Assured + Maximum)</option>
                        <option value="4" selected>Type 4 (Maximum / Best Effort - Internet)</option>
                        <option value="5">Type 5 (Fixed + Assured + Maximum)</option>
                    </select>
                </div>
                
                <div class="input-group" id="row-fixed" style="display:none;">
                    <label class="text-small text-muted mb-xs">Fixed Bandwidth</label>
                    <div class="flex-row" style="gap:8px;">
                        <input id="tc-fixed" type="number" class="input-field" style="flex:1;" placeholder="0">
                        <select id="tc-fixed-unit" class="input-field" style="width:85px; flex-shrink:0;">${unitOpts}</select>
                    </div>
                </div>
                
                <div class="input-group" id="row-assured" style="display:none;">
                    <label class="text-small text-muted mb-xs">Assured Bandwidth</label>
                    <div class="flex-row" style="gap:8px;">
                        <input id="tc-assured" type="number" class="input-field" style="flex:1;" placeholder="0">
                        <select id="tc-assured-unit" class="input-field" style="width:85px; flex-shrink:0;">${unitOpts}</select>
                    </div>
                </div>
                
                <div class="input-group" id="row-max">
                    <label class="text-small text-muted mb-xs">Maximum Bandwidth</label>
                    <div class="flex-row" style="gap:8px;">
                        <input id="tc-max" type="number" class="input-field" style="flex:1;" placeholder="0">
                        <select id="tc-max-unit" class="input-field" style="width:85px; flex-shrink:0;">${unitOpts}</select>
                    </div>
                </div>
                <div id="tc-error" class="text-small" style="color:var(--status-down); display:none;"></div>
            </div>
            <div class="flex-row justify-end mt-sm" style="gap:8px; padding-top:12px; border-top:1px solid var(--border-color);">
                <button id="tc-cancel" class="btn btn-muted">Cancel</button>
                <button id="tc-save" class="btn btn-primary">Save to OLT</button>
            </div>
        `;

        const typeSel = win.body.querySelector('#tc-type');
        const rowFixed = win.body.querySelector('#row-fixed');
        const rowAssured = win.body.querySelector('#row-assured');
        const rowMax = win.body.querySelector('#row-max');
        const errEl = win.body.querySelector('#tc-error');
        const nameEl = win.body.querySelector('#tc-name');

        typeSel.addEventListener('change', () => {
            const t = Number(typeSel.value);
            rowFixed.style.display = (t === 1 || t === 5) ? 'block' : 'none';
            rowAssured.style.display = (t === 2 || t === 3 || t === 5) ? 'block' : 'none';
            rowMax.style.display = (t === 3 || t === 4 || t === 5) ? 'block' : 'none';
        });

        // Pre-fill data if editing (Live data comes back in Kbps from the OLT)
        if (item) {
            nameEl.value = item.name;
            nameEl.disabled = true; 
            typeSel.value = String(item.type);

            if (item.fbw != null) win.body.querySelector('#tc-fixed').value = item.fbw;
            if (item.abw != null) win.body.querySelector('#tc-assured').value = item.abw;
            if (item.mbw != null) win.body.querySelector('#tc-max').value = item.mbw;
        }
        
        typeSel.dispatchEvent(new Event('change'));

        win.body.querySelector('#tc-cancel').onclick = () => win.close();
        win.body.querySelector('#tc-save').onclick = async () => {
            errEl.style.display = 'none';
            const name = nameEl.value.trim();
            const type = Number(typeSel.value);
            
            if (!name) return errEl.textContent = 'Profile name is required.', errEl.style.display = 'block';

            // Calculate exact Kbps for each field
            const fixed = Number(win.body.querySelector('#tc-fixed').value) * Number(win.body.querySelector('#tc-fixed-unit').value);
            const assured = Number(win.body.querySelector('#tc-assured').value) * Number(win.body.querySelector('#tc-assured-unit').value);
            const maximum = Number(win.body.querySelector('#tc-max').value) * Number(win.body.querySelector('#tc-max-unit').value);

            if ((type === 1 || type === 5) && fixed <= 0) return errEl.textContent = 'Fixed bandwidth must be greater than 0.', errEl.style.display = 'block';
            if ((type === 2 || type === 3 || type === 5) && assured <= 0) return errEl.textContent = 'Assured bandwidth must be greater than 0.', errEl.style.display = 'block';
            if ((type === 3 || type === 4 || type === 5) && maximum <= 0) return errEl.textContent = 'Maximum bandwidth must be greater than 0.', errEl.style.display = 'block';
            if (type === 3 && maximum < assured) return errEl.textContent = 'Maximum cannot be less than Assured.', errEl.style.display = 'block';
            if (type === 5 && maximum < (fixed + assured)) return errEl.textContent = 'Maximum must be >= (Fixed + Assured).', errEl.style.display = 'block';

            try {
                win.body.querySelector('#tc-save').textContent = 'Saving...';
                win.body.querySelector('#tc-save').disabled = true;
                await oltSsh('olt-add-profile', {
                    oltId, target: 'tcont',
                    data: { name, type, fixed, assured, maximum }
                });
                win.close();
                loadData();
            } catch (err) {
                errEl.textContent = err.message;
                errEl.style.display = 'block';
                win.body.querySelector('#tc-save').textContent = 'Save to OLT';
                win.body.querySelector('#tc-save').disabled = false;
            }
        };
    }

    function openTrafficForm(item = null) {
        const win = createWindow({ title: item ? 'Edit Downstream Traffic' : 'Add Downstream Traffic', extraClass: 'win-form', width: 400 });
        
        const unitOpts = item 
            ? `<option value="1" selected>Kbps</option><option value="1024">Mbps</option><option value="1048576">Gbps</option>`
            : `<option value="1">Kbps</option><option value="1024" selected>Mbps</option><option value="1048576">Gbps</option>`;

        win.body.innerHTML = `
            <div class="flex-col" style="gap:12px; padding-right:8px;">
                <div class="input-group">
                    <label class="text-small text-muted mb-xs">Profile Name</label>
                    <input id="tr-name" class="input-field w-fill" placeholder="e.g. 50M-DOWN">
                </div>
                
                <div class="input-group">
                    <label class="text-small text-muted mb-xs">SIR / Assured Bandwidth (Optional)</label>
                    <div class="flex-row" style="gap:8px;">
                        <input id="tr-sir" type="number" class="input-field" style="flex:1;" placeholder="0">
                        <select id="tr-sir-unit" class="input-field" style="width:85px; flex-shrink:0;">${unitOpts}</select>
                    </div>
                </div>
                
                <div class="input-group">
                    <label class="text-small text-muted mb-xs">PIR / Maximum Bandwidth</label>
                    <div class="flex-row" style="gap:8px;">
                        <input id="tr-pir" type="number" class="input-field" style="flex:1;" placeholder="0">
                        <select id="tr-pir-unit" class="input-field" style="width:85px; flex-shrink:0;">${unitOpts}</select>
                    </div>
                </div>
                <div id="tr-error" class="text-small" style="color:var(--status-down); display:none;"></div>
            </div>
            <div class="flex-row justify-end mt-sm" style="gap:8px; padding-top:12px; border-top:1px solid var(--border-color);">
                <button id="tr-cancel" class="btn btn-muted">Cancel</button>
                <button id="tr-save" class="btn btn-primary">Save to OLT</button>
            </div>
        `;

        const errEl = win.body.querySelector('#tr-error');
        const nameEl = win.body.querySelector('#tr-name');
        
        if (item) {
            nameEl.value = item.name;
            nameEl.disabled = true; // Lock primary identifier
            if (item.sir != null) win.body.querySelector('#tr-sir').value = item.sir;
            if (item.pir != null) win.body.querySelector('#tr-pir').value = item.pir;
        }

        win.body.querySelector('#tr-cancel').onclick = () => win.close();
        win.body.querySelector('#tr-save').onclick = async () => {
            errEl.style.display = 'none';
            const name = nameEl.value.trim();
            
            if (!name) return errEl.textContent = 'Profile name is required.', errEl.style.display = 'block';

            const sir = Number(win.body.querySelector('#tr-sir').value) * Number(win.body.querySelector('#tr-sir-unit').value);
            const pir = Number(win.body.querySelector('#tr-pir').value) * Number(win.body.querySelector('#tr-pir-unit').value);

            if (pir <= 0) return errEl.textContent = 'Maximum Bandwidth (PIR) must be greater than 0.', errEl.style.display = 'block';
            if (sir > pir) return errEl.textContent = 'Assured (SIR) cannot be greater than Maximum (PIR).', errEl.style.display = 'block';

            try {
                win.body.querySelector('#tr-save').textContent = 'Saving...';
                win.body.querySelector('#tr-save').disabled = true;
                await oltSsh('olt-add-profile', {
                    oltId, target: 'traffic',
                    data: { name, sir, pir }
                });
                win.close();
                loadData();
            } catch (err) {
                errEl.textContent = err.message;
                errEl.style.display = 'block';
                win.body.querySelector('#tr-save').textContent = 'Save to OLT';
                win.body.querySelector('#tr-save').disabled = false;
            }
        };
    }

    function openVlanProfileForm(item = null) {
        const win = createWindow({ title: item ? 'Edit VLAN Profile' : 'Add VLAN Profile (PPPoE/HSI)', extraClass: 'win-form', width: 400 });
        win.body.innerHTML = `
            <div class="flex-col" style="gap:12px; padding-right:8px;">
                <div class="input-group">
                    <label class="text-small text-muted mb-xs">Profile Name</label>
                    <input id="vp-name" class="input-field w-fill" placeholder="e.g. PPPoE118">
                </div>
                <div class="input-group">
                    <label class="text-small text-muted mb-xs">CVLAN ID</label>
                    <input id="vp-vlan" type="number" class="input-field w-fill" placeholder="1-4094">
                </div>
                <div id="vp-error" class="text-small" style="color:var(--status-down); display:none;"></div>
            </div>
            <div class="flex-row justify-end mt-sm" style="gap:8px; padding-top:12px; border-top:1px solid var(--border-color);">
                <button id="vp-cancel" class="btn btn-muted">Cancel</button>
                <button id="vp-save" class="btn btn-primary">Save to OLT</button>
            </div>
        `;
        
        const nameEl = win.body.querySelector('#vp-name');
        const vlanEl = win.body.querySelector('#vp-vlan');
        const errEl = win.body.querySelector('#vp-error');

        if (item) {
            nameEl.value = item.name;
            nameEl.disabled = true; 
            vlanEl.value = item.cvlan || '';
        }

        win.body.querySelector('#vp-cancel').onclick = () => win.close();
        win.body.querySelector('#vp-save').onclick = async () => {
            errEl.style.display = 'none';
            const name = nameEl.value.trim();
            const vlan = Number(vlanEl.value);

            if (!name || !vlan) return errEl.textContent = 'Name and CVLAN are required.', errEl.style.display = 'block';

            try {
                win.body.querySelector('#vp-save').textContent = 'Saving...';
                win.body.querySelector('#vp-save').disabled = true;
                await oltSsh('olt-add-profile', {
                    oltId, target: 'vlan-profile',
                    data: { name, vlan }
                });
                win.close();
                loadData();
            } catch (err) {
                errEl.textContent = err.message;
                errEl.style.display = 'block';
                win.body.querySelector('#vp-save').textContent = 'Save to OLT';
                win.body.querySelector('#vp-save').disabled = false;
            }
        };
    }

    function openOnuTypeForm(item = null) {
        const win = createWindow({ title: item ? 'Edit Hardware ONU Type' : 'Add Hardware ONU Type', extraClass: 'win-form', width: 450 });
        win.body.innerHTML = `
            <div class="flex-col win-form-scroll" style="gap:12px; padding-right:8px; max-height:60vh; overflow-y:auto;">
                <div class="input-group"><label class="text-small text-muted mb-xs">Type Name</label><input id="ot-name" class="input-field w-fill" placeholder="e.g. ZTE-F660"></div>
                <div class="input-group"><label class="text-small text-muted mb-xs">Description</label><input id="ot-desc" class="input-field w-fill" placeholder="e.g. 4ETH, 2POTS"></div>
                <div class="input-group"><label class="text-small text-muted mb-xs">Max T-CONTs</label><input id="ot-tcont" type="number" class="input-field w-fill" placeholder="7"></div>
                <div class="input-group"><label class="text-small text-muted mb-xs">Max GEM Ports</label><input id="ot-gem" type="number" class="input-field w-fill" placeholder="32"></div>
                <div class="input-group"><label class="text-small text-muted mb-xs">Max Switch per Slot</label><input id="ot-sw" type="number" class="input-field w-fill" placeholder="1"></div>
                <div class="input-group"><label class="text-small text-muted mb-xs">Max Flow per Switch</label><input id="ot-flow" type="number" class="input-field w-fill" placeholder="8"></div>
                <div class="input-group"><label class="text-small text-muted mb-xs">Max IP Hosts</label><input id="ot-ip" type="number" class="input-field w-fill" placeholder="2"></div>
                <div id="ot-error" class="text-small" style="color:var(--status-down); display:none;"></div>
            </div>
            <div class="flex-row justify-end mt-sm" style="gap:8px; padding-top:12px; border-top:1px solid var(--border-color); flex-shrink:0;">
                <button id="ot-cancel" class="btn btn-muted">Cancel</button>
                <button id="ot-save" class="btn btn-primary">Save to OLT</button>
            </div>
        `;
        
        const nameEl = win.body.querySelector('#ot-name');
        const errEl = win.body.querySelector('#ot-error');
        
        if (item) {
            nameEl.value = item.name;
            nameEl.disabled = true; 
            win.body.querySelector('#ot-desc').value = item.description || '';
            win.body.querySelector('#ot-tcont').value = item.maxTcont || '';
            win.body.querySelector('#ot-gem').value = item.maxGemport || '';
            win.body.querySelector('#ot-sw').value = item.maxSwitch || '';
            win.body.querySelector('#ot-flow').value = item.maxFlow || '';
            win.body.querySelector('#ot-ip').value = item.maxIphost || '';
        }

        win.body.querySelector('#ot-cancel').onclick = () => win.close();
        win.body.querySelector('#ot-save').onclick = async () => {
            errEl.style.display = 'none';
            const name = nameEl.value.trim();
            if (!name) return errEl.textContent = 'Type Name is required.', errEl.style.display = 'block';

            const parseNum = (val) => val ? Number(val) : undefined;
            try {
                win.body.querySelector('#ot-save').textContent = 'Saving...';
                win.body.querySelector('#ot-save').disabled = true;
                await oltSsh('olt-add-profile', {
                    oltId, target: 'onu-type',
                    data: { 
                        name, 
                        description: win.body.querySelector('#ot-desc').value.trim(),
                        maxTcont: parseNum(win.body.querySelector('#ot-tcont').value),
                        maxGemport: parseNum(win.body.querySelector('#ot-gem').value),
                        maxSwitch: parseNum(win.body.querySelector('#ot-sw').value),
                        maxFlow: parseNum(win.body.querySelector('#ot-flow').value),
                        maxIphost: parseNum(win.body.querySelector('#ot-ip').value)
                    }
                });
                win.close();
                loadData();
            } catch (err) {
                errEl.textContent = err.message;
                errEl.style.display = 'block';
                win.body.querySelector('#ot-save').textContent = 'Save to OLT';
                win.body.querySelector('#ot-save').disabled = false;
            }
        };
    }

    // Attach "Add" Buttons to the unified handlers
    document.getElementById('btn-add-tcont').onclick = () => openTcontForm();
    document.getElementById('btn-add-traffic').onclick = () => openTrafficForm();
    document.getElementById('btn-add-vlan-profile').onclick = () => openVlanProfileForm();
    document.getElementById('btn-add-onu-type').onclick = () => openOnuTypeForm();

    // Standard Form for VLAN IDs
    document.getElementById('btn-add-vlan').onclick = () => {
        openFormWindow({
            title: 'Create VLAN',
            fields: [{ id: 'f-id', placeholder: 'VLAN ID (1-4094)', type: 'number' }],
            saveText: 'Save to OLT',
            onSave: async (data) => {
                if (!data['f-id']) return alert('VLAN ID is required.');
                try {
                    await oltSsh('olt-add-profile', { oltId, target: 'vlan', data: { id: Number(data['f-id']) } });
                    loadData(); return true; 
                } catch (err) { alert(err.message); return false; }
            }
        });
    };

    loadData();

    return () => {};
}