import { store } from '../core/store.js';
import { formatBytes, getStatusColor } from '../utils/formatters.js';
import { hasAdminPrivileges } from '../utils/roles.js';
import { showContextMenu } from './contextMenu.js';
import { openFormWindow } from './windows.js';
import { openDeviceNotificationsWindow } from './deviceNotifications.js';
import { openPingWindow } from './pingTool.js';
import { renderFilterNav } from './filterNav.js';
import {
    renderLiveBandwidthHtml, mountLiveBandwidthChart, updateLiveBandwidthChart,
    renderLivePercentHtml, mountLivePercentChart, updateLivePercentChart,
    renderTimeSeriesHtml, mountTimeSeriesChart, updateTimeSeriesChart,
    tickLiveTimeSeriesChart, resetTimeSeriesChart, destroyChart, toggleDataset
} from './charts.js';

function requestEditRouter(routerId) {
    const handleCredentials = (e) => {
        if (e.detail.id !== routerId) return;
        window.removeEventListener('router-credentials-received', handleCredentials);
        openEditRouterWindow(e.detail.data);
    };
    window.addEventListener('router-credentials-received', handleCredentials);
    store.getRouterCredentials(routerId);
}

function openEditRouterWindow(router) {

    const areaOptions = store.areas;

    openFormWindow({
        title: `Edit Router: ${router.name}`,
        fields: [
            { id: 'r-id', type: 'hidden', value: router.id },
            { id: 'r-name', label: 'Router Name', placeholder: 'Router Name', value: router.name },
            { id: 'r-ip', label: 'IP Address', placeholder: 'IP Address', value: router.ip },
            { id: 'r-port', label: 'API Port', placeholder: 'API Port', type: 'number', value: router.port },
            { id: 'r-user', label: 'Username', placeholder: 'Username', value: router.username },
            { id: 'r-pass', label: 'Password', placeholder: 'Password', type: 'text', value: router.password },
            { id: 'r-area', label: 'Area', placeholder: 'Area', type: 'datalist', options: areaOptions, value: router.area }
        ],
        saveText: 'Save Changes',
        onSave: (data) => {
            if (!data['r-name'] || !data['r-ip']) {
                alert("Name and IP are required!");
                return false;
            }

            store.editRouter(data['r-id'], {
                name: data['r-name'],
                ip: data['r-ip'],
                port: data['r-port'],
                username: data['r-user'],
                password: data['r-pass'],
                area: data['r-area']
            });
        }
    });
}

