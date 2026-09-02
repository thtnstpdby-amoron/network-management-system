const appView = document.getElementById('app-view');

appView.innerHTML = `
    <div class="auth-screen">
        <form id="login-form" class="auth-card">
            <h3 class="auth-title text-mono">Network Management System</h3>
            <div class="input-group">
                <label class="text-small text-muted mb-xs" style="display:block;">Username</label>
                <input type="text" id="login-username" class="input-field w-fill" autocomplete="username" required>
            </div>
            <div class="input-group">
                <label class="text-small text-muted mb-xs" style="display:block;">Password</label>
                <input type="password" id="login-password" class="input-field w-fill" autocomplete="current-password" required>
            </div>
            <div id="login-error" class="auth-error"></div>
            <button type="submit" class="btn btn-primary w-fill" style="justify-content: center;">Sign In</button>
        </form>
    </div>
`;

const form = document.getElementById('login-form');
const errorEl = document.getElementById('login-error');

form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errorEl.textContent = '';

    const username = document.getElementById('login-username').value;
    const password = document.getElementById('login-password').value;

    try {
        const res = await fetch('/api/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ username, password }),
        });

        if (!res.ok) {
            const body = await res.json().catch(() => ({}));
            errorEl.textContent = body.error || 'Login failed.';
            return;
        }

        const body = await res.json();
        sessionStorage.setItem('currentUser', JSON.stringify(body));
        window.location.href = './index.html';
    } catch (err) {
        errorEl.textContent = 'Could not reach the server.';
    }
});
