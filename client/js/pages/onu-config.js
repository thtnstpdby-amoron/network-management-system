import { store } from '../core/store.js';
import { hasAdminPrivileges } from '../utils/roles.js';
import { oltSsh, escapeHtml } from '../utils/oltSsh.js';

const SECTION_TITLES = {
    registration: 'Registration',
    onuInterface: 'ONU interface',
    ponOnuMng: 'ONU management'
};

export function renderOnuConfigPage({ appView, routerId: oltId, onuIndex }) {
    if (!oltId || !onuIndex || !hasAdminPrivileges(store.currentUser)) {
        appView.innerHTML = `<div class="container"><h3>Not available.</h3></div>`;
        return () => {};
    }

    appView.innerHTML = `
        <div class="container flex-col w-fill">
            <button id="btn-back" class="btn btn-muted w-hug mb-md">&lt; Back to ONU</button>

            <div class="wrapper justify-content flex-row mb-md">
                <h4 class="text-mono">ONU configuration</h4>
                <button id="btn-reload" class="btn btn-muted text-small">Reload from OLT</button>
            </div>

            <div id="cfg-error" class="auth-error" role="alert"></div>
            <div id="cfg-loading" class="text-muted text-small">Reading the configuration from the OLT…</div>

            <div id="cfg-body" style="display:none;">
                <div class="container flex-resp">
                    <div class="card-box flex-col">
                        <div class="wrapper"><span class="text-base">Edit</span></div>
                        <div class="text-small text-muted mb-sm">Only changed fields are sent. VLAN, profiles and service-port changes need a re-registration.</div>

                        <div class="input-group mb-sm w-fill">
                            <label class="text-small text-muted mb-xs" style="display:block;">Name</label>
                            <input id="c-name" class="input-field w-fill">
                        </div>
                        <div class="input-group mb-sm w-fill">
                            <label class="text-small text-muted mb-xs" style="display:block;">Description</label>
                            <input id="c-description" class="input-field w-fill">
                        </div>
                        <div class="input-group mb-sm w-fill">
                            <label class="text-small text-muted mb-xs" style="display:block;">PPPoE username</label>
                            <input id="c-pppoeUsername" class="input-field w-fill" autocomplete="off">
                        </div>
                        <div class="input-group mb-sm w-fill">
                            <label class="text-small text-muted mb-xs" style="display:block;">PPPoE password</label>
                            <input id="c-pppoePassword" type="password" class="input-field w-fill" autocomplete="new-password" placeholder="Leave blank to keep the current one">
                        </div>
                        <div id="c-pppoe-note" class="text-small text-muted"></div>

                        <div class="flex-row" style="gap:8px; margin-top:8px;">
                            <button id="btn-preview" class="btn btn-primary">Preview commands</button>
                            <button id="btn-apply" class="btn btn-primary" disabled>Apply to OLT</button>
                        </div>

                        <div id="preview-card" style="display:none; margin-top:12px;">
                            <div id="preview-flags" class="text-small mb-sm"></div>
                            <pre id="preview-lines" class="text-mono text-small" style="white-space:pre-wrap; margin:0;"></pre>
                        </div>
                        <div id="result-card" style="display:none; margin-top:12px;"></div>
                    </div>

                    <div class="card-box flex-col">
                        <div class="wrapper"><span class="text-base">Current configuration</span></div>
                        <div class="text-small text-muted mb-sm">As read from the OLT. Passwords are hidden.</div>
                        <div id="cfg-sections"></div>
                    </div>
                </div>

                <div class="card-box flex-col" style="margin-top:12px;">
                    <div class="wrapper"><span class="text-base" style="color:var(--status-down,#e74c3c);">Remove ONU</span></div>
                    <div class="text-small text-muted mb-sm">Deletes this ONU and all its configuration from the OLT. Type REMOVE to confirm.</div>
                    <div class="flex-row" style="gap:8px;">
                        <input id="c-remove-confirm" class="input-field" placeholder="REMOVE" style="max-width:160px;">
                        <button id="btn-remove" class="btn btn-muted" disabled>Remove from OLT</button>
                    </div>
                    <div id="remove-result" class="text-small" style="margin-top:8px;"></div>
                </div>
            </div>
        </div>
    `;

    const $ = (id) => document.getElementById(id);
    const errorEl = $('cfg-error');
    let alive = true;
    let busy = false;
    let loaded = null;          // summary as read from the OLT
    let previewedKey = null;

    const showError = (m = '') => { errorEl.textContent = m; };

    function changes() {
        const out = {};
        const v = (id) => $(id).value.trim();
        if (v('c-name') !== (loaded.name ?? '')) out.name = v('c-name');
        if (v('c-description') !== (loaded.description ?? '')) out.description = v('c-description');
        if (v('c-pppoeUsername') !== (loaded.pppoeUsername ?? '')) out.pppoeUsername = v('c-pppoeUsername');
        if ($('c-pppoePassword').value) out.pppoePassword = $('c-pppoePassword').value;
        return out;
    }

    const key = () => JSON.stringify(changes());

    function invalidate() {
        previewedKey = null;
        $('btn-apply').disabled = true;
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

            loaded = data.summary;
            $('c-name').value = loaded.name ?? '';
            $('c-description').value = loaded.description ?? '';
            $('c-pppoeUsername').value = loaded.pppoeUsername ?? '';
            $('c-pppoePassword').value = '';
            $('c-pppoe-note').textContent = loaded.pppoeUsername
                ? ''
                : 'No PPPoE line was found in this ONU\'s config, so PPPoE cannot be edited here.';
            $('c-pppoeUsername').disabled = !loaded.pppoeUsername;
            $('c-pppoePassword').disabled = !loaded.pppoeUsername;

            renderSections(data.sections);
            $('cfg-loading').style.display = 'none';
            $('cfg-body').style.display = '';
            invalidate();
        } catch (err) {
            if (!alive) return;
            $('cfg-loading').style.display = 'none';
            showError(err.message);
        }
    }

    async function preview() {
        if (busy) return;
        showError('');
        $('result-card').style.display = 'none';

        const c = changes();
        if (!Object.keys(c).length) {
            showError('Nothing was changed.');
            return;
        }

        busy = true;
        $('btn-preview').disabled = true;

        try {
            const res = await oltSsh('olt-edit-onu', { oltId, onuIndex, changes: c, dryRun: true });

            if (!res.ok) {
                $('preview-card').style.display = 'none';
                showError(res.validation?.message ?? 'Invalid change.');
                return;
            }

            $('preview-flags').textContent = 'These commands will run in order. If one fails, the earlier ones are undone.';
            $('preview-lines').textContent = res.preview.join('\n');
            $('preview-card').style.display = '';
            previewedKey = key();
            $('btn-apply').disabled = false;
        } catch (err) {
            showError(err.message);
        } finally {
            busy = false;
            $('btn-preview').disabled = false;
        }
    }

    async function apply() {
        if (busy || previewedKey === null || previewedKey !== key()) return;

        busy = true;
        showError('');
        $('btn-apply').disabled = true;
        $('btn-apply').textContent = 'Applying…';

        try {
            const res = await oltSsh('olt-edit-onu', { oltId, onuIndex, changes: changes(), dryRun: false }, { timeoutMs: 180000 });
            const r = res.result;
            const ok = r?.status === 'success' || r?.status === 'applied_unsaved';
            const msgs = {
                success: 'Changes applied and saved.',
                applied_unsaved: 'Changes applied, but saving to flash failed. Run "write" on the OLT.',
                rolled_back: 'A step failed and the earlier changes were undone.',
                rollback_failed: 'A step failed and the undo also failed. Check this ONU on the OLT.',
                failed: 'The change failed. Nothing was changed.'
            };

            $('result-card').innerHTML = `
                <div class="text-small" style="color:${ok ? 'var(--status-up,#2ecc71)' : 'var(--status-down,#e74c3c)'};">${msgs[r?.status] ?? 'Done.'}</div>
                ${r?.failure ? `<div class="text-small">Failed step ${r.failure.step + 1}: ${escapeHtml(r.failure.error)}</div>` : ''}`;
            $('result-card').style.display = '';

            if (ok) await load();
        } catch (err) {
            showError(err.message);
        } finally {
            busy = false;
            $('btn-apply').textContent = 'Apply to OLT';
        }
    }

    async function remove() {
        if (busy || $('c-remove-confirm').value !== 'REMOVE') return;
        busy = true;
        $('btn-remove').disabled = true;
        $('remove-result').textContent = 'Removing…';

        try {
            const res = await oltSsh('olt-remove-onu', { oltId, onuIndex, dryRun: false }, { timeoutMs: 120000 });
            if (res.result?.status === 'success' || res.result?.status === 'applied_unsaved') {
                window.location.hash = `#/olt-details?id=${encodeURIComponent(oltId)}`;
                return;
            }
            $('remove-result').textContent = `Failed: ${res.result?.failure?.error ?? 'unknown error'}`;
        } catch (err) {
            $('remove-result').textContent = err.message;
        } finally {
            busy = false;
            $('btn-remove').disabled = $('c-remove-confirm').value !== 'REMOVE';
        }
    }

    ['c-name', 'c-description', 'c-pppoeUsername', 'c-pppoePassword'].forEach(id => {
        $(id).addEventListener('input', invalidate);
    });
    $('c-remove-confirm').addEventListener('input', () => {
        $('btn-remove').disabled = $('c-remove-confirm').value !== 'REMOVE';
    });
    $('btn-preview').onclick = preview;
    $('btn-apply').onclick = apply;
    $('btn-remove').onclick = remove;
    $('btn-reload').onclick = load;
    $('btn-back').onclick = () => {
        window.location.hash = `#/olt/${encodeURIComponent(oltId)}/onu/${encodeURIComponent(onuIndex)}`;
    };

    store.init();
    load();

    return () => { alive = false; };
}
