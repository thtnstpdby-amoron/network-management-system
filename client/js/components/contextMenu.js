let activeMenu = null;

export function showContextMenu(e, items) {
    e.preventDefault();

    if (activeMenu) activeMenu.remove();

    const menu = document.createElement('div');
    menu.className = 'context-menu flex-col';

    menu.style.visibility = 'hidden';
    menu.style.left = '0px';
    menu.style.top = '0px';

    items.forEach(item => {
        const btn = document.createElement('button');
        btn.className = 'context-menu-item';
        btn.innerHTML = item.label;
        btn.onclick = () => {
            item.action();
            menu.remove();
            activeMenu = null;
        };
        menu.appendChild(btn);
    });

    document.body.appendChild(menu);
    activeMenu = menu;

    const margin = 8;
    const menuRect = menu.getBoundingClientRect();
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;

    let left = e.clientX;
    let top = e.clientY;

    if (left + menuRect.width + margin > viewportWidth) {
        left = e.clientX - menuRect.width;
    }
    if (top + menuRect.height + margin > viewportHeight) {
        top = e.clientY - menuRect.height;
    }

    left = Math.max(margin, Math.min(left, viewportWidth - menuRect.width - margin));
    top = Math.max(margin, Math.min(top, viewportHeight - menuRect.height - margin));

    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
    menu.style.visibility = 'visible';

    const closeMenu = (evt) => {
        if (!menu.contains(evt.target)) {
            menu.remove();
            activeMenu = null;
            document.removeEventListener('click', closeMenu);
            document.removeEventListener('contextmenu', closeMenu);
            document.removeEventListener('touchstart', closeMenu);
            window.removeEventListener('resize', repositionOnResize);
            window.removeEventListener('orientationchange', repositionOnResize);
        }
    };

    const repositionOnResize = () => closeMenu({ target: document.body });

    setTimeout(() => {
        document.addEventListener('click', closeMenu);
        document.addEventListener('contextmenu', closeMenu);
        document.addEventListener('touchstart', closeMenu, { passive: true });
        window.addEventListener('resize', repositionOnResize);
        window.addEventListener('orientationchange', repositionOnResize);
    }, 10);
}
