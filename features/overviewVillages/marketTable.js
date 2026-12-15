function getOverviewVillagesMarketSnapshot(villageId) {
    return typeof bqGet === 'function' && typeof MARKET_TRANSPORTS_FIELD !== 'undefined'
        ? bqGet(MARKET_TRANSPORTS_FIELD, villageId)
        : null;
}

function getOverviewVillagesMarketVillage(village, villagesById) {
    if (!village) return null;
    const cachedVillage = village.id != null ? villagesById.get(String(village.id)) : null;
    let mapVillage = null;
    const coords = village.coords || '';
    const coordsMatch = coords.match(/(\d{1,3})\|(\d{1,3})/);
    if (!cachedVillage && coordsMatch && typeof getCachedVillageByCoords === 'function') {
        mapVillage = getCachedVillageByCoords(coordsMatch[1], coordsMatch[2]);
    }
    return Object.assign({}, mapVillage || {}, cachedVillage || {}, village, {
        id: village.id || cachedVillage?.id || mapVillage?.id || null,
        name: village.name || cachedVillage?.name || mapVillage?.name || null,
        coords: village.coords || (mapVillage ? mapVillage.x + '|' + mapVillage.y : null),
        ownerId: cachedVillage ? game_data?.player?.id : (mapVillage?.ownerId ?? village.ownerId)
    });
}

function getOverviewVillagesMarketCounterpart(transport, villagesById) {
    return getOverviewVillagesMarketVillage({
        id: transport.villageId,
        name: transport.villageName,
        coords: transport.coords,
        ownerId: transport.playerId,
        playerName: transport.playerName
    }, villagesById);
}

function getOverviewVillagesMarketPlayerName(village) {
    const currentPlayerId = game_data?.player?.id;
    if (village?.ownerId != null && String(village.ownerId) === String(currentPlayerId)) {
        return game_data?.player?.name || t('overviewVillages.unknownPlayer');
    }
    const player = village?.ownerId != null && typeof getCachedPlayerById === 'function'
        ? getCachedPlayerById(village.ownerId)
        : null;
    return player?.name || village?.playerName || t('overviewVillages.unknownPlayer');
}

function getOverviewVillagesMarketVillageLabel(village) {
    const name = village?.name || t('overviewVillages.unknownVillage');
    return village?.coords ? name + ' (' + village.coords + ')' : name;
}

function getOverviewVillagesMarketLink(screen, id) {
    if (id == null || typeof game_data?.link_base_pure !== 'string') return null;
    return game_data.link_base_pure + screen + '&id=' + encodeURIComponent(id);
}

function appendOverviewVillagesMarketLink(cell, label, href) {
    if (!href) {
        cell.textContent = label;
        return;
    }
    const link = document.createElement('a');
    link.href = href;
    link.textContent = label;
    cell.appendChild(link);
}

