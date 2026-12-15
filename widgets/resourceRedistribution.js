const RESOURCE_REDISTRIBUTION_TYPES = ['wood', 'stone', 'iron'];
const RESOURCE_REDISTRIBUTION_AUTO_COIN_RETRY_INTERVAL_MS = 5 * 60 * 1000;
const RESOURCE_REDISTRIBUTION_AUTO_COIN_HANDLER = 'resourceRedistributionAutoCoin';
const RESOURCE_REDISTRIBUTION_AUTO_COIN_LOCK_LEASE_MS = 5 * 60 * 1000;
const RESOURCE_REDISTRIBUTION_OFFERS_FRESH_MS = 30 * 60 * 1000;
let resourceRedistributionTargetsRequest = null;
let resourceRedistributionRunActive = false;
let resourceRedistributionSending = false;
let resourceRedistributionSendProtectionRelease = null;
const resourceRedistributionRefreshStates = new Map();
// Survives closing the widget so a reopened popup can resume showing a running full refresh.
let resourceRedistributionActiveRefreshMessage = null;

function publishResourceRedistributionRefreshState(detail) {
    resourceRedistributionActiveRefreshMessage = detail.active ? detail.message : null;
    window.dispatchEvent(new CustomEvent('resource-redistribution-refresh-state', { detail }));
}

function beginResourceRedistributionSidebarActivity() {
    if (typeof SidebarIcons === 'undefined') return () => {};
    const finish = SidebarIcons.beginActivity('widget-resource-redistribution-popup');
    return (failed, cancelled = false) => finish(
        failed, !!document.getElementById('resource-redistribution-popup'), cancelled
    );
}

function setResourceRedistributionSending(sending) {
    if (sending === resourceRedistributionSending) return;
    if (sending) {
        resourceRedistributionSendProtectionRelease = window.PreventRefresh.begin();
        resourceRedistributionSending = true;
        return;
    }

    resourceRedistributionSending = false;
    const release = resourceRedistributionSendProtectionRelease;
    resourceRedistributionSendProtectionRelease = null;
    release?.();
}

function getResourceRedistributionScope() {
    return String(game_data?.world || window.location.hostname || 'unknown_world') + '_' +
        String(game_data?.player?.id || 'unknown_player');
}

function getResourceRedistributionRefreshState(scope) {
    if (!resourceRedistributionRefreshStates.has(scope)) {
        resourceRedistributionRefreshStates.set(scope, {
            villageIds: new Set(), invalidMarketVillageIds: new Set(), refreshAllMarkets: false
        });
    }
    return resourceRedistributionRefreshStates.get(scope);
}

function getResourceRedistributionConfigKey() {
    return 'resource_redistribution_config_' + getResourceRedistributionScope();
}

function getResourceRedistributionConfig() {
    try {
        const stored = JSON.parse(localStorage.getItem(getResourceRedistributionConfigKey()) || '{}');
        let legacy = {};
        try {
            legacy = JSON.parse(localStorage.getItem('settingsWHBalancerSophie') || '{}') || {};
        } catch (error) {
            legacy = {};
        }
        const numberInRange = (value, fallback, min, max) => {
            const parsed = Number(value);
            return Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
        };
        const percent = (value, fallback) => {
            const parsed = Number(value);
            return Number.isFinite(parsed) && parsed >= 0 && parsed <= 100 ? parsed : fallback;
        };
        const maxTravelHours = Number(stored.maxTravelHours);
        const legacyBuiltOutPercent = Number(legacy.builtOutPercentage) * 100;
        const legacyNeedsMorePercent = Number(legacy.needsMorePercentage) * 100;
        return {
            lowPoints: numberInRange(stored.lowPoints ?? legacy.lowPoints, 3000, 0, 13000),
            highPoints: numberInRange(stored.highPoints ?? legacy.highPoints, 8000, 0, 13000),
            highFarm: numberInRange(stored.highFarm ?? legacy.highFarm, 23000, 0, 33000),
            builtOutPercent: percent(stored.builtOutPercent ?? legacyBuiltOutPercent, 25),
            needsMorePercent: percent(stored.needsMorePercent ?? legacyNeedsMorePercent, 85),
            groupDeliveryEnabled: stored.groupDeliveryEnabled === true,
            groupIds: new Set(Array.isArray(stored.groupIds) ? stored.groupIds.map(String) : []),
            coinMintingModeEnabled: stored.coinMintingModeEnabled === true,
            coinMintingTargets: new Set(Array.isArray(stored.coinMintingTargets) ? stored.coinMintingTargets.map(String) : []),
            maxTravelHours: Number.isFinite(maxTravelHours) && maxTravelHours >= 0 ? Math.min(maxTravelHours, 168) : 5
        };
    } catch (error) {
        return {
            lowPoints: 3000,
            highPoints: 8000,
            highFarm: 23000,
            builtOutPercent: 25,
            needsMorePercent: 85,
            groupDeliveryEnabled: false,
            groupIds: new Set(),
            coinMintingModeEnabled: false,
            coinMintingTargets: new Set(),
            maxTravelHours: 5
        };
    }
}

function getResourceRedistributionVillageInfo() {
    try {
        const villages = JSON.parse(localStorage.getItem('villages_info') || '[]');
        if (!Array.isArray(villages)) return new Map();
        return new Map(villages.map(function (village) {
            let id = null;
            try {
                id = new URL(village.url, window.location.origin).searchParams.get('village');
            } catch (error) {
                return null;
            }
            return id ? [String(id), village] : null;
        }).filter(Boolean));
    } catch (error) {
        return new Map();
    }
}

function getResourceRedistributionVillageIdsByCoords() {
    const villageIdsByCoords = new Map();
    getResourceRedistributionVillageInfo().forEach(function (village, id) {
        const coords = village.coords || (String(village.name || '').match(/\((\d{1,3}\|\d{1,3})\)/) || [])[1];
        if (coords) villageIdsByCoords.set(coords, id);
    });
    return villageIdsByCoords;
}

function getResourceRedistributionVillageOrder() {
    const order = new Map();
    let position = 0;
    getResourceRedistributionVillageInfo().forEach(function (village, id) {
        order.set(String(id), position);
        const coords = village.coords || (String(village.name || '').match(/\((\d{1,3}\|\d{1,3})\)/) || [])[1];
        if (coords) order.set('coords:' + coords, position);
        position++;
    });
    return order;
}

function sortResourceRedistributionVillagesByOwnList(table, villages) {
    const order = getResourceRedistributionVillageOrder();
    const positionOf = village => order.get(String(village.id)) ?? order.get('coords:' + String(village.coords || '')) ?? Number.MAX_SAFE_INTEGER;
    villages.sort((first, second) => positionOf(first) - positionOf(second));

    const rowsById = new Map(Array.from(table.querySelectorAll('tbody tr')).map(row => [
        String(row.dataset.resourceRedistributionId || ''),
        row
    ]));
    const tbody = table.querySelector('tbody');
    villages.forEach(function (village) {
        const row = rowsById.get(String(village.id));
        if (row) tbody.appendChild(row);
    });
}

function getResourceRedistributionCurrentVillage() {
    const villageId = String(game_data?.village?.id || '');
    if (!villageId) return null;

    const resourceElements = Object.fromEntries(RESOURCE_REDISTRIBUTION_TYPES.map(resource => [
        resource,
        document.querySelector('#' + resource)
    ]));
    const readAmount = element => {
        const digits = element?.textContent?.replace(/\D/g, '');
        return digits ? Number(digits) : null;
    };
    const resources = Object.fromEntries(RESOURCE_REDISTRIBUTION_TYPES.map(resource => [
        resource,
        readAmount(resourceElements[resource])
    ]));
    const resourceClasses = Object.fromEntries(RESOURCE_REDISTRIBUTION_TYPES.map(resource => [
        resource,
        resourceElements[resource]?.getAttribute('class') || ''
    ]));
    const storageMax = readAmount(document.querySelector('#storage'));
    if (storageMax == null || storageMax <= 0 || RESOURCE_REDISTRIBUTION_TYPES.some(resource => resources[resource] == null)) {
        return null;
    }

    const villageInfo = getResourceRedistributionVillageInfo().get(villageId) || {};
    const coords = villageInfo.coords || (Number.isFinite(Number(game_data.village?.x)) && Number.isFinite(Number(game_data.village?.y))
        ? Number(game_data.village.x) + '|' + Number(game_data.village.y)
        : null);
    return {
        id: villageId,
        name: villageInfo.name || game_data.village?.name || villageId,
        coords: coords,
        storageMax: storageMax,
        resources: resources,
        resourceClasses: resourceClasses
    };
}

function getResourceRedistributionVillageMarketUrl(villageId) {
    const id = String(villageId);
    if (!/^\d+$/.test(id)) return null;
    const linkBase = game_data?.link_base_pure;
    if (typeof linkBase === 'string' && /village=\d+/.test(linkBase)) {
        return linkBase.replace(/village=\d+/, 'village=' + id) + 'market';
    }
    const url = new URL(window.location.href);
    url.searchParams.set('village', id);
    url.searchParams.set('screen', 'market');
    url.searchParams.delete('mode');
    return url.href;
}

function updateResourceRedistributionVillageRow(row, village) {
    const cells = Array.from(row.cells);
    if (cells.length < 3) return false;

    const villageName = village.coords ? village.name + ' (' + village.coords + ')' : village.name;
    const marketUrl = getResourceRedistributionVillageMarketUrl(village.id);
    if (marketUrl) {
        const villageLink = document.createElement('a');
        villageLink.href = marketUrl;
        villageLink.textContent = villageName;
        cells[0].replaceChildren(villageLink);
    } else {
        cells[0].replaceChildren(document.createTextNode(villageName));
    }
    RESOURCE_REDISTRIBUTION_TYPES.forEach(function (resource) {
        const value = cells[1].querySelector('.icon.header.' + resource)?.closest('.nowrap')?.querySelector('.res, .warn_90, .warn');
        if (!value) return;
        if (village.resourceClasses?.[resource]) value.className = village.resourceClasses[resource];
        value.replaceChildren();
        appendResourceRedistributionFormattedNumber(value, village.resources[resource]);
    });

    const storageIcon = cells[2].querySelector('.icon.header.ressources');
    cells[2].replaceChildren();
    if (storageIcon) cells[2].appendChild(storageIcon);
    appendResourceRedistributionFormattedNumber(cells[2], village.storageMax);
    const merchantCell = cells[3] || row.insertCell();
    const availableMerchants = getResourceRedistributionAvailableMerchantCount(village.id);
    merchantCell.textContent = Number.isSafeInteger(availableMerchants)
        ? formatResourceRedistributionNumber(availableMerchants)
        : '-';
    row.dataset.resourceRedistributionId = village.id;
    return true;
}

function updateResourceRedistributionMerchantCells(table) {
    if (!table) return;
    table.querySelectorAll('tbody tr[data-resource-redistribution-id]').forEach(function (row) {
        const merchantCell = row.cells[3] || row.insertCell();
        const availableMerchants = getResourceRedistributionAvailableMerchantCount(row.dataset.resourceRedistributionId);
        merchantCell.textContent = Number.isSafeInteger(availableMerchants)
            ? formatResourceRedistributionNumber(availableMerchants)
            : '-';
    });
}

function appendResourceRedistributionFormattedNumber(container, amount) {
    String(amount).replace(/\B(?=(\d{3})+(?!\d))/g, '.').split('.').forEach(function (part, index) {
        if (index) {
            const separator = document.createElement('span');
            separator.className = 'grey';
            separator.textContent = '.';
            container.appendChild(separator);
        }
        container.appendChild(document.createTextNode(part));
    });
}

function appendResourceRedistributionCurrentVillageRow(table, village) {
    const templateRow = table.querySelector('tbody tr');
    if (!templateRow) return false;
    const row = templateRow.cloneNode(true);
    if (!updateResourceRedistributionVillageRow(row, village)) return false;
    table.querySelector('tbody').appendChild(row);
    return true;
}

