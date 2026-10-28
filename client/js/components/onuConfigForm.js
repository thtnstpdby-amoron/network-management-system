import { sectionHeader } from '../utils/icons.js';

// The ONU configuration form shared by "Register ONU" and "ONU configuration".
// Three sections, one per CLI context: registration, ONU interface, ONU management.

export const STRUCTURAL_FIELDS = [
    'onuType', 'serial', 'tcontName', 'tcontProfile', 'downProfile', 'vlan', 'style', 'vlanProfile', 'securityMgmt'
];

function row(name, label, input) {
    return `
        <div class="input-group mb-sm w-fill">
            <label class="text-small text-muted mb-xs" style="display:block;" for="cf-${name}">${label}</label>
            ${input}
        </div>`;
}

const text = (name, extra = '') => `<input id="cf-${name}" data-field="${name}" class="input-field w-fill" ${extra}>`;
const num = (name, extra = '') => `<input id="cf-${name}" data-field="${name}" type="number" class="input-field w-fill" ${extra}>`;
const select = (name, placeholder = 'Select...') => `
    <select id="cf-${name}" data-field="${name}" class="input-field w-fill" style="cursor:pointer;">
        <option value="">${placeholder}</option>
    </select>`;

// mode: 'register' (identity editable) | 'edit' (slot/pon/id fixed)
export function createOnuConfigForm(container, { mode }) {
    const edit = mode === 'edit';

    // Same section cards as the ONU details page: header with icon, body below.
    container.innerHTML = `
        <div class="container flex-resp">
            <div class="card-box">
                ${sectionHeader('Registration', 'hash')}
                <div class="wrapper flex-col">
                    ${edit
                        ? `<div class="text-small text-muted" data-role="where"></div>`
                        : row('slot', 'Slot', num('slot', 'min="1"')) + row('pon', 'PON port', num('pon', 'min="1"'))}
                    ${row('serial', 'Serial number', text('serial'))}
                    ${edit ? '' : row('onuId', 'ONU ID', `
                        <div class="flex-row" style="gap:8px;">
                            ${num('onuId', 'min="1" max="128"')}
                            <button type="button" data-role="next-id" class="btn btn-muted text-small">Next free</button>
                        </div>
                        <div data-role="id-hint" class="text-small text-muted"></div>`)}
                    ${row('onuType', 'ONU type', select('onuType', 'Loading ONU types...'))}
                </div>
            </div>

            <div class="card-box">
                ${sectionHeader('ONU Interface', 'sliders')}
                <div class="wrapper flex-col">
                    ${row('name', 'Name', text('name', 'placeholder="No spaces"'))}
                    ${row('description', 'Description', text('description'))}
                    ${row('tcontName', 'TCONT name (optional, e.g. HSI)', text('tcontName'))}
                    ${row('tcontProfile', 'TCONT profile (upstream)', select('tcontProfile', 'Loading TCONT profiles...'))}
                    ${row('downProfile', 'Downstream traffic profile (optional)', select('downProfile', 'None (Optional)'))}
                    ${row('vlan', 'VLAN', select('vlan', 'Loading VLANs...'))}
                </div>
            </div>

            <div class="card-box">
                ${sectionHeader('ONU Management', 'server')}
                <div class="wrapper flex-col">
                    ${row('style', 'Template', `
                        <select id="cf-style" data-field="style" class="input-field w-fill" style="cursor:pointer;">
                            <option value="service">Newer: service HSI + wan-ip</option>
                            <option value="flow">Older: flow mode + pppoe</option>
                        </select>`)}
                    ${row('pppoeUsername', 'PPPoE username (optional)', text('pppoeUsername', 'autocomplete="off"'))}
                    ${row('pppoePassword', 'PPPoE password', `<input id="cf-pppoePassword" data-field="pppoePassword" type="password" class="input-field w-fill" autocomplete="new-password">`)}
                    <div data-role="row-vlanProfile">${row('vlanProfile', 'VLAN profile (PPPoE WAN)', select('vlanProfile', 'Loading VLAN profiles...'))}</div>
                    <label data-role="row-security" class="text-small" style="display:none;">
                        <input id="cf-securityMgmt" data-field="securityMgmt" type="checkbox"> Apply the standard security-mgmt lines
                    </label>
                    <div data-role="lock-note" class="text-small text-muted"></div>
                </div>
            </div>
        </div>`;

    const q = (sel) => container.querySelector(sel);
    const field = (name) => container.querySelector(`[data-field="${name}"]`);
    const listeners = [];

    const asNumber = (el) => (!el || el.value === '' ? '' : Number(el.value));

    function syncStyle() {
        const flow = field('style').value === 'flow';
        q('[data-role="row-vlanProfile"]').style.display = flow ? 'none' : '';
        q('[data-role="row-security"]').style.display = flow ? '' : 'none';
    }

    function read() {
        return {
            slot: asNumber(field('slot')), pon: asNumber(field('pon')), onuId: asNumber(field('onuId')),
            serial: field('serial').value.trim(), onuType: field('onuType').value.trim(),
            name: field('name').value.trim(), description: field('description').value.trim(),
            tcontName: field('tcontName').value.trim(), tcontProfile: field('tcontProfile').value.trim(), downProfile: field('downProfile').value.trim(),
            vlan: asNumber(field('vlan')),
            style: field('style').value,
            pppoeUsername: field('pppoeUsername').value.trim(), pppoePassword: field('pppoePassword').value,
            vlanProfile: field('vlanProfile').value.trim(),
            securityMgmt: field('securityMgmt').checked
        };
    }

    function write(values = {}) {
        const set = (name, value) => {
            const el = field(name);
            if (!el) return;
            if (el.type === 'checkbox') {
                el.checked = !!value;
            } else {
                const strVal = value === null || value === undefined ? '' : String(value);
                // If a select doesn't have an option matching strVal yet, dynamically append it to preserve the value
                if (el.tagName === 'SELECT' && strVal && !Array.from(el.options).some(o => o.value === strVal)) {
                    const opt = document.createElement('option');
                    opt.value = strVal;
                    opt.textContent = strVal;
                    el.appendChild(opt);
                }
                el.value = strVal;
            }
        };
        Object.entries(values).forEach(([k, v]) => set(k, v));
        syncStyle();
    }

    function populateProfiles(profiles = {}) {
        // 1. ONU Types
        if (Array.isArray(profiles.onuTypes)) {
            const selectEl = field('onuType');
            const cur = selectEl.value;
            selectEl.innerHTML = '<option value="">Select ONU Type...</option>' +
                profiles.onuTypes.map(t => `<option value="${t.name}">${t.name}${t.description ? ` (${t.description})` : ''}</option>`).join('');
            if (cur) write({ onuType: cur });
        }

        // 2. TCONT Profiles
        if (Array.isArray(profiles.tconts)) {
            const selectEl = field('tcontProfile');
            const cur = selectEl.value;
            selectEl.innerHTML = '<option value="">Select TCONT Profile...</option>' +
                profiles.tconts.map(t => `<option value="${t.name}">${t.name}</option>`).join('');
            if (cur) write({ tcontProfile: cur });
        }

        // 3. Downstream Traffic Profiles
        if (Array.isArray(profiles.traffic)) {
            const selectEl = field('downProfile');
            const cur = selectEl.value;
            selectEl.innerHTML = '<option value="">None (Optional)</option>' +
                profiles.traffic.map(t => `<option value="${t.name}">${t.name}</option>`).join('');
            if (cur) write({ downProfile: cur });
        }

        // 4. VLANs
        if (Array.isArray(profiles.vlans)) {
            const selectEl = field('vlan');
            const cur = selectEl.value;
            selectEl.innerHTML = '<option value="">Select VLAN...</option>' +
                profiles.vlans.map(v => `<option value="${v}">VLAN ${v}</option>`).join('');
            if (cur) write({ vlan: cur });
        }

        // 5. VLAN Profiles (PPPoE WAN)
        if (Array.isArray(profiles.vlanProfiles)) {
            const selectEl = field('vlanProfile');
            const cur = selectEl.value;
            selectEl.innerHTML = '<option value="">Select VLAN Profile...</option>' +
                profiles.vlanProfiles.map(p => `<option value="${p.name}">${p.name} (CVLAN ${p.cvlan})</option>`).join('');
            if (cur) write({ vlanProfile: cur });
        }
    }

    function setWhere(textValue) {
        const el = q('[data-role="where"]');
        if (el) el.textContent = textValue;
    }

    // Edit mode, when VLAN/profile/type changes cannot be done safely.
    function lockStructural(reason, { pppoeExists = true } = {}) {
        STRUCTURAL_FIELDS.forEach(name => { const el = field(name); if (el) el.disabled = true; });
        if (!pppoeExists) field('pppoeUsername').disabled = true;
        q('[data-role="lock-note"]').textContent = reason
            ? `VLAN, profiles, type, serial and template are read-only here. ${reason}`
            : '';
    }

    container.querySelectorAll('input, select').forEach(el => {
        const fire = () => listeners.forEach(cb => cb());
        el.addEventListener('input', fire);
        el.addEventListener('change', fire);
    });
    field('style').addEventListener('change', syncStyle);
    syncStyle();

    return {
        read, write, populateProfiles, setWhere, lockStructural, syncStyle,
        onChange: (cb) => listeners.push(cb),
        field,
        nextIdButton: () => q('[data-role="next-id"]'),
        setIdHint: (t) => { const el = q('[data-role="id-hint"]'); if (el) el.textContent = t; }
    };
}

// True when the edit needs the ONU to be re-provisioned (customer briefly offline).
export function needsReprovision(current, loaded) {
    const s = (v) => (v === null || v === undefined ? '' : String(v).trim());
    const upper = (v) => s(v).toUpperCase();

    if (s(current.tcontName) !== s(loaded.tcontName)) return true;
    if (s(current.tcontProfile) !== s(loaded.tcontProfile)) return true;
    if (s(current.downProfile) !== s(loaded.downProfile)) return true;
    if (s(current.vlan) !== s(loaded.vlan)) return true;
    if (current.style !== loaded.style) return true;
    if (loaded.onuType && s(current.onuType) && s(current.onuType) !== s(loaded.onuType)) return true;
    if (loaded.serial && upper(current.serial) && upper(current.serial) !== upper(loaded.serial)) return true;
    if (current.style === 'service' && s(current.vlanProfile) !== s(loaded.vlanProfile)) return true;
    if (current.style === 'flow' && !!current.securityMgmt !== !!loaded.securityMgmt) return true;
    if (!s(current.pppoeUsername) !== !s(loaded.pppoeUsername)) return true;   // adding / removing a PPPoE login
    return false;
}