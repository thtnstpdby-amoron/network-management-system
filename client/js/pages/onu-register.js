import { store } from '../core/store.js';
import { hasAdminPrivileges } from '../utils/roles.js';
import { oltSsh, escapeHtml } from '../utils/oltSsh.js';

const DEFAULTS_KEY = (oltId) => `oltRegisterDefaults:${oltId}`;

// Values worth remembering between registrations on the same OLT.
const REMEMBERED = ['onuType', 'tcontProfile', 'downProfile', 'vlan', 'vlanProfile', 'style', 'securityMgmt'];

const FALLBACK = {
    onuType: '', tcontProfile: '', downProfile: '', vlan: '', vlanProfile: '',
    style: 'service', securityMgmt: true
};

function loadDefaults(oltId) {
    try {
        return { ...FALLBACK, ...JSON.parse(localStorage.getItem(DEFAULTS_KEY(oltId)) || '{}') };
    } catch {
        return { ...FALLBACK };
    }
}

function saveDefaults(oltId, form) {
    try {
        const pick = {};
        REMEMBERED.forEach(k => { pick[k] = form[k]; });
        localStorage.setItem(DEFAULTS_KEY(oltId), JSON.stringify(pick));
    } catch { /* storage unavailable */ }
}

function field(id, label, extra = '') {
    return `
        <div class="input-group mb-sm w-fill">
            <label class="text-small text-muted mb-xs" style="display:block;" for="${id}">${label}</label>
            ${extra}
        </div>`;
}