function parseResourceRedistributionTargetsResponse(response) {
    let payload = response;
    if (typeof payload === 'string') payload = JSON.parse(payload);
    if (!payload || typeof payload.response !== 'string') throw new Error('Unexpected market target response');

    const doc = new DOMParser().parseFromString(payload.response, 'text/html');
    const table = Array.from(doc.querySelectorAll('table.vis')).find(function (candidate) {
        return Array.from(candidate.querySelectorAll('tbody tr')).some(function (row) {
            return row.querySelector('a[href^="javascript:selectTarget("]') &&
                row.querySelector('.icon.header.wood') && row.querySelector('.icon.header.ressources');
        });
    });
    if (!table) throw new Error('Market target table not found');

    const villageIdsByCoords = getResourceRedistributionVillageIdsByCoords();
    const villages = Array.from(table.querySelectorAll('tbody tr')).map(function (row) {
        const targetLink = row.querySelector('a[href^="javascript:selectTarget("]');
        const targetMatch = targetLink?.getAttribute('href')?.match(/selectTarget\(\s*(\d+)\s*,\s*(\d+)/);
        const coords = targetMatch ? targetMatch[1] + '|' + targetMatch[2] : null;
        const storageCell = row.querySelector('td .icon.header.ressources')?.closest('td');
        const parseAmount = element => Number(element?.textContent?.replace(/\D/g, '') || 0);
        const resources = {};

        RESOURCE_REDISTRIBUTION_TYPES.forEach(function (resource) {
            const icon = row.querySelector('.icon.header.' + resource);
            resources[resource] = parseAmount(icon?.closest('.nowrap'));
        });

        const name = targetLink?.textContent?.replace(/\s+/g, ' ').trim() || coords || '';
        const village = {
            id: villageIdsByCoords.get(coords) || coords,
            name: name,
            coords: coords,
            storageMax: parseAmount(storageCell),
            resources: resources
        };
        row.dataset.resourceRedistributionId = String(village.id || '');
        return village;
    }).filter(village => village.coords && village.storageMax > 0);

    table.querySelectorAll('tbody tr').forEach(function (row) {
        if (row.cells.length > 3) row.deleteCell(3);
    });

    const currentVillage = getResourceRedistributionCurrentVillage();
    if (currentVillage) {
        const existingVillage = villages.find(function (village) {
            return String(village.id) === currentVillage.id || (currentVillage.coords && village.coords === currentVillage.coords);
        });
        if (existingVillage) {
            const existingId = String(existingVillage.id);
            const existingRow = Array.from(table.querySelectorAll('tbody tr')).find(function (row) {
                const targetMatch = row.querySelector('a[href^="javascript:selectTarget("]')?.getAttribute('href')?.match(/selectTarget\(\s*(\d+)\s*,\s*(\d+)/);
                const rowCoords = targetMatch ? targetMatch[1] + '|' + targetMatch[2] : null;
                return String(row.dataset.resourceRedistributionId || '') === existingId ||
                    (existingVillage.coords && rowCoords === existingVillage.coords);
            });
            if (existingRow) updateResourceRedistributionVillageRow(existingRow, currentVillage);
            existingVillage.id = currentVillage.id;
            existingVillage.name = currentVillage.name;
            existingVillage.coords = currentVillage.coords || existingVillage.coords;
            existingVillage.storageMax = currentVillage.storageMax;
            existingVillage.resources = currentVillage.resources;
        } else if (appendResourceRedistributionCurrentVillageRow(table, currentVillage)) {
            villages.push(currentVillage);
        }
    }

    if (!villages.length) throw new Error('Market target table has no village rows');
    sortResourceRedistributionVillagesByOwnList(table, villages);
    return { table: table, villages: villages };
}

function loadResourceRedistributionVillages() {
    if (resourceRedistributionTargetsRequest) return resourceRedistributionTargetsRequest;
    const villageId = game_data?.village?.id;
    const linkBase = typeof getVillageLinkBase === 'function'
        ? getVillageLinkBase(villageId)
        : game_data?.link_base_pure;
    if (!linkBase || typeof fetchWithRetry429 !== 'function') {
        return Promise.reject(new Error('Market target request unavailable'));
    }

    resourceRedistributionTargetsRequest = fetchWithRetry429({
        url: linkBase + 'targets&ajax=own&building=market&prefix=',
        type: 'GET',
        dataType: 'json',
        cache: false,
        headers: {
            accept: 'application/json, text/javascript, */*; q=0.01',
            'tribalwars-ajax': '1',
            'x-requested-with': 'XMLHttpRequest'
        }
    }).then(parseResourceRedistributionTargetsResponse).finally(function () {
        resourceRedistributionTargetsRequest = null;
    });
    return resourceRedistributionTargetsRequest;
}

async function loadResourceRedistributionVillagesWithMetadata() {
    const result = await loadResourceRedistributionVillages();
    const villageInfo = getResourceRedistributionVillageInfo();
    const hasMissingMetadata = result.villages.some(function (village) {
        const info = villageInfo.get(String(village.id)) || {};
        return !Number.isSafeInteger(info.points) || !Number.isSafeInteger(info.farmSpaceUsed);
    });
    const metadataAge = typeof getResourcesOverviewLastFetchAt === 'function'
        ? Date.now() - getResourcesOverviewLastFetchAt()
        : Number.POSITIVE_INFINITY;

    if (typeof refreshOverviewVillagesResources === 'function' &&
        (hasMissingMetadata || metadataAge > 15 * 60 * 1000)) {
        await refreshOverviewVillagesResources({ force: hasMissingMetadata });
    }

    const refreshedAt = typeof getResourcesOverviewLastFetchAt === 'function'
        ? getResourcesOverviewLastFetchAt()
        : 0;
    const refreshedAge = Date.now() - refreshedAt;
    const metadataIsStale = !Number.isFinite(refreshedAt) || refreshedAge < 0 || refreshedAge > 15 * 60 * 1000;
    const refreshedVillageInfo = getResourceRedistributionVillageInfo();
    result.villages = result.villages.map(function (village) {
        const info = refreshedVillageInfo.get(String(village.id)) || {};
        return Object.assign({}, village, {
            points: Number.isSafeInteger(info.points) ? info.points : null,
            farmSpaceUsed: Number.isSafeInteger(info.farmSpaceUsed) ? info.farmSpaceUsed : null,
            farmSpaceTotal: Number.isSafeInteger(info.farmSpaceTotal) ? info.farmSpaceTotal : null
        });
    });
    result.incompleteVillageMetadata = result.villages
        .filter(village => metadataIsStale || village.points === null || village.farmSpaceUsed === null)
        .map(village => village.name);
    return result;
}

async function refreshResourceRedistributionAfterTransfers(result, refreshState) {
    const invalidIds = refreshState.refreshAllMarkets
        ? result.villages.map(village => String(village.id))
        : Array.from(refreshState.invalidMarketVillageIds);
    if (invalidIds.length) {
        const error = new Error(t('resourceRedistribution.marketRefreshRequired'));
        error.incompleteVillageIds = invalidIds;
        throw error;
    }
    if (refreshState.villageIds.has(String(game_data?.village?.id || ''))) {
        await refreshResourceRedistributionCurrentResources(result);
    }
}

async function refreshResourceRedistributionCurrentResources(result) {
    const currentId = String(game_data?.village?.id || '');
    if (currentId) {
        if (typeof fetchMainPage !== 'function' || typeof readVillageResourceSnapshot !== 'function') {
            throw new Error(t('resourceRedistribution.currentResourcesUnavailable'));
        }
        const currentPage = await fetchMainPage(currentId);
        const resources = readVillageResourceSnapshot(currentPage.doc);
        const currentVillage = result.villages.find(village => String(village.id) === currentId);
        const currentRow = Array.from(result.table.querySelectorAll('tbody tr')).find(row =>
            String(row.dataset.resourceRedistributionId || '') === currentId
        );
        if (!currentVillage || !currentRow || !resources || RESOURCE_REDISTRIBUTION_TYPES.some(resource =>
            !Number.isFinite(resources[resource]) || resources[resource] < 0
        )) {
            throw new Error(t('resourceRedistribution.currentResourcesUnavailable'));
        }
        currentVillage.resources = Object.fromEntries(RESOURCE_REDISTRIBUTION_TYPES.map(resource => [resource, resources[resource]]));
        if (!updateResourceRedistributionVillageRow(currentRow, currentVillage)) {
            throw new Error(t('resourceRedistribution.currentResourcesUnavailable'));
        }
    }
}

async function refreshResourceRedistributionMarkets(result, refreshState, onProgress, onlyVillageIds) {
    const isPartial = Array.isArray(onlyVillageIds);
    const marketIds = isPartial
        ? Array.from(new Set(onlyVillageIds.map(String)))
        : result.villages.map(village => String(village.id));
    if (!marketIds.length) return;
    marketIds.forEach(id => refreshState.invalidMarketVillageIds.add(id));
    const startedAtMs = Date.now();
    let processed = 0;
    if (onProgress) onProgress(processed, marketIds.length);
    await runWithConcurrencyLimit(marketIds, villageId => Promise.resolve(fetchAndStoreVillageMarketTransports(villageId)).finally(function () {
        processed++;
        if (onProgress) onProgress(processed, marketIds.length);
    }), {
        concurrency: 1, minDelay: 100, maxDelay: 500
    });
    const incomplete = new Set(getResourceRedistributionIncompleteMarketVillageIds(marketIds, marketIds));
    const failed = marketIds.filter(id =>
        incomplete.has(id) || !(bqGet('market_transports', id)?.fetchedAtMs >= startedAtMs)
    );
    const failedSet = new Set(failed);
    marketIds.forEach(function (id) {
        if (!failedSet.has(id)) refreshState.invalidMarketVillageIds.delete(id);
    });
    const refreshedSet = new Set(marketIds);
    // Once every village has been fetched, only the failed ones still need a refresh.
    if (result.villages.every(village => refreshedSet.has(String(village.id)))) {
        refreshState.refreshAllMarkets = false;
    }
    if (failed.length) {
        const error = new Error(t('resourceRedistribution.marketDataRefreshFailed', { villages: failed.join(', ') }));
        error.incompleteVillageIds = failed;
        throw error;
    }
    if (!isPartial) refreshState.invalidMarketVillageIds.clear();
}

function getResourceRedistributionDistance(first, second) {
    const firstCoords = (first.coords || '').split('|').map(Number);
    const secondCoords = (second.coords || '').split('|').map(Number);
    if (firstCoords.length !== 2 || secondCoords.length !== 2 || firstCoords.concat(secondCoords).some(value => !Number.isFinite(value))) {
        return Number.POSITIVE_INFINITY;
    }
    return Math.hypot(firstCoords[0] - secondCoords[0], firstCoords[1] - secondCoords[1]);
}

function getResourceRedistributionUnitSpeed() {
    try {
        const world = game_data?.world || window.location.hostname || 'unknown_world';
        const settings = JSON.parse(localStorage.getItem('world_settings_' + world) || '{}');
        const unitSpeed = Number(settings.unit_speed);
        return Number.isFinite(unitSpeed) && unitSpeed > 0 ? unitSpeed : null;
    } catch (error) {
        return null;
    }
}

function getResourceRedistributionMerchantTravelMinutes(first, second, unitSpeed) {
    const distance = getResourceRedistributionDistance(first, second);
    if (!Number.isFinite(distance) || !Number.isFinite(unitSpeed) || unitSpeed <= 0) return null;
    return distance * 10 / unitSpeed;
}

function getResourceRedistributionIncoming(villageId) {
    if (typeof bqGet !== 'function') return null;
    const snapshot = bqGet('market_transports', villageId);
    if (!snapshot || !Array.isArray(snapshot.incoming)) return null;
    const now = typeof Timing !== 'undefined' && typeof Timing.getCurrentServerTime === 'function'
        ? Timing.getCurrentServerTime()
        : Date.now();
    return snapshot.incoming.reduce(function (totals, transport) {
        if (Number.isFinite(transport.arrivalAtMs) && transport.arrivalAtMs <= now) return totals;
        RESOURCE_REDISTRIBUTION_TYPES.forEach(function (resource) {
            const amount = Number(transport.resources?.[resource]);
            if (Number.isFinite(amount)) totals[resource] += amount;
        });
        return totals;
    }, { wood: 0, stone: 0, iron: 0 });
}

function getResourceRedistributionAvailableMerchantCount(villageId) {
    if (typeof bqGet !== 'function') return null;
    // Guards against a throttled reconcile timer before acting on the count.
    if (typeof reconcileVillageMarketTransports === 'function') reconcileVillageMarketTransports(villageId);
    const available = bqGet('market_transports', villageId)?.status?.merchants?.available;
    return Number.isSafeInteger(available) && available >= 0 ? available : null;
}

function getResourceRedistributionStaleOfferVillageIds(villages, now = (
    typeof Timing !== 'undefined' && typeof Timing.getCurrentServerTime === 'function'
        ? Timing.getCurrentServerTime()
        : Date.now()
)) {
    return villages.map(village => String(village.id)).filter(function (villageId) {
        const snapshot = bqGet('market_transports', villageId);
        const offersObservedAtMs = snapshot?.offersObservedAtMs;
        const age = now - offersObservedAtMs;
        return Array.isArray(snapshot?.offers) && snapshot.offers.length > 0 &&
            (!Number.isFinite(offersObservedAtMs) || age < 0 || age >= RESOURCE_REDISTRIBUTION_OFFERS_FRESH_MS);
    });
}

async function refreshResourceRedistributionOwnOffers(villages) {
    if (typeof fetchMarketAllOwnOffersPage !== 'function') {
        throw new Error(t('resourceRedistribution.marketDataUnavailable'));
    }
    const villageIds = villages.map(village => String(village.id));
    const villageOffers = new Map(villageIds.map(villageId => [villageId, []]));
    const currentVillageId = String(game_data?.village?.id || '');
    const doc = await fetchMarketAllOwnOffersPage(currentVillageId);
    const rows = Array.from(doc?.querySelectorAll('tr.offer_container') || []);
    // all_own_offer has no #market_status_bar, so confirm the market screen via embedded game data.
    const isMarketPage = Boolean(doc?.querySelector('#market_status_bar')) || rows.length > 0 ||
        /"screen"\s*:\s*"market"/.test(doc?.documentElement?.innerHTML || '');
    if (!doc?.querySelector('#content_value') || !isMarketPage) {
        throw new Error(t('resourceRedistribution.marketDataUnavailable'));
    }

    rows.forEach(function (row) {
        const villageId = String(row.dataset.village || '');
        const offerId = String(row.dataset.id || '');
        const count = Number(row.dataset.count);
        if (!/^\d+$/.test(villageId) || !/^\d+$/.test(offerId) ||
            !Number.isSafeInteger(count) || count < 1 || !row.cells?.[1]) {
            throw new Error(t('resourceRedistribution.marketDataUnavailable'));
        }
        if (!villageOffers.has(villageId)) return;
        villageOffers.get(villageId).push({
            id: offerId,
            count: count,
            offered: parseMarketResourceCell(row.cells[1]),
            wanted: RESOURCE_REDISTRIBUTION_TYPES.reduce(function (wanted, resource) {
                wanted[resource] = Number(row.dataset['wanted_' + resource]) || 0;
                return wanted;
            }, {})
        });
    });

    const observedAtMs = typeof marketNowMs === 'function' ? marketNowMs() : Date.now();
    villageIds.forEach(function (villageId) {
        const snapshot = bqGet('market_transports', villageId) || {
            schemaVersion: MARKET_TRANSPORTS_SCHEMA_VERSION,
            villageId: villageId
        };
        const updatedSnapshot = Object.assign({}, snapshot, {
            offers: villageOffers.get(villageId),
            offersObservedAtMs: observedAtMs
        });
        if (typeof storeMarketTransports === 'function') {
            storeMarketTransports(villageId, updatedSnapshot);
        } else if (typeof bqSet === 'function') {
            bqSet('market_transports', villageId, updatedSnapshot);
        } else {
            throw new Error(t('resourceRedistribution.marketDataUnavailable'));
        }
    });
    return villageIds;
}

function getResourceRedistributionIncompleteMarketVillageIds(villageIds, senderIds) {
    if (typeof bqGet !== 'function') {
        throw new Error(t('resourceRedistribution.marketDataUnavailable'));
    }

    const senderSet = new Set(Array.from(senderIds || []).map(String));
    const ids = Array.from(new Set(Array.from(villageIds || []).map(String)));
    ids.forEach(function (villageId) {
        if (!/^\d+$/.test(villageId)) {
            throw new Error(t('resourceRedistribution.marketVillageIdInvalid'));
        }
    });
    return ids.filter(function (villageId) {
        const snapshot = bqGet('market_transports', villageId);
        const requiresCapacity = senderSet.has(villageId);
        return !snapshot || !Array.isArray(snapshot.incoming) ||
            (requiresCapacity && (!Number.isFinite(snapshot.status?.maxTransport) ||
                getResourceRedistributionAvailableMerchantCount(villageId) === null ||
                (snapshot.status.maxTransport > 0 && getResourceRedistributionMerchantCarry(villageId) === null)));
    });
}

function validateResourceRedistributionMarketData(villageIds, senderIds) {
    const incompleteVillageIds = getResourceRedistributionIncompleteMarketVillageIds(villageIds, senderIds);
    if (incompleteVillageIds.length) {
        const error = new Error(t('resourceRedistribution.marketDataInvalid', {
            villages: incompleteVillageIds.join(', ')
        }));
        error.incompleteVillageIds = incompleteVillageIds;
        throw error;
    }
}

function getResourceRedistributionAvailableTransport(villageId) {
    const availableMerchants = getResourceRedistributionAvailableMerchantCount(villageId);
    if (availableMerchants === 0) return 0;
    const merchantCarry = getResourceRedistributionMerchantCarry(villageId);
    return availableMerchants !== null && merchantCarry !== null ? availableMerchants * merchantCarry : null;
}

function getResourceRedistributionMerchantCarry(villageId) {
    if (typeof bqGet !== 'function') return null;
    const status = bqGet('market_transports', villageId)?.status;
    const carry = Number.isSafeInteger(status?.merchantCarry)
        ? status.merchantCarry
        : Number.isSafeInteger(status?.merchants?.available) && status.merchants.available > 0 &&
            Number.isSafeInteger(status?.maxTransport) && status.maxTransport % status.merchants.available === 0
            ? status.maxTransport / status.merchants.available
            : null;
    return Number.isSafeInteger(carry) && carry > 0 ? carry : null;
}

function getResourceRedistributionCoinMintingTargets(villages, settings, config) {
    const targets = new Map();
    if (!config.coinMintingModeEnabled || !config.coinMintingTargets.size) return { targets, error: null };
    if (settings?.coin_enabled !== true ||
        !RESOURCE_REDISTRIBUTION_TYPES.every(resource => Number.isFinite(settings['coin_' + resource]) && settings['coin_' + resource] > 0)) {
        return { targets, error: t('resourceRedistribution.coinMintingUnavailable') };
    }

    const selectedIds = config.coinMintingTargets;
    villages.forEach(function (village) {
        const villageId = String(village.id);
        if (!selectedIds.has(villageId)) return;
        const storageMax = Number(village.storageMax);
        if (!Number.isFinite(storageMax) || storageMax <= 0) return;
        const maxCoinsByStorage = Math.min(...RESOURCE_REDISTRIBUTION_TYPES.map(resource =>
            Math.floor(storageMax / settings['coin_' + resource])
        ));
        targets.set(villageId, Object.fromEntries(RESOURCE_REDISTRIBUTION_TYPES.map(resource => [
            resource,
            Math.min(storageMax, maxCoinsByStorage * settings['coin_' + resource])
        ])));
    });
    return { targets, error: null };
}

function getResourceRedistributionTransferAmount(resources) {
    return RESOURCE_REDISTRIBUTION_TYPES.reduce((total, resource) => total + resources[resource], 0);
}

function recordResourceRedistributionMarketTransfer(transfer, schedule) {
    if (typeof bqGet !== 'function' || typeof bqSet !== 'function') return false;
    // Reads the available count first so the snapshots below are already reconciled.
    const availableMerchants = getResourceRedistributionAvailableMerchantCount(transfer.from.id);
    getResourceRedistributionAvailableMerchantCount(transfer.to.id);
    const sourceSnapshot = bqGet('market_transports', transfer.from.id);
    const targetSnapshot = bqGet('market_transports', transfer.to.id);
    const merchantCarry = getResourceRedistributionMerchantCarry(transfer.from.id);
    const merchantsUsed = Number(schedule?.merchants);
    const sourceCapacity = availableMerchants !== null && merchantCarry ? availableMerchants * merchantCarry : null;
    if (!sourceSnapshot || !targetSnapshot || !Number.isSafeInteger(merchantsUsed) || merchantsUsed < 1 ||
        !Number.isSafeInteger(availableMerchants) || availableMerchants < merchantsUsed ||
        !Number.isSafeInteger(sourceCapacity) || sourceCapacity < getResourceRedistributionTransferAmount(transfer.resources) ||
        !Array.isArray(sourceSnapshot.outgoing) || !Array.isArray(targetSnapshot.incoming)) {
        return false;
    }

    const resources = { ...transfer.resources };
    const sourceRecord = Object.assign({}, sourceSnapshot, {
        status: Object.assign({}, sourceSnapshot.status, {
            merchants: Object.assign({}, sourceSnapshot.status.merchants, {
                available: availableMerchants - merchantsUsed
            }),
            maxTransport: sourceCapacity - merchantsUsed * merchantCarry
        }),
        outgoing: sourceSnapshot.outgoing.concat({
            direction: 'outgoing',
            kind: 'delivery',
            villageId: String(transfer.to.id),
            villageName: transfer.to.name,
            coords: transfer.to.coords,
            resources: resources,
            merchants: merchantsUsed,
            arrivalAtMs: schedule.arrivalAtMs,
            returnAtMs: schedule.returnAtMs,
            arrivalText: schedule.arrivalText || '',
            returnText: schedule.returnText || '',
            remainingText: ''
        })
    });
    const targetRecord = Object.assign({}, targetSnapshot, {
        incoming: targetSnapshot.incoming.concat({
            direction: 'incoming',
            villageId: String(transfer.from.id),
            villageName: transfer.from.name,
            coords: transfer.from.coords,
            resources: resources,
            merchants: merchantsUsed,
            arrivalAtMs: schedule.arrivalAtMs,
            returnAtMs: schedule.returnAtMs,
            arrivalText: schedule.arrivalText || '',
            remainingText: ''
        })
    });
    // storeMarketTransports re-arms the reconcile timer for the new arrival/return times.
    const saveSnapshot = typeof storeMarketTransports === 'function'
        ? storeMarketTransports
        : (villageId, record) => bqSet('market_transports', villageId, record);
    saveSnapshot(transfer.from.id, sourceRecord);
    saveSnapshot(transfer.to.id, targetRecord);
    return true;
}

function splitResourceRedistributionCapacity(amounts, capacity) {
    const total = amounts.reduce((sum, amount) => sum + amount, 0);
    if (total <= capacity) return amounts;

    const shares = amounts.map(amount => capacity * amount / total);
    const allocations = shares.map(Math.floor);
    let remaining = capacity - allocations.reduce((sum, amount) => sum + amount, 0);
    shares.map((share, index) => ({ index, fraction: share - allocations[index] }))
        .sort((first, second) => second.fraction - first.fraction)
        .forEach(function ({ index }) {
            if (remaining > 0 && allocations[index] < amounts[index]) {
                allocations[index]++;
                remaining--;
            }
        });
    return allocations;
}

function simulateResourceRedistribution(villages, config) {
    const needsPercent = Number(config.needsMorePercent) / 100;
    const builtOutPercent = Number(config.builtOutPercent) / 100;
    const balances = new Map();
    const targets = new Map();
    const incompleteIncoming = [];
    const incompleteVillageMetadata = villages
        .filter(village => !Number.isSafeInteger(village.points) || !Number.isSafeInteger(village.farmSpaceUsed))
        .map(village => String(village.id));
    const invalidVillages = villages.filter(village =>
        !Number.isFinite(Number(village.storageMax)) || Number(village.storageMax) <= 0 ||
        !village.resources || RESOURCE_REDISTRIBUTION_TYPES.some(resource =>
            !Number.isFinite(Number(village.resources[resource]))
        )
    ).map(village => String(village.id));

    if (incompleteVillageMetadata.length || invalidVillages.length || !villages.length) {
        return {
            transfers: [], incompleteIncoming: [], incompleteMerchantCapacity: [],
            incompleteVillageMetadata, invalidVillages, totals: null, averages: null, villageResults: []
        };
    }

    const totals = Object.fromEntries(RESOURCE_REDISTRIBUTION_TYPES.map(resource => [resource, 0]));
    villages.forEach(function (village) {
        const incoming = getResourceRedistributionIncoming(village.id);
        if (!incoming) incompleteIncoming.push(String(village.id));
        const villageBalance = {};
        RESOURCE_REDISTRIBUTION_TYPES.forEach(function (resource) {
            villageBalance[resource] = Number(village.resources[resource]) + Number(incoming?.[resource] || 0);
            totals[resource] += villageBalance[resource];
        });
        balances.set(String(village.id), villageBalance);
    });

    // fixed: target independent of the average; cap: upper bound when the target follows the average.
    function getTargetRule(village, resource) {
        const villageId = String(village.id);
        const storageMax = Number(village.storageMax);
        const storageTarget = storageMax * needsPercent;
        const combinedResources = balances.get(villageId)[resource];
        const isPriority = Number(village.points) < Number(config.lowPoints);
        const isBuiltOut = Number(village.farmSpaceUsed) > Number(config.highFarm) ||
            Number(village.points) > Number(config.highPoints);
        const builtOutCap = storageMax * builtOutPercent;
        const cap = isBuiltOut ? Math.min(storageTarget, builtOutCap) : storageTarget;
        let fixed = null;
        if (isPriority) fixed = storageTarget;
        else if (combinedResources > storageMax) fixed = cap;
        const coinTarget = Number(config.coinMintingResourceTargets?.get(villageId)?.[resource]);
        if (Number.isFinite(coinTarget)) {
            if (fixed !== null) fixed = Math.max(fixed, coinTarget);
            else if (coinTarget >= cap) fixed = coinTarget;
        }
        return { fixed: fixed === null ? null : Math.max(0, fixed), cap: Math.max(0, cap), coinTarget };
    }

    const averages = {};
    RESOURCE_REDISTRIBUTION_TYPES.forEach(function (resource) {
        const rawAverage = Math.floor(totals[resource] / villages.length);
        // Water-filling: villages whose cap is below the average keep their cap; the rest share the remainder.
        let remainingTotal = totals[resource];
        const caps = [];
        villages.forEach(function (village) {
            const rule = getTargetRule(village, resource);
            if (rule.fixed !== null) remainingTotal -= rule.fixed;
            else caps.push(rule.cap);
        });
        caps.sort((first, second) => first - second);
        let remainingCount = caps.length;
        for (const cap of caps) {
            if (cap * remainingCount >= remainingTotal) break;
            remainingTotal -= cap;
            remainingCount--;
        }
        const adjustedAverage = remainingCount > 0 ? Math.floor(Math.max(0, remainingTotal) / remainingCount) : 0;
        averages[resource] = { raw: rawAverage, adjusted: Math.max(0, adjustedAverage) };
    });

    villages.forEach(function (village) {
        const villageTargets = {};
        RESOURCE_REDISTRIBUTION_TYPES.forEach(function (resource) {
            const rule = getTargetRule(village, resource);
            let target = rule.fixed !== null ? rule.fixed : Math.min(averages[resource].adjusted, rule.cap);
            if (Number.isFinite(rule.coinTarget)) target = Math.max(target, rule.coinTarget);
            villageTargets[resource] = Math.max(0, target);
        });
        targets.set(String(village.id), villageTargets);
    });

    const groupIds = config.groupIds instanceof Set ? config.groupIds : new Set();
    const groupIdsByVillage = new Map();
    if (config.groupDeliveryEnabled && groupIds.size && typeof getOverviewAllGroups === 'function') {
        getOverviewAllGroups().forEach(function (group) {
            if (!groupIds.has(String(group.id))) return;
            getOverviewGroupVillageIds(group.id, villages).forEach(function (villageId) {
                const villageGroups = groupIdsByVillage.get(String(villageId)) || new Set();
                villageGroups.add(String(group.id));
                groupIdsByVillage.set(String(villageId), villageGroups);
            });
        });
    }

    const transfers = [];
    const incompleteMerchantCapacity = [];
    const senderStates = [];
    const unitSpeed = getResourceRedistributionUnitSpeed();
    const maxTravelMinutes = Number(config.maxTravelHours) * 60;

    villages.forEach(function (village) {
        const villageId = String(village.id);
        if (config.coinMintingResourceTargets?.has(villageId)) return;
        const merchantCarry = getResourceRedistributionMerchantCarry(villageId);
        const availableTransport = getResourceRedistributionAvailableTransport(villageId);
        const resourceExcess = {};
        let totalSendableExcess = 0;
        RESOURCE_REDISTRIBUTION_TYPES.forEach(function (resource) {
            const excess = Math.max(0, balances.get(villageId)[resource] - targets.get(villageId)[resource]);
            resourceExcess[resource] = Math.floor(Math.max(0, Math.min(excess, Number(village.resources[resource]))));
            totalSendableExcess += resourceExcess[resource];
        });
        if (!totalSendableExcess) return;
        if (availableTransport === 0) return;
        if (!merchantCarry || availableTransport === null || availableTransport < 0) {
            incompleteMerchantCapacity.push(villageId);
            return;
        }

        senderStates.push({
            village,
            merchantCarry,
            availableTransport,
            resourceAvailable: resourceExcess
        });
    });

    function canRouteBetween(sender, receiver) {
        if (String(receiver.id) === String(sender.id)) return false;
        if (config.groupDeliveryEnabled) {
            const senderGroups = groupIdsByVillage.get(String(sender.id));
            const receiverGroups = groupIdsByVillage.get(String(receiver.id));
            if (!senderGroups || !receiverGroups || !Array.from(senderGroups).some(groupId => receiverGroups.has(groupId))) {
                return false;
            }
        }
        const travelMinutes = getResourceRedistributionMerchantTravelMinutes(sender, receiver, unitSpeed);
        return travelMinutes !== null && travelMinutes <= maxTravelMinutes;
    }

    const coinTargetIds = config.coinMintingResourceTargets || new Map();
    const priorityVillages = villages.slice().filter(village =>
        !config.coinMintingOnly || coinTargetIds.has(String(village.id))
    ).sort((first, second) => {
        const firstCoinTarget = coinTargetIds.has(String(first.id));
        const secondCoinTarget = coinTargetIds.has(String(second.id));
        if (firstCoinTarget !== secondCoinTarget) return firstCoinTarget ? -1 : 1;
        return Number(first.points) - Number(second.points);
    });
    const getDeficit = (villageId, resource) =>
        Math.floor(Math.max(0, targets.get(villageId)[resource] - balances.get(villageId)[resource]));
    // Reserve cargo space by resource, without dedicating whole merchants to individual resources.
    const totalDeficits = Object.fromEntries(RESOURCE_REDISTRIBUTION_TYPES.map(resource => [
        resource,
        priorityVillages.reduce((total, village) => total + getDeficit(String(village.id), resource), 0)
    ]));
    senderStates.forEach(function (state) {
        const desired = RESOURCE_REDISTRIBUTION_TYPES.map(resource => Math.min(state.resourceAvailable[resource], totalDeficits[resource]));
        const allocations = splitResourceRedistributionCapacity(desired, state.availableTransport);
        state.quota = Object.fromEntries(RESOURCE_REDISTRIBUTION_TYPES.map((resource, index) => [
            resource, allocations[index]
        ]));
    });

    // Computed once per receiver: reachable senders ordered by distance.
    const reachableSendersByReceiver = new Map(priorityVillages.map(function (receiver) {
        const reachable = senderStates
            .filter(state => canRouteBetween(state.village, receiver))
            .map(state => ({ state, distance: getResourceRedistributionDistance(state.village, receiver) }))
            .sort((first, second) => first.distance - second.distance);
        return [String(receiver.id), reachable];
    }));

    const transfersByKey = new Map();
    function allocate(useQuota) {
        priorityVillages.forEach(function (receiver) {
            const receiverId = String(receiver.id);
            for (const { state, distance } of reachableSendersByReceiver.get(receiverId)) {
                if (RESOURCE_REDISTRIBUTION_TYPES.every(resource => getDeficit(receiverId, resource) === 0)) break;
                const sender = state.village;
                const key = String(sender.id) + '>' + receiverId;
                let transfer = transfersByKey.get(key);
                const previousAmount = transfer ? getResourceRedistributionTransferAmount(transfer.resources) : 0;
                const reservedCapacity = Math.ceil(previousAmount / state.merchantCarry) * state.merchantCarry;
                // Only this route can reuse the space left in its already reserved merchants.
                const remainingCapacity = state.availableTransport + reservedCapacity - previousAmount;
                if (!remainingCapacity) continue;

                const desired = RESOURCE_REDISTRIBUTION_TYPES.map(resource => Math.min(
                    getDeficit(receiverId, resource),
                    state.resourceAvailable[resource],
                    useQuota ? state.quota[resource] : Number.POSITIVE_INFINITY
                ));
                const allocations = splitResourceRedistributionCapacity(desired, remainingCapacity);
                const amount = allocations.reduce((total, value) => total + value, 0);
                if (!amount) continue;

                if (!transfer) {
                    transfer = {
                        from: { id: sender.id, name: sender.name, coords: sender.coords },
                        to: { id: receiver.id, name: receiver.name, coords: receiver.coords },
                        resources: { wood: 0, stone: 0, iron: 0 },
                        distance
                    };
                    transfersByKey.set(key, transfer);
                    transfers.push(transfer);
                }
                state.availableTransport -= Math.ceil((previousAmount + amount) / state.merchantCarry) * state.merchantCarry -
                    reservedCapacity;
                RESOURCE_REDISTRIBUTION_TYPES.forEach(function (resource, index) {
                    const allocated = allocations[index];
                    transfer.resources[resource] += allocated;
                    state.resourceAvailable[resource] -= allocated;
                    if (useQuota) state.quota[resource] -= allocated;
                    balances.get(String(sender.id))[resource] -= allocated;
                    balances.get(receiverId)[resource] += allocated;
                });
            }
        });
    }
    allocate(true);
    allocate(false);

    const villageResults = villages.map(function (village) {
        const villageId = String(village.id);
        const excess = {};
        const shortage = {};
        RESOURCE_REDISTRIBUTION_TYPES.forEach(function (resource) {
            const difference = balances.get(villageId)[resource] - targets.get(villageId)[resource];
            excess[resource] = Math.max(0, difference);
            shortage[resource] = Math.max(0, -difference);
        });
        return { id: village.id, name: village.name, points: village.points, targets: targets.get(villageId), excess, shortage };
    });

    return {
        transfers: transfers.sort((first, second) => first.distance - second.distance),
        incompleteIncoming,
        incompleteMerchantCapacity,
        incompleteVillageMetadata,
        invalidVillages,
        totals,
        averages,
        villageResults
    };
}

function formatResourceRedistributionNumber(value) {
    return Number(value).toLocaleString();
}

function createResourceRedistributionGroupMenu(groups, state, onChange) {
    const menu = document.createElement('div');
    menu.className = 'vis_item';
    menu.style.textAlign = 'center';
    menu.appendChild(document.createTextNode(t('resourceRedistribution.displayGroups') + ' '));

    const all = state.groupId ? document.createElement('a') : document.createElement('strong');
    all.className = 'group-menu-item';
    all.textContent = state.groupId
        ? '[' + t('overviewVillages.manualGroupsAllVillages') + ']'
        : '>' + t('overviewVillages.manualGroupsAllVillages') + '<';
    all.href = '#';
    all.addEventListener('click', function (event) {
        event.preventDefault();
        state.groupId = '';
        renderResourceRedistributionGroupMenu(menu, groups, state, onChange);
        onChange();
    });
    menu.appendChild(all);

    groups.forEach(function (group) {
        const selected = state.groupId === group.id;
        const link = selected ? document.createElement('strong') : document.createElement('a');
        link.href = '#';
        link.className = 'group-menu-item';
        link.textContent = selected ? '>' + group.name + '<' : '[' + group.name + ']';
        link.addEventListener('click', function (event) {
            event.preventDefault();
            state.groupId = selected ? '' : group.id;
            renderResourceRedistributionGroupMenu(menu, groups, state, onChange);
            onChange();
        });
        menu.appendChild(document.createTextNode(' '));
        menu.appendChild(link);
    });
    return menu;
}

function renderResourceRedistributionGroupMenu(menu, groups, state, onChange) {
    menu.replaceWith(createResourceRedistributionGroupMenu(groups, state, onChange));
}

function appendResourceRedistributionColumns(table, villages, config, groupState, groups, onConfigChange) {
    table.classList.add('alternating-rows');
    const rows = Array.from(table.querySelectorAll('tbody tr'));
    const villagesById = new Map(villages.map(village => [String(village.id), village]));
    rows.forEach(function (row) {
        const village = villagesById.get(String(row.dataset.resourceRedistributionId || ''));
        const nameCell = row.cells[0];
        if (!village || !nameCell) return;

        const label = village.coords ? village.name + ' (' + village.coords + ')' : village.name;
        const marketUrl = getResourceRedistributionVillageMarketUrl(village.id);
        if (!marketUrl) {
            nameCell.replaceChildren(document.createTextNode(label));
            return;
        }
        const villageLink = nameCell.querySelector('a') || document.createElement('a');
        villageLink.href = marketUrl;
        villageLink.textContent = label;
        nameCell.replaceChildren(villageLink);
    });
    const header = table.createTHead().insertRow();
    const originalColumnCount = rows[0]?.cells.length || 0;
    const columnLabels = [
        t('resourceRedistribution.village'),
        t('resourceRedistribution.resources'),
        t('resourceRedistribution.storage'),
        t('resourceRedistribution.freeMerchants')
    ];
    for (let index = 0; index < Math.max(originalColumnCount, columnLabels.length); index++) {
        const cell = document.createElement('th');
        cell.textContent = columnLabels[index] || '';
        header.appendChild(cell);
    }
    const coinTargetHeader = document.createElement('th');
    coinTargetHeader.textContent = t('resourceRedistribution.coinMintingTarget');
    coinTargetHeader.dataset.resourceRedistributionCoinColumn = 'true';
    coinTargetHeader.hidden = !config.coinMintingModeEnabled;
    header.appendChild(coinTargetHeader);
    rows.forEach(function (row) {
        const village = villagesById.get(String(row.dataset.resourceRedistributionId || ''));
        const cell = row.insertCell();
        cell.dataset.resourceRedistributionCoinColumn = 'true';
        cell.hidden = !config.coinMintingModeEnabled;
        if (!village) return;
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.checked = config.coinMintingTargets.has(String(village.id));
        checkbox.setAttribute('aria-label', t('resourceRedistribution.coinMintingTargetVillage', { village: village.name }));
        checkbox.addEventListener('change', function () {
            if (checkbox.checked) config.coinMintingTargets.add(String(village.id));
            else config.coinMintingTargets.delete(String(village.id));
            onConfigChange();
        });
        cell.appendChild(checkbox);
    });

    function updateGroupVisibility() {
        const activeIds = new Set(groupState.groupId
            ? getOverviewGroupVillageIds(groupState.groupId, villages).map(String)
            : []);
        rows.forEach(function (row) {
            const id = String(row.dataset.resourceRedistributionId || '');
            row.style.display = !groupState.groupId || activeIds.has(id) ? '' : 'none';
        });
    }
    return updateGroupVisibility;
}

function injectResourceRedistributionStyles() {
    if (document.getElementById('resource-redistribution-styles')) return;
    const style = document.createElement('style');
    style.id = 'resource-redistribution-styles';
    style.textContent = [
        '.resource-redistribution-popup{position:fixed;z-index:20000;width:min(960px,96vw);min-width:min(600px,96vw);max-width:96vw;max-height:88vh;overflow:hidden;padding:0;box-sizing:border-box}',
        '.resource-redistribution-resize-handle{position:absolute;top:0;bottom:0;width:6px;cursor:ew-resize;z-index:2;touch-action:none}',
        '.resource-redistribution-resize-handle[data-side=left]{left:0}',
        '.resource-redistribution-resize-handle[data-side=right]{right:0}',
        '.resource-redistribution-popup>.popup_content{max-height:calc(85vh - 42px);overflow-y:auto;overflow-x:hidden;box-sizing:border-box}',
        '.resource-redistribution-heading{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:8px}',
        '.resource-redistribution-status-bar{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:6px 0;flex-wrap:wrap}',
        '.resource-redistribution-output{display:flex;align-items:center;gap:8px;flex:1;min-width:0}',
        '.resource-redistribution-status{display:flex;align-items:center;gap:7px;flex:1;margin:0;padding:6px 9px;min-width:0;background:#f3e5c4;border-left:3px solid #a68a59;border-radius:2px;overflow-wrap:anywhere}',
        '.resource-redistribution-status:before{content:"";flex-shrink:0;width:7px;height:7px;border-radius:50%;background:#8c7043}',
        '.resource-redistribution-settings-state{font-size:12px;color:#8b3f00}',
        '.resource-redistribution-settings-state[hidden]{display:none}',
        '.resource-redistribution-option-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));grid-template-areas:"priority developed distribution" "restrictions developed coin";gap:8px;align-items:start}',
        '.resource-redistribution-option-group{border:1px solid #c3b091;padding:6px 8px;min-width:0}',
        '.resource-redistribution-option-group[data-group=priorityGroup]{grid-area:priority}',
        '.resource-redistribution-option-group[data-group=developedGroup]{grid-area:developed}',
        '.resource-redistribution-option-group[data-group=distributionGroup]{grid-area:distribution}',
        '.resource-redistribution-option-group[data-group=restrictionsGroup]{grid-area:restrictions}',
        '.resource-redistribution-option-group[data-group=coinGroup]{grid-area:coin}',
        '.resource-redistribution-option-group legend{font-weight:bold}',
        '.resource-redistribution-option-group legend[data-title]{cursor:help;text-decoration:underline dotted;text-underline-offset:3px}',
        '.resource-redistribution-auto-warning{padding:6px;background:#fff0c1;border:1px solid #b98c46;margin-top:6px}',
        '.resource-redistribution-auto-warning[hidden]{display:none}',
        '.resource-redistribution-option-row{display:flex;align-items:center;gap:6px;margin-top:6px;flex-wrap:wrap}',
        '.resource-redistribution-number-row{flex-wrap:nowrap}',
        '.resource-redistribution-number-row span{flex:1;min-width:0}',
        '.resource-redistribution-check-row{flex-wrap:nowrap;align-items:flex-start}',
        '.resource-redistribution-check-row input{flex-shrink:0}',
        '.resource-redistribution-option-row input[type=number]{width:72px;flex:0 0 72px;box-sizing:border-box}',
        '.resource-redistribution-delivery-groups{display:flex;gap:10px;flex-wrap:wrap;margin:6px 0 0 22px}',
        '.resource-redistribution-delivery-groups[hidden]{display:none}',
        '.resource-redistribution-preview{margin-top:8px}',
        '.resource-redistribution-offers-warning{display:inline-flex;align-items:center;gap:3px;padding:2px 5px;border:1px solid #bca173;border-radius:3px;background:#f3e5c4;color:#744317;font-weight:bold;cursor:pointer}',
        '.resource-redistribution-offers-warning:disabled{opacity:.5;cursor:default}',
        '.resource-redistribution-offers-icon{width:16px;height:16px;background:' + MARKET_OFFERS_WARNING_BACKGROUND + '}',
        '.resource-redistribution-offers-warning[hidden]{display:none}',
        '.resource-redistribution-preview-section{margin:8px 0}',
        '.resource-redistribution-preview-section-heading{display:flex;align-items:center;justify-content:flex-start;gap:6px;margin:6px 0}',
        '.resource-redistribution-preview-section-heading h4{font-size:13px;margin:0}',
        '.resource-redistribution-section-toggle{display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;padding:0;border:0;background:transparent;cursor:pointer}',
        '.resource-redistribution-section-toggle img{display:block;width:16px;height:16px}',
        '.resource-redistribution-group-option{display:inline-flex;align-items:center;gap:4px}',
        '.resource-redistribution-tabs{display:flex;gap:4px;border-bottom:1px solid #bca173;margin:8px 0 0}',
        '.resource-redistribution-tab{padding:5px 12px;border:1px solid #bca173;border-bottom:0;background:#e4d1aa;color:#603000;font-weight:bold;cursor:pointer}',
        '.resource-redistribution-tab[aria-selected=true]{background:#f5e8ca;color:#000}',
        '.resource-redistribution-tab:disabled{opacity:.5;cursor:default}',
        '.resource-redistribution-panel{padding-top:6px;min-width:0}',
        '.resource-redistribution-panel[hidden]{display:none}',
        '.resource-redistribution-transfers{max-height:60vh;overflow:auto}',
        '.resource-redistribution-transfers-placeholder{margin:0;color:#777;font-style:italic}',
        '.resource-redistribution-table-wrap{max-height:60vh;overflow:auto}',
        '.resource-redistribution-table-wrap thead th{position:sticky;top:0;z-index:1}',
        '.resource-redistribution-table-wrap td:nth-child(2) .nowrap{display:inline-block;margin-right:6px}',
        '.resource-redistribution-table-wrap td:nth-child(3),.resource-redistribution-table-wrap td:nth-child(4){text-align:right;font-variant-numeric:tabular-nums}',
        '.resource-redistribution-transfers table{width:100%}',
        '.resource-redistribution-result-summary{font-weight:bold;margin:6px 0}',
        '.resource-redistribution-select-all,.resource-redistribution-select{margin-left:4px;vertical-align:middle}',
        '.resource-redistribution-actions{display:flex;justify-content:flex-end;gap:6px;flex-wrap:wrap}',
        '.resource-redistribution-actions input{cursor:pointer}',
        '.resource-redistribution-config-actions{display:flex;align-items:center;justify-content:flex-end;gap:8px;margin-top:10px}',
        '@media(max-width:800px){.resource-redistribution-popup{width:96vw}.resource-redistribution-option-grid{grid-template-columns:repeat(2,minmax(0,1fr));grid-template-areas:"priority developed" "restrictions developed" "distribution coin"}}',
        '@media(max-width:500px){.resource-redistribution-option-grid{grid-template-columns:1fr;grid-template-areas:"priority" "developed" "distribution" "restrictions" "coin"}}'
    ].join('');
    document.head.appendChild(style);
}

function getResourceRedistributionMarketError(doc) {
    return doc.querySelector('.error_box .content')?.textContent.replace(/\s+/g, ' ').trim() ||
        doc.querySelector('.error_box')?.textContent.replace(/\s+/g, ' ').trim() || null;
}

function validateResourceRedistributionMarketConfirmation(form, transfer) {
    const readField = name => form.querySelector('input[name="' + name + '"]')?.value;

    if (String(readField('target_id')) !== String(transfer.to.id)) {
        throw new Error(t('resourceRedistribution.marketTargetMismatch'));
    }
    RESOURCE_REDISTRIBUTION_TYPES.forEach(function (resource) {
        if (Number(readField(resource)) !== transfer.resources[resource]) {
            throw new Error(t('resourceRedistribution.marketAmountMismatch'));
        }
    });
    const actionToken = new URL(form.getAttribute('action'), window.location.href).searchParams.get('h');
    if (!readField('h') && !actionToken) throw new Error(t('resourceRedistribution.marketFormInvalid'));
}

function getResourceRedistributionConfirmationSchedule(form) {
    const schedule = parseMarketConfirmationSchedule(form);
    if (!schedule) throw new Error(t('resourceRedistribution.marketScheduleInvalid'));
    return schedule;
}

async function submitResourceRedistributionTransfer(transfer) {
    if (!/^\d+$/.test(String(transfer.from.id)) || !/^\d+$/.test(String(transfer.to.id))) {
        throw new Error(t('resourceRedistribution.marketVillageIdInvalid'));
    }
    const coordsText = String(transfer.to.coords || '').trim();
    const coords = coordsText.match(/^(\d{1,3})\s*\|\s*(\d{1,3})$/);
    const resources = transfer.resources;
    const invalidFields = [];
    if (!coords) invalidFields.push('coords=' + JSON.stringify(transfer.to.coords));
    if (!RESOURCE_REDISTRIBUTION_TYPES.every(resource => Number.isSafeInteger(resources?.[resource]) && resources[resource] >= 0)) {
        invalidFields.push('resources=' + JSON.stringify(resources));
    } else {
        const total = getResourceRedistributionTransferAmount(resources);
        if (!Number.isSafeInteger(total) || total <= 0) invalidFields.push('total=' + total);
    }
    if (invalidFields.length) {
        console.error('[TW Resource Redistribution] Invalid transfer fields:', invalidFields.join(', '), transfer);
        throw new Error(t('resourceRedistribution.marketTransferInvalid') + ' ' + invalidFields.join(', '));
    }
    if (typeof game_data?.link_base_pure !== 'string') {
        throw new Error(t('resourceRedistribution.marketRequestUnavailable'));
    }

    const sourceLinkBase = game_data.link_base_pure.replace(/village=\d+/, 'village=' + transfer.from.id);
    const prepareUrl = new URL(sourceLinkBase + 'market&mode=send&try=confirm_send', window.location.href);
    if (prepareUrl.origin !== window.location.origin || prepareUrl.searchParams.get('village') !== String(transfer.from.id)) {
        throw new Error(t('resourceRedistribution.marketRequestUnavailable'));
    }
    const prepareBody = new URLSearchParams({
        wood: String(resources.wood),
        stone: String(resources.stone),
        iron: String(resources.iron),
        x: coords[1],
        y: coords[2],
        target_type: 'coord',
        input: transfer.to.coords
    });
    const prepareResponse = await fetch(prepareUrl.href, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
        body: prepareBody
    });
    if (!prepareResponse.ok) throw new Error('HTTP ' + prepareResponse.status);

    const prepareDoc = new DOMParser().parseFromString(await prepareResponse.text(), 'text/html');
    const prepareError = getResourceRedistributionMarketError(prepareDoc);
    if (prepareError) throw new Error(prepareError);
    const confirmationForm = prepareDoc.querySelector('#market-confirm-form');
    if (!confirmationForm) throw new Error(t('resourceRedistribution.marketFormInvalid'));
    validateResourceRedistributionMarketConfirmation(confirmationForm, transfer);
    const schedule = getResourceRedistributionConfirmationSchedule(confirmationForm);

    const confirmationUrl = new URL(confirmationForm.getAttribute('action'), prepareUrl.href);
    if (confirmationUrl.origin !== window.location.origin ||
        confirmationUrl.searchParams.get('village') !== String(transfer.from.id) ||
        confirmationUrl.searchParams.get('screen') !== 'market' ||
        confirmationUrl.searchParams.get('action') !== 'send') {
        throw new Error(t('resourceRedistribution.marketFormInvalid'));
    }
    const confirmationBody = new URLSearchParams();
    new FormData(confirmationForm).forEach(function (value, name) {
        if (typeof value === 'string') confirmationBody.append(name, value);
    });

    const sendResponse = await fetch(confirmationUrl.href, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
        body: confirmationBody
    });
    if (!sendResponse.ok) throw new Error('HTTP ' + sendResponse.status);

    const sendDoc = new DOMParser().parseFromString(await sendResponse.text(), 'text/html');
    const sendError = getResourceRedistributionMarketError(sendDoc);
    if (sendError) throw new Error(sendError);
    if (!sendDoc.querySelector('#content_value')) {
        throw new Error(t('resourceRedistribution.marketResponseInvalid'));
    }
    return schedule;
}

