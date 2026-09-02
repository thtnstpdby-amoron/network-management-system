import { store } from '../core/store.js';
import { renderRouters } from '../components/cards.js';
import { renderOlts, openAddOltWindow } from '../components/oltCards.js';
import { openFormWindow, createWindow } from '../components/windows.js';
import { createAccountMenu } from '../components/accountMenu.js';
import { hasAdminPrivileges } from '../utils/roles.js';

function setupAreaTabs({ tabsEl, listEl, getAreas }) {
    let currentFilter = 'All';

    function applyFilter() {
        Array.from(listEl.children).forEach(card => {
            const area = card.dataset.area || '';
            card.style.display = (currentFilter === 'All' || area === currentFilter) ? '' : 'none';
        });
    }

    function renderTabs() {
        const areas = getAreas();
        const tabs = ['All', ...areas];

        const stateKey = `${tabs.join(',')}|${currentFilter}`;
        if (tabsEl._lastAreaTabsKey !== stateKey) {
            tabsEl._lastAreaTabsKey = stateKey;
            tabsEl.innerHTML = tabs.map(area => `
                <button
                    class="btn ${area === currentFilter ? 'btn-primary' : 'btn-muted'} area-tab-btn"
                    data-area="${area}"
                    style="padding:4px 12px; font-size:12px;"
                >${area}</button>
            `).join('');

            tabsEl.querySelectorAll('.area-tab-btn').forEach(btn => {
                btn.addEventListener('click', () => {
                    currentFilter = btn.dataset.area;
                    renderTabs();
                    applyFilter();
                });
            });
        }

        applyFilter();
    }

    return { refresh: renderTabs };
}

export function renderDashboardPage({ appView }) {

    const isTechnician = store.currentUser?.role === 'technician' || store.currentUser?.role === 'lead-technician';
    const canEdit = hasAdminPrivileges(store.currentUser);

    appView.innerHTML = `
        <div class="container flex-col">
            ${isTechnician ? '' : `
            <div class="container justify-content w-fill flex-row">
                <div class="head-container w-hug flex-row">
                    <h4 class="text-mono">Router List</h4>
                </div>
                <div class="flex-row" style="gap: 8px;">
                    <div id="account-menu-slot"></div>
                    <button id="btn-show-add-desktop" class="btn btn-primary">Add Device</button>
                    <button id="btn-show-add-mobile" class="btn btn-primary text-mono">+</button>
                </div>
            </div>
            <div id="router-area-tabs" class="flex-row" style="gap:6px; flex-wrap:wrap; margin: 4px 0 4px;"></div>
            <div id="router-list" class="list-container flex-col"></div>
            `}

            <div class="container justify-content w-fill flex-row" style="margin-top:24px;">
                <div class="head-container w-hug flex-row">
                    <h4 class="text-mono">OLT List</h4>
                </div>
                <div class="flex-row" style="gap: 8px;">
                    ${isTechnician ? '<div id="account-menu-slot"></div>' : ''}
                </div>
            </div>
            <div id="olt-area-tabs" class="flex-row" style="gap:6px; flex-wrap:wrap; margin: 4px 0 4px;"></div>
            <div id="olt-list" class="list-container flex-col"></div>
        </div>
    `;

    document.getElementById('account-menu-slot')?.appendChild(createAccountMenu());

    store.init();
    store.loadAreas().catch(err => console.error('Failed to load areas:', err));

    const listEl = document.getElementById('router-list');
    if (listEl && typeof Sortable !== 'undefined') {
        Sortable.create(listEl, {
            animation: 250,
            delay: 150,
            delayOnTouchOnly: true,
            ghostClass: 'sortable-ghost',
            forceFallback: true,
            fallbackClass: 'sortable-drag',
            swapThreshold: 0.65,

            onEnd: function () {
                const newOrder = Array.from(listEl.children).map(card =>
                    card.id.replace('router-card-', '')
                );
                localStorage.setItem('customRouterOrder', JSON.stringify(newOrder));
            }
        });
    }

    const btnShowMobile = document.getElementById('btn-show-add-mobile');
    const btnShowDesktop = document.getElementById('btn-show-add-desktop');
    const btnShowOltMobile = document.getElementById('btn-show-add-olt-mobile');
    const btnShowOltDesktop = document.getElementById('btn-show-add-olt-desktop');

    if (!canEdit) {
        btnShowDesktop?.remove();
        btnShowMobile?.remove();
        btnShowOltDesktop?.remove();
        btnShowOltMobile?.remove();
    }

    function handleAddRouterClick() {
        const areaOptions = store.areas;

        openFormWindow({
            title: 'Add Router',
            fields: [
                { id: 'r-name', placeholder: 'Router Name' },
                { id: 'r-ip', placeholder: 'IP Address' },
                { id: 'r-port', placeholder: 'API Port', type: 'number', value: 8728 },
                { id: 'r-user', placeholder: 'Username' },
                { id: 'r-pass', placeholder: 'Password', type: 'password' },
                { id: 'r-area', label: 'Area', placeholder: 'Area', type: 'datalist', options: areaOptions }
            ],
            saveText: 'Add Router',
            onSave: (data) => {
                if (!data['r-name'] || !data['r-ip']) {
                    alert('Name and IP are required!');
                    return false;
                }

                store.addRouter({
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

    function openAddDeviceWindow() {
        const { body, close } = createWindow({
            title: 'Add Device',
            width: 320
        });

        body.innerHTML = `
            <div class="flex-col" style="gap:12px;padding:8px;">
                <button class="btn btn-primary btn-router">Router</button>
                <button class="btn btn-primary btn-olt">OLT</button>
            </div>
        `;

        body.querySelector('.btn-router').onclick = () => {
            close();
            handleAddRouterClick();
        };

        body.querySelector('.btn-olt').onclick = () => {
            close();
            openAddOltWindow();
        };
    }

    if (btnShowMobile) btnShowMobile.addEventListener('click', openAddDeviceWindow);
    if (btnShowDesktop) btnShowDesktop.addEventListener('click', openAddDeviceWindow);

    const routerTabsEl = document.getElementById('router-area-tabs');
    const oltTabsEl = document.getElementById('olt-area-tabs');
    const oltListEl = document.getElementById('olt-list');

    const routerTabs = routerTabsEl ? setupAreaTabs({
        tabsEl: routerTabsEl,
        listEl,
        getAreas: () => store.areas || []
    }) : null;

    const oltTabs = setupAreaTabs({
        tabsEl: oltTabsEl,
        listEl: oltListEl,
        getAreas: () => store.areas || []
    });

    const handleStoreUpdate = () => {
        if (!isTechnician) {
            renderRouters();
            routerTabs?.refresh();
        }
        renderOlts();
        oltTabs.refresh();
    };

    store.subscribe(handleStoreUpdate);
    handleStoreUpdate();

    return () => {
        store.unsubscribe(handleStoreUpdate);
    };
}