export function renderOnuRegisterPage({ appView, routerId: oltId, params }) {
    if (!oltId || !hasAdminPrivileges(store.currentUser)) {
        appView.innerHTML = `<div class="container"><h3>Not available.</h3></div>`;
        return () => {};
    }

    const defaults = loadDefaults(oltId);

    appView.innerHTML = `
        <div class="container flex-col w-fill">
            <button id="btn-back" class="btn btn-muted w-hug mb-md">&lt; Back to new ONUs</button>

            <div class="wrapper justify-content flex-row mb-md">
                <h4 class="text-mono">Register ONU</h4>
            </div>

            <div id="reg-error" class="auth-error" role="alert"></div>

            <div class="container flex-resp">
                <div class="card-box flex-col">
                    <div class="wrapper"><span class="text-base">1 · Registration</span></div>
                    <div class="text-small text-muted mb-sm">Runs on the PON port interface.</div>
                    ${field('f-slot', 'Slot', '<input id="f-slot" type="number" min="1" class="input-field w-fill">')}
                    ${field('f-pon', 'PON port', '<input id="f-pon" type="number" min="1" class="input-field w-fill">')}
                    ${field('f-serial', 'Serial number', '<input id="f-serial" class="input-field w-fill text-mono">')}
                    ${field('f-onuId', 'ONU ID', `
                        <div class="flex-row" style="gap:8px;">
                            <input id="f-onuId" type="number" min="1" max="128" class="input-field w-fill">
                            <button type="button" id="btn-auto-id" class="btn btn-muted text-small">Next free</button>
                        </div>
                        <div id="id-hint" class="text-small text-muted"></div>`)}
                    ${field('f-onuType', 'ONU type', '<input id="f-onuType" class="input-field w-fill" placeholder="e.g. ZXHN-F609-V1.0">')}
                </div>

                <div class="card-box flex-col">
                    <div class="wrapper"><span class="text-base">2 · ONU interface</span></div>
                    <div class="text-small text-muted mb-sm">Name, profiles and service-port.</div>
                    ${field('f-name', 'Name', '<input id="f-name" class="input-field w-fill" placeholder="No spaces">')}
                    ${field('f-description', 'Description', '<input id="f-description" class="input-field w-fill">')}
                    ${field('f-tcontProfile', 'TCONT profile (upstream)', '<input id="f-tcontProfile" class="input-field w-fill">')}
                    ${field('f-downProfile', 'Downstream traffic profile (optional)', '<input id="f-downProfile" class="input-field w-fill">')}
                    ${field('f-vlan', 'VLAN', '<input id="f-vlan" type="number" min="1" max="4094" class="input-field w-fill">')}
                </div>

                <div class="card-box flex-col">
                    <div class="wrapper"><span class="text-base">3 · ONU management</span></div>
                    <div class="text-small text-muted mb-sm">WAN, PPPoE and VLAN filtering inside the ONU.</div>
                    ${field('f-style', 'Template', `
                        <select id="f-style" class="input-field w-fill" style="cursor:pointer;">
                            <option value="service">Newer: service HSI + wan-ip</option>
                            <option value="flow">Older: flow mode + pppoe</option>
                        </select>`)}
                    ${field('f-pppoeUsername', 'PPPoE username (optional)', '<input id="f-pppoeUsername" class="input-field w-fill" autocomplete="off">')}
                    ${field('f-pppoePassword', 'PPPoE password', '<input id="f-pppoePassword" type="password" class="input-field w-fill" autocomplete="new-password">')}
                    <div id="row-vlanProfile">${field('f-vlanProfile', 'VLAN profile (PPPoE WAN)', '<input id="f-vlanProfile" class="input-field w-fill">')}</div>
                    <label id="row-security" class="text-small mb-sm" style="display:none;">
                        <input id="f-securityMgmt" type="checkbox"> Apply the standard security-mgmt lines
                    </label>
                </div>
            </div>

            <div class="flex-row" style="gap:8px; margin-top:12px;">
                <button id="btn-preview" class="btn btn-primary">Preview commands</button>
                <button id="btn-apply" class="btn btn-primary" disabled>Apply to OLT</button>
                <button id="btn-cancel" class="btn btn-muted">Cancel</button>
            </div>

            <div id="preview-card" class="card-box flex-col" style="display:none; margin-top:12px;">
                <div class="wrapper"><span class="text-base">Commands that will run, in order</span></div>
                <div id="preflight" class="text-small mb-sm"></div>
                <pre id="preview-lines" class="text-mono text-small" style="white-space:pre-wrap; margin:0;"></pre>
            </div>

            <div id="result-card" class="card-box flex-col" style="display:none; margin-top:12px;"></div>
        </div>
    `;

    const $ = (id) => document.getElementById(id);
    const errorEl = $('reg-error');
    let alive = true;
    let previewedKey = null;
    let busy = false;

    // ---- initial values
    $('f-slot').value = params.get('slot') ?? '';
    $('f-pon').value = params.get('pon') ?? '';
    $('f-serial').value = params.get('serial') ?? '';
    $('f-onuType').value = defaults.onuType;
    $('f-tcontProfile').value = defaults.tcontProfile;
    $('f-downProfile').value = defaults.downProfile;
    $('f-vlan').value = defaults.vlan;
    $('f-vlanProfile').value = defaults.vlanProfile;
    $('f-style').value = defaults.style;
    $('f-securityMgmt').checked = defaults.securityMgmt !== false;

    function readForm() {
        const num = (id) => ($(id).value === '' ? '' : Number($(id).value));
        return {
            slot: num('f-slot'), pon: num('f-pon'), onuId: num('f-onuId'),
            serial: $('f-serial').value.trim(), onuType: $('f-onuType').value.trim(),
            name: $('f-name').value.trim(), description: $('f-description').value.trim(),
            tcontProfile: $('f-tcontProfile').value.trim(), downProfile: $('f-downProfile').value.trim(),
            vlan: num('f-vlan'),
            style: $('f-style').value,
            pppoeUsername: $('f-pppoeUsername').value.trim(), pppoePassword: $('f-pppoePassword').value,
            vlanProfile: $('f-vlanProfile').value.trim(),
            securityMgmt: $('f-securityMgmt').checked
        };
    }

    const formKey = () => JSON.stringify(readForm());

    function syncStyle() {
        const flow = $('f-style').value === 'flow';
        $('row-vlanProfile').style.display = flow ? 'none' : '';
        $('row-security').style.display = flow ? '' : 'none';
    }

    function invalidatePreview() {
        previewedKey = null;
        $('btn-apply').disabled = true;
    }

    function setBusy(value) {
        busy = value;
        $('btn-preview').disabled = value;
        $('btn-auto-id').disabled = value;
        $('btn-apply').disabled = value || previewedKey === null;
    }

    async function pickNextId() {
        const { slot, pon } = readForm();
        if (!slot || !pon) return;

        $('id-hint').textContent = 'Reading the port…';
        try {
            const data = await oltSsh('olt-get-pon-onus', { oltId, slot, pon });
            if (!alive) return;
            if (data.nextFreeId) $('f-onuId').value = data.nextFreeId;
            $('id-hint').textContent = data.usedIds.length
                ? `Used on this port: ${data.usedIds.join(', ')}`
                : 'No ONUs on this port yet.';
            invalidatePreview();
        } catch (err) {
            if (alive) $('id-hint').textContent = `Could not read the port: ${err.message}`;
        }
    }

    // ---- preview / apply
    function showFormError(msg) { errorEl.textContent = msg || ''; }

    async function preview() {
        showFormError('');
        $('result-card').style.display = 'none';
        setBusy(true);

        try {
            const res = await oltSsh('olt-register-onu', { oltId, form: readForm(), dryRun: true });

            if (!res.ok) {
                $('preview-card').style.display = 'none';
                showFormError(res.validation?.message ?? 'Invalid form.');
                return;
            }

            const { errors, warnings } = res.preflight;
            $('preflight').innerHTML =
                errors.map(e => `<div style="color:var(--status-down,#e74c3c);">✕ ${escapeHtml(e)}</div>`).join('') +
                warnings.map(w => `<div style="color:var(--status-warn,#f1c40f);">! ${escapeHtml(w)}</div>`).join('') +
                (!errors.length && !warnings.length ? '<div class="text-muted">Checks passed: card/port exist and the ONU id is free.</div>' : '');
            $('preview-lines').textContent = res.preview.join('\n');
            $('preview-card').style.display = '';

            previewedKey = errors.length ? null : formKey();
        } catch (err) {
            showFormError(err.message);
        } finally {
            setBusy(false);
        }
    }

    function showResult(res) {
        const card = $('result-card');
        const r = res.result;
        const tone = r.status === 'success' ? 'var(--status-up,#2ecc71)'
            : r.status === 'applied_unsaved' ? 'var(--status-warn,#f1c40f)' : 'var(--status-down,#e74c3c)';

        const titles = {
            success: 'ONU registered and saved.',
            applied_unsaved: 'ONU registered, but saving to flash failed. Run "write" on the OLT.',
            rolled_back: 'Registration failed and was rolled back. Nothing was left on the OLT.',
            rollback_failed: 'Registration failed AND the rollback failed. Check this ONU on the OLT manually.',
            failed: 'Registration failed. Nothing was changed.'
        };

        card.innerHTML = `
            <div class="wrapper"><span class="text-base" style="color:${tone};">${titles[r.status] ?? r.status}</span></div>
            ${r.failure ? `<div class="text-small mb-sm">Failed step ${r.failure.step + 1}: ${escapeHtml(r.failure.error)}</div>` : ''}
            <pre class="text-mono text-small" style="white-space:pre-wrap; margin:0;">${escapeHtml(
                r.log.map(l => `${l.ok ? '✓' : '✕'} ${l.command}${l.ok || !l.output ? '' : '\n    ' + l.output}`).join('\n'))}</pre>
            ${r.status === 'success' || r.status === 'applied_unsaved' ? `
                <div class="flex-row" style="gap:8px; margin-top:8px;">
                    <button id="btn-more" class="btn btn-primary">Register another</button>
                    <button id="btn-to-olt" class="btn btn-muted">Back to OLT</button>
                </div>` : ''}
        `;
        card.style.display = '';

        $('btn-more')?.addEventListener('click', () => {
            window.location.hash = `#/olt/${encodeURIComponent(oltId)}/discovery`;
        });
        $('btn-to-olt')?.addEventListener('click', () => {
            window.location.hash = `#/olt-details?id=${encodeURIComponent(oltId)}`;
        });
    }

    async function apply() {
        if (busy || previewedKey === null || previewedKey !== formKey()) return;

        showFormError('');
        setBusy(true);
        $('btn-apply').textContent = 'Applying…';

        try {
            const res = await oltSsh('olt-register-onu', { oltId, form: readForm(), dryRun: false }, { timeoutMs: 180000 });

            if (!res.ok || !res.applied) {
                showFormError(res.validation?.message ?? res.preflight?.errors?.join(' ') ?? 'Not applied.');
                return;
            }

            if (res.result.status === 'success' || res.result.status === 'applied_unsaved') {
                saveDefaults(oltId, readForm());
            }
            showResult(res);
            invalidatePreview();
        } catch (err) {
            showFormError(err.message);
        } finally {
            $('btn-apply').textContent = 'Apply to OLT';
            setBusy(false);
        }
    }

    // ---- wiring
    appView.querySelectorAll('input, select').forEach(el => {
        el.addEventListener('input', invalidatePreview);
        el.addEventListener('change', invalidatePreview);
    });
    $('f-style').addEventListener('change', syncStyle);
    $('f-slot').addEventListener('change', pickNextId);
    $('f-pon').addEventListener('change', pickNextId);
    $('btn-auto-id').onclick = pickNextId;
    $('btn-preview').onclick = preview;
    $('btn-apply').onclick = apply;
    $('btn-cancel').onclick = $('btn-back').onclick = () => {
        window.location.hash = `#/olt/${encodeURIComponent(oltId)}/discovery`;
    };

    syncStyle();
    store.init();
    pickNextId();

    return () => { alive = false; };
}