function getResourceRedistributionAutoCoinTimerId() {
    return 'resource_redistribution_auto_coin_' + getResourceRedistributionScope();
}

function cancelResourceRedistributionAutoCoinTimer() {
    const timerId = getResourceRedistributionAutoCoinTimerId();
    if (typeof activeTimeouts !== 'undefined' && activeTimeouts[timerId]) {
        clearTimeout(activeTimeouts[timerId]);
        delete activeTimeouts[timerId];
    }
    localStorage.removeItem('endTime_' + timerId);
    localStorage.removeItem('handler_' + timerId);
    localStorage.removeItem('function_' + timerId);
}

function scheduleResourceRedistributionAutoCoin(delayMs) {
    const config = getResourceRedistributionConfig();
    if (!config.coinMintingModeEnabled) return;
    const timerId = getResourceRedistributionAutoCoinTimerId();
    if (localStorage.getItem('endTime_' + timerId)) return;
    if (typeof setHandlerOnTimeOut === 'function') {
        setHandlerOnTimeOut(
            timerId,
            RESOURCE_REDISTRIBUTION_AUTO_COIN_HANDLER,
            [getResourceRedistributionScope()],
            delayMs,
            1000,
            15000
        );
    } else {
        const timeout = setTimeout(() => runResourceRedistributionAutoCoin(), delayMs);
        activeTimeouts[timerId] = timeout;
    }
}

