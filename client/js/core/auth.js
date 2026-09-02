export async function logout() {
    try {
        await fetch('/api/logout', { method: 'POST' });
    } finally {
        sessionStorage.removeItem('currentUser');
        window.location.href = './login.html';
    }
}

export function createLogoutButton() {
    const btn = document.createElement('button');
    btn.className = 'btn btn-muted';
    btn.type = 'button';
    btn.textContent = 'Log Out';
    btn.addEventListener('click', () => logout());
    return btn;
}
