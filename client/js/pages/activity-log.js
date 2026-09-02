

import { store } from '../core/store.js';
import { createDataTable } from '../components/dataTable.js';
import { createWindow } from '../components/windows.js';

const STATUS_CLASS = {
    SUCCESS: 'success',
    FAILED: 'failed',
    WARNING: 'warning',
    INFO: 'info'
};

const CATEGORY_LABEL = {
    AUTH: 'Authentication',
    USER: 'Users',
    ROUTER: 'Routers',
    NETWORK: 'Network',
    PPPOE: 'PPPoE',
    INTERFACE: 'Interfaces',
    SYSTEM: 'System',
    SECURITY: 'Security',
    DATABASE: 'Database',
    OLT: 'OLT',
    ONU: 'ONU'
};

const ACTION_LABEL = {
    LOGIN: 'User Login',
    LOGOUT: 'User Logout',
    CREATE: 'Created',
    UPDATE: 'Updated',
    DELETE: 'Deleted',
    PPPOE_DISCONNECT: 'PPPoE Disconnected',
    CONNECT_ROUTER: 'Router Connected',
};

function labelCategory(category) {
    return CATEGORY_LABEL[category] ?? category;
}

function labelAction(action) {
    if (!action) return '-';

    if (ACTION_LABEL[action]) {
        return ACTION_LABEL[action];
    }

    return action
        .replace(/_/g, ' ')
        .toLowerCase()
        .replace(/\b\w/g, c => c.toUpperCase());
}

function badge(status) {
    const cls = STATUS_CLASS[status] ?? 'info';

    return `
        <span class="activity-status activity-status-${cls}">
            ${status}
        </span>
    `;
}

function renderValue(value, depth = 0) {
    if (value === null || value === undefined) {
        return `<span class="text-muted">null</span>`;
    }

    if (typeof value !== 'object') {
        return `
            <div
                style="
                    padding-left:${depth * 18}px;
                    margin:6px 0;
                    word-break:break-word;
                "
            >
                ${String(value)}
            </div>
        `;
    }

    if (Array.isArray(value)) {
        return value.map(item => renderValue(item, depth + 1)).join('');
    }

    return Object.entries(value)
        .map(([key, val]) => `
            <div style="padding-left:${depth * 18}px;margin:10px 0;">
                <div
                    class="text-small text-muted"
                    style="margin-bottom:4px;font-weight:600;"
                >
                    ${key}
                </div>

                ${renderValue(val, depth + 1)}
            </div>
        `)
        .join('');
}

function renderDetailContent(log) {
    let detail = log.detail;

    if (typeof detail === 'string') {
        try {
            detail = JSON.parse(detail);
        } catch {}
    }

    return `
        <div class="activity-detail-content">
        <div class="card-box flex-col">
            <h4 class="text-mono">Activity Details</h4>
            <div class="wrapper flex-col">
                <div>
                    <div class="text-small text-muted">Status</div>
                    ${badge(log.status)}
                </div>
                <div>
                    <div class="text-small text-muted">Category</div>
                    <div>${labelCategory(log.category)}</div>
                </div>
                <div>
                    <div class="text-small text-muted">Action</div>
                    <div>${labelAction(log.action)}</div>
                </div>
                <div>
                    <div class="text-small text-muted">Time</div>
                    <div>${new Date(log.created_at).toLocaleString()}</div>
                </div>
                <div>
                    <div class="text-small text-muted">User</div>
                    <div>${log.actor_username ?? '-'}</div>
                </div>
                <div>
                    <div class="text-small text-muted">Role</div>
                    <div>${log.actor_role ?? '-'}</div>
                </div>
                <div>
                    <div class="text-small text-muted">IP Address</div>
                    <div>${log.ip_address ?? '-'}</div>
                </div>
                <div>
                    <div class="text-small text-muted">Target</div>
                    <div>${log.target_type ?? '-'} ${log.target_id ?? ''}</div>
                </div>
            </div>
        </div>

        <div class="card-box flex-col">
            <h4 class="text-mono">Detail</h4>
            <div class="wrapper flex-col">
                ${
                    detail && typeof detail === 'object'
                        ? renderValue(detail)
                        : `<pre style="white-space:pre-wrap;">${detail ?? '-'}</pre>`
                }
            </div>
        </div>
        </div>
    `;
}

