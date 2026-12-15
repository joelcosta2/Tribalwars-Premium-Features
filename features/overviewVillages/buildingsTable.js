function getOverviewVillagesBuildingsSortValue(village, key) {
    return getVillageBuildingLevels(village.id)?.[key];
}

function sortOverviewVillagesBuildings(villages) {
    return sortOverviewVillagesTable(villages, 'buildings', getOverviewVillagesBuildingsSortValue);
}

function sortOverviewVillagesTable(villages, tabId, getColumnValue) {
    const sort = overviewVillagesTabsState[tabId + 'Sort'];
    if (!sort.key) return villages;
    villages.forEach(function (village) {
        const id = String(village.id);
        if (!sort.values.has(id)) sort.values.set(id, getOverviewVillagesTableSortValue(village, sort.key, getColumnValue));
    });
    const direction = sort.direction === 'desc' ? -1 : 1;
    return villages.slice().sort(function (left, right) {
        const leftValue = sort.values.get(String(left.id));
        const rightValue = sort.values.get(String(right.id));
        if (leftValue == null) return rightValue == null ? 0 : 1;
        if (rightValue == null) return -1;
        const comparison = sort.key === 'name'
            ? leftValue.localeCompare(rightValue, undefined, { sensitivity: 'base' })
            : leftValue - rightValue;
        return comparison * direction;
    });
}

function getOverviewVillagesTableSortValue(village, key, getColumnValue) {
    if (key === 'name') return village.name;
    if (key === 'points') {
        const digits = village.pointsText.replace(/\D/g, '');
        return digits ? Number(digits) : null;
    }
    return getColumnValue(village, key);
}

function setOverviewVillagesTableSort(key, tabId, getColumnValue) {
    const sort = overviewVillagesTabsState[tabId + 'Sort'];
    sort.direction = sort.key === key && sort.direction === 'asc' ? 'desc' : 'asc';
    sort.key = key;
    // Snapshot sort values on clicks so background updates cannot move villages between pages.
    sort.values = new Map(overviewVillagesTabsState.villages.map(village => [
        String(village.id), getOverviewVillagesTableSortValue(village, key, getColumnValue)
    ]));
    if (overviewVillagesTabsState.allVillagesLoaded) setOverviewVillagesFakePage(1);
    else {
        overviewVillagesTabsState.currentPage = 1;
        renderOverviewVillagesCustomTable(tabId);
    }
}

function attachOverviewVillagesBuildingsSortHeader(cell, key) {
    attachOverviewVillagesSortHeader(cell, key, 'buildings', getOverviewVillagesBuildingsSortValue);
}