export function renderRouters() {
    const routerListEl = document.getElementById('router-list');
    if (!routerListEl) return;

    const canEdit = hasAdminPrivileges(store.currentUser);

    const rawRouters = store.routers || [];
    const pinnedPrefs = JSON.parse(localStorage.getItem('pinnedRouters') || '[]');
    const customOrder = JSON.parse(localStorage.getItem('customRouterOrder') || '[]');

    const routers = [...rawRouters].sort((a, b) => {
        const aPinned = pinnedPrefs.includes(a.id);
        const bPinned = pinnedPrefs.includes(b.id);
        if (aPinned && !bPinned) return -1;
        if (!aPinned && bPinned) return 1;

        const aIndex = customOrder.indexOf(a.id);
        const bIndex = customOrder.indexOf(b.id);

        if (aIndex !== -1 && bIndex !== -1) return aIndex - bIndex;
        if (aIndex === -1 && bIndex !== -1) return 1;
        if (aIndex !== -1 && bIndex === -1) return -1;

        return 0;
    });

    const currentIds = new Set(routers.map(r => r.id));

    Array.from(routerListEl.children).forEach(child => {
        const id = child.id.replace('router-card-', '');
        if (child.id === 'router-list-empty-banner') return;
        if (!currentIds.has(id)) {
            child.remove();
            destroyChart('liveBandwidth', id);
            destroyChart('livePercent', id);
        }
    });

    let emptyBanner = document.getElementById('router-list-empty-banner');
    if (routers.length === 0) {
        if (!emptyBanner) {
            emptyBanner = document.createElement('div');
            emptyBanner.id = 'router-list-empty-banner';
            emptyBanner.className = 'empty-banner';
            emptyBanner.innerHTML = `
                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                    <rect x="2" y="14" width="20" height="7" rx="1"></rect>
                    <line x1="6" y1="17.5" x2="6.01" y2="17.5"></line>
                    <line x1="10" y1="17.5" x2="10.01" y2="17.5"></line>
                    <path d="M4 14V9a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v5"></path>
                </svg>
                <span>No routers here yet.</span>
            `;
            routerListEl.appendChild(emptyBanner);
        }
        return;
    } else if (emptyBanner) {
        emptyBanner.remove();
    }

    routers.forEach(router => {
        const stats = router.stats || { rx: 0, tx: 0, cpu: 0, mem: 0 };
        const statusColor = getStatusColor(router.status);
        const isConnected = router.status === 'connected';
        const cardId = `router-card-${router.id}`;
        let card = document.getElementById(cardId);
        let isNewCard = false;

        if (!card) {
            isNewCard = true;
            const metricsHtml = `
                <div class="wrapper">
                    <span class="rx-text text-small text-muted text-truncate"></span>
                    <span class="tx-text text-small text-muted text-truncate"></span>
                </div>
                <div class="wrapper">
                    <span class="cpu-text text-small text-muted text-truncate"></span>
                    <span class="mem-text text-small text-muted text-truncate"></span>
                </div>
            `;

            const graphsHtml = `
                ${renderLiveBandwidthHtml(router.id)}
                ${renderLivePercentHtml(router.id)}
            `;

            const isPinned = pinnedPrefs.includes(router.id);
            const pinColor = isPinned ? 'var(--jdng-orange)' : 'var(--text-muted)';
            const pinFill = isPinned ? 'var(--jdng-orange)' : 'none';

            const actionsHtml = `
                <button class="btn btn-pin-router flex-row btn-desktop-only" style="background-color: transparent; border: 1px solid ${pinColor}; color: ${pinColor}; padding: 6px 12px; gap: 6px; cursor: pointer;">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="${pinFill}" stroke="currentColor" stroke-width="2"><path d="M21.1 3.9a2.9 2.9 0 0 0-4.2 0l-1.5 1.5-5.6-1.4-1.4 1.4 3.5 3.5-7.1 7.1a1 1 0 0 0 0 1.4l1.4 1.4a1 1 0 0 0 1.4 0l7.1-7.1 3.5 3.5 1.4-1.4-1.4-5.6 1.5-1.5a2.9 2.9 0 0 0 0-4.2z"></path></svg>
                </button>

                <button class="btn btn-notifications-router flex-row btn-desktop-only" style="background-color: transparent; border: 1px solid var(--text-muted); color: var(--text-muted); padding: 6px 12px; gap: 6px; cursor: pointer;" aria-label="Notifications">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path><path d="M13.73 21a2 2 0 0 1-3.46 0"></path></svg>
                </button>

                ${canEdit ? `<button class="btn btn-toggle-connect flex-row btn-desktop-only" style="background-color: transparent; border: 1px solid var(--text-muted); color: var(--text-muted); padding: 6px 12px; gap: 6px; cursor: pointer;">
                </button>

                <button class="btn btn-edit-router flex-row btn-desktop-only" style="background-color: transparent; border: 1px solid var(--text-muted); color: var(--text-muted); padding: 6px 12px; gap: 6px; cursor: pointer;">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg>
                </button>

                <button class="btn btn-delete-router flex-row btn-desktop-only" style="background-color: transparent; border: 1px solid var(--status-down); color: var(--status-down); padding: 6px 12px; gap: 6px; cursor: pointer;">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path><line x1="10" y1="11" x2="10" y2="17"></line><line x1="14" y1="11" x2="14" y2="17"></line></svg>
                </button>
                ` : ''}

                <button class="btn btn-mobile-menu flex-row" style="background-color: transparent; border: none; color: var(--text-muted); padding: 6px; cursor: pointer;">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="1"></circle><circle cx="12" cy="5" r="1"></circle><circle cx="12" cy="19" r="1"></circle></svg>
                </button>
            `;

            card = createGenericCard({
                id: cardId,
                title: router.name,
                subtitle: router.ip,
                statusColor: statusColor,
                metricsHtml: metricsHtml,
                graphsHtml: graphsHtml,
                actionsHtml: actionsHtml,
                canReconnect: canEdit
            });

            const pinBtn = card.querySelector('.btn-pin-router');
            if (pinBtn) {
                pinBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    let currentPins = JSON.parse(localStorage.getItem('pinnedRouters') || '[]');
                    if (currentPins.includes(router.id)) currentPins = currentPins.filter(id => id !== router.id);
                    else currentPins.push(router.id);
                    localStorage.setItem('pinnedRouters', JSON.stringify(currentPins));
                    renderRouters();
                });
            }

            const notifBtn = card.querySelector('.btn-notifications-router');
            if (notifBtn) {
                notifBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    openDeviceNotificationsWindow('router', router.id, router.name);
                });
            }

            card.addEventListener('click', (e) => {
                if (!e.target.closest('.error-view') && !e.target.closest('button')) {
                    window.location.hash = `#/router-details?id=${router.id}`;
                }
            });

            const deleteBtn = card.querySelector('.btn-delete-router');
            if (deleteBtn) {
                deleteBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    if (confirm(`Are you sure you want to delete ${router.name}?`)) {
                        store.deleteRouter(router.id);
                    }
                });
            }

            const editBtn = card.querySelector('.btn-edit-router');
            if (editBtn) {
                editBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    requestEditRouter(router.id);
                });
            }

            const toggleBtn = card.querySelector('.btn-toggle-connect');
            if (toggleBtn) {
                toggleBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const currentState = card.getAttribute('data-status');
                    if (currentState === 'connected') store.disconnectRouter(router.id);
                    else store.connectRouter(router.id);
                });
            }

            const overlayReconnectBtn = card.querySelector('.btn-reconnect-overlay');
            if (overlayReconnectBtn) {
                overlayReconnectBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    store.connectRouter(router.id);
                });
            }

            const getRouterMenu = () => {
                if (!canEdit) {
                    return [
                        {
                            label: `<svg width="14" height="14" viewBox="0 0 24 24"
                                fill="none" stroke="currentColor" stroke-width="2">
                                <path d="M21.1 3.9a2.9 2.9 0 0 0-4.2 0l-1.5 1.5-5.6-1.4-1.4 1.4
                                3.5 3.5-7.1 7.1a1 1 0 0 0 0 1.4l1.4 1.4a1 1 0 0 0 1.4 0
                                l7.1-7.1 3.5 3.5 1.4-1.4-1.4-5.6 1.5-1.5a2.9 2.9 0 0 0
                                0-4.2z"></path>
                            </svg> Toggle Pin`,
                            action: () => pinBtn.click()
                        },
                        {
                            label: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path><path d="M13.73 21a2 2 0 0 1-3.46 0"></path></svg> Notifications`,
                            action: () => notifBtn.click()
                        }
                    ];
                }

                return [
                    { label: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="color: var(--text-primary);"><path d="M21.1 3.9a2.9 2.9 0 0 0-4.2 0l-1.5 1.5-5.6-1.4-1.4 1.4 3.5 3.5-7.1 7.1a1 1 0 0 0 0 1.4l1.4 1.4a1 1 0 0 0 1.4 0l7.1-7.1 3.5 3.5 1.4-1.4-1.4-5.6 1.5-1.5a2.9 2.9 0 0 0 0-4.2z"></path></svg> Toggle Pin`, action: () => pinBtn.click() },
                    { label: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="color: var(--text-primary);"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path><path d="M13.73 21a2 2 0 0 1-3.46 0"></path></svg> Notifications`, action: () => notifBtn.click() },
                    { label: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="color: var(--text-primary);"><path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"></path></svg> Toggle Connection`, action: () => toggleBtn.click() },
                    { label: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="color: var(--text-primary);"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg> Edit Router`, action: () => editBtn.click() },
                    { label: `<span style="color: var(--status-down); display: flex; align-items: center; gap: 8px;"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg> Delete Router</span>`, action: () => deleteBtn.click() },
                    { label: 'Ping', action: () => openPingWindow({ mode: 'vps', deviceType: 'router', deviceId: router.id, initialTarget: router.ip }) },
                ];
            };

            card.addEventListener('contextmenu', (e) => {
                showContextMenu(e, getRouterMenu());
            });

            const mobileMenuBtn = card.querySelector('.btn-mobile-menu');
            if (mobileMenuBtn) {
                mobileMenuBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    showContextMenu(e, getRouterMenu());
                });
            }

            let pressTimer;
            card.addEventListener('touchstart', (e) => {
                const touch = e.touches[0];
                pressTimer = setTimeout(() => {
                    const mockEvent = {
                        preventDefault: () => {}, clientX: touch.clientX, clientY: touch.clientY
                    };
                    showContextMenu(mockEvent, getRouterMenu());
                }, 600);
            }, { passive: true });

            card.addEventListener('touchend', () => clearTimeout(pressTimer));
            card.addEventListener('touchmove', () => clearTimeout(pressTimer));
            card.addEventListener('touchcancel', () => clearTimeout(pressTimer));
        }

        card.dataset.area = router.area || '';

        const targetIndex = routers.indexOf(router);
        if (routerListEl.children[targetIndex] !== card) {
            routerListEl.insertBefore(card, routerListEl.children[targetIndex]);
        }

        if (isNewCard) {
            mountLiveBandwidthChart(router.id);
            mountLivePercentChart(router.id);
        }

        card.setAttribute('data-status', router.status);
        card.querySelector('.status-pill').style.backgroundColor = statusColor;
        card.querySelector('.card-title').textContent = router.name;
        card.querySelector('.card-subtitle').textContent = router.ip;

        const dynamicPinBtn = card.querySelector('.btn-pin-router');
        if (dynamicPinBtn) {
            const isCurrentlyPinned = pinnedPrefs.includes(router.id);
            const dynamicPinColor = isCurrentlyPinned ? 'var(--jdng-orange)' : 'var(--text-muted)';
            const dynamicPinFill = isCurrentlyPinned ? 'var(--jdng-orange)' : 'none';
            dynamicPinBtn.style.borderColor = dynamicPinColor;
            dynamicPinBtn.style.color = dynamicPinColor;
            const svg = dynamicPinBtn.querySelector('svg');
            if (svg) svg.setAttribute('fill', dynamicPinFill);
        }

        const dataView = card.querySelector('.data-view');
        const errorView = card.querySelector('.error-view');
        const errorMsg = card.querySelector('.error-msg');
        const toggleBtn = card.querySelector('.btn-toggle-connect');

        if (isConnected) {
            dataView.style.display = 'block';
            errorView.style.display = 'none';

            if (toggleBtn && toggleBtn.dataset.mode !== 'disconnect') {
                toggleBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><line x1="9" y1="9" x2="15" y2="15"/><line x1="15" y1="9" x2="9" y2="15"/></svg> <span>Disconnect</span>`;
                toggleBtn.dataset.mode = 'disconnect';
            }

            card.querySelector('.rx-text').textContent = `RX: ${formatBytes(stats.rx)}`;
            card.querySelector('.tx-text').textContent = `TX: ${formatBytes(stats.tx)}`;
            card.querySelector('.cpu-text').textContent = `CPU: ${stats.cpu}%`;
            card.querySelector('.mem-text').textContent = `MEM: ${stats.mem}%`;

            updateLiveBandwidthChart(router.id, stats.rx, stats.tx);
            updateLivePercentChart(router.id, stats.cpu, stats.mem);
        } else {
            dataView.style.display = 'none';
            errorView.style.display = 'flex';
            errorMsg.textContent = `Status: ${router.status.toUpperCase()}`;

            if (toggleBtn && toggleBtn.dataset.mode !== 'connect') {
                toggleBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 12h14M12 5l7 7-7 7"/></svg> <span>Connect</span>`;
                toggleBtn.dataset.mode = 'connect';
            }

            card.querySelector('.rx-text').textContent = `RX: 0 b/s`;
            card.querySelector('.tx-text').textContent = `TX: 0 b/s`;
            card.querySelector('.cpu-text').textContent = `CPU: 0%`;
            card.querySelector('.mem-text').textContent = `MEM: 0%`;
        }
    });
}