export function renderActivityLogPage({ appView }) {

    let currentPage = 1;
    let totalPages = 1;

    let searchTerm = '';
    let categoryFilter = '';
    let searchDebounceTimer = null;

    let openDetail = null;

    function matchesFilters(log) {
        if (categoryFilter && log.category !== categoryFilter) return false;

        if (searchTerm) {
            const haystack = [
                log.actor_username,
                log.action,
                labelAction(log.action),
                log.category,
                labelCategory(log.category),
                log.target_type,
                log.target_id,
                log.status
            ].filter(Boolean).join(' ').toLowerCase();

            if (!haystack.includes(searchTerm.toLowerCase())) return false;
        }

        return true;
    }

    function visibleLogs() {
        return store.activityLogs.filter(matchesFilters);
    }

    appView.innerHTML = `
        <div class="container flex-col">

            <button
                id="btn-back"
                class="btn btn-muted w-hug"
            >
                &lt; Back
            </button>

            <div class="head-container flex-row justify-content w-fill">
                <h4 class="text-mono"> Activity Log </h4>
                <div class="flex-row" style="gap:8px;">
                    <button id="activity-refresh-btn" class="btn btn-primary"> Refresh </button>
                </div>
            </div>

            <div class="table-toolbar" style="gap:12px; flex-wrap:wrap;">
                <input id="activity-search-input" class="input-field h-fill" type="search" placeholder="Search user, action, target..." style="flex:1; min-width:200px;">
                <select id="activity-category-select" class="input-field" style="min-width:180px;">
                    <option value="">All Categories</option>
                    ${Object.keys(CATEGORY_LABEL).map(key =>
                        `<option value="${key}">${CATEGORY_LABEL[key]}</option>`
                    ).join('')}
                </select>

            </div>
            <div class="table-container">
                <table class="data-table">
                    <thead>
                        <tr>
                            <th>Time</th>
                            <th>User</th>
                            <th>Category</th>
                            <th>Action</th>
                            <th>Status</th>
                        </tr>
                    </thead>

                    <tbody id="activity-log-body"></tbody>

                </table>

            </div>

            <div
                class="activity-pagination"
                style="margin-top:16px;"
            >

                <button
                    id="activity-next-btn"
                    class="btn btn-muted"
                >
                    Previous
                </button>

                <span
                    id="activity-page-label"
                    class="text-small text-muted"
                >
                </span>

                <button
                    id="activity-prev-btn"
                    class="btn btn-muted"
                >
                    Next
                </button>

            </div>

        </div>
    `;

    const pageLabel = appView.querySelector('#activity-page-label');

    function openDetailWindow(log) {
        const { body, close } = createWindow({
            title: 'Activity Details',
            width: 480,
            height: 520,
            resizable: true,
            minWidth: 360,
            minHeight: 320,
            onClose: () => { openDetail = null; },
        });

        body.innerHTML = renderDetailContent(log);
        openDetail = { logId: log.id, body };
    }

    const table = createDataTable({
        tbody: appView.querySelector('#activity-log-body'),
        columns: 5,
        emptyMessage: 'No activity found.',
        getId: (log) => log.id,

        buildRow: () => `
            <td class="td-time"></td>
            <td class="td-user"></td>
            <td class="td-category"></td>
            <td class="td-action"></td>
            <td class="td-status"></td>
        `,

        bindRow: (tr) => {
            tr.style.cursor = 'pointer';
            tr.onclick = () => openDetailWindow(tr._logData);
        },

        updateRow: (tr, log) => {
            tr._logData = log;
            tr.querySelector('.td-time').textContent = new Date(log.created_at).toLocaleString();
            tr.querySelector('.td-user').textContent = log.actor_username ?? '-';
            tr.querySelector('.td-category').textContent = labelCategory(log.category);
            tr.querySelector('.td-action').textContent = labelAction(log.action);
            tr.querySelector('.td-status').innerHTML = badge(log.status);
        },
    });

    const PAGE_SIZE = 50;

    async function load(page = 1) {
        try {
            const result = await store.loadActivityLogs({
                page,
                limit: PAGE_SIZE,
                ...(searchTerm ? { search: searchTerm } : {}),
                ...(categoryFilter ? { category: categoryFilter } : {}),
            });
            currentPage = result.page;
            totalPages = result.pages;
            table.render(visibleLogs());
            pageLabel.textContent = `Page ${currentPage} / ${totalPages}`;
        } catch (err) {
            console.error(err);
        }
    }

    const listener = () => {
        table.render(visibleLogs());
        pageLabel.textContent = `Page ${currentPage} / ${totalPages}`;

        if (openDetail) {
            const updated = store.activityLogs.find(l => l.id === openDetail.logId);
            if (updated) {
                openDetail.body.innerHTML = renderDetailContent(updated);
            }
        }
    };

    store.subscribe(listener);

    appView.querySelector('#btn-back').onclick = () => {
        window.location.hash = '#/';
    };

    appView.querySelector('#activity-refresh-btn').onclick = () => load(currentPage);

    appView.querySelector('#activity-prev-btn').onclick = () => {
        if (currentPage > 1) load(currentPage - 1);
    };

    appView.querySelector('#activity-next-btn').onclick = () => {
        if (currentPage < totalPages) load(currentPage + 1);
    };

    appView.querySelector('#activity-search-input').addEventListener('input', (e) => {
        searchTerm = e.target.value.trim();

        clearTimeout(searchDebounceTimer);
        searchDebounceTimer = setTimeout(() => load(1), 300);
    });

    appView.querySelector('#activity-category-select').addEventListener('change', (e) => {
        categoryFilter = e.target.value;
        load(1);
    });

    load();

    return () => {
        store.unsubscribe(listener);
    };
}
