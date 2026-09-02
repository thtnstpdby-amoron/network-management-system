let stylesInjected = false;

function ensureStyles() {
    if (stylesInjected) return;
    stylesInjected = true;
    const style = document.createElement('style');
    style.textContent = `
        .simple-modal-overlay {
            position: fixed;
            inset: 0;
            background: rgba(0,0,0,0.5);
            display: flex;
            align-items: center;
            justify-content: center;
            z-index: 9999;
            padding: 16px;
        }
        .simple-modal-panel {
            background: var(--bg-surface, #1c1c1c);
            border: 1px solid var(--border-color, #333);
            border-radius: var(--radius-md, 8px);
            width: 100%;
            max-height: 90vh;
            display: flex;
            flex-direction: column;
            box-shadow: 0 8px 32px rgba(0,0,0,0.4);
        }
        .simple-modal-header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            padding: 12px 16px;
            border-bottom: 1px solid var(--border-color, #333);
            flex-shrink: 0;
        }
        .simple-modal-close {
            padding: 2px 10px;
            line-height: 1.2;
        }
        .simple-modal-body {
            padding: 16px;
            overflow-y: auto;
        }
    `;
    document.head.appendChild(style);
}

export function openModal({ title = '', width = 480 } = {}) {
    ensureStyles();

    const overlay = document.createElement('div');
    overlay.className = 'simple-modal-overlay';
    overlay.innerHTML = `
        <div class="simple-modal-panel" style="max-width:${width}px;">
            <div class="simple-modal-header">
                <span class="simple-modal-title text-base text-mono"></span>
                <button type="button" class="simple-modal-close btn btn-muted">&times;</button>
            </div>
            <div class="simple-modal-body"></div>
        </div>
    `;
    document.body.appendChild(overlay);

    const titleEl = overlay.querySelector('.simple-modal-title');
    const bodyEl = overlay.querySelector('.simple-modal-body');
    titleEl.textContent = title;

    let destroyCallbacks = [];
    const runDestroyCallbacks = () => {
        destroyCallbacks.forEach(fn => {
            try { fn(); } catch (err) { console.error('Modal step cleanup failed:', err); }
        });
        destroyCallbacks = [];
    };

    function close() {
        runDestroyCallbacks();
        document.removeEventListener('keydown', onKeydown);
        overlay.remove();
    }

    function onKeydown(e) {
        if (e.key === 'Escape') close();
    }
    document.addEventListener('keydown', onKeydown);

    overlay.addEventListener('click', (e) => {
        if (e.target === overlay) close();
    });
    overlay.querySelector('.simple-modal-close').addEventListener('click', close);

    return {
        bodyEl,
        setTitle: (t) => { titleEl.textContent = t; },
        setBody: (html) => {
            runDestroyCallbacks();
            bodyEl.innerHTML = html;
            return bodyEl;
        },
        registerDestroy: (fn) => { destroyCallbacks.push(fn); },
        close,
    };
}