function getOverviewVillagesMarketTransportRows(villages) {
    const villagesById = new Map(villages.map(village => [String(village.id), village]));
    const outgoingRows = [];
    const incomingRows = [];

    villages.forEach(function (village) {
        const snapshot = getOverviewVillagesMarketSnapshot(village.id);
        [['outgoing', snapshot?.outgoing, outgoingRows], ['incoming', snapshot?.incoming, incomingRows]]
            .forEach(function ([direction, transports, targetRows]) {
                if (!Array.isArray(transports)) return;
                transports.forEach(function (transport) {
                    const counterpart = getOverviewVillagesMarketCounterpart(transport, villagesById);
                    const isReturn = direction === 'outgoing' && transport.kind === 'return';
                    const isIncoming = direction === 'incoming';
                    const sourceVillage = getOverviewVillagesMarketVillage(village, villagesById);
                    const origin = isIncoming || isReturn ? counterpart : sourceVillage;
                    const destination = isIncoming || isReturn ? sourceVillage : counterpart;
                    const originIsCurrentPlayer = origin?.ownerId != null &&
                        String(origin.ownerId) === String(game_data?.player?.id);
                    const destinationIsCurrentPlayer = destination?.ownerId != null &&
                        String(destination.ownerId) === String(game_data?.player?.id);
                    const row = {
                        status: isReturn ? 'return' : direction,
                        origin: origin,
                        destination: destination,
                        sender: getOverviewVillagesMarketPlayerName(origin),
                        recipient: getOverviewVillagesMarketPlayerName(destination),
                        ownTransfer: originIsCurrentPlayer && destinationIsCurrentPlayer,
                        resources: transport.resources || {},
                        arrivalText: transport.arrivalText,
                        arrivalAtMs: transport.arrivalAtMs,
                        remainingText: transport.remainingText,
                        merchants: transport.merchants
                    };
                    targetRows.push(row);
                });
            });
    });

    const ownOutgoingCounts = new Map();
    outgoingRows.forEach(function (row) {
        if (!row.ownTransfer || row.status === 'return') return;
        const signature = getOverviewVillagesMarketTransportSignature(row);
        ownOutgoingCounts.set(signature, (ownOutgoingCounts.get(signature) || 0) + 1);
    });

    const rows = outgoingRows.slice();
    incomingRows.forEach(function (row) {
        if (!row.ownTransfer) {
            rows.push(row);
            return;
        }
        const signature = getOverviewVillagesMarketTransportSignature(row);
        const matchingOutgoingCount = ownOutgoingCounts.get(signature) || 0;
        if (matchingOutgoingCount > 0) {
            ownOutgoingCounts.set(signature, matchingOutgoingCount - 1);
            return;
        }
        rows.push(row);
    });
    return rows;
}

function getOverviewVillagesMarketTransportSignature(row) {
    const resourceValues = ['wood', 'stone', 'iron'].map(resource => row.resources[resource] ?? 0);
    return [row.origin?.id || row.origin?.coords, row.destination?.id || row.destination?.coords]
        .concat(resourceValues)
        .join('|');
}

function applyOverviewVillagesMarketFilter(table, filter) {
    table.dataset.activeFilter = filter;
    table.querySelectorAll('tbody tr[data-market-status]').forEach(function (row) {
        const matches = filter === 'all'
            || (filter === 'out' && row.dataset.marketStatus === 'outgoing')
            || (filter === 'inc' && row.dataset.marketStatus === 'incoming')
            || (filter === 'own' && row.dataset.marketOwn === 'true')
            || (filter === 'return' && row.dataset.marketStatus === 'return');
        row.hidden = !matches;
    });
}

function createOverviewVillagesMarketFilterMenu(table) {
    const filters = [
        { id: 'all', key: 'all' },
        { id: 'out', key: 'outgoing' },
        { id: 'inc', key: 'incoming' },
        { id: 'own', key: 'own' },
        { id: 'return', key: 'returning' }
    ];
    const menu = document.createElement('table');
    menu.className = 'vis modemenu';
    menu.style.cssText = 'width:100%;margin-left:auto;margin-right:auto;margin-bottom:6px;';
    const row = menu.insertRow();
    filters.forEach(function (filter) {
        const cell = row.insertCell();
        cell.style.width = '20%';
        cell.style.textAlign = 'center';
        if (filter.id === overviewVillagesTabsState.marketFilter) cell.classList.add('selected');
        const link = document.createElement('a');
        link.href = '#';
        link.textContent = t('overviewVillages.marketFilter.' + filter.key);
        link.addEventListener('click', function (event) {
            event.preventDefault();
            overviewVillagesTabsState.marketFilter = filter.id;
            Array.from(row.cells).forEach(item => item.classList.remove('selected'));
            cell.classList.add('selected');
            applyOverviewVillagesMarketFilter(table, filter.id);
        });
        cell.appendChild(link);
    });
    return menu;
}

function renderOverviewVillagesMarketResources(cell, resources) {
    const presentResources = ['wood', 'stone', 'iron'].filter(resource => resources?.[resource] != null);
    if (!presentResources.length) {
        cell.textContent = '-';
        return;
    }
    presentResources.forEach(function (resource, index) {
        if (index > 0) cell.appendChild(document.createTextNode(' '));
        const item = document.createElement('span');
        item.className = 'nowrap';
        const icon = document.createElement('span');
        icon.className = 'icon header ' + resource;
        icon.setAttribute('data-title', resource);
        icon.addEventListener('mouseenter', function () { toggleTooltip(icon, true); });
        icon.addEventListener('mouseleave', function () { toggleTooltip(icon, false); });
        item.appendChild(icon);
        item.appendChild(document.createTextNode(new Intl.NumberFormat().format(resources[resource])));
        cell.appendChild(item);
    });
}

function renderOverviewVillagesMarketTransportRow(row, transport) {
    const statusCell = row.insertCell();
    statusCell.style.textAlign = 'center';
    const statusImage = document.createElement('img');
    statusImage.src = 'https://dsbr.innogamescdn.com/asset/c5dfbf0e/graphic/overview/trader/' + transport.status + '.webp';
    statusImage.alt = t('overviewVillages.transportStatus.' + transport.status);
    statusImage.setAttribute('data-title', statusImage.alt);
    statusImage.addEventListener('mouseenter', function () { toggleTooltip(statusImage, true); });
    statusImage.addEventListener('mouseleave', function () { toggleTooltip(statusImage, false); });
    statusCell.appendChild(statusImage);

    const senderCell = row.insertCell();
    const senderId = transport.status === 'incoming' || transport.status === 'return'
        ? transport.origin?.ownerId
        : game_data?.player?.id;
    appendOverviewVillagesMarketLink(
        senderCell,
        transport.sender,
        getOverviewVillagesMarketLink('info_player', senderId)
    );

    const originCell = row.insertCell();
    appendOverviewVillagesMarketLink(
        originCell,
        getOverviewVillagesMarketVillageLabel(transport.origin),
        getOverviewVillagesMarketLink('info_village', transport.origin?.id)
    );

    const recipientCell = row.insertCell();
    const recipientId = transport.status === 'incoming' || transport.status === 'return'
        ? game_data?.player?.id
        : transport.destination?.ownerId;
    appendOverviewVillagesMarketLink(
        recipientCell,
        transport.recipient,
        getOverviewVillagesMarketLink('info_player', recipientId)
    );

    const destinationCell = row.insertCell();
    appendOverviewVillagesMarketLink(
        destinationCell,
        getOverviewVillagesMarketVillageLabel(transport.destination),
        getOverviewVillagesMarketLink('info_village', transport.destination?.id)
    );
    row.insertCell().textContent = transport.arrivalText || formatMarketTimestamp(transport.arrivalAtMs) || '-';
    row.insertCell().textContent = transport.merchants ?? '-';
    renderOverviewVillagesMarketResources(row.insertCell(), transport.resources);
}

function renderOverviewVillagesMarketRows(table, villages, loading = false, completed = 0, total = 0) {
    const tbody = table.tBodies[0];
    if (!tbody) return;
    tbody.replaceChildren();
    if (loading) {
        const loadingRow = tbody.insertRow();
        const loadingCell = loadingRow.insertCell();
        loadingCell.colSpan = 8;
        loadingCell.style.textAlign = 'center';
        loadingCell.style.color = '#999';
        loadingCell.appendChild(createOverviewVillagesFetchProgressElement(completed, total));
    }
    const transports = getOverviewVillagesMarketTransportRows(villages);
    if (!transports.length && !loading) {
        const row = tbody.insertRow();
        const cell = row.insertCell();
        cell.colSpan = 8;
        cell.textContent = t('overviewVillages.noTransports');
    } else if (transports.length) {
        transports.forEach(function (transport, index) {
            const row = tbody.insertRow();
            row.className = 'nowrap ' + (index % 2 ? 'row_b' : 'row_a');
            row.dataset.marketStatus = transport.status;
            row.dataset.marketOwn = String(transport.ownTransfer);
            renderOverviewVillagesMarketTransportRow(row, transport);
        });
    }
    applyOverviewVillagesMarketFilter(table, overviewVillagesTabsState.marketFilter);
    if (!loading && table.dataset.marketTableReady === 'true') updateOverviewVillagesMarketOffersWarning(table, villages);
}