function attachOverviewVillagesSortHeader(cell, key, tabId, getColumnValue) {
    const sort = overviewVillagesTabsState[tabId + 'Sort'];
    const selected = sort.key === key;
    cell.dataset.sortKey = key;
    cell.setAttribute('aria-sort', selected ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none');
    const link = document.createElement('a');
    link.href = '#';
    link.style.display = 'block';
    link.append(...cell.childNodes);
    link.addEventListener('click', function (event) {
        event.preventDefault();
        setOverviewVillagesTableSort(key, tabId, getColumnValue);
    });
    cell.appendChild(link);
}

function getOverviewVillagesBuildingOrder() {
    const available = new Set(Object.keys(game_data.village?.buildings || {}));
    overviewVillagesTabsState.villages.forEach(function (village) {
        Object.keys(getVillageBuildingLevels(village.id) || {}).forEach(id => available.add(id));
    });
    const order = Object.keys(BUILDING_NAME_KEYS);
    return order.filter(id => available.has(id)).concat(
        Array.from(available).filter(id => !order.includes(id))
    );
}

function appendOverviewVillagesBuildingActionPlaceholder(cell, action) {
    const icon = document.createElement('span');
    icon.className = action === 'build' ? 'hammer-icon' : 'destroy-icon';
    icon.style.cssText = 'display:inline-block;opacity:0.4;cursor:not-allowed;';
    icon.textContent = '\u00a0';
    icon.setAttribute('role', 'button');
    icon.setAttribute('aria-disabled', 'true');
    const title = t('overviewVillages.' + (action === 'build' ? 'constructionUnavailable' : 'demolitionUnavailable'));
    icon.setAttribute('aria-label', title);
    icon.setAttribute('data-title', title);
    icon.addEventListener('mouseenter', function () { toggleTooltip(icon, true); });
    icon.addEventListener('mouseleave', function () { toggleTooltip(icon, false); });
    cell.style.textAlign = 'center';
    cell.appendChild(icon);
}

function renderOverviewVillagesBuildingsTable(panel, context) {
    const order = getOverviewVillagesBuildingOrder();
    const table = document.createElement('table');
    table.id = 'buildings_table';
    table.className = 'vis bordered-table overview_table';
    table.style.width = '100%';
    const header = table.createTHead().insertRow();
    ['build', 'destroy'].forEach(function (action) {
        const cell = document.createElement('th');
        appendOverviewVillagesBuildingActionPlaceholder(cell, action);
        header.appendChild(cell);
    });
    [['name', t('overviewVillages.manualGroupsVillage')], ['points', t('overviewVillages.manualGroupsPoints')]].forEach(function ([key, text]) {
        const cell = document.createElement('th');
        cell.textContent = text;
        attachOverviewVillagesBuildingsSortHeader(cell, key);
        header.appendChild(cell);
    });
    order.forEach(function (id) {
        const cell = document.createElement('th');
        cell.dataset.building = id;
        const image = document.createElement('img');
        image.src = '/graphic/buildings/' + id + '.webp';
        image.alt = getBuildingDisplayName(id, document);
        image.setAttribute('data-title', image.alt);
        image.style.cssText = 'object-fit:contain;';
        image.addEventListener('mouseenter', function () { toggleTooltip(image, true); });
        image.addEventListener('mouseleave', function () { toggleTooltip(image, false); });
        cell.appendChild(image);
        attachOverviewVillagesBuildingsSortHeader(cell, id);
        header.appendChild(cell);
    });
    header.appendChild(createOverviewVillagesBuildQueueHeader());
    const body = table.createTBody();
    context.villages.forEach(function (village, index) {
        const row = body.insertRow();
        row.dataset.villageId = String(village.id);
        row.className = 'nowrap ' + (index % 2 ? 'row_b' : 'row_a');
        ['build', 'destroy'].forEach(action => appendOverviewVillagesBuildingActionPlaceholder(row.insertCell(), action));
        appendVillageIdentityCell(row, village);
        row.insertCell().innerHTML = village.pointsHtml || escapeHtml(village.pointsText);
        order.forEach(function (id) {
            const cell = row.insertCell();
            cell.dataset.building = id;
            cell.style.textAlign = 'center';
        });
        row.insertCell().className = 'build-queue-overview-cell';
        renderOverviewVillagesBuildingsRow(row, village.id);
    });
    panel.appendChild(table);
}

function renderOverviewVillagesBuildingsRow(row, villageId) {
    const state = overviewVillagesTabsState.refreshState.main;
    const levels = getVillageBuildingLevels(villageId);
    const failed = state.errors.has(String(villageId));
    row.querySelectorAll('td[data-building]').forEach(function (cell) {
        cell.replaceChildren();
        cell.removeAttribute('aria-busy');
        cell.removeAttribute('title');
        cell.style.color = '';
        const level = levels?.[cell.dataset.building];
        if (level !== undefined) {
            cell.textContent = String(level);
        } else if (failed) {
            cell.textContent = '?';
        } else if (levels) {
            // Some buildings (e.g. the first church) do not exist in every village.
            cell.textContent = '\u2013';
        } else {
            cell.appendChild(createOverviewVillagesLoadingImage());
            cell.setAttribute('aria-busy', 'true');
        }
        if (failed) {
            cell.title = t('overviewVillages.buildingsLoadError');
            cell.style.color = '#c33';
        }
    });
    renderOverviewVillagesCachedBuildQueueCell(row.querySelector('.build-queue-overview-cell'), villageId);
}

function refreshOverviewVillagesBuildingsRow(villageId) {
    const table = document.getElementById('buildings_table');
    if (!table || overviewVillagesTabsState.activeTabId !== 'buildings') return;
    const order = getOverviewVillagesBuildingOrder();
    const headers = Array.from(table.querySelectorAll('th[data-building]'), cell => cell.dataset.building);
    if (order.join(',') !== headers.join(',')) {
        const panel = table.parentNode;
        panel.replaceChildren();
        renderOverviewVillagesBuildingsTable(panel, { villages: getOverviewVillagesVisibleVillages() });
        return;
    }
    const row = table.querySelector('tr[data-village-id="' + villageId + '"]');
    if (row) renderOverviewVillagesBuildingsRow(row, villageId);
}
