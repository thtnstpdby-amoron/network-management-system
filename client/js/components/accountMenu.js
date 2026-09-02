import { logout } from '../core/auth.js';
import { store } from '../core/store.js';
import { createThemeToggleButton } from '../core/theme.js';
import { createNotificationBell } from './notifications.js';
import { roleLabel as getRoleLabel, hasAdminPrivileges } from '../utils/roles.js';

export function createAccountMenu() {
    const currentUser = store.currentUser;

    const canManageUsers = hasAdminPrivileges(currentUser);

    const roleLabel = getRoleLabel(currentUser?.role);
    const wrapper = document.createElement('div');
    wrapper.className = 'account-menu';

    wrapper.innerHTML = `
        <button class="account-menu-trigger btn btn-muted" type="button" aria-expanded="false">
            <span class="account-menu-name">${currentUser?.username || 'Account'}</span>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 12 15 18 9"></polyline></svg>
        </button>
        <div class="account-menu-dropdown" hidden>
            <button class="account-menu-item account-menu-heading btn-my-account" type="button" aria-label="Open My Account">
                <span class="account-menu-heading-text">
                    <strong>${currentUser?.username || 'Account'}</strong>
                    <span class="text-small text-muted">${roleLabel}</span>
                </span>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 18 15 12 9 6"></polyline></svg>
            </button>
            <div class="account-menu-section account-menu-tools">
                <span class="text-small">Theme</span>
                <div class="account-theme-slot"></div>
            </div>
            <div class="account-menu-section account-menu-tools">
                <span class="text-small">Notifications</span>
                <div class="account-notification-slot"></div>
            </div>
            ${canManageUsers ? '<button class="account-menu-item btn-manage-users" type="button">Manage Users</button>' : ''}
            ${canManageUsers ? '<button class="account-menu-item btn-manage-areas" type="button">Manage Areas</button>' : ''}

            <button class="account-menu-item btn-activity-log" type="button">
                Activity Log
            </button>

            <button class="account-menu-item account-menu-logout" type="button">
                Log Out
            </button>
        </div>
    `;

    const trigger = wrapper.querySelector('.account-menu-trigger');
    const dropdown = wrapper.querySelector('.account-menu-dropdown');
    wrapper.querySelector('.account-theme-slot').appendChild(createThemeToggleButton());
    wrapper.querySelector('.account-notification-slot').appendChild(createNotificationBell());

    const closeMenu = () => {
        dropdown.hidden = true;
        trigger.setAttribute('aria-expanded', 'false');
    };

    trigger.addEventListener('click', (event) => {
        event.stopPropagation();
        const isOpening = dropdown.hidden;
        dropdown.hidden = !isOpening;
        trigger.setAttribute('aria-expanded', String(isOpening));
    });

    wrapper.querySelector('.btn-manage-users')?.addEventListener('click', () => {
        closeMenu();
        window.location.hash = '#/users';
    });
    wrapper.querySelector('.btn-manage-areas')?.addEventListener('click', () => {
        closeMenu();
        window.location.hash = '#/areas';
    });
    wrapper.querySelector('.btn-my-account').addEventListener('click', () => {
        closeMenu();
        window.location.hash = '#/my-account';
    });
    wrapper.querySelector('.btn-activity-log')?.addEventListener('click', () => {
        closeMenu();
        window.location.hash = '#/activity-log';
    });
    wrapper.querySelector('.account-menu-logout').addEventListener('click', logout);

    const closeOnOutsideClick = (event) => {
        if (!wrapper.isConnected) {
            document.removeEventListener('click', closeOnOutsideClick);
        } else if (!wrapper.contains(event.target)) {
            closeMenu();
        }
    };
    document.addEventListener('click', closeOnOutsideClick);

    return wrapper;
}
