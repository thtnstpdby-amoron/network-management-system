import { store } from '../core/store.js';
import { oltSsh, escapeHtml, formatTime } from '../utils/oltSsh.js';
import { openPppoeModal } from '../pages/pppoe.js';
import { openPingWindow } from './pingTool.js';

const MASK = '••••••••';
const REVEAL_MS = 15000;

async function request(url, options = {}) {
    const response = await fetch(url, {
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
        ...options
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || 'Request failed.');
    return body;
}

// One PPPoE card for the ONU details page. The router's PPPoE account (matched
// by the NMS) and, for ZTE, the login stored in the OLT are shown together:
// one username, one password, and the IP once the account is matched.
export function mountOnuPppoeSection(container, { oltId, onuIndex, canAdmin }) {
    let onu = null;
    let isZte = false;
    let oltData = null;          // { username, passwordSet, vlanProfile, services, readAt } from the OLT
    let oltError = '';
    let oltRequested = false;
    let mode = 'view';           // 'view' | 'link'
    let revealed = null;         // password while it is shown
    let revealTimer = null;
    let loadedRouterId = null;
    let lastKey = null;
    let error = '';

    const routerOf = () => (store.routers || []).find(r => r.id === onu?.pppoeRouterId);
    const accountOf = () => (store.pppoeList[onu?.pppoeRouterId] || []).find(a => a.name === onu?.pppoeUsername) ?? null;
    const activeOf = (account) => account
        ? (store.pppActive[onu.pppoeRouterId] || []).find(a => a.name === account.name) ?? null
        : null;

    function passwordAvailable(account) {
        return canAdmin && (account?.password !== undefined || (isZte && oltData?.passwordSet));
    }

    async function loadOlt() {
        try {
            oltData = await oltSsh('olt-get-onu-pppoe', { oltId, onuIndex });
            oltError = '';
        } catch (err) {
            oltError = err.message;
        }
        draw(true);
    }

    async function reveal() {
        const account = accountOf();
        error = '';

        try {
            if (account?.password !== undefined) {
                revealed = account.password;
            } else {
                revealed = (await oltSsh('olt-reveal-onu-pppoe', { oltId, onuIndex })).password ?? null;
            }
        } catch (err) {
            error = err.message;
        }

        clearTimeout(revealTimer);
        revealTimer = setTimeout(() => { revealed = null; draw(true); }, REVEAL_MS);
        draw(true);
    }

    async function doLink(routerId, username) {
        await request(`/api/topology/olts/${encodeURIComponent(oltId)}/onus/${encodeURIComponent(onuIndex)}/pppoe`, {
            method: 'PUT',
            body: JSON.stringify({ routerId, username })
        });
        mode = 'view';
        store.getOltDetail(oltId);
    }

    async function doUnlink({ silent = false } = {}) {
        try {
            await request(`/api/topology/olts/${encodeURIComponent(oltId)}/onus/${encodeURIComponent(onuIndex)}/pppoe`, {
                method: 'PUT',
                body: JSON.stringify({})
            });
            store.getOltDetail(oltId);
        } catch (err) {
            if (!silent) { error = err.message; draw(true); }
        }
    }

    const row = (label, value) => `<tr><th>${label}</th><td>${value}</td></tr>`;

    function renderLinkForm() {
        const routerOptions = (store.routers || [])
            .map(r => `<option value="${escapeHtml(r.id)}">${escapeHtml(r.name)}</option>`).join('');

        container.innerHTML = `
            <div class="card-box flex-col" style="gap:10px;">
                <div class="wrapper"><span class="text-base">PPPoE</span></div>
                <p class="text-small text-muted">Link this ONU to a PPPoE account so its session shows up here.</p>
                <div class="input-group w-fill">
                    <label class="text-small text-muted mb-xs" style="display:block;">Router</label>
                    <select data-role="router" class="input-field w-fill">
                        <option value="">Select a router...</option>${routerOptions}
                    </select>
                </div>
                <div class="input-group w-fill">
                    <label class="text-small text-muted mb-xs" style="display:block;">PPPoE Username</label>
                    <input data-role="user" class="input-field w-fill" list="pppoe-user-options" placeholder="e.g. customer123">
                    <datalist id="pppoe-user-options"></datalist>
                </div>
                <div class="text-small" style="color:var(--status-down,#e74c3c);">${escapeHtml(error)}</div>
                <div class="flex-row" style="gap:8px;">
                    <button data-role="link" class="btn btn-primary text-small">Link Account</button>
                    ${onu?.pppoeUsername ? '<button data-role="cancel" class="btn btn-muted text-small">Cancel</button>' : ''}
                </div>
            </div>`;

        const q = (r) => container.querySelector(`[data-role="${r}"]`);
        q('router').value = onu?.pppoeRouterId || '';
        q('user').value = onu?.pppoeUsername || oltData?.username || '';

        const fillOptions = () => {
            container.querySelector('#pppoe-user-options').innerHTML =
                (store.pppoeList[q('router').value] || []).map(a => `<option value="${escapeHtml(a.name)}"></option>`).join('');
        };
        fillOptions();

        q('router').addEventListener('change', () => {
            const id = q('router').value;
            if (id) { store.getPppoe(id); store.getPppActive(id); }
            fillOptions();
        });
        q('link').addEventListener('click', async () => {
            const routerId = q('router').value;
            const username = q('user').value.trim();
            if (!routerId || !username) { error = 'Choose a router and enter a username.'; renderLinkForm(); return; }
            try { error = ''; await doLink(routerId, username); } catch (err) { error = err.message; renderLinkForm(); }
        });
        q('cancel')?.addEventListener('click', () => { mode = 'view'; error = ''; draw(true); });
    }

    function renderBody() {
        const account = accountOf();
        const active = activeOf(account);
        const linked = !!(onu?.pppoeUsername && onu?.pppoeRouterId);
        const router = routerOf();

        // linked, but the router has no such account right now
        if (linked && !account) {
            container.innerHTML = `
                <div class="card-box flex-col" style="gap:10px;">
                    <div class="wrapper"><span class="text-base">PPPoE</span></div>
                    <p class="text-small">Linked to <strong>${escapeHtml(onu.pppoeUsername)}</strong> on router <strong>${escapeHtml(router?.name || onu.pppoeRouterId)}</strong>,
                    but that account wasn't found there right now. It may have been deleted, or the router hasn't reported back yet.</p>
                    ${canAdmin ? `<div class="flex-row" style="gap:8px;">
                        <button data-role="create" class="btn btn-primary text-small">Create It Now</button>
                        <button data-role="unlink" class="btn btn-muted text-small">Unlink</button>
                    </div>` : ''}
                </div>`;
            container.querySelector('[data-role="create"]')?.addEventListener('click', () =>
                openPppoeModal(onu.pppoeRouterId, null, { prefillName: onu.pppoeUsername }));
            container.querySelector('[data-role="unlink"]')?.addEventListener('click', () => doUnlink());
            return;
        }

        // not linked, and nothing else to show
        if (!linked && !oltData?.username) {
            if (canAdmin) return renderLinkForm();
            container.innerHTML = `<div class="card-box"><div class="wrapper"><span class="text-base">PPPoE</span></div>
                <p class="text-small text-muted">No PPPoE account is linked to this ONU yet.</p></div>`;
            return;
        }

        const username = account?.name ?? onu?.pppoeUsername ?? oltData?.username ?? '-';
        const disabled = account?.disabled === 'true';
        const isActive = !!active;
        const color = !account ? 'var(--text-muted)' : disabled ? 'var(--status-down)' : isActive ? 'var(--status-up)' : 'var(--text-muted)';
        const label = !account ? 'Not linked' : disabled ? 'Disabled' : isActive ? 'Online' : 'Offline';
        const lastOutRaw = account?.['last-logged-out'];
        const lastOut = (lastOutRaw && lastOutRaw.includes('1970')) ? 'Never' : (lastOutRaw || 'Never');
        const ip = account ? (active?.address || account['remote-address'] || 'Dynamic') : '-';

        const showPassword = passwordAvailable(account);
        const passwordCell = `<span class="text-mono">${revealed !== null ? escapeHtml(revealed) : MASK}</span>${
            showPassword ? ` <button data-role="reveal" class="btn btn-muted text-small" style="margin-left:8px;">${revealed !== null ? 'Hide' : 'Show'}</button>` : ''}`;

        container.innerHTML = `
            <div class="card-box flex-col" style="gap:4px;">
                <div class="wrapper flex-row" style="align-items:center; gap:8px;">
                    <span class="text-base">PPPoE</span>
                    <span style="background-color:${color}; width:10px; height:10px; border-radius:50%; flex-shrink:0;"></span>
                    <span class="text-small text-muted">${label}</span>
                </div>
                <table class="data-table">
                    <tbody>
                        ${row('Username', `<span class="text-mono">${escapeHtml(username)}</span>`)}
                        ${canAdmin ? row('Password', passwordCell) : ''}
                        ${row('IP Address', escapeHtml(ip))}
                        ${account ? row('Router', escapeHtml(router?.name || onu.pppoeRouterId)) : ''}
                        ${account ? row('Profile', escapeHtml(account.profile || 'default')) : ''}
                        ${account ? row('Rate Limit', escapeHtml(account['rate-limit'] || '-')) : ''}
                        ${account ? row('Uptime', isActive ? escapeHtml(active.uptime) : '-') : ''}
                        ${account ? row('Last Logged Out', escapeHtml(lastOut)) : ''}
                        ${account ? row('Comment', escapeHtml(account.comment || '-')) : ''}
                        ${isZte && oltData?.vlanProfile ? row('VLAN Profile', escapeHtml(oltData.vlanProfile)) : ''}
                        ${isZte && oltData?.services?.length ? row('Service', escapeHtml(oltData.services.map(s => `${s.name} (VLAN ${s.vlan})`).join(', '))) : ''}
                    </tbody>
                </table>
                ${!account && oltData?.username ? '<div class="text-small text-muted">Login read from the OLT. It is not linked to a router account yet.</div>' : ''}
                ${isZte && oltError ? `<div class="text-small text-muted">${escapeHtml(oltError)}</div>` : ''}
                ${error ? `<div class="text-small" style="color:var(--status-down,#e74c3c);">${escapeHtml(error)}</div>` : ''}

                ${canAdmin ? `<div class="flex-row mt-sm" style="gap:8px; flex-wrap:wrap;">
                    ${account ? `
                        <button data-role="edit" class="btn btn-muted text-small">Edit Account</button>
                        <button data-role="toggle" class="btn btn-muted text-small">${disabled ? 'Enable' : 'Disable'}</button>
                        ${isActive ? '<button data-role="kick" class="btn btn-muted text-small">Disconnect Session</button>' : ''}
                        ${account['remote-address'] || active?.address ? '<button data-role="ping" class="btn btn-muted text-small">Ping</button>' : ''}
                        <button data-role="relink" class="btn btn-muted text-small">Change Link</button>
                        <button data-role="delete" class="btn btn-danger text-small">Delete Account</button>
                    ` : '<button data-role="relink" class="btn btn-primary text-small">Link Account</button>'}
                </div>` : ''}
                ${oltData?.readAt ? `<div class="text-small text-muted">OLT login read ${escapeHtml(formatTime(oltData.readAt))}</div>` : ''}
            </div>`;

        const q = (r) => container.querySelector(`[data-role="${r}"]`);
        q('reveal')?.addEventListener('click', () => {
            if (revealed !== null) { revealed = null; clearTimeout(revealTimer); draw(true); } else reveal();
        });
        q('edit')?.addEventListener('click', () => openPppoeModal(onu.pppoeRouterId, account));
        q('toggle')?.addEventListener('click', () => store.togglePppoeStatus(onu.pppoeRouterId, account['.id'], disabled));
        q('kick')?.addEventListener('click', () => {
            if (active && confirm(`Kick ${account.name} off the network immediately?`)) store.kickPppoe(onu.pppoeRouterId, active['.id']);
        });
        q('ping')?.addEventListener('click', () =>
            openPingWindow({ mode: 'router', routerId: onu.pppoeRouterId, initialTarget: active?.address || account['remote-address'] }));
        q('relink')?.addEventListener('click', () => { mode = 'link'; error = ''; draw(true); });
        q('delete')?.addEventListener('click', async () => {
            if (!confirm(`Delete PPPoE account '${account.name}'? This also unlinks it from this ONU.`)) return;
            store.removePppoe(onu.pppoeRouterId, account['.id']);
            if (active) store.kickPppoe(onu.pppoeRouterId, active['.id']);
            await doUnlink({ silent: true });
        });
    }

    function draw(force = false) {
        if (!onu) return;

        const key = JSON.stringify({
            link: `${onu.pppoeRouterId}|${onu.pppoeUsername}`,
            account: store.pppoeList[onu.pppoeRouterId],
            active: store.pppActive[onu.pppoeRouterId],
            routers: (store.routers || []).length,
            oltData, oltError, mode, revealed, isZte, error
        });
        if (!force && key === lastKey) return;
        lastKey = key;

        if (mode === 'link') renderLinkForm(); else renderBody();
    }

    return {
        // called by the page on every store update
        update(nextOnu, { isZte: zte = false } = {}) {
            onu = nextOnu;
            isZte = zte;

            if (onu.pppoeRouterId && onu.pppoeRouterId !== loadedRouterId) {
                loadedRouterId = onu.pppoeRouterId;
                store.getPppoe(loadedRouterId);
                store.getPppActive(loadedRouterId);
            }

            if (isZte && canAdmin && !oltRequested) {
                oltRequested = true;
                loadOlt();
            }

            draw();
        },
        destroy() { clearTimeout(revealTimer); revealed = null; }
    };
}