function getResourceRedistributionAutoCoinNextDelayMs(villages, targetIds) {
    const now = typeof Timing !== 'undefined' && typeof Timing.getCurrentServerTime === 'function'
        ? Timing.getCurrentServerTime()
        : Date.now();
    let earliestReturnAtMs = Number.POSITIVE_INFINITY;
    let hasAvailableMerchants = false;

    villages.forEach(function (village) {
        const villageId = String(village.id);
        if (targetIds.has(villageId)) return;
        const snapshot = bqGet('market_transports', villageId);
        if (!snapshot) return;
        const availableMerchants = getResourceRedistributionAvailableMerchantCount(villageId);
        if (availableMerchants > 0) hasAvailableMerchants = true;
        (snapshot.outgoing || []).forEach(function (transport) {
            if ((transport.kind === 'delivery' || transport.kind === 'return') &&
                Number.isFinite(transport.returnAtMs) && transport.returnAtMs > now) {
                earliestReturnAtMs = Math.min(earliestReturnAtMs, transport.returnAtMs);
            }
        });
    });

    if (hasAvailableMerchants || !Number.isFinite(earliestReturnAtMs)) {
        return RESOURCE_REDISTRIBUTION_AUTO_COIN_RETRY_INTERVAL_MS;
    }
    return Math.max(1000, earliestReturnAtMs - now);
}

