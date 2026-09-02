export function renderFilterNav(containerEl, { options, activeKey, onSelect, layoutClass = 'flex-resp-rev' }) {
    if (!containerEl) return;

    const stateKey = `${activeKey}|${options.map(o => `${o.key}:${o.label}:${o.count}`).join(',')}`;
    if (containerEl._lastFilterNavKey === stateKey) return;
    containerEl._lastFilterNavKey = stateKey;

    containerEl.innerHTML = `
        <div class="filter-nav ${layoutClass}">
            ${options.map(opt => `
                <button type="button" class="filter-nav-item ${opt.key === activeKey ? 'is-active' : ''}" data-key="${opt.key}">
                    <span class="filter-nav-label">${opt.label}</span>
                    ${opt.count != null ? `<span class="filter-nav-count">${opt.count}</span>` : ''}
                </button>
            `).join('')}
        </div>
    `;

    containerEl.querySelectorAll('.filter-nav-item').forEach(btn => {
        btn.addEventListener('click', () => onSelect(btn.getAttribute('data-key')));
    });
}
