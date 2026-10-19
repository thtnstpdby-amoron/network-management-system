import { store } from '../core/store.js';
import { hasAdminPrivileges } from '../utils/roles.js';
import { oltSsh, escapeHtml } from '../utils/oltSsh.js';
import { createOnuConfigForm } from '../components/onuConfigForm.js';
import { mountConfigLog } from '../components/configLog.js';

const DEFAULTS_KEY = (oltId) => `oltRegisterDefaults:${oltId}`;

// Values worth remembering between registrations on the same OLT.
const REMEMBERED = ['onuType', 'tcontProfile', 'downProfile', 'vlan', 'vlanProfile', 'style', 'securityMgmt'];
const FALLBACK = { style: 'service', securityMgmt: true };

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

const STATUS = {
    success: ['ONU registered and saved.', 'var(--status-up,#2ecc71)'],
    applied_unsaved: ['ONU registered, but saving to flash failed. Run "write" on the OLT.', 'var(--status-warn,#f1c40f)'],
    rolled_back: ['Registration failed and was rolled back. Nothing was left on the OLT.', 'var(--status-down,#e74c3c)'],
    rollback_failed: ['Registration failed AND the rollback failed. Check this ONU on the OLT.', 'var(--status-down,#e74c3c)'],
    failed: ['Registration failed. Nothing was changed.', 'var(--status-down,#e74c3c)']
};

export function renderOnuRegisterPage({ appView, routerId: oltId, params }) {
    if (!oltId || !hasAdminPrivileges(store.currentUser)) {
        appView.innerHTML = `<div class="container"><h3>Not available.</h3></div>`;
        return () => {};
    }

    appView.innerHTML = `
        <div class="container flex-col w-fill">
            <button id="btn-back" class="btn btn-muted w-hug mb-md">&lt; Back to new ONUs</button>

            <div class="wrapper justify-content flex-row mb-md">
                <h4 class="text-mono">Register ONU</h4>
            </div>

            <div id="reg-form"></div>

            <div class="flex-row" style="gap:8px; margin-top:12px; align-items:center;">
                <button id="btn-save" class="btn btn-primary">Save</button>
                <button id="btn-cancel" class="btn btn-muted">Cancel</button>
            </div>

            <div id="reg-status" class="text-small" style="margin-top:8px;" role="alert"></div>

            <div id="reg-log" style="margin-top:12px;"></div>
        </div>
    `;

    const $ = (id) => document.getElementById(id);
    const form = createOnuConfigForm($('reg-form'), { mode: 'register' });
    let alive = true;
    let busy = false;
    let log = null;

    const defaults = loadDefaults(oltId);
    form.write({
        slot: params.get('slot') ?? '', pon: params.get('pon') ?? '', serial: params.get('serial') ?? '',
        onuType: defaults.onuType, tcontProfile: defaults.tcontProfile, downProfile: defaults.downProfile,
        vlan: defaults.vlan, vlanProfile: defaults.vlanProfile, style: defaults.style, securityMgmt: defaults.securityMgmt !== false
    });

    function setStatus(message, color = '') {
        $('reg-status').textContent = message;
        $('reg-status').style.color = color;
    }

    async function pickNextId() {
        const { slot, pon } = form.read();
        if (!slot || !pon) return;

        form.setIdHint('Reading the port…');
        try {
            const data = await oltSsh('olt-get-pon-onus', { oltId, slot, pon });
            if (!alive) return;
            if (data.nextFreeId) form.write({ onuId: data.nextFreeId });
            form.setIdHint(data.usedIds.length ? `Used on this port: ${data.usedIds.join(', ')}` : 'No ONUs on this port yet.');
        } catch (err) {
            if (alive) form.setIdHint(`Could not read the port: ${err.message}`);
        }
    }

    // One click: the backend validates and checks the OLT first, then applies.
    async function save() {
        if (busy) return;
        busy = true;
        $('btn-save').disabled = true;
        $('btn-save').textContent = 'Saving…';
        setStatus('');

        try {
            const values = form.read();
            const res = await oltSsh('olt-register-onu', { oltId, form: values }, { timeoutMs: 180000 });

            if (res.onuIndex) {
                if (log) log.setOnuIndex(res.onuIndex);
                else log = mountConfigLog($('reg-log'), { oltId, onuIndex: res.onuIndex });
            }

            if (!res.ok) {
                const reason = res.validation?.message ?? res.preflight?.errors?.join(' ') ?? 'Not saved.';
                setStatus(`Not saved: ${reason}`, 'var(--status-down,#e74c3c)');
                return;
            }

            const [message, color] = STATUS[res.result.status] ?? [res.result.status, ''];
            const warnings = (res.preflight?.warnings ?? []).join(' ');
            const failure = res.result.failure ? ` Step ${res.result.failure.step + 1} failed: ${res.result.failure.error}` : '';
            setStatus(`${message}${failure}${warnings ? ` Note: ${warnings}` : ''}`, color);

            if (res.result.status === 'success' || res.result.status === 'applied_unsaved') {
                saveDefaults(oltId, values);
                $('btn-cancel').textContent = 'Back to new ONUs';
            }
        } catch (err) {
            setStatus(err.message, 'var(--status-down,#e74c3c)');
        } finally {
            busy = false;
            $('btn-save').disabled = false;
            $('btn-save').textContent = 'Save';
        }
    }

    form.field('slot').addEventListener('change', pickNextId);
    form.field('pon').addEventListener('change', pickNextId);
    form.nextIdButton().onclick = pickNextId;
    $('btn-save').onclick = save;
    $('btn-cancel').onclick = $('btn-back').onclick = () => {
        window.location.hash = `#/olt/${encodeURIComponent(oltId)}/discovery`;
    };

    store.init();
    pickNextId();

    return () => { alive = false; log?.destroy(); };
}
