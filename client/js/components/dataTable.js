export function createDataTable({
    tbody,
    columns,
    emptyMessage,
    getId,
    getGroupKey = null,
    groupLabel = null,
    buildRow,
    bindRow,
    updateRow,
}) {
    const isGrouped = typeof getGroupKey === 'function';

    function render(data) {
        if (!data || data.length === 0) {
            tbody.innerHTML = `<tr class="empty-state"><td colspan="${columns}">
                <div class="empty-banner">
                    <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                        <rect x="3" y="7" width="18" height="13" rx="2"></rect>
                        <path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                        <line x1="3" y1="12" x2="21" y2="12"></line>
                    </svg>
                    <span>${emptyMessage}</span>
                </div>
            </td></tr>`;
            return;
        }

        const emptyRow = tbody.querySelector('.empty-state');
        if (emptyRow) emptyRow.remove();

        const groupKeyOf = isGrouped ? getGroupKey : () => '__flat__';

        const grouped = {};
        data.forEach(item => {
            const key = groupKeyOf(item);
            (grouped[key] = grouped[key] || []).push(item);
        });

        const currentIds = new Set(data.map(getId));
        const currentGroups = new Set(Object.keys(grouped));

        Array.from(tbody.children).forEach(tr => {
            if (tr.classList.contains('group-header')) {
                if (!currentGroups.has(tr.getAttribute('data-group'))) tr.remove();
            } else {
                const rowId = tr.getAttribute('data-row-id');
                if (rowId && !currentIds.has(rowId)) tr.remove();
            }
        });

        let prev = null;

        const placeInOrder = (node) => {
            const expected = prev ? prev.nextSibling : tbody.firstChild;
            if (expected !== node) {
                tbody.insertBefore(node, expected);
            }
            prev = node;
        };

        Object.keys(grouped).sort().forEach(groupKey => {
            if (isGrouped) {
                let headerTr = tbody.querySelector(`tr.group-header[data-group="${groupKey}"]`);
                if (!headerTr) {
                    headerTr = document.createElement('tr');
                    headerTr.className = 'group-header';
                    headerTr.setAttribute('data-group', groupKey);
                    headerTr.innerHTML = `<td colspan="${columns}">${groupLabel(groupKey)}</td>`;
                }
                placeInOrder(headerTr);
            }

            grouped[groupKey].forEach(item => {
                const id = getId(item);
                let tr = tbody.querySelector(`tr[data-row-id="${id}"]`);

                if (!tr) {
                    tr = document.createElement('tr');
                    tr.className = 'data-row';
                    tr.setAttribute('data-row-id', id);
                    tr.innerHTML = buildRow(item);
                    if (bindRow) bindRow(tr, item);
                }

                placeInOrder(tr);

                if (updateRow) updateRow(tr, item);
            });
        });
    }

    return { render };
}
