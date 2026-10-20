import { createDataTable } from './dataTable.js';
import { createWindow } from './windows.js';
import { sectionHeader } from '../utils/icons.js';
import { oltSsh, escapeHtml } from '../utils/oltSsh.js';

const HIDDEN_KEY = 'onuConfigLogHidden';

// Same status badges as the Activity Log page.
const BADGE = {
    success: 'success',
    applied_unsaved: 'warning',
    rolled_back: 'failed',
    rollback_failed: 'failed',
    failed: 'failed'
};

const badge = (status) =>
    `<span class="activity-status activity-status-${BADGE[status] ?? 'info'}">${escapeHtml(status)}</span>`;

function detailHtml(job) {
    const cmds = Array.isArray(job.commands) ? job.commands : [];
    const lines = cmds
        .map(c => `${c.ok ? '✓' : '✕'} ${c.command}${c.ok || !c.output ? '' : `\n    ${c.output}`}`)
        .join('\n');

    const field = (label, value) => `<div><div class="text-small text-muted">${label}</div><div>${value}</div></div>`;

    return `
        <div class="activity-detail-content">
            <div class="card-box flex-col">
                <h4 class="text-mono">Config Details</h4>
                <div class="wrapper flex-col">
                    ${field('Status', badge(job.status))}
                    ${field('Action', escapeHtml(job.kind))}
                    ${field('ONU', escapeHtml(job.onu_index ?? '-'))}
                    ${field('Admin', escapeHtml(job.requested_by ?? '-'))}
                    ${field('Time', escapeHtml(new Date(job.started_at).toLocaleString()))}
                    ${job.error ? field('Error', escapeHtml(job.error)) : ''}
                    ${field('Commands', `<pre class="text-mono text-small" style="white-space:pre-wrap; margin:0;">${escapeHtml(lines || 'No commands recorded.')}</pre>`)}
                </div>
            </div>
        </div>`;
}

// The log table: same table, rows and detail window as the Activity Log page.
export function mountConfigLogTable(container, { oltId, onuIndex = null, limit = 30, showOnu = false }) {
    let alive = true;
    const columns = showOnu ? 5 : 4;

    container.innerHTML = `
        <div class="table-container">
            <table class="data-table">
                <thead>
                    <tr>
                        <th>Time</th>
                        <th>Admin</th>
                        <th>Action</th>
                        ${showOnu ? '<th>ONU</th>' : ''}
                        <th>Status</th>
                    </tr>
                </thead>
                <tbody data-role="rows"></tbody>
            </table>
        </div>`;

    const table = createDataTable({
        tbody: container.querySelector('[data-role="rows"]'),
        columns,
        emptyMessage: 'No configuration changes yet.',
        getId: (job) => String(job.id),

        buildRow: () => `
            <td class="td-time"></td>
            <td class="td-user"></td>
            <td class="td-action"></td>
            ${showOnu ? '<td class="td-onu"></td>' : ''}
            <td class="td-status"></td>
        `,

        bindRow: (tr) => {
            tr.style.cursor = 'pointer';
            tr.onclick = () => {
                const { body } = createWindow({ title: 'Config Details', width: 480, height: 520, resizable: true, minWidth: 360, minHeight: 320 });
                body.innerHTML = detailHtml(tr._job);
            };
        },

        updateRow: (tr, job) => {
            tr._job = job;
            tr.querySelector('.td-time').textContent = new Date(job.started_at).toLocaleString();
            tr.querySelector('.td-user').textContent = job.requested_by ?? '-';
            tr.querySelector('.td-action').textContent = job.kind;
            const onuCell = tr.querySelector('.td-onu');
            if (onuCell) onuCell.textContent = job.onu_index ?? '-';
            tr.querySelector('.td-status').innerHTML = badge(job.status);
        }
    });

    async function reload() {
        try {
            const jobs = await oltSsh('olt-get-config-jobs', { oltId, onuIndex, limit });
            if (alive) table.render(jobs);
        } catch (err) {
            if (alive) table.render([]);
        }
    }

    reload();

    return {
        reload,
        setOnuIndex: (index) => { onuIndex = index; reload(); },
        destroy: () => { alive = false; }
    };
}

// The hideable "Log" section under an ONU form (same card as the ONU details sections).
export function mountOnuConfigLog(container, { oltId, onuIndex = null }) {
    let hidden = localStorage.getItem(HIDDEN_KEY) === '1';

    container.className = 'card-box';
    container.innerHTML = `
        ${sectionHeader('Log', 'list', '<button type="button" data-role="toggle" class="btn btn-muted text-small"></button>')}
        <div class="wrapper flex-col" data-role="body"></div>`;

    const toggle = container.querySelector('[data-role="toggle"]');
    const body = container.querySelector('[data-role="body"]');
    const apply = () => {
        body.style.display = hidden ? 'none' : '';
        toggle.textContent = hidden ? 'Show' : 'Hide';
    };

    toggle.onclick = () => {
        hidden = !hidden;
        localStorage.setItem(HIDDEN_KEY, hidden ? '1' : '0');
        apply();
    };
    apply();

    const table = mountConfigLogTable(body, { oltId, onuIndex });
    return table;
}