async function withResourceRedistributionAutoCoinLock(scope, callback) {
    const lockName = 'resource-redistribution-auto-coin-' + scope;
    if (typeof navigator !== 'undefined' && navigator.locks?.request) {
        return navigator.locks.request(lockName, { ifAvailable: true }, lock =>
            lock ? callback(() => true) : undefined
        );
    }

    const lockKey = 'resource_redistribution_auto_coin_lock_' + scope;
    const token = Date.now() + '_' + Math.random().toString(36).slice(2);
    const readLock = () => {
        try {
            return JSON.parse(localStorage.getItem(lockKey) || 'null');
        } catch (error) {
            return null;
        }
    };
    const currentLock = readLock();
    if (currentLock && Number(currentLock.expiresAtMs) > Date.now()) return;

    const writeLease = () => {
        const ownedLock = readLock();
        if (!ownedLock || ownedLock.token !== token) return false;
        localStorage.setItem(lockKey, JSON.stringify({
            token,
            expiresAtMs: Date.now() + RESOURCE_REDISTRIBUTION_AUTO_COIN_LOCK_LEASE_MS
        }));
        return readLock()?.token === token;
    };
    try {
        localStorage.setItem(lockKey, JSON.stringify({
            token,
            expiresAtMs: Date.now() + RESOURCE_REDISTRIBUTION_AUTO_COIN_LOCK_LEASE_MS
        }));
    } catch (error) {
        return;
    }
    if (readLock()?.token !== token) return;

    const renewInterval = setInterval(writeLease, Math.floor(RESOURCE_REDISTRIBUTION_AUTO_COIN_LOCK_LEASE_MS / 3));
    try {
        return await callback(writeLease);
    } finally {
        clearInterval(renewInterval);
        if (readLock()?.token === token) localStorage.removeItem(lockKey);
    }
}

async function runResourceRedistributionAutoCoin(expectedScope) {
    const scope = getResourceRedistributionScope();
    if (resourceRedistributionRunActive || String(expectedScope || scope) !== scope) return;
    return withResourceRedistributionAutoCoinLock(scope, async renewLock => {
        if (resourceRedistributionRunActive) return;
        const config = getResourceRedistributionConfig();
        if (!config.coinMintingModeEnabled || !config.coinMintingTargets.size) return;
        resourceRedistributionRunActive = true;
        const finishLoading = beginGameLoading();
        const finishSidebarActivity = beginResourceRedistributionSidebarActivity();
        let failed = false;
        try {
            const result = await loadResourceRedistributionVillagesWithMetadata();
            const refreshState = getResourceRedistributionRefreshState(scope);
            await refreshResourceRedistributionAfterTransfers(result, refreshState);
            if (result.incompleteVillageMetadata.length) throw new Error(t('resourceRedistribution.testIncompleteVillageMetadata', {
                count: result.incompleteVillageMetadata.length
            }));
            const villageIds = result.villages.map(village => String(village.id));
            const selectedTargetIds = new Set(Array.from(config.coinMintingTargets, String));
            validateResourceRedistributionMarketData(villageIds, villageIds.filter(id => !selectedTargetIds.has(id)));
            const settings = await fetchAndCacheWorldSettings();
            const coinTargetResult = getResourceRedistributionCoinMintingTargets(result.villages, settings, config);
            if (coinTargetResult.error) throw new Error(coinTargetResult.error);
            if (!coinTargetResult.targets.size) throw new Error(t('resourceRedistribution.coinMintingTargetsUnavailable'));

            const simulation = simulateResourceRedistribution(result.villages, Object.assign({}, config, {
                coinMintingResourceTargets: coinTargetResult.targets,
                coinMintingOnly: true
            }));
            if (simulation.invalidVillages.length || simulation.incompleteIncoming.length || simulation.incompleteMerchantCapacity.length) {
                throw new Error(t('resourceRedistribution.coinMintingDataIncomplete'));
            }

            for (const transfer of simulation.transfers) {
                const latestConfig = getResourceRedistributionConfig();
                if (!latestConfig.coinMintingModeEnabled) break;
                if (!renewLock()) {
                    console.warn('[TW Resource Redistribution] Auto-coin lock was lost; stopping this run.');
                    failed = true;
                    break;
                }
                const availableTransport = getResourceRedistributionAvailableTransport(transfer.from.id);
                const amount = getResourceRedistributionTransferAmount(transfer.resources);
                if (availableTransport === null || amount > availableTransport) {
                    throw new Error(t('resourceRedistribution.testInsufficientMerchants', {
                        source: transfer.from.name,
                        required: formatResourceRedistributionNumber(amount),
                        available: formatResourceRedistributionNumber(availableTransport || 0)
                    }));
                }
                setResourceRedistributionSending(true);
                const refreshState = getResourceRedistributionRefreshState(scope);
                refreshState.villageIds.add(String(transfer.from.id));
                refreshState.villageIds.add(String(transfer.to.id));
                refreshState.invalidMarketVillageIds.add(String(transfer.from.id));
                refreshState.invalidMarketVillageIds.add(String(transfer.to.id));
                window.dispatchEvent(new CustomEvent('resource-redistribution-auto-transfer', {
                    detail: { scope, fromId: String(transfer.from.id), toId: String(transfer.to.id) }
                }));
                const schedule = await submitResourceRedistributionTransfer(transfer);
                if (!recordResourceRedistributionMarketTransfer(transfer, schedule)) {
                    throw new Error(t('resourceRedistribution.marketCacheUpdateFailed'));
                }
                refreshState.invalidMarketVillageIds.delete(String(transfer.from.id));
                refreshState.invalidMarketVillageIds.delete(String(transfer.to.id));
                console.info('[TW Resource Redistribution] Auto-coin transfer sent.', {
                    from: transfer.from.id,
                    to: transfer.to.id,
                    resources: transfer.resources
                });
            }
            return getResourceRedistributionAutoCoinNextDelayMs(result.villages, selectedTargetIds);
        } catch (error) {
            failed = true;
            UI.ErrorMessage(error.message || String(error));
            throw error;
        } finally {
            finishSidebarActivity(failed);
            finishLoading();
            resourceRedistributionRunActive = false;
            if (resourceRedistributionSending) {
                setResourceRedistributionSending(false);
                window.dispatchEvent(new CustomEvent('resource-redistribution-auto-transfer-finished', { detail: { scope } }));
            }
        }
    });
}

async function handleResourceRedistributionAutoCoinTimeout(scope) {
    let nextDelayMs = RESOURCE_REDISTRIBUTION_AUTO_COIN_RETRY_INTERVAL_MS;
    try {
        nextDelayMs = await runResourceRedistributionAutoCoin(scope) || nextDelayMs;
    } catch (error) {
        console.warn('[TW Resource Redistribution] Auto-coin run stopped:', error.message || error);
    } finally {
        scheduleResourceRedistributionAutoCoin(nextDelayMs);
    }
}

function initializeResourceRedistributionAutoCoin() {
    const config = getResourceRedistributionConfig();
    if (!config.coinMintingModeEnabled) {
        cancelResourceRedistributionAutoCoinTimer();
        return;
    }
    cancelResourceRedistributionAutoCoinTimer();
    scheduleResourceRedistributionAutoCoin(10000);
}

function startResourceRedistributionAutoCoinNow() {
    cancelResourceRedistributionAutoCoinTimer();
    return runResourceRedistributionAutoCoin(getResourceRedistributionScope())
        .catch(error => console.warn('[TW Resource Redistribution] Auto-coin run stopped:', error.message || error))
        .then(nextDelayMs => scheduleResourceRedistributionAutoCoin(nextDelayMs || RESOURCE_REDISTRIBUTION_AUTO_COIN_RETRY_INTERVAL_MS));
}

if (typeof registerTimeoutHandler === 'function') {
    registerTimeoutHandler(RESOURCE_REDISTRIBUTION_AUTO_COIN_HANDLER, handleResourceRedistributionAutoCoinTimeout);
}

function renderResourceRedistributionTransfersPlaceholder(host) {
    const title = document.createElement('h4');
    title.textContent = t('resourceRedistribution.previewTransfers');
    const message = document.createElement('p');
    message.className = 'resource-redistribution-transfers-placeholder';
    message.textContent = t('resourceRedistribution.transfersPlaceholder');
    host.replaceChildren(title, message);
}

function renderResourceRedistributionSimulation(simulation, container, onSendTransfer, transfersContainer, isPreviewCurrent, isPreviewValid) {
    container.replaceChildren();
    transfersContainer.replaceChildren();
    const createSection = function (key, initiallyExpanded = true) {
        const section = document.createElement('section');
        section.className = 'resource-redistribution-preview-section';
        const sectionHeading = document.createElement('div');
        sectionHeading.className = 'resource-redistribution-preview-section-heading';
        const title = document.createElement('h4');
        title.textContent = t('resourceRedistribution.' + key);
        const content = document.createElement('div');
        content.className = 'resource-redistribution-preview-section-content';
        content.id = 'resource-redistribution-section-' + key;
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'btn resource-redistribution-section-toggle';
        toggle.setAttribute('aria-controls', content.id);
        const toggleIcon = document.createElement('img');
        toggleIcon.src = 'https://dspt.innogamescdn.com/asset/95eda994/graphic//icons/slide_down.png';
        toggle.appendChild(toggleIcon);
        const setExpanded = function (expanded) {
            content.hidden = !expanded;
            const label = t(expanded ? 'button.collapse' : 'button.expand');
            toggleIcon.src = 'https://dspt.innogamescdn.com/asset/95eda994/graphic//icons/slide_' +
                (expanded ? 'up' : 'down') + '.png';
            toggleIcon.alt = label;
            toggle.setAttribute('data-title', label);
            toggle.setAttribute('aria-label', label);
            toggle.setAttribute('aria-expanded', String(expanded));
        };
        toggle.addEventListener('mouseenter', function () { toggleTooltip(toggle, true); });
        toggle.addEventListener('mouseleave', function () { toggleTooltip(toggle, false); });
        setExpanded(initiallyExpanded);
        toggle.addEventListener('click', function () {
            setExpanded(content.hidden);
        });
        sectionHeading.append(title, toggle);
        section.append(sectionHeading, content);
        return { section, content };
    };

    const transferSectionElement = document.createElement('section');
    transferSectionElement.className = 'resource-redistribution-preview-section';
    const transferSection = { section: transferSectionElement, content: transferSectionElement };
    const summarySection = createSection('previewSummary');
    const transferSummary = document.createElement('p');
    transferSummary.className = 'resource-redistribution-result-summary';
    transferSummary.textContent = t('resourceRedistribution.transferSummary', {
        count: simulation.transfers.length,
        sources: new Set(simulation.transfers.map(transfer => String(transfer.from.id))).size,
        destinations: new Set(simulation.transfers.map(transfer => String(transfer.to.id))).size
    });
    transferSection.content.appendChild(transferSummary);

    const summaryTable = document.createElement('table');
    summaryTable.className = 'vis bordered-table alternating-rows';
    const summaryHead = summaryTable.createTHead().insertRow();
    ['resource', 'total', 'average', 'correctedAverage'].forEach(key => {
        const cell = document.createElement('th');
        cell.textContent = t('resourceRedistribution.' + key);
        summaryHead.appendChild(cell);
    });
    const summaryBody = summaryTable.createTBody();
    RESOURCE_REDISTRIBUTION_TYPES.forEach(function (resource) {
        const row = summaryBody.insertRow();
        [
            t('resourceRedistribution.' + resource),
            formatResourceRedistributionNumber(simulation.totals[resource]),
            formatResourceRedistributionNumber(simulation.averages[resource].raw),
            formatResourceRedistributionNumber(simulation.averages[resource].adjusted)
        ].forEach(value => { row.insertCell().textContent = value; });
    });
    summarySection.content.appendChild(summaryTable);

    const transferTable = document.createElement('table');
    transferTable.className = 'vis bordered-table alternating-rows';
    const transferHead = transferTable.createTHead().insertRow();
    ['source', 'destination', 'distance', 'travelTime', 'resources', 'action'].forEach(key => {
        const cell = document.createElement('th');
        cell.textContent = t('resourceRedistribution.' + key);
        transferHead.appendChild(cell);
    });
    const transferBody = transferTable.createTBody();
        const transferRows = [];
        const sendAllButtons = [];
        let sendAllRunning = false;
        let sendAllFailed = false;
        const updateSendAllButtons = function () {
            const hasPendingTransfers = transferRows.some(item => !item.row.classList.contains('resource-redistribution-transfer-sent'));
            sendAllButtons.forEach(button => { button.disabled = sendAllRunning || sendAllFailed || !hasPendingTransfers; });
        };
        const createSendAllRow = function () {
            const row = transferBody.insertRow();
            const cell = row.insertCell();
            cell.colSpan = transferHead.cells.length;
            cell.style.textAlign = 'right';
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'btn';
            button.textContent = t('resourceRedistribution.sendAll');
            button.addEventListener('click', function () {
                if (sendAllRunning || sendAllFailed || !isPreviewCurrent()) return;
                const pending = transferRows.filter(item => !item.row.classList.contains('resource-redistribution-transfer-sent')).length;
                if (!pending) return;
                const sendConfirmed = async function () {
                    if (sendAllRunning || sendAllFailed || !isPreviewCurrent() ||
                        transferRows.filter(item => !item.row.classList.contains('resource-redistribution-transfer-sent')).length !== pending) return;
                    const releaseRefreshProtection = window.PreventRefresh.begin();
                    sendAllRunning = true;
                    updateSendAllButtons();
                    const finishLoading = beginGameLoading();
                    const finishSidebarActivity = beginResourceRedistributionSidebarActivity();
                    let sentCount = 0;
                    let interrupted = false;
                    try {
                        for (const item of transferRows) {
                            if (!isPreviewValid()) {
                                interrupted = true;
                                if (!transfersContainer.isConnected) {
                                    UI.ErrorMessage(t('resourceRedistribution.testFailed', {
                                        completed: sentCount,
                                        total: pending,
                                        error: t('resourceRedistribution.testRecalculateAfterFailure')
                                    }));
                                }
                                break;
                            }
                            if (item.row.classList.contains('resource-redistribution-transfer-sent')) continue;
                            const result = await onSendTransfer(
                                item.transfer,
                                item.index,
                                simulation.transfers.length,
                                item.sendButton,
                                item.row
                            );
                            if (result !== 'sent') {
                                sendAllFailed = result === 'failed';
                                interrupted = true;
                                break;
                            }
                            sentCount++;
                            item.row.remove();
                        }
                        if (!interrupted && sentCount) {
                            UI.SuccessMessage(t('resourceRedistribution.sendAllComplete', { count: sentCount }));
                        }
                    } catch (error) {
                        interrupted = true;
                        throw error;
                    } finally {
                        releaseRefreshProtection();
                        finishSidebarActivity(interrupted);
                        finishLoading();
                        sendAllRunning = false;
                        updateSendAllButtons();
                    }
                };
                UI.ConfirmationBox(
                    t('resourceRedistribution.confirmSendAll', { count: pending }),
                    [{ text: t('button.ok'), confirm: true, callback: sendConfirmed }],
                    'resource_redistribution_send_all',
                    false,
                    true
                );
                const confirmation = document.getElementById('resource_redistribution_send_all');
                if (confirmation?.parentElement?.id === 'fader') {
                    confirmation.parentElement.style.zIndex = '20003';
                }
            });
            cell.appendChild(button);
            sendAllButtons.push(button);
            return row;
        };
        if (simulation.transfers.length) transferBody.appendChild(createSendAllRow());
    simulation.transfers.forEach(function (transfer, index) {
        const row = transferBody.insertRow();
        const travelMinutes = getResourceRedistributionMerchantTravelMinutes(transfer.from, transfer.to, getResourceRedistributionUnitSpeed());
        [
            transfer.from.name,
            transfer.to.name,
            formatResourceRedistributionNumber(Math.round(transfer.distance)),
            travelMinutes === null ? '-' : t('resourceRedistribution.travelTimeValue', {
                hours: Math.floor(Math.ceil(travelMinutes) / 60),
                minutes: Math.ceil(travelMinutes) % 60
            })
        ].forEach(value => { row.insertCell().textContent = value; });
        const resourceCell = row.insertCell();
        RESOURCE_REDISTRIBUTION_TYPES.forEach(function (resource) {
            const value = transfer.resources[resource];
            if (!value) return;
            if (resourceCell.hasChildNodes()) resourceCell.append(' ');
            const resourceAmount = document.createElement('span');
            resourceAmount.className = 'nowrap';
            const resourceName = t('resourceRedistribution.' + resource);
            const resourceIcon = document.createElement('span');
            resourceIcon.className = 'icon header ' + resource;
            resourceIcon.setAttribute('data-title', resourceName.charAt(0).toUpperCase() + resourceName.slice(1));
            resourceIcon.addEventListener('mouseenter', function () { toggleTooltip(resourceIcon, true); });
            resourceIcon.addEventListener('mouseleave', function () { toggleTooltip(resourceIcon, false); });
            const amount = document.createElement('span');
            amount.className = 'res';
            appendResourceRedistributionFormattedNumber(amount, value);
            resourceAmount.append(resourceIcon, amount);
            resourceCell.appendChild(resourceAmount);
        });
        const actionCell = row.insertCell();
        const sendButton = document.createElement('button');
        sendButton.type = 'button';
        sendButton.className = 'btn';
        sendButton.textContent = t('resourceRedistribution.send');
        sendButton.addEventListener('click', function () {
            if (sendAllRunning || !isPreviewCurrent()) return;
            onSendTransfer(transfer, index, simulation.transfers.length, sendButton, row);
        });
        actionCell.appendChild(sendButton);
        transferRows.push({ transfer, index, sendButton, row });
    });
    if (simulation.transfers.length) transferBody.appendChild(createSendAllRow());
    transferSection.content.appendChild(transferTable);
    if (!simulation.transfers.length) {
        const empty = document.createElement('p');
        empty.textContent = t('resourceRedistribution.testNoTransfers');
        transferSection.content.appendChild(empty);
    }

    const remainingVillages = simulation.villageResults.filter(function (village) {
        return RESOURCE_REDISTRIBUTION_TYPES.some(resource => village.excess[resource] > 0 || village.shortage[resource] > 0);
    });
    let remainingSection = null;
    if (remainingVillages.length) {
        const unmetCount = remainingVillages.filter(village =>
            RESOURCE_REDISTRIBUTION_TYPES.some(resource => village.shortage[resource] > 0)
        ).length;
        if (unmetCount) {
            const notice = document.createElement('p');
            notice.className = 'resource-redistribution-auto-warning';
            notice.textContent = t('resourceRedistribution.remainingNotice', { count: unmetCount });
            transferSection.content.insertBefore(notice, transferTable.nextSibling);
        }
        remainingSection = createSection('previewRemaining', false);
        const remainingTable = document.createElement('table');
        remainingTable.className = 'vis bordered-table alternating-rows';
        const remainingHead = remainingTable.createTHead().insertRow();
        ['village', 'unassignedExcess', 'unmetNeed'].forEach(key => {
            const cell = document.createElement('th');
            cell.textContent = t('resourceRedistribution.' + key);
            remainingHead.appendChild(cell);
        });
        const remainingBody = remainingTable.createTBody();
        remainingVillages.forEach(function (village) {
            const row = remainingBody.insertRow();
            row.insertCell().textContent = village.name;
            row.insertCell().textContent = RESOURCE_REDISTRIBUTION_TYPES.map(resource =>
                t('resourceRedistribution.resourceAmount', {
                    resource: t('resourceRedistribution.' + resource),
                    amount: formatResourceRedistributionNumber(village.excess[resource])
                })
            ).join(' / ');
            row.insertCell().textContent = RESOURCE_REDISTRIBUTION_TYPES.map(resource =>
                t('resourceRedistribution.resourceAmount', {
                    resource: t('resourceRedistribution.' + resource),
                    amount: formatResourceRedistributionNumber(village.shortage[resource])
                })
            ).join(' / ');
        });
        remainingSection.content.appendChild(remainingTable);
    }
    transfersContainer.appendChild(transferSection.section);
    container.appendChild(summarySection.section);
    if (remainingSection) container.appendChild(remainingSection.section);
}

function openResourceRedistributionPopup() {
    const existing = document.getElementById('resource-redistribution-popup');
    if (existing) {
        existing.__closePopup();
        return;
    }
    if (typeof SidebarIcons !== 'undefined') SidebarIcons.clearActivity('widget-resource-redistribution-popup');
    injectResourceRedistributionStyles();

    const backdrop = document.createElement('div');
    backdrop.className = 'resource-redistribution-overlay-backdrop';
    backdrop.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;background:rgba(0,0,0,0.5);z-index:20001;display:block;';

    const popup = document.createElement('div');
    popup.id = 'resource-redistribution-popup';
    popup.className = 'popup_style resource-redistribution-popup';
    popup.style.cssText = 'position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);width:min(960px,96vw);max-height:85vh;overflow:hidden;z-index:20002;display:block;box-sizing:border-box;';
    popup.setAttribute('role', 'dialog');
    popup.setAttribute('aria-modal', 'false');

    const heading = document.createElement('div');
    heading.className = 'popup_menu';
    heading.style.cssText = 'font-size:15px;font-weight:bold;';
    heading.appendChild(document.createTextNode(t('resourceRedistribution.title')));
    const refreshButton = document.createElement('a');
    refreshButton.href = '#';
    refreshButton.className = 'resource-redistribution-refresh';
    refreshButton.textContent = t('resourceRedistribution.refresh');
    heading.appendChild(refreshButton);
    const closeButton = document.createElement('a');
    closeButton.href = '#';
    closeButton.textContent = t('button.close');
    closeButton.style.cssText = 'cursor:pointer;font-weight:bold;text-decoration:none;margin-left:auto;flex-shrink:0;';
    closeButton.onclick = event => { event.preventDefault(); closePopup(); };
    heading.appendChild(closeButton);

    const popupContent = document.createElement('div');
    popupContent.className = 'popup_content';

    const status = document.createElement('div');
    status.className = 'resource-redistribution-status';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    status.textContent = t('common.loading');
    const output = document.createElement('div');
    output.className = 'resource-redistribution-output';
    const offersWarning = document.createElement('button');
    offersWarning.type = 'button';
    offersWarning.className = 'resource-redistribution-offers-warning';
    const offersIcon = document.createElement('span');
    offersIcon.className = 'resource-redistribution-offers-icon';
    offersIcon.setAttribute('aria-hidden', 'true');
    const offersCount = document.createElement('span');
    offersWarning.append(offersIcon, offersCount);
    offersWarning.hidden = true;
    output.append(status, offersWarning);
    offersWarning.addEventListener('mouseenter', function () {
        if (typeof toggleTooltip === 'function') toggleTooltip(offersWarning, true);
    });
    offersWarning.addEventListener('mouseleave', function () {
        if (typeof toggleTooltip === 'function') toggleTooltip(offersWarning, false);
    });
    const config = getResourceRedistributionConfig();
    const deliveryOptions = document.createElement('div');
    deliveryOptions.className = 'resource-redistribution-options';

    const groupDeliveryLabel = document.createElement('label');
    groupDeliveryLabel.className = 'resource-redistribution-option-row resource-redistribution-check-row';
    const groupDeliveryCheckbox = document.createElement('input');
    groupDeliveryCheckbox.type = 'checkbox';
    groupDeliveryCheckbox.checked = config.groupDeliveryEnabled;
    groupDeliveryCheckbox.setAttribute('aria-label', t('resourceRedistribution.useGroups'));
    groupDeliveryLabel.append(groupDeliveryCheckbox, document.createTextNode(t('resourceRedistribution.useGroups')));
    deliveryOptions.appendChild(groupDeliveryLabel);

    const groupSelectionHost = document.createElement('div');
    groupSelectionHost.className = 'resource-redistribution-delivery-groups';
    groupSelectionHost.hidden = !config.groupDeliveryEnabled;
    deliveryOptions.appendChild(groupSelectionHost);

    const coinMintingModeLabel = document.createElement('label');
    coinMintingModeLabel.className = 'resource-redistribution-option-row resource-redistribution-check-row';
    const coinMintingModeCheckbox = document.createElement('input');
    coinMintingModeCheckbox.type = 'checkbox';
    coinMintingModeCheckbox.checked = config.coinMintingModeEnabled;
    coinMintingModeCheckbox.setAttribute('aria-label', t('resourceRedistribution.coinMintingMode'));
    coinMintingModeLabel.append(coinMintingModeCheckbox, document.createTextNode(t('resourceRedistribution.coinMintingMode')));
    deliveryOptions.appendChild(coinMintingModeLabel);

    const createNumberOption = function (key, value, min, max, step, onChange) {
        const label = document.createElement('label');
        label.className = 'resource-redistribution-option-row resource-redistribution-number-row';
        const text = document.createElement('span');
        text.textContent = t(key);
        label.appendChild(text);
        const input = document.createElement('input');
        input.type = 'number';
        input.min = String(min);
        input.max = String(max);
        input.step = String(step);
        input.value = String(value());
        input.setAttribute('aria-label', t(key));
        input.addEventListener('change', function () {
            const nextValue = input.value.trim() ? Number(input.value) : NaN;
            if (Number.isFinite(nextValue) && nextValue >= min && nextValue <= max) {
                onChange(nextValue);
            } else {
                input.value = String(value());
            }
        });
        label.appendChild(input);
        return label;
    };

    deliveryOptions.append(
        createNumberOption('resourceRedistribution.lowPoints', () => config.lowPoints, 0, 13000, 10, value => { config.lowPoints = value; }),
        createNumberOption('resourceRedistribution.highPoints', () => config.highPoints, 0, 13000, 10, value => { config.highPoints = value; }),
        createNumberOption('resourceRedistribution.highFarm', () => config.highFarm, 0, 33000, 10, value => { config.highFarm = value; }),
        createNumberOption('resourceRedistribution.builtOutPercent', () => config.builtOutPercent, 0, 100, 1, value => { config.builtOutPercent = value; }),
        createNumberOption('resourceRedistribution.needsMorePercent', () => config.needsMorePercent, 0, 100, 1, value => { config.needsMorePercent = value; })
    );

    const maxTravelLabel = document.createElement('label');
    maxTravelLabel.className = 'resource-redistribution-option-row resource-redistribution-number-row';
    const maxTravelText = document.createElement('span');
    maxTravelText.textContent = t('resourceRedistribution.maxTravelTime');
    maxTravelLabel.appendChild(maxTravelText);
    const maxTravelInput = document.createElement('input');
    maxTravelInput.type = 'number';
    maxTravelInput.min = '0';
    maxTravelInput.max = '168';
    maxTravelInput.step = '0.5';
    maxTravelInput.value = String(config.maxTravelHours);
    maxTravelInput.setAttribute('aria-label', t('resourceRedistribution.maxTravelTime'));
    maxTravelLabel.appendChild(maxTravelInput);
    deliveryOptions.appendChild(maxTravelLabel);

    const optionGrid = document.createElement('div');
    optionGrid.className = 'resource-redistribution-option-grid';
    const createOptionGroup = function (title, hint, elements) {
        const group = document.createElement('fieldset');
        group.className = 'resource-redistribution-option-group';
        group.dataset.group = title;
        const legend = document.createElement('legend');
        legend.textContent = t('resourceRedistribution.' + title);
        if (hint) {
            const description = t('resourceRedistribution.' + hint);
            legend.setAttribute('data-title', description);
            legend.setAttribute('aria-description', description);
            legend.tabIndex = 0;
            legend.addEventListener('mouseenter', function () { toggleTooltip(legend, true); });
            legend.addEventListener('mouseleave', function () { toggleTooltip(legend, false); });
            legend.addEventListener('focus', function () { toggleTooltip(legend, true); });
            legend.addEventListener('blur', function () { toggleTooltip(legend, false); });
        }
        group.appendChild(legend);
        group.append(...elements);
        optionGrid.appendChild(group);
    };
    const numberOptions = Array.from(deliveryOptions.querySelectorAll('label.resource-redistribution-option-row'))
        .filter(label => label.querySelector('input[type="number"]'));
    createOptionGroup('priorityGroup', 'priorityHint', [numberOptions[0]]);
    createOptionGroup('developedGroup', 'developedHint', [numberOptions[1], numberOptions[2], numberOptions[3]]);
    createOptionGroup('distributionGroup', 'distributionHint', [numberOptions[4]]);
    createOptionGroup('restrictionsGroup', 'routingHint', [maxTravelLabel, groupDeliveryLabel, groupSelectionHost]);
    const autoCoinInfo = document.createElement('div');
    autoCoinInfo.className = 'resource-redistribution-auto-warning';
    const autoCoinSelection = document.createElement('div');
    autoCoinInfo.appendChild(autoCoinSelection);
    createOptionGroup('coinGroup', 'coinHint', [coinMintingModeLabel, autoCoinInfo]);
    deliveryOptions.appendChild(optionGrid);

    const tableWrapper = document.createElement('div');
    tableWrapper.className = 'resource-redistribution-table-wrap';
    const previewHost = document.createElement('div');
    previewHost.className = 'resource-redistribution-preview';
    const transfersHost = document.createElement('div');
    transfersHost.className = 'resource-redistribution-transfers';
    renderResourceRedistributionTransfersPlaceholder(transfersHost);
    const groupMenuHost = document.createElement('div');
    groupMenuHost.className = 'resource-redistribution-group-menu';
    const saveButton = document.createElement('input');
    saveButton.type = 'button';
    saveButton.className = 'btn';
    saveButton.value = t('button.save');
    const calculateButton = document.createElement('input');
    calculateButton.type = 'button';
    calculateButton.className = 'btn';
    calculateButton.value = t('resourceRedistribution.calculate');
    const settingsState = document.createElement('div');
    settingsState.className = 'resource-redistribution-settings-state';
    settingsState.setAttribute('aria-live', 'polite');
    const actions = document.createElement('div');
    actions.className = 'resource-redistribution-actions';
    actions.append(calculateButton);
    const statusBar = document.createElement('div');
    statusBar.className = 'resource-redistribution-status-bar';
    statusBar.append(output, actions);
    const savedAutoState = document.createElement('div');
    savedAutoState.className = 'resource-redistribution-auto-warning';
    const tabs = document.createElement('div');
    tabs.className = 'resource-redistribution-tabs';
    tabs.setAttribute('role', 'tablist');
    const configTab = document.createElement('button');
    configTab.type = 'button';
    configTab.className = 'resource-redistribution-tab';
    configTab.id = 'resource-redistribution-config-tab';
    configTab.textContent = t('resourceRedistribution.options');
    configTab.setAttribute('role', 'tab');
    configTab.setAttribute('aria-controls', 'resource-redistribution-config-panel');
    const villagesTab = document.createElement('button');
    villagesTab.type = 'button';
    villagesTab.className = 'resource-redistribution-tab';
    villagesTab.id = 'resource-redistribution-villages-tab';
    villagesTab.textContent = t('resourceRedistribution.villagesTab');
    villagesTab.setAttribute('role', 'tab');
    villagesTab.setAttribute('aria-controls', 'resource-redistribution-villages-panel');
    const transfersTab = document.createElement('button');
    transfersTab.type = 'button';
    transfersTab.className = 'resource-redistribution-tab';
    transfersTab.id = 'resource-redistribution-transfers-tab';
    transfersTab.textContent = t('resourceRedistribution.transfersTab');
    transfersTab.setAttribute('role', 'tab');
    transfersTab.setAttribute('aria-controls', 'resource-redistribution-transfers-panel');
    transfersTab.disabled = true;
    tabs.append(configTab, villagesTab, transfersTab);
    const configPanel = document.createElement('div');
    configPanel.className = 'resource-redistribution-panel';
    configPanel.id = 'resource-redistribution-config-panel';
    configPanel.setAttribute('role', 'tabpanel');
    configPanel.setAttribute('aria-labelledby', configTab.id);
    const configActions = document.createElement('div');
    configActions.className = 'resource-redistribution-config-actions';
    configActions.append(settingsState, saveButton);
    configPanel.append(deliveryOptions, configActions);
    const villagesPanel = document.createElement('div');
    villagesPanel.className = 'resource-redistribution-panel';
    villagesPanel.id = 'resource-redistribution-villages-panel';
    villagesPanel.setAttribute('role', 'tabpanel');
    villagesPanel.setAttribute('aria-labelledby', villagesTab.id);
    villagesPanel.append(groupMenuHost, tableWrapper);
    const transfersPanel = document.createElement('div');
    transfersPanel.className = 'resource-redistribution-panel';
    transfersPanel.id = 'resource-redistribution-transfers-panel';
    transfersPanel.setAttribute('role', 'tabpanel');
    transfersPanel.setAttribute('aria-labelledby', transfersTab.id);
    transfersPanel.append(transfersHost, previewHost);
    const selectTab = function (tab) {
        [[configTab, configPanel], [villagesTab, villagesPanel], [transfersTab, transfersPanel]].forEach(function ([item, panel]) {
            const selected = item === tab;
            panel.hidden = !selected;
            item.setAttribute('aria-selected', String(selected));
            item.tabIndex = selected ? 0 : -1;
        });
    };
    configTab.addEventListener('click', function () { selectTab(configTab); });
    villagesTab.addEventListener('click', function () { selectTab(villagesTab); });
    transfersTab.addEventListener('click', function () { selectTab(transfersTab); });
    tabs.addEventListener('keydown', function (event) {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const available = [configTab, villagesTab, transfersTab].filter(tab => !tab.disabled);
        const index = available.indexOf(document.activeElement);
        const next = event.key === 'Home' ? available[0] : event.key === 'End' ? available[available.length - 1] :
            available[(index + (event.key === 'ArrowRight' ? 1 : available.length - 1)) % available.length];
        selectTab(next);
        next.focus();
    });
    selectTab(villagesTab);
    popupContent.append(statusBar, savedAutoState, tabs, configPanel, villagesPanel, transfersPanel);
    popup.append(heading, popupContent);

    ['left', 'right'].forEach(function (side) {
        const handle = document.createElement('div');
        handle.className = 'resource-redistribution-resize-handle';
        handle.dataset.side = side;
        handle.addEventListener('pointerdown', function (event) {
            event.preventDefault();
            handle.setPointerCapture(event.pointerId);
            const startX = event.clientX;
            const startWidth = popup.getBoundingClientRect().width;
            const maxWidth = window.innerWidth * 0.96;
            const minWidth = Math.min(600, maxWidth);
            const onMove = function (moveEvent) {
                // The popup is centered, so each edge moves half the width change.
                const delta = (moveEvent.clientX - startX) * (side === 'right' ? 2 : -2);
                popup.style.width = Math.round(Math.max(minWidth, Math.min(maxWidth, startWidth + delta))) + 'px';
            };
            const onEnd = function () {
                handle.removeEventListener('pointermove', onMove);
                handle.removeEventListener('pointerup', onEnd);
                handle.removeEventListener('pointercancel', onEnd);
            };
            handle.addEventListener('pointermove', onMove);
            handle.addEventListener('pointerup', onEnd);
            handle.addEventListener('pointercancel', onEnd);
        });
        popup.appendChild(handle);
    });

    const popupWidthKey = 'resource_redistribution_popup_width_' + getResourceRedistributionScope();
    const savedPopupWidth = Number(localStorage.getItem(popupWidthKey));
    // CSS min/max-width clamp the restored value, so it is stored unclamped.
    if (Number.isFinite(savedPopupWidth) && savedPopupWidth > 0) popup.style.width = savedPopupWidth + 'px';
    backdrop.appendChild(popup);
    document.body.appendChild(backdrop);

    let unregisterEscape = null;
    let widthObserver = null;
    let widthSaveTimer = null;
    let onAutoTransfer = null;
    let onAutoTransferFinished = null;
    let onSendStateChanged = null;
    let onRefreshState = null;
    const closePopup = function () {
        if (unregisterEscape) {
            unregisterEscape();
            unregisterEscape = null;
        }
        if (widthObserver) widthObserver.disconnect();
        if (onAutoTransfer) window.removeEventListener('resource-redistribution-auto-transfer', onAutoTransfer);
        if (onAutoTransferFinished) window.removeEventListener('resource-redistribution-auto-transfer-finished', onAutoTransferFinished);
        if (onSendStateChanged) window.removeEventListener('resource-redistribution-send-state', onSendStateChanged);
        if (onRefreshState) window.removeEventListener('resource-redistribution-refresh-state', onRefreshState);
        clearTimeout(widthSaveTimer);
        backdrop.remove();
    };
    popup.__closePopup = closePopup;
    if (typeof ResizeObserver === 'function') {
        widthObserver = new ResizeObserver(function () {
            clearTimeout(widthSaveTimer);
            widthSaveTimer = setTimeout(function () {
                // Only a user drag leaves a px inline width; the default is a CSS min() expression.
                if (/px$/.test(popup.style.width)) safeLocalStorageSet(popupWidthKey, String(parseFloat(popup.style.width)));
            }, 300);
        });
        widthObserver.observe(popup);
    }
    if (typeof registerPopupEscapeHandler === 'function') {
        unregisterEscape = registerPopupEscapeHandler(closePopup);
    }
    backdrop.addEventListener('mousedown', function (event) {
        if (event.target === backdrop) closePopup();
    });

    let villagesForSimulation = [];
    let villagesTable = null;
    let metadataIncomplete = false;
    let incompleteVillageNames = [];
    let initialLoadComplete = false;
    const refreshState = getResourceRedistributionRefreshState(getResourceRedistributionScope());
    const affectedVillageIds = refreshState.villageIds;
    let settingsRevision = 0;
    let previewRevision = null;
    let savedAutoMode = config.coinMintingModeEnabled;
    let savedAutoCount = config.coinMintingTargets.size;
    const serializeSettings = () => JSON.stringify({
        lowPoints: config.lowPoints,
        highPoints: config.highPoints,
        highFarm: config.highFarm,
        builtOutPercent: config.builtOutPercent,
        needsMorePercent: config.needsMorePercent,
        groupDeliveryEnabled: config.groupDeliveryEnabled,
        groupIds: Array.from(config.groupIds).sort(),
        coinMintingModeEnabled: config.coinMintingModeEnabled,
        coinMintingTargets: Array.from(config.coinMintingTargets).sort(),
        maxTravelHours: config.maxTravelHours
    });
    let savedSettings = serializeSettings();
    let hasUnsavedChanges = false;
    const updateCalculateButton = function () {
        calculateButton.disabled = hasUnsavedChanges || resourceRedistributionSending;
        refreshButton.setAttribute('aria-disabled', String(resourceRedistributionRunActive || resourceRedistributionSending));
    };
    const updateSettingsState = function (pendingInput = false) {
        hasUnsavedChanges = pendingInput || serializeSettings() !== savedSettings;
        settingsState.hidden = !hasUnsavedChanges;
        settingsState.textContent = hasUnsavedChanges ? t('resourceRedistribution.unsavedChanges') : '';
        configTab.textContent = t('resourceRedistribution.options') + (hasUnsavedChanges ? ' *' : '');
        configTab.setAttribute('aria-label', t('resourceRedistribution.options') +
            (hasUnsavedChanges ? ' - ' + t('resourceRedistribution.unsavedChanges') : ''));
        calculateButton.title = hasUnsavedChanges ? t('resourceRedistribution.unsavedChanges') : '';
        autoCoinInfo.hidden = !config.coinMintingModeEnabled && !savedAutoMode;
        savedAutoState.textContent = t(savedAutoMode
            ? 'resourceRedistribution.autoCoinSavedEnabled'
            : 'resourceRedistribution.autoCoinSavedDisabled', { count: savedAutoCount });
        savedAutoState.hidden = !savedAutoMode;
        autoCoinSelection.textContent = t('resourceRedistribution.autoCoinSelection', {
            count: config.coinMintingTargets.size
        });
        updateCalculateButton();
    };
    const resetPreview = function () {
        const moveFocus = document.activeElement === transfersTab || transfersPanel.contains(document.activeElement);
        const showingTransfers = !transfersPanel.hidden;
        previewRevision = null;
        previewHost.replaceChildren();
        renderResourceRedistributionTransfersPlaceholder(transfersHost);
        transfersTab.textContent = t('resourceRedistribution.transfersTab');
        transfersTab.disabled = true;
        if (showingTransfers) selectTab(villagesTab);
        if (moveFocus) villagesTab.focus();
    };
    const markSettingsChanged = function (pendingInput = false) {
        settingsRevision++;
        if (previewRevision !== null) {
            resetPreview();
            offersWarning.hidden = true;
            status.textContent = t('resourceRedistribution.previewOutdated');
        }
        updateSettingsState(pendingInput);
    };
    onAutoTransfer = function (event) {
        if (event.detail?.scope !== getResourceRedistributionScope()) return;
        if (event.detail.fromId && event.detail.toId) {
            affectedVillageIds.add(String(event.detail.fromId));
            affectedVillageIds.add(String(event.detail.toId));
        } else {
            refreshState.refreshAllMarkets = true;
        }
        settingsRevision++;
        resetPreview();
        offersWarning.hidden = true;
        updateCalculateButton();
        status.textContent = t('resourceRedistribution.autoTransferRefresh');
    };
    onAutoTransferFinished = function (event) {
        if (event.detail?.scope === getResourceRedistributionScope()) updateCalculateButton();
    };
    onSendStateChanged = function () { updateCalculateButton(); };
    window.addEventListener('resource-redistribution-auto-transfer', onAutoTransfer);
    window.addEventListener('resource-redistribution-auto-transfer-finished', onAutoTransferFinished);
    window.addEventListener('resource-redistribution-send-state', onSendStateChanged);
    updateSettingsState();
    deliveryOptions.addEventListener('change', function () { markSettingsChanged(); });
    deliveryOptions.addEventListener('input', function (event) {
        if (event.target.type === 'number') markSettingsChanged(true);
    });
    const getMarketDataVillageNames = villageIds => {
        const villageInfo = getResourceRedistributionVillageInfo();
        return villageIds.map(function (villageId) {
            const village = villagesForSimulation.find(item => String(item.id) === String(villageId));
            return village?.name || villageInfo.get(String(villageId))?.name || String(villageId);
        });
    };
    const renderMarketDataUpdateAction = function (villageIds, messageKey) {
        status.replaceChildren(document.createTextNode(t(messageKey, {
            villages: getMarketDataVillageNames(villageIds).join(', ')
        })));
        status.appendChild(document.createTextNode(' '));
        const updateLink = document.createElement('a');
        updateLink.href = '#';
        updateLink.textContent = t('resourceRedistribution.marketDataUpdate');
        updateLink.addEventListener('click', function (event) {
            event.preventDefault();
            runMarketRefresh(villageIds.map(String));
        });
        status.appendChild(updateLink);
    };
    const getVillagesWithOffersIds = () => getResourceRedistributionStaleOfferVillageIds(villagesForSimulation);
    const updateOffersWarning = function () {
        const villageIds = getVillagesWithOffersIds();
        const tooltip = t('resourceRedistribution.offersWarning', { count: villageIds.length });
        offersCount.textContent = String(villageIds.length);
        offersWarning.setAttribute('data-title', tooltip);
        offersWarning.setAttribute('aria-label', tooltip);
        offersWarning.hidden = !villageIds.length;
    };
    coinMintingModeCheckbox.addEventListener('change', function () {
        config.coinMintingModeEnabled = coinMintingModeCheckbox.checked;
        villagesTable?.querySelectorAll('[data-resource-redistribution-coin-column]').forEach(function (cell) {
            cell.hidden = !config.coinMintingModeEnabled;
        });
    });
    groupDeliveryCheckbox.addEventListener('change', function () {
        config.groupDeliveryEnabled = groupDeliveryCheckbox.checked;
        groupSelectionHost.hidden = !config.groupDeliveryEnabled;
    });
    maxTravelInput.addEventListener('change', function () {
        const value = maxTravelInput.value.trim() ? Number(maxTravelInput.value) : NaN;
        if (Number.isFinite(value) && value >= 0 && value <= 168) {
            config.maxTravelHours = value;
        } else {
            maxTravelInput.value = String(config.maxTravelHours);
        }
    });
    const groupState = { groupId: '' };
    const applyVillageResult = function (result) {
        if (!popup.isConnected) return;
        const villages = result.villages;
        villagesForSimulation = villages;
        metadataIncomplete = result.incompleteVillageMetadata.length > 0;
        incompleteVillageNames = result.incompleteVillageMetadata;
        villagesTable = result.table;
        updateResourceRedistributionMerchantCells(villagesTable);
        const groups = typeof getOverviewAllGroups === 'function' ? getOverviewAllGroups() : [];
        groupSelectionHost.replaceChildren();
        if (!groups.length) {
            const noGroups = document.createElement('span');
            noGroups.textContent = t('resourceRedistribution.noGroups');
            groupSelectionHost.appendChild(noGroups);
        } else {
            groups.forEach(function (group) {
                const label = document.createElement('label');
                label.className = 'resource-redistribution-group-option';
                const checkbox = document.createElement('input');
                checkbox.type = 'checkbox';
                checkbox.checked = config.groupIds.has(String(group.id));
                checkbox.addEventListener('change', function () {
                    if (checkbox.checked) config.groupIds.add(String(group.id));
                    else config.groupIds.delete(String(group.id));
                });
                label.append(checkbox, document.createTextNode(group.name));
                groupSelectionHost.appendChild(label);
            });
        }
        const updateGroupVisibility = appendResourceRedistributionColumns(result.table, villages, config, groupState, groups, markSettingsChanged);
        groupMenuHost.replaceChildren(createResourceRedistributionGroupMenu(groups, groupState, updateGroupVisibility));
        tableWrapper.replaceChildren(result.table);
        updateGroupVisibility();
    };
    const finishInitialLoading = beginGameLoading();
    onRefreshState = function (event) {
        const detail = event.detail || {};
        updateCalculateButton();
        if (detail.active) {
            status.textContent = detail.message;
        } else if (detail.result) {
            applyVillageResult(detail.result);
            updateOffersWarning();
            status.textContent = t('resourceRedistribution.marketDataRefreshed');
        } else if (detail.incompleteVillageIds) {
            renderMarketDataUpdateAction(detail.incompleteVillageIds, 'resourceRedistribution.marketDataRefreshFailed');
        } else {
            status.textContent = detail.message;
        }
    };
    window.addEventListener('resource-redistribution-refresh-state', onRefreshState);
    if (resourceRedistributionActiveRefreshMessage) status.textContent = resourceRedistributionActiveRefreshMessage;
    const finishInitialSidebarActivity = beginResourceRedistributionSidebarActivity();
    let initialLoadFailed = false;
    const initialLoadPromise = loadResourceRedistributionVillagesWithMetadata().then(function (result) {
        initialLoadFailed = result.incompleteVillageMetadata.length > 0;
        if (!popup.isConnected) return;
        applyVillageResult(result);
        status.textContent = resourceRedistributionActiveRefreshMessage
            ? resourceRedistributionActiveRefreshMessage
            : result.incompleteVillageMetadata.length
            ? t('resourceRedistribution.incompleteVillageMetadata', {
                villages: result.incompleteVillageMetadata.join(', ')
            })
            : result.villages.length ? t('resourceRedistribution.ready') : t('resourceRedistribution.noVillages');
    }).catch(function (error) {
        initialLoadFailed = true;
        console.warn('[TW Resource Redistribution] Could not load overview data:', error);
        if (!popup.isConnected) return;
        status.textContent = t('resourceRedistribution.loadError');
    }).finally(function () {
        finishInitialSidebarActivity(initialLoadFailed);
        finishInitialLoading();
        initialLoadComplete = true;
    });

    const runMarketRefresh = async function (onlyVillageIds) {
        if (resourceRedistributionRunActive || resourceRedistributionSending) return;
        const isPartial = Array.isArray(onlyVillageIds);
        resourceRedistributionRunActive = true;
        updateCalculateButton();
        resetPreview();
        offersWarning.hidden = true;
        publishResourceRedistributionRefreshState({ active: true, message: t('resourceRedistribution.marketDataRefreshing') });
        const finishLoading = beginGameLoading();
        const finishSidebarActivity = beginResourceRedistributionSidebarActivity();
        let failed = false;
        try {
            await initialLoadPromise;
            const result = await loadResourceRedistributionVillagesWithMetadata();
            await refreshResourceRedistributionMarkets(result, refreshState, function (done, total) {
                publishResourceRedistributionRefreshState({
                    active: true,
                    message: t('resourceRedistribution.marketDataRefreshProgress', { done, total })
                });
            }, onlyVillageIds);
            // A partial refresh leaves current-village resources to the next calculation.
            if (!isPartial) {
                const currentId = String(game_data?.village?.id || '');
                if (currentId) affectedVillageIds.add(currentId);
                await refreshResourceRedistributionCurrentResources(result);
            }
            if (result.incompleteVillageMetadata.length) {
                throw new Error(t('resourceRedistribution.testIncompleteVillageMetadata', {
                    count: result.incompleteVillageMetadata.length
                }));
            }
            if (!isPartial) affectedVillageIds.clear();
            publishResourceRedistributionRefreshState({ active: false, result: result });
        } catch (error) {
            failed = true;
            console.error('[TW Resource Redistribution] Full refresh failed:', error);
            publishResourceRedistributionRefreshState({
                active: false,
                message: error.message || String(error),
                incompleteVillageIds: Array.isArray(error.incompleteVillageIds) ? error.incompleteVillageIds : null
            });
            UI.ErrorMessage(error.message || String(error));
        } finally {
            resourceRedistributionRunActive = false;
            updateCalculateButton();
            window.dispatchEvent(new Event('resource-redistribution-send-state'));
            finishSidebarActivity(failed);
            finishLoading();
        }
    };
    refreshButton.addEventListener('click', function (event) {
        event.preventDefault();
        runMarketRefresh();
    });

    saveButton.addEventListener('click', function () {
        if (config.coinMintingModeEnabled && !window.confirm(t('resourceRedistribution.confirmAutoCoinSave', {
            count: config.coinMintingTargets.size
        }))) return;
        const saved = safeLocalStorageSet(getResourceRedistributionConfigKey(), serializeSettings());
        status.textContent = t(saved ? 'resourceRedistribution.saved' : 'resourceRedistribution.saveError');
        if (saved) {
            savedSettings = serializeSettings();
            savedAutoMode = config.coinMintingModeEnabled;
            savedAutoCount = config.coinMintingTargets.size;
            updateSettingsState();
            if (config.coinMintingModeEnabled) {
                if (previewRevision !== null) {
                    markSettingsChanged();
                    status.textContent = t('resourceRedistribution.savedPreviewOutdated');
                }
                startResourceRedistributionAutoCoinNow().finally(function () {
                    if (popup.isConnected) updateCalculateButton();
                });
            } else {
                cancelResourceRedistributionAutoCoinTimer();
            }
            updateCalculateButton();
        }
    });

    let previewedTransfers = 0;
    let completedTransfers = 0;
    const notifyClosedPopupFailure = function () {
        if (!popup.isConnected) {
            UI.ErrorMessage(t('resourceRedistribution.testFailed', {
                completed: completedTransfers,
                total: previewedTransfers,
                error: t('resourceRedistribution.testRecalculateAfterFailure')
            }));
        }
    };

    const sendPreviewTransfer = function (transfer, index, total, sendButton, row) {
        if (resourceRedistributionRunActive || sendButton.disabled) {
            notifyClosedPopupFailure();
            return Promise.resolve('blocked');
        }
        resourceRedistributionRunActive = true;
        sendButton.disabled = true;
        const availableTransport = getResourceRedistributionAvailableTransport(transfer.from.id);
        const amount = getResourceRedistributionTransferAmount(transfer.resources);
        if (availableTransport === null || amount > availableTransport) {
            resourceRedistributionRunActive = false;
            sendButton.disabled = false;
            status.textContent = t('resourceRedistribution.testInsufficientMerchants', {
                source: transfer.from.name,
                required: formatResourceRedistributionNumber(amount),
                available: formatResourceRedistributionNumber(availableTransport || 0)
            });
            notifyClosedPopupFailure();
            return Promise.resolve('blocked');
        }

        return new Promise(function (resolve) {
            let settled = false;
            const finish = function (result) {
                if (settled) return;
                settled = true;
                resourceRedistributionRunActive = false;
                setResourceRedistributionSending(false);
                window.dispatchEvent(new Event('resource-redistribution-send-state'));
                resolve(result);
            };
            const sendTransfer = function () {
                const finishLoading = beginGameLoading();
                const finishSidebarActivity = beginResourceRedistributionSidebarActivity();
                let failed = false;
                affectedVillageIds.add(String(transfer.from.id));
                affectedVillageIds.add(String(transfer.to.id));
                refreshState.invalidMarketVillageIds.add(String(transfer.from.id));
                refreshState.invalidMarketVillageIds.add(String(transfer.to.id));
                setResourceRedistributionSending(true);
                offersWarning.hidden = true;
                window.dispatchEvent(new Event('resource-redistribution-send-state'));
                status.textContent = t('resourceRedistribution.testSending', {
                    current: completedTransfers + 1,
                    total: previewedTransfers
                });
                submitResourceRedistributionTransfer(transfer).then(function (schedule) {
                    completedTransfers++;
                    sendButton.textContent = t('resourceRedistribution.sent');
                    row.classList.add('resource-redistribution-transfer-sent');
                    if (!recordResourceRedistributionMarketTransfer(transfer, schedule)) {
                        throw new Error(t('resourceRedistribution.marketCacheUpdateFailed'));
                    }
                    refreshState.invalidMarketVillageIds.delete(String(transfer.from.id));
                    refreshState.invalidMarketVillageIds.delete(String(transfer.to.id));
                    updateResourceRedistributionMerchantCells(villagesTable);
                    status.textContent = completedTransfers === previewedTransfers
                        ? t('resourceRedistribution.testComplete', { completed: completedTransfers })
                        : t('resourceRedistribution.testTransferSent', {
                            completed: completedTransfers,
                            total: previewedTransfers
                        });
                    finish('sent');
                }).catch(function (error) {
                    failed = true;
                    console.error('[TW Resource Redistribution] Transfer failed:', error);
                    transfersHost.querySelectorAll('button').forEach(button => { button.disabled = true; });
                    previewHost.querySelectorAll('button').forEach(button => { button.disabled = true; });
                    status.textContent = t('resourceRedistribution.testFailed', {
                        completed: completedTransfers,
                        total: previewedTransfers,
                        error: error.message || String(error)
                    }) + ' ' + t('resourceRedistribution.testRecalculateAfterFailure');
                    notifyClosedPopupFailure();
                    finish('failed');
                }).finally(function () {
                    finishSidebarActivity(failed);
                    finishLoading();
                });
            };
            sendTransfer();
        });
    };

    offersWarning.addEventListener('click', function (event) {
        event.preventDefault();
        if (typeof toggleTooltip === 'function') toggleTooltip(offersWarning, false);
        const villageIds = getVillagesWithOffersIds();
        if (resourceRedistributionRunActive || !villageIds.length) return;
        resourceRedistributionRunActive = true;
        const finishLoading = beginGameLoading();
        const finishSidebarActivity = beginResourceRedistributionSidebarActivity();
        let failedRefresh = false;
        offersWarning.disabled = true;
        status.textContent = t('resourceRedistribution.offersRefreshing');
        refreshResourceRedistributionOwnOffers(villagesForSimulation).then(function () {
            resetPreview();
            previewedTransfers = 0;
            completedTransfers = 0;
            updateOffersWarning();
            status.textContent = t('resourceRedistribution.offersRefreshed');
        }).catch(function (error) {
            failedRefresh = true;
            console.error('[TW Resource Redistribution] Offer villages refresh failed:', error);
            status.textContent = t('resourceRedistribution.offersRefreshFailed', { count: villageIds.length });
        }).finally(function () {
            finishSidebarActivity(failedRefresh);
            finishLoading();
            resourceRedistributionRunActive = false;
            offersWarning.disabled = false;
            updateCalculateButton();
        });
    });

    calculateButton.addEventListener('click', function () {
        if (hasUnsavedChanges || resourceRedistributionSending) return;
        if (resourceRedistributionRunActive) {
            status.textContent = t('resourceRedistribution.busy');
            return;
        }
        resourceRedistributionRunActive = true;
        const finishLoading = beginGameLoading();
        const finishSidebarActivity = beginResourceRedistributionSidebarActivity();
        let failed = false;
        let cancelled = false;
        resetPreview();
        const calculationRevision = settingsRevision;
        const waitForInitialLoad = !initialLoadComplete;
        const finish = function (message, isError = false, isCancelled = false) {
            failed = isError;
            cancelled = isCancelled;
            resourceRedistributionRunActive = false;
            updateCalculateButton();
            status.textContent = message;
        };
        offersWarning.hidden = true;
        status.textContent = t('resourceRedistribution.testReadingMarket');
        Promise.resolve().then(async function () {
            await initialLoadPromise;
            if (!popup.isConnected) {
                finish('', false, true);
                return;
            }
            if (calculationRevision !== settingsRevision) {
                finish(t('resourceRedistribution.previewOutdated'), false, true);
                return;
            }
            if (!waitForInitialLoad || !villagesForSimulation.length || affectedVillageIds.size || refreshState.refreshAllMarkets) {
                const result = await loadResourceRedistributionVillagesWithMetadata();
                if (calculationRevision !== settingsRevision) {
                    finish(t('resourceRedistribution.previewOutdated'), false, true);
                    return;
                }
                await refreshResourceRedistributionAfterTransfers(result, refreshState);
                if (!popup.isConnected) {
                    finish('', false, true);
                    return;
                }
                if (calculationRevision !== settingsRevision) {
                    finish(t('resourceRedistribution.previewOutdated'), false, true);
                    return;
                }
                applyVillageResult(result);
            }
            if (!villagesForSimulation.length) {
                finish(t('resourceRedistribution.noVillages'));
                return;
            }
            if (metadataIncomplete) {
                finish(t('resourceRedistribution.testIncompleteVillageMetadata', {
                    count: incompleteVillageNames.length
                }), true);
                return;
            }
            const villageIds = villagesForSimulation.map(village => String(village.id));
            validateResourceRedistributionMarketData(villageIds, villageIds);
            updateResourceRedistributionMerchantCells(villagesTable);
            const simulationConfig = Object.assign({}, config, {
                groupIds: new Set(config.groupIds),
                coinMintingTargets: new Set(config.coinMintingTargets),
                coinMintingResourceTargets: new Map()
            });
            if (simulationConfig.coinMintingModeEnabled && simulationConfig.coinMintingTargets.size) {
                const settings = await fetchAndCacheWorldSettings();
                if (!popup.isConnected) {
                    finish('', false, true);
                    return;
                }
                if (calculationRevision !== settingsRevision) {
                    finish(t('resourceRedistribution.previewOutdated'), false, true);
                    return;
                }
                const coinTargetResult = getResourceRedistributionCoinMintingTargets(villagesForSimulation, settings, simulationConfig);
                if (coinTargetResult.error) {
                    finish(coinTargetResult.error, true);
                    return;
                }
                simulationConfig.coinMintingResourceTargets = coinTargetResult.targets;
            }
            const simulation = simulateResourceRedistribution(villagesForSimulation, simulationConfig);
            if (simulation.incompleteVillageMetadata.length) {
                finish(t('resourceRedistribution.testIncompleteVillageMetadata', {
                    count: simulation.incompleteVillageMetadata.length
                }), true);
                return;
            }
            if (simulation.invalidVillages.length) {
                finish(t('resourceRedistribution.testInvalidVillages', {
                    count: simulation.invalidVillages.length
                }), true);
                return;
            }
            if (simulation.incompleteIncoming.length) {
                finish(t('resourceRedistribution.testIncompleteIncoming', {
                    count: simulation.incompleteIncoming.length
                }), true);
                return;
            }
            if (simulation.incompleteMerchantCapacity.length) {
                finish(t('resourceRedistribution.testIncompleteMerchantCapacity', {
                    count: simulation.incompleteMerchantCapacity.length
                }), true);
                return;
            }
            affectedVillageIds.clear();
            refreshState.refreshAllMarkets = false;
            previewedTransfers = simulation.transfers.length;
            completedTransfers = 0;
            previewRevision = calculationRevision;
            const isPreviewValid = () => previewRevision === calculationRevision && settingsRevision === calculationRevision;
            renderResourceRedistributionSimulation(simulation, previewHost, sendPreviewTransfer, transfersHost,
                () => popup.isConnected && isPreviewValid(), isPreviewValid);
            transfersTab.disabled = false;
            transfersTab.textContent = t('resourceRedistribution.transfersTabCount', { count: simulation.transfers.length });
            selectTab(transfersTab);
            updateOffersWarning();
            if (!simulation.transfers.length) {
                finish(t('resourceRedistribution.testNoTransfers'));
                return;
            }
            finish(t('resourceRedistribution.previewReady', { count: simulation.transfers.length }));
        }).catch(function (error) {
            console.error('[TW Resource Redistribution] Cached market data unavailable:', error);
            if (calculationRevision !== settingsRevision) {
                finish(t('resourceRedistribution.previewOutdated'), false, true);
                return;
            }
            if (Array.isArray(error.incompleteVillageIds)) {
                finish('', true);
                renderMarketDataUpdateAction(error.incompleteVillageIds, 'resourceRedistribution.marketDataInvalid');
                return;
            }
            finish(t('resourceRedistribution.testMarketDataFailed', {
                error: error.message || String(error)
            }), true);
        }).finally(function () {
            finishSidebarActivity(failed, cancelled);
            finishLoading();
        });
    });
}
