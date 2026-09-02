let windowZIndex = 1000;

function bringToFront(win) {
    windowZIndex++;
    win.style.zIndex = windowZIndex;
}

function getWindowDrawer() {
    let drawer = document.getElementById('win-drawer');
    if (drawer) return drawer;

    drawer = document.createElement('div');
    drawer.id = 'win-drawer';
    drawer.className = 'win-drawer';
    drawer.innerHTML = `
        <button class="win-drawer-toggle" aria-label="Toggle minimized windows">
            <svg class="drawer-arrow" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="15 18 9 12 15 6"></polyline></svg>
        </button>
        <div class="win-drawer-content">
            <div class="win-drawer-header">Minimized</div>
            <div class="win-drawer-list"></div>
        </div>
    `;
    document.body.appendChild(drawer);

    let isOpen = false;
    const toggleBtn = drawer.querySelector('.win-drawer-toggle');
    const arrow = drawer.querySelector('.drawer-arrow');
    toggleBtn.onclick = () => {
        isOpen = !isOpen;
        drawer.style.transform = isOpen ? 'translateX(0)' : 'translateX(100%)';
        arrow.innerHTML = isOpen
            ? '<polyline points="9 18 15 12 9 6"></polyline>'
            : '<polyline points="15 18 9 12 15 6"></polyline>';
    };

    return drawer;
}

function minimizeToDrawer(win, { title, subtitle = '' }) {
    win.style.display = 'none';

    const drawer = getWindowDrawer();
    const list = drawer.querySelector('.win-drawer-list');
    drawer.style.display = 'flex';

    const item = document.createElement('div');
    item.className = 'win-drawer-item';
    item.innerHTML = `
        <div class="win-drawer-item-title">${title}</div>
        ${subtitle ? `<div class="win-drawer-item-subtitle">${subtitle}</div>` : ''}
    `;

    item.onclick = () => {
        win.style.display = 'flex';
        bringToFront(win);
        item.remove();
        if (list.children.length === 0) {
            drawer.style.transform = 'translateX(100%)';
            setTimeout(() => { if (list.children.length === 0) drawer.style.display = 'none'; }, 300);
        }
    };

    list.appendChild(item);
}

export function createWindow({ title, left, top, width, height, resizable = false, minWidth, minHeight, extraClass = '', bodyClass = '', onMinimizeInfo, onClose, mobileBehavior = 'modal' } = {}) {
    const isMobile = window.innerWidth <= 768;
    const win = document.createElement('div');

    let mobileClass = '';
    if (isMobile) {
        mobileClass = mobileBehavior === 'modal' ? 'win-mobile-modal' : 'win-mobile-sheet';
    }

    win.className = `win ${extraClass} ${mobileClass}`.trim();

    if (!isMobile) {
        win.style.left = `${left ?? (window.innerWidth / 2 - 200)}px`;
        win.style.top = `${top ?? 150}px`;
        if (width) win.style.width = typeof width === 'number' ? `${width}px` : width;
        if (height) win.style.height = typeof height === 'number' ? `${height}px` : height;
        if (resizable) {
            win.style.resize = 'both';
            win.style.overflow = 'hidden';
            if (minWidth) win.style.minWidth = `${minWidth}px`;
            if (minHeight) win.style.minHeight = `${minHeight}px`;
        }
    }

    win.style.zIndex = ++windowZIndex;

    let backdrop = null;
    if (isMobile && mobileBehavior === 'modal') {
        backdrop = document.createElement('div');
        backdrop.className = 'win-mobile-backdrop';
        backdrop.style.cssText = `position: fixed; inset: 0; background: rgba(0,0,0,0.5); z-index: ${windowZIndex - 1}; backdrop-filter: blur(2px);`;
        document.body.appendChild(backdrop);
    }

    win.innerHTML = `
        <div class="win-header">
            <span class="win-header-title">${title}</span>
            <div class="win-controls">
                ${mobileBehavior !== 'modal' || !isMobile ? `
                <button class="win-btn win-btn-min" aria-label="Minimize">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="5" y1="12" x2="19" y2="12"></line></svg>
                </button>` : ''}
                <button class="win-btn win-btn-close" aria-label="Close">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
                </button>
            </div>
        </div>
        <div class="win-body ${bodyClass}"></div>
    `;

    document.body.appendChild(win);
    win.addEventListener('mousedown', () => bringToFront(win));
    if (isMobile) win.addEventListener('touchstart', () => bringToFront(win), { passive: true });

    const header = win.querySelector('.win-header');
    let isDragging = false, startX, startY, initialX, initialY;

    header.onmousedown = (e) => {
        if (isMobile) return;
        if (e.target.closest('button')) return;
        isDragging = true;
        startX = e.clientX; startY = e.clientY;
        initialX = win.offsetLeft; initialY = win.offsetTop;
    };
    document.addEventListener('mousemove', (e) => {
        if (!isDragging) return;
        win.style.left = `${initialX + (e.clientX - startX)}px`;
        win.style.top = `${initialY + (e.clientY - startY)}px`;
    });
    document.addEventListener('mouseup', () => { isDragging = false; });

    const close = () => {
        win.remove();
        if (backdrop) backdrop.remove();
        if (onClose) onClose();
    };

    win.querySelector('.win-btn-close').onclick = close;

    const minBtn = win.querySelector('.win-btn-min');
    if (minBtn) {
        minBtn.onclick = () => {
            minimizeToDrawer(win, onMinimizeInfo ? onMinimizeInfo() : { title });
        };
    }

    return { el: win, body: win.querySelector('.win-body'), close, bringToFront: () => bringToFront(win) };
}