const interfaceState = {};
const uiState = { routerViews: {} };

export function renderInterfaceCards(containerEl, interfaces, routerId) {
    if (!containerEl || !interfaces || !routerId) return;

    const validInterfaces = interfaces.filter(iface =>
        !iface.name.toLowerCase().includes('pppoe') &&
        !iface.type.toLowerCase().includes('pppoe') &&
        !iface.name.toLowerCase().includes('sstp') &&
        !iface.type.toLowerCase().includes('sstp')
    );

    if (!uiState.routerViews[routerId]) {
        uiState.routerViews[routerId] = { activeGroup: 'ether', currentPage: 1 };
    }
    const viewState = uiState.routerViews[routerId];

    if (!containerEl._hasDelegation) {
        containerEl.addEventListener('click', (e) => {
            const prevBtn = e.target.closest('.prev-btn');
            if (prevBtn && !prevBtn.hasAttribute('disabled')) {
                viewState.currentPage = Math.max(1, viewState.currentPage - 1);
                store.notify();
            }
            const nextBtn = e.target.closest('.next-btn');
            if (nextBtn && !nextBtn.hasAttribute('disabled')) {
                viewState.currentPage++;
                store.notify();
            }
        });
        containerEl._hasDelegation = true;
    }

    let navEl = containerEl.querySelector('.interface-controls');
    let contentEl = containerEl.querySelector('.interface-content');
    let paginationEl;
    let cardsWrapperEl;

    if (!navEl) {
        navEl = document.createElement('div');
        navEl.className = 'interface-controls filter-nav flex-resp-rev';
        containerEl.appendChild(navEl);

        contentEl = document.createElement('div');
        contentEl.className = 'interface-content flex-col w-fill';
        containerEl.appendChild(contentEl);

        paginationEl = document.createElement('div');
        paginationEl.className = 'pagination flex-row items-center mb-sm';
        paginationEl.style.gap = '8px';
        contentEl.appendChild(paginationEl);

        cardsWrapperEl = document.createElement('div');
        cardsWrapperEl.className = 'cards-wrapper w-fill';
        contentEl.appendChild(cardsWrapperEl);
    } else {
        paginationEl = contentEl.querySelector('.pagination');
        cardsWrapperEl = contentEl.querySelector('.cards-wrapper');
    }

    const groups = [...new Set(validInterfaces.map(i => i.type))].sort();
    if (!groups.includes(viewState.activeGroup) && groups.length > 0) {
        viewState.activeGroup = groups[0];
        viewState.currentPage = 1;
    }

    const groupInterfaces = validInterfaces
        .filter(i => i.type === viewState.activeGroup)
        .slice()
        .sort((a, b) => {
            const aRunning = a.running === 'true' || a.running === true;
            const bRunning = b.running === 'true' || b.running === true;
            return (bRunning ? 1 : 0) - (aRunning ? 1 : 0);
        });

    const totalPages = Math.ceil(groupInterfaces.length / 6) || 1;
    if (viewState.currentPage > totalPages) viewState.currentPage = totalPages;

    const controlsStateKey = `${viewState.currentPage}-${totalPages}`;

    renderFilterNav(navEl, {
        options: groups.map(g => ({ key: g, label: g.toUpperCase() })),
        activeKey: viewState.activeGroup,
        onSelect: (key) => {
            if (key === viewState.activeGroup) return;
            viewState.activeGroup = key;
            viewState.currentPage = 1;
            store.notify();
        },
        layoutClass: 'flex-resp-rev',
    });

    if (paginationEl._lastStateKey !== controlsStateKey) {
        paginationEl.innerHTML = `
            <button class="btn btn-muted prev-btn text-small" ${viewState.currentPage === 1 ? 'disabled' : ''}>&lt; Prev</button>
            <span class="text-small text-muted">Page ${viewState.currentPage} of ${totalPages}</span>
            <button class="btn btn-muted next-btn text-small" ${viewState.currentPage === totalPages ? 'disabled' : ''}>Next &gt;</button>
        `;
        paginationEl._lastStateKey = controlsStateKey;
    }

    const visiblePage = groupInterfaces.slice((viewState.currentPage - 1) * 6, (viewState.currentPage - 1) * 6 + 6);
    const visibleInterfaces = new Set(visiblePage.map(i => i.name));

    const currentNames = new Set(validInterfaces.map(i => i.name));

    Array.from(cardsWrapperEl.children).forEach(child => {
        const name = child.getAttribute('data-name');
        if (!currentNames.has(name)) {
            child.remove();
            destroyChart('timeSeries', `${routerId}-${name}`);
            delete interfaceState[`${routerId}-${name}`];
        }
    });

    validInterfaces.forEach((iface, index) => {
        let card = cardsWrapperEl.querySelector(`[data-name="${iface.name}"]`);
        const isRunning = iface.running === 'true' || iface.running === true;
        const statusColor = isRunning ? 'var(--status-up)' : 'var(--status-down)';
        const chartId = `${routerId}-${iface.name}`;

        const isVisible = visibleInterfaces.has(iface.name);

        if (!interfaceState[chartId]) {
            interfaceState[chartId] = { time: '1 Hour', tick: 0, nodes: null };
        }
        const state = interfaceState[chartId];

        if (!card) {
            const metricsHtml = `
                <div class="wrapper">
                    <span class="rx-text text-small text-muted"></span>
                    <span class="tx-text text-small text-muted"></span>
                </div>
            `;

            const intGraphsHtml = `
                <div class="container flex-col w-fill">
                    <div class="wrapper flex-row w-hug">

                        <div class="wrapper flex-row">
                            <button class="btn btn-muted toggle-rx" style="display:flex; align-items:center; gap:6px; padding: 4px 10px; cursor: pointer;">
                                <div style="width:10px;height:10px;border-radius:50%;background-color:#FF7C7C;"></div> <span class="text-small">RX</span>
                            </button>
                            <button class="btn btn-muted toggle-tx" style="display:flex; align-items:center; gap:6px; padding: 4px 10px; cursor: pointer;">
                                <div style="width:10px;height:10px;border-radius:50%;background-color:#66BB6A;"></div> <span class="text-small">TX</span>
                            </button>
                        </div>

                        <select class="input-field time-window" style="height: 28px; padding: 0 12px; width: fit-content; font-size: 12px; cursor: pointer;">
                            <option value="Live">Live</option>
                            <option value="1 Hour">1 Hour</option>
                            <option value="12 Hours">12 Hours</option>
                            <option value="2 Weeks">2 Weeks</option>
                        </select>
                    </div>
                    ${renderTimeSeriesHtml(chartId)}
                </div>
            `;

            card = createGenericCard({
                dataName: iface.name,
                title: iface.name,
                subtitle: iface.type || 'ethernet',
                statusColor: statusColor,
                metricsHtml: metricsHtml,
                intGraphsHtml: intGraphsHtml
            });

            cardsWrapperEl.appendChild(card);
            mountTimeSeriesChart(chartId);

            const rxBtn = card.querySelector('.toggle-rx');
            const txBtn = card.querySelector('.toggle-tx');
            const timeSelect = card.querySelector('.time-window');

            timeSelect.value = state.time;

            rxBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                const isDatasetVisible = toggleDataset('timeSeries', chartId, 0);
                rxBtn.style.opacity = isDatasetVisible ? '1' : '0.4';
            });

            txBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                const isDatasetVisible = toggleDataset('timeSeries', chartId, 1);
                txBtn.style.opacity = isDatasetVisible ? '1' : '0.4';
            });

            timeSelect.addEventListener('change', (e) => {
                e.stopPropagation();
                state.time = e.target.value;
                state.tick = 0;

                store.historyCache[chartId] = [];
                updateTimeSeriesChart(chartId, []);

                if (state.time !== 'Live') {
                    store.requestHistory(routerId, iface.name, state.time);
                }
            });

            timeSelect.addEventListener('click', e => e.stopPropagation());

            if (state.time !== 'Live') {
                setTimeout(() => {
                    store.requestHistory(routerId, iface.name, state.time);
                }, index * 150);
            }

            if (hasAdminPrivileges(store.currentUser)) {
                card.addEventListener('contextmenu', (e) => {
                    showContextMenu(e, [
                    {
                        label: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="color: var(--text-primary);"><polygon points="16 3 21 8 8 21 3 21 3 16 16 3"></polygon></svg> Configure Interface`,
                        action: () => {
                            openFormWindow({
                                title: `Configure: ${iface.name}`,
                                fields: [
                                    { id: 'iface-id', type: 'hidden', value: iface['.id'] },
                                    { id: 'iface-name', label: 'Name', value: iface.name },
                                    { id: 'iface-comment', label: 'Comment', value: iface.comment || '' }
                                ],
                                onSave: (data) => {
                                    if (!data['iface-name']) {
                                        alert("Interface name cannot be blank.");
                                        return false;
                                    }
                                    store.editInterface(routerId, {
                                        id: data['iface-id'],
                                        name: data['iface-name'],
                                        comment: data['iface-comment']
                                    });
                                }
                            });
                        }
                    }
                    ]);
                });
            }
            state.nodes = {
                pill: card.querySelector('.status-pill'),
                rx: card.querySelector('.rx-text'),
                tx: card.querySelector('.tx-text')
            };
        }

        card.style.display = isVisible ? 'flex' : 'none';

        if (!isVisible) return;

        const rx = iface.rxSpeed || iface.rx || 0;
        const tx = iface.txSpeed || iface.tx || 0;

        if (state.nodes) {
            state.nodes.pill.style.backgroundColor = statusColor;
            state.nodes.rx.textContent = `RX: ${formatBytes(rx)}`;
            state.nodes.tx.textContent = `TX: ${formatBytes(tx)}`;
        }

        if (state.time === 'Live') {
            tickLiveTimeSeriesChart(chartId, Number(rx), Number(tx));
        } else {
            state.tick++;
            if (state.tick >= 10) {
                state.tick = 0;
                store.requestHistory(routerId, iface.name, state.time);
            }
            if (store.historyCache[chartId]) {
                updateTimeSeriesChart(chartId, store.historyCache[chartId]);
            }
        }
    });

    let prevCard = null;
    visiblePage.forEach(iface => {
        const card = cardsWrapperEl.querySelector(`[data-name="${iface.name}"]`);
        if (!card) return;
        const expected = prevCard ? prevCard.nextSibling : cardsWrapperEl.firstChild;
        if (expected !== card) {
            cardsWrapperEl.insertBefore(card, expected);
        }
        prevCard = card;
    });
}

function createGenericCard({ id, dataName, title, subtitle, statusColor, metricsHtml, graphsHtml, intGraphsHtml = '', actionsHtml = '', canReconnect = false }) {
    const card = document.createElement('div');

    if (id) card.id = id;
    if (dataName) card.setAttribute('data-name', dataName);

    card.className = 'card-box card-hover flex-col';

    card.innerHTML = `
        <div class="wrapper flex-resp">
            <div class="wrapper w-fill justify-content flex-row">
                <div class="wrapper identity-wrapper w-hug flex-row">
                    <div class="status-pill h-fill" style="background-color: ${statusColor};"></div>
                    <div class="flex-col">
                        <span class="card-title text-base text-mono">${title}</span>
                        <span class="card-subtitle text-small text-muted">${subtitle}</span>
                    </div>
                </div>
                <div class="actions-container flex-row items-center" style="z-index: 10; gap: 6px;">
                    ${actionsHtml}
                </div>
            </div>
        </div>
        <div class="metrics-container flex-row">
                ${metricsHtml}
        </div>

        <div class="data-view w-fill">
            ${graphsHtml ? `<div class="desktop-graph">${graphsHtml}</div>` : ''}
            ${intGraphsHtml ? `<div class="int-graph">${intGraphsHtml}</div>` : ''}
        </div>

        <div class="error-view w-fill flex-col" style="display: none; height: 260px; margin-top: var(--space-md); border: 2px dashed var(--status-down); border-radius: var(--radius-md); background: rgba(255, 124, 124, 0.05);">
            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="var(--status-down)" stroke-width="2" style="margin-bottom: 8px;"><polygon points="7.86 2 16.14 2 22 7.86 22 16.14 16.14 22 7.86 22 2 16.14 2 7.86 7.86 2"></polygon><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>
            <span class="error-msg text-mono text-muted mb-sm">Connection Lost</span>
            ${canReconnect ? '<button class="btn btn-primary btn-reconnect-overlay">Reconnect Now</button>' : ''}
        </div>
    `;

    return card;
}