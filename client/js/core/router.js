import { renderDashboardPage } from '../pages/dashboard.js';
import { renderRouterDetailsPage } from '../pages/router-details.js';
import { renderOltDetailsPage } from '../pages/olt-details.js';
import { renderOnuDetailsPage } from '../pages/onu-details.js';
import { renderOnuBindingsPage } from '../pages/onu-bindings.js';
import { renderOnuDiscoveryPage } from '../pages/onu-discovery.js';
import { renderOnuRegisterPage } from '../pages/onu-register.js';
import { renderOnuConfigPage } from '../pages/onu-config.js';
import { renderOltConfigLogPage } from '../pages/olt-config-log.js';
import { renderOltTopologyPage } from '../pages/olt-topology.js';
import { renderPppoePage } from '../pages/pppoe.js';
import { renderIpAddressesPage } from '../pages/ip-addresses.js';
import { renderUsersPage } from '../pages/users.js';
import { renderAreasPage } from '../pages/areas.js';
import { renderMyAccountPage } from '../pages/my-account.js';
import { initializePushNotifications } from './push.js';
import { renderActivityLogPage } from '../pages/activity-log.js';
import { store } from './store.js';
import { renderOltPonParametersPage } from '../pages/olt-pon-parameters.js';

const routes = {
    '#/router-details': renderRouterDetailsPage,
    '#/olt-details': renderOltDetailsPage,
    '#/pppoe': renderPppoePage,
    '#/ip-addresses': renderIpAddressesPage,
    '#/users': renderUsersPage,
    '#/areas': renderAreasPage,
    '#/my-account': renderMyAccountPage,
    '#/activity-log': renderActivityLogPage,
};

const appView = document.getElementById('app-view');
let currentViewCleanup = null;

function handleRouting() {
    if (typeof currentViewCleanup === 'function') {
        currentViewCleanup();
    }

    appView.innerHTML = '';

    const hash = window.location.hash || '#/';
    const [path, queryString] = hash.split('?');

    const urlParams = new URLSearchParams(queryString);
    const routerId = urlParams.get('id');

    const onuPppoeMatch = path.match(/^#\/olt\/([^/]+)\/onu\/([^/]+)\/pppoe$/);

    if (onuPppoeMatch) {
        // The PPPoE client now lives inside the ONU details page.
        window.location.replace(`#/olt/${onuPppoeMatch[1]}/onu/${onuPppoeMatch[2]}`);
        return;
    }

    const discoveryMatch = path.match(/^#\/olt\/([^/]+)\/discovery$/);

    if (discoveryMatch) {
        currentViewCleanup = renderOnuDiscoveryPage({
            appView,
            routerId: decodeURIComponent(discoveryMatch[1])
        });
        return;
    }

    const registerMatch = path.match(/^#\/olt\/([^/]+)\/register$/);

    if (registerMatch) {
        currentViewCleanup = renderOnuRegisterPage({
            appView,
            routerId: decodeURIComponent(registerMatch[1]),
            params: urlParams
        });
        return;
    }

    const configLogMatch = path.match(/^#\/olt\/([^/]+)\/config-log$/);

    if (configLogMatch) {
        currentViewCleanup = renderOltConfigLogPage({
            appView,
            routerId: decodeURIComponent(configLogMatch[1])
        });
        return;
    }

    const onuConfigMatch = path.match(/^#\/olt\/([^/]+)\/onu\/([^/]+)\/config$/);

    if (onuConfigMatch) {
        currentViewCleanup = renderOnuConfigPage({
            appView,
            routerId: decodeURIComponent(onuConfigMatch[1]),
            onuIndex: decodeURIComponent(onuConfigMatch[2])
        });
        return;
    }

    const ponParametersMatch = path.match(/^#\/olt\/([^/]+)\/pon-parameters$/);

    if (ponParametersMatch) {
        currentViewCleanup = renderOltPonParametersPage({
            appView,
            routerId: decodeURIComponent(ponParametersMatch[1]) // In your app, routerId acts as the generic deviceId
        });
        return;
    }

    const onuBindingsMatch = path.match(/^#\/olt\/([^/]+)\/bindings$/);

    if (onuBindingsMatch) {
        currentViewCleanup = renderOnuBindingsPage({
            appView,
            routerId: decodeURIComponent(onuBindingsMatch[1])
        });
        return;
    }

    const onuMatch = path.match(/^#\/olt\/([^/]+)\/onu\/([^/]+)$/);

    if (onuMatch) {
        currentViewCleanup = renderOnuDetailsPage({
            appView,
            routerId: decodeURIComponent(onuMatch[1]),
            onuIndex: decodeURIComponent(onuMatch[2])
        });
        return;
    }

    const topologyMatch = path.match(/^#\/olt\/([^/]+)\/topology$/);

    if (topologyMatch) {
        currentViewCleanup = renderOltTopologyPage({
            appView,
            routerId: decodeURIComponent(topologyMatch[1])
        });
        return;
    }

    if (path === '#/olt-details') {
        currentViewCleanup = renderOltDetailsPage({
            appView,
            routerId
        });
        return;
    }

    const renderPage = routes[path] || renderDashboardPage;
    currentViewCleanup = renderPage({
        appView,
        routerId
    });
}

async function syncCurrentUser() {
    try {
        const res = await fetch('/api/session', { credentials: 'same-origin' });
        const body = await res.json();

        if (!res.ok || !body.authenticated) {
            sessionStorage.removeItem('currentUser');
            window.location.href = './login.html';
            return false;
        }

        const user = {
            id: body.id,
            username: body.username,
            role: body.role,
            areas: body.areas,
        };

        store.currentUser = user;
        sessionStorage.setItem('currentUser', JSON.stringify(user));
        return true;
    } catch (err) {
        console.error('Failed to verify session:', err);
        return true;
    }
}

window.addEventListener('DOMContentLoaded', async () => {
    const ok = await syncCurrentUser();
    if (!ok) return;

    handleRouting();

    initializePushNotifications().catch(err => {
        console.error('Push initialization failed:', err);
    });
});

window.addEventListener('hashchange', handleRouting);