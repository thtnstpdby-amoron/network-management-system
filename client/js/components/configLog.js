import { oltSsh, escapeHtml, formatTime } from '../utils/oltSsh.js';

const HIDDEN_KEY = 'onuConfigLogHidden';

// A list of configuration jobs. With `onuIndex` it is that ONU's history (a
// hideable section under a form); without it, the whole OLT's.
export function mountConfigLog(container, { oltId, onuIndex = null, limit = 30, hideable = true, showOnu = false }) {
    let alive = true;
    let hidden = hideable && localStorage.getItem(HIDDEN_KEY) === '1';

    container.innerHTML = `
        <div class="card-box flex-col">
            <div class="wrapper justify-content flex-row">
                <span class="text-base">Log</span>
                <span class="flex-row" style="gap:8px;">
                    <button type="button" data-role="reload" class="btn btn-muted text-small">Reload</button>
                    ${hideable ? '<button type="button" data-role="toggle" class="btn btn-muted text-small"></button>' : ''}
                </span>
            </div>
            <div data-role="body">
                <table class="data-table">
                    <thead>
                        <tr><th>Time</th><th>Admin</th><th>Action</th>${showOnu ? '<th>ONU</th>' : ''}<th>Result</th><th></th></tr>
                    </thead>
                    <tbody data-role="rows"></tbody>
                </table>
            </div>
        </div>`;

    const q = (sel) => container.querySelector(sel);
    const cols = showOnu ? 6 : 5;

    function applyHidden() {
        q('[data-role="body"]').style.display = hidden ? 'none' : '';
        const t = q('[data-role="toggle"]');
        if (t) t.textContent = hidden ? 'Show' : 'Hide';
    }

    function renderDetails(job) {
        const cmds = Array.isArray(job.commands) ? job.commands : [];
        const lines = cmds.map(c => `${c.ok ? '✓' : '✕'} ${c.command}${c.ok || !c.output ? '' : `\n    ${c.output}`}`).join('\n');
        return `
            ${job.error ? `<div class="text-small" style="margin-bottom:4px;">Error: ${escapeHtml(job.error)}</div>` : ''}
            <pre class="text-mono text-small" style="white-space:pre-wrap; margin:0;">${escapeHtml(lines || 'No commands recorded.')}</pre>`;
    }

    async function reload() {
        const rows = q('[data-role="rows"]');

        try {
            const jobs = await oltSsh('olt-get-config-jobs', { oltId, onuIndex, limit });
            if (!alive) return;

            rows.innerHTML = jobs.length ? '' : `<tr><td colspan="${cols}" class="text-muted">Nothing yet.</td></tr>`;

            for (const job of jobs) {
                const tr = document.createElement('tr');
                tr.innerHTML = `
                    <td>${escapeHtml(formatTime(job.started_at))}</td>
                    <td>${escapeHtml(job.requested_by ?? '-')}</td>
                    <td>${escapeHtml(job.kind)}</td>
                    ${showOnu ? `<td class="text-mono">${escapeHtml(job.onu_index ?? '-')}</td>` : ''}
                    <td>${escapeHtml(job.status)}</td>
                    <td><button type="button" class="btn btn-muted text-small">Details</button></td>`;

                const detail = document.createElement('tr');
                detail.style.display = 'none';
                detail.innerHTML = `<td colspan="${cols}">${renderDetails(job)}</td>`;

                tr.querySelector('button').onclick = () => {
                    detail.style.display = detail.style.display === 'none' ? '' : 'none';
                };

                rows.append(tr, detail);
            }
        } catch (err) {
            if (alive) rows.innerHTML = `<tr><td colspan="${cols}" class="text-muted">${escapeHtml(err.message)}</td></tr>`;
        }
    }

    q('[data-role="reload"]').onclick = reload;
    q('[data-role="toggle"]')?.addEventListener('click', () => {
        hidden = !hidden;
        localStorage.setItem(HIDDEN_KEY, hidden ? '1' : '0');
        applyHidden();
    });

    applyHidden();
    reload();

    return {
        reload,
        // the ONU of a register page is only known after the first save
        setOnuIndex: (index) => { onuIndex = index; reload(); },
        destroy: () => { alive = false; }
    };
}