function escapeAttr(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

export function openFormWindow({ title, fields = [], onSave, onCancel, saveText = 'Save', winId = null }) {
    const { el, body, close } = createWindow({ title, extraClass: 'win-form', width: 400, onClose: onCancel });
    if (winId) el.id = winId;

    const idFor = (fieldId) => `${el.id || 'win'}-${fieldId}`;

    const fieldsHtml = fields.map(field => {
        if (field.type === 'hidden') {
            return `<input type="hidden" id="${idFor(field.id)}" value="${escapeAttr(field.value)}">`;
        }

        if (field.type === 'select') {
            const options = field.options.map(opt =>
                `<option value="${escapeAttr(opt.value)}" ${opt.value === field.value ? 'selected' : ''}>${opt.label}</option>`
            ).join('');
            return `
                <div class="input-group mb-sm w-fill">
                    ${field.label ? `<label class="text-small text-muted mb-xs" style="display:block;">${field.label}</label>` : ''}
                    <select id="${idFor(field.id)}" class="input-field w-fill" style="cursor:pointer;">
                        ${options}
                    </select>
                </div>
            `;
        }

        if (field.type === 'datalist') {
            const listId = `${idFor(field.id)}-options`;
            const options = (field.options || []).map(opt =>
                `<option value="${escapeAttr(opt)}"></option>`
            ).join('');
            return `
                <div class="input-group mb-sm w-fill">
                    ${field.label ? `<label class="text-small text-muted mb-xs" style="display:block;">${field.label}</label>` : ''}
                    <input
                        type="text"
                        id="${idFor(field.id)}"
                        class="input-field w-fill"
                        list="${listId}"
                        placeholder="${escapeAttr(field.placeholder)}"
                        value="${escapeAttr(field.value)}"
                    >
                    <datalist id="${listId}">${options}</datalist>
                </div>
            `;
        }

        if (field.type === 'checkbox-group') {
            const selected = new Set(field.value || []);
            const boxes = (field.options || []).map((opt, i) => `
                <label class="flex-row" style="gap:6px; align-items:center; padding:4px 0; cursor:pointer;">
                    <input type="checkbox" data-checkbox-group="${idFor(field.id)}" value="${escapeAttr(opt.value)}" ${selected.has(opt.value) ? 'checked' : ''}>
                    <span class="text-small">${opt.label}</span>
                </label>
            `).join('');
            return `
                <div class="input-group mb-sm w-fill">
                    ${field.label ? `<label class="text-small text-muted mb-xs" style="display:block;">${field.label}</label>` : ''}
                    <div class="flex-col" style="max-height:140px; overflow-y:auto; border:1px solid var(--border-color); border-radius:var(--radius-md); padding:6px 10px;">
                        ${boxes || `<span class="text-small text-muted">None defined yet.</span>`}
                    </div>
                </div>
            `;
        }

        if (field.type === 'checkbox') {
            return `
                <div class="input-group mb-sm w-fill">
                    <label class="flex-row" style="gap:8px; align-items:center; cursor:pointer;">
                        <input type="checkbox" id="${idFor(field.id)}" ${field.value ? 'checked' : ''}>
                        <span class="text-small">${field.label || ''}</span>
                    </label>
                </div>
            `;
        }

        return `
            <div class="input-group mb-sm w-fill">
                ${field.label ? `<label class="text-small text-muted mb-xs" style="display:block;">${field.label}</label>` : ''}
                <input
                    type="${field.type || 'text'}"
                    id="${idFor(field.id)}"
                    class="input-field w-fill"
                    placeholder="${escapeAttr(field.placeholder)}"
                    value="${escapeAttr(field.value)}"
                >
            </div>
        `;
    }).join('');

    body.innerHTML = `
        <div class="win-form-scroll" style="max-height: 60vh; overflow-y: auto; overflow-x: hidden; padding-right: 8px;">
            ${fieldsHtml}
        </div>
        <div class="flex-row justify-end mt-sm" style="gap: 12px; width: 100%; padding-top: 12px; border-top: 1px solid var(--border-color); flex-shrink: 0;">
            <button class="btn-cancel btn btn-muted">Cancel</button>
            <button class="btn-save btn btn-primary">${saveText}</button>
        </div>
    `;

    body.querySelector('.btn-cancel').onclick = () => { close(); };

    body.querySelector('.btn-save').onclick = async () => {
        const formData = {};
        fields.forEach(field => {
            if (field.type === 'checkbox-group') {
                const checked = body.querySelectorAll(`input[data-checkbox-group="${idFor(field.id)}"]:checked`);
                formData[field.id] = Array.from(checked).map(el => el.value);
                return;
            }

            const input = document.getElementById(idFor(field.id));
            if (!input) return;

            if (field.type === 'checkbox') formData[field.id] = input.checked;
            else if (field.type === 'number') formData[field.id] = Number(input.value);
            else formData[field.id] = input.value;
        });

        if (onSave) {
            const shouldClose = await onSave(formData);
            if (shouldClose !== false) close();
        } else {
            close();
        }
    };
}

export { minimizeToDrawer, getWindowDrawer, bringToFront };