function refreshAllVillagesMarketTransports(table, triggerIcon, villages, villagesToFetch = villages) {
    if (table.dataset.marketRefreshing === 'true') return;
    table.dataset.marketRefreshing = 'true';
    triggerIcon.style.opacity = '0.4';
    triggerIcon.style.pointerEvents = 'none';
    let completed = 0;
    const total = villagesToFetch.length;
    renderOverviewVillagesMarketRows(table, villages, true, completed, total);

    runWithConcurrencyLimit(villagesToFetch, function (village) {
        return fetchAndStoreVillageMarketTransports(village.id).finally(function () {
            completed += 1;
            renderOverviewVillagesMarketRows(table, villages, true, completed, total);
        });
    }, { concurrency: 1, minDelay: 100, maxDelay: 500 }).finally(function () {
        table.dataset.marketRefreshing = 'false';
        triggerIcon.style.opacity = '';
        triggerIcon.style.pointerEvents = '';
        renderOverviewVillagesMarketRows(table, villages);
    });
}

function getOverviewVillagesMarketVillagesWithOffers(villages) {
    return villages.filter(function (village) {
        const offers = getOverviewVillagesMarketSnapshot(village.id)?.offers;
        return Array.isArray(offers) && offers.length > 0;
    });
}

// Both icons share one nowrap flex box: separate floats wrap onto two lines in the narrow first column.
function createOverviewVillagesMarketHeaderIcons(headerCell) {
    const icons = document.createElement('span');
    icons.className = 'overview-market-header-icons';
    icons.style.cssText = 'float:right;display:inline-flex;align-items:center;gap:4px;white-space:nowrap;';
    headerCell.appendChild(icons);
    return icons;
}

function updateOverviewVillagesMarketOffersWarning(table, villages) {
    const icons = table.querySelector('thead th .overview-market-header-icons');
    if (!icons) return;
    icons.querySelector('.overview-market-offers-warning')?.remove();
    if (!getOverviewVillagesMarketVillagesWithOffers(villages).length) return;

    const title = t('overviewVillages.marketOffersWarning');
    const warningIcon = appendOverviewVillagesRefreshIcon(icons, title, function (icon) {
        refreshAllVillagesMarketTransports(table, icon, villages, getOverviewVillagesMarketVillagesWithOffers(villages));
    });
    warningIcon.classList.add('overview-market-offers-warning');
    warningIcon.textContent = '';
    warningIcon.style.cssText = 'display:inline-block;width:16px;height:16px;cursor:pointer;background:' + MARKET_OFFERS_WARNING_BACKGROUND;
    icons.prepend(warningIcon);
}

function refreshOverviewVillagesMarket(villages) {
    return Promise.resolve();
}

function refreshOverviewVillagesMarketFromCache() {
    if (overviewVillagesTabsState.activeTabId !== 'market') return;
    renderOverviewVillagesCustomTable('market', false);
}

function renderOverviewVillagesMarketTableElement(villages) {
    const headers = [
        '',
        t('overviewVillages.sender'),
        t('overviewVillages.originVillage'),
        t('overviewVillages.recipient'),
        t('overviewVillages.village'),
        t('overviewVillages.arrival'),
        t('overviewVillages.merchants'),
        t('overviewVillages.resources')
    ];
    const table = createOverviewVillagesTable(headers, []);
    table.classList.add('overview_table');
    renderOverviewVillagesMarketRows(table, villages);
    const headerIcons = createOverviewVillagesMarketHeaderIcons(table.querySelector('thead th'));
    appendOverviewVillagesRefreshIcon(headerIcons, t('overviewVillages.refreshAllMarket'), function (refreshIcon) {
        refreshAllVillagesMarketTransports(table, refreshIcon, villages);
    }).style.float = 'none';
    table.dataset.marketTableReady = 'true';
    updateOverviewVillagesMarketOffersWarning(table, villages);
    return table;
}

function renderOverviewVillagesMarketTable(panel, context) {
    const table = renderOverviewVillagesMarketTableElement(context.villages);
    panel.appendChild(createOverviewVillagesMarketFilterMenu(table));
    panel.appendChild(table);
}
