import { store } from '../core/store.js';
import { roleLabel } from '../utils/roles.js';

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

export function renderMyAccountPage({ appView }) {
    const user = store.currentUser;

    appView.innerHTML = `
        <div class="container flex-col w-fill">
            <div class="wrapper justify-content flex-row mb-md">
                <button id="btn-back-dashboard" class="btn btn-muted">Back</button>
            </div>

            <div class="head-container flex-row justify-content w-fill">
                <h4 class="text-mono">My Account</h4>
            </div>

            <div class="card-box flex-col" style="max-width:420px; gap:16px; padding:20px;">
                <div class="flex-col" style="gap:4px;">
                    <span class="text-small text-muted">Role</span>
                    <span>${roleLabel(user?.role)}</span>
                </div>

                <div class="flex-col" style="gap:4px;">
                    <span class="text-small text-muted">Assigned areas</span>
                    <span>${(user?.areas || []).length ? user.areas.join(', ') : 'None assigned'}</span>
                </div>

                <hr class="w-fill" style="border-color: var(--border-color);" />

                <form id="my-account-form" class="flex-col" style="gap:12px;">
                    <label class="flex-col" style="gap:4px;">
                        <span class="text-small">Username</span>
                        <input id="my-username" type="text" class="input-field" value="${user?.username || ''}" required />
                    </label>

                    <label class="flex-col" style="gap:4px;">
                        <span class="text-small">New password</span>
                        <input id="my-password" type="password" class="input-field" placeholder="Leave blank to keep current password" />
                    </label>

                    <label class="flex-col" style="gap:4px;">
                        <span class="text-small">Confirm new password</span>
                        <input id="my-password-confirm" type="password" class="input-field" placeholder="Repeat new password" />
                    </label>

                    <div id="my-account-error" class="auth-error" role="alert"></div>
                    <div id="my-account-success" class="text-small" style="color: var(--status-up); display:none;">Saved.</div>

                    <button type="submit" class="btn btn-primary">Save changes</button>
                </form>
            </div>
        </div>
    `;

    document.getElementById('btn-back-dashboard').addEventListener('click', () => {
        window.location.hash = '#/';
    });

    const form = document.getElementById('my-account-form');
    const errorEl = document.getElementById('my-account-error');
    const successEl = document.getElementById('my-account-success');

    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        errorEl.textContent = '';
        successEl.style.display = 'none';

        const username = document.getElementById('my-username').value.trim();
        const password = document.getElementById('my-password').value;
        const passwordConfirm = document.getElementById('my-password-confirm').value;

        if (password && password !== passwordConfirm) {
            errorEl.textContent = 'New password and confirmation do not match.';
            return;
        }

        const payload = { username };
        if (password) payload.password = password;

        try {
            const { user: updated } = await request('/api/users/me', {
                method: 'PATCH',
                body: JSON.stringify(payload)
            });

            store.currentUser = { ...store.currentUser, username: updated.username };
            sessionStorage.setItem('currentUser', JSON.stringify(store.currentUser));

            document.getElementById('my-password').value = '';
            document.getElementById('my-password-confirm').value = '';
            successEl.style.display = 'block';
        } catch (error) {
            errorEl.textContent = error.message;
        }
    });

    return () => {};
}
