import { store } from '../core/store.js';
import { hasAdminPrivileges } from '../utils/roles.js';
import { oltSsh, escapeHtml } from '../utils/oltSsh.js';
import { createOnuConfigForm, needsReprovision } from '../components/onuConfigForm.js';
import { mountOnuConfigLog } from '../components/configLog.js';
import { sectionHeader } from '../utils/icons.js';

const SECTION_TITLES = {
    registration: 'Registration',
    onuInterface: 'ONU interface',
    ponOnuMng: 'ONU management'
};

const STATUS = {
    success: ['Changes applied and saved.', 'var(--status-up)'],
    applied_unsaved: ['Changes applied, but saving to flash failed. Run "write" on the OLT.', 'var(--status-warn)'],
    rolled_back: ['A step failed and the earlier changes were undone.', 'var(--status-down)'],
    rollback_failed: ['A step failed AND the undo failed. Check this ONU on the OLT.', 'var(--status-down)'],
    failed: ['The change failed. Nothing was changed.', 'var(--status-down)']
};

export function renderOnuConfigPage({ appView, routerId: oltId, onuIndex }) {
    if (!oltId || !onuIndex || !hasAdminPrivileges(store.currentUser)) {
        appView.innerHTML = `<div class="container"><h3>Not available.</h3></div>`;
        return () => {};
    }

    appView.innerHTML = `
        <div class="container flex-col">

            <button id="btn-back" class="btn btn-muted w-hug">
                &lt; Back to ONU
            </button>

            <div class="head-container flex-row justify-content w-fill" style="align-items:center;">
                <h4 class="text-mono"> ONU Configuration </h4>
                <div class="flex-row" style="gap:8px;">
                    <button id="btn-reload" class="btn btn-primary"> Reload </button>
                    <button id="btn-remove" class="btn text-small" style="background-color:var(--status-down); color:#fff;"> Delete ONU </button>
                </div>
            </div>

            <div id="cfg-error" class="text-small" style="display:none; color:var(--status-down); padding:6px 0;" role="alert"></div>
            <div id="cfg-loading" class="text-muted text-small">Reading the configuration from the OLT…</div>

            <div id="cfg-body" class="container flex-col" style="display:none;">

                <div id="cfg-form"></div>

                <div class="flex-row" style="gap:8px; align-items:center;">
                    <button id="btn-save" class="btn btn-primary">Save</button>
                    <span id="reprovision-note" class="text-small" style="color:var(--status-warn);"></span>
                </div>
                <div id="cfg-status" class="text-small" role="alert"></div>

                <div class="card-box">
                    ${sectionHeader('Current Configuration', 'info')}
                    <div class="wrapper flex-col">
                        <div class="text-small text-muted">As read from the OLT. Passwords are hidden.</div>
                        <div id="cfg-sections"></div>
                    </div>
                </div>

                <div id="cfg-log"></div>

            </div>

        </div>
    `;

    const $ = (id) => document.getElementById(id);
    const form = createOnuConfigForm($('cfg-form'), { mode: 'edit' });
    let alive = true;
    let busy = false;
    let loaded = null;                 // the form as read from the OLT
    let structural = { possible: false };
    let log = null;

    const showError = (m = '') => {
        $('cfg-error').textContent = m;
        $('cfg-error').style.display = m ? '' : 'none';
    };
    const setStatus = (m, color = '') => { $('cfg-status').textContent = m; $('cfg-status').style.color = color; };

    function updateNote() {
        if (!loaded) return;
        $('reprovision-note').textContent = structural.possible && needsReprovision(form.read(), loaded)
            ? 'This change re-provisions the ONU: the customer goes offline for about a minute.'
            : '';
    }

    function renderSections(sections) {
        const el = $('cfg-sections');
        el.innerHTML = '';

        for (const [k, lines] of Object.entries(sections)) {
            if (!lines.length) continue;
            const block = document.createElement('div');
            block.style.marginBottom = '10px';
            block.innerHTML = `
                <div class="text-small text-muted">${SECTION_TITLES[k] ?? k}</div>
                <pre class="text-mono text-small" style="white-space:pre-wrap; margin:0;">${escapeHtml(lines.join('\n'))}</pre>`;
            el.appendChild(block);
        }

        if (!el.children.length) el.innerHTML = '<div class="text-muted text-small">No configuration lines found.</div>';
    }

    async function load() {
        showError('');
        $('cfg-loading').style.display = '';
        $('cfg-body').style.display = 'none';

        try {
            const data = await oltSsh('olt-get-onu-config', { oltId, onuIndex });
            if (!alive) return;

            if (!data.exists) {
                showError('This ONU has no configuration on the OLT.');
                $('cfg-loading').style.display = 'none';
                return;
            }

            loaded = { ...data.form, pppoePassword: '' };
            structural = data.structural;

            try {
                const profiles = await oltSsh('olt-get-profiles', { oltId });
                if (alive) form.populateProfiles(profiles);
            } catch (err) {
                console.warn('Failed to load OLT profiles for edit form:', err);
            }

            form.write({ ...loaded });
            form.setWhere(`PON ${data.location.slot}/${data.location.pon} · ONU ID ${data.location.onuId} (fixed)`);
            
            // Bypass the field lock, but show a warning if custom lines exist
            if (!structural.possible) {
                document.getElementById('reprovision-note').textContent = `Note: ${structural.reason} (Custom lines will be preserved during overwrite).`;
            }

            form.field('pppoePassword').placeholder = data.form.pppoePasswordSet ? 'Leave blank to keep the current one' : '';

            renderSections(data.sections);
            $('cfg-loading').style.display = 'none';
            $('cfg-body').style.display = '';
            updateNote();

            if (!log) log = mountOnuConfigLog($('cfg-log'), { oltId, onuIndex });
        } catch (err) {
            if (!alive) return;
            $('cfg-loading').style.display = 'none';
            showError(err.message);
        }
    }

    // One click: the backend validates, checks and applies; failures come back as a message.
    async function save() {
        if (busy || !loaded) return;
        busy = true;
        $('btn-save').disabled = true;
        $('btn-save').textContent = 'Saving…';
        setStatus('');

        try {
            const res = await oltSsh('olt-edit-onu', { oltId, onuIndex, form: form.read() }, { timeoutMs: 240000 });
            log?.reload();

            if (!res.ok) {
                setStatus(`Not saved: ${res.validation?.message ?? 'invalid change.'}`, 'var(--status-down)');
                return;
            }

            const [message, color] = STATUS[res.result.status] ?? [res.result.status, ''];
            const failure = res.result.failure ? ` Step ${res.result.failure.step + 1} failed: ${res.result.failure.error}` : '';
            setStatus(`${message}${failure}`, color);

            if (res.result.status === 'success' || res.result.status === 'applied_unsaved') await load();
        } catch (err) {
            setStatus(err.message, 'var(--status-down)');
        } finally {
            busy = false;
            $('btn-save').disabled = false;
            $('btn-save').textContent = 'Save';
        }
    }

    async function remove() {
        if (busy) return;
        if (!confirm(`Are you sure you want to delete this ONU from the OLT?`)) return;

        busy = true;
        $('btn-remove').disabled = true;
        setStatus('Removing ONU…', 'var(--status-warn)');

        try {
            const res = await oltSsh('olt-remove-onu', { oltId, onuIndex }, { timeoutMs: 120000 });
            if (res.result?.status === 'success' || res.result?.status === 'applied_unsaved') {
                window.location.hash = `#/olt-details?id=${encodeURIComponent(oltId)}`;
                return;
            }
            setStatus(`Failed: ${res.result?.failure?.error ?? 'unknown error'}`, 'var(--status-down)');
        } catch (err) {
            setStatus(err.message, 'var(--status-down)');
        } finally {
            busy = false;
            if ($('btn-remove')) $('btn-remove').disabled = false;
        }
    }

    form.onChange(updateNote);
    $('btn-save').onclick = save;
    $('btn-remove').onclick = remove;
    $('btn-reload').onclick = load;
    $('btn-back').onclick = () => {
        window.location.hash = `#/olt/${encodeURIComponent(oltId)}/onu/${encodeURIComponent(onuIndex)}`;
    };

    store.init();
    load();

    return () => { alive = false; log?.destroy(); };
}