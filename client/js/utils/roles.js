export const SUPER_ADMIN_ROLE = 'SA(HAL)';

export const ROLE_LABELS = {
    admin: 'Administrator',
    technician: 'Technician',
    'lead-technician': 'Lead Technician',
    viewer: 'Viewer',
    [SUPER_ADMIN_ROLE]: 'SA(HAL)',
};

export function roleLabel(role) {
    return ROLE_LABELS[role] || role || 'Viewer';
}

export function isSuperAdmin(user) {
    return user?.role === SUPER_ADMIN_ROLE;
}

export function isAdmin(user) {
    return user?.role === 'admin';
}

export function hasAdminPrivileges(user) {
    return isAdmin(user) || isSuperAdmin(user);
}

export function isLeadTechnician(user) {
    return user?.role === 'lead-technician';
}

export function canEditTopology(user) {
    return hasAdminPrivileges(user) || isLeadTechnician(user);
}
