function renderActiveQueueIcons(cell, villageId, doc) {
    const queueBuildIdsActive = bqGet('building_queue_active', villageId) || [];
    if (!queueBuildIdsActive.length) return;

    const slots = (bqGet('building_queue_slots', villageId) || []).map(Number);

    queueBuildIdsActive.forEach(function (id, index) {
        const buildingId = id.replace(/[0-9]/g, '');
        const buildingName = getBuildingDisplayName(buildingId, doc);

        function getBodyHtml() {
            const now = Date.now();
            if (index === 0) {
                const fmt = formatQueueRemaining((slots[0] || 0) - now);
                return fmt
                    ? `<div style="margin-top:3px;border-top:1px solid #c1a264;padding-top:3px;">${t('buildQueue.finishesIn', { time: fmt })}</div>`
                    : `<div style="margin-top:3px;color:#aaa;">${t('buildQueue.finishingSoon')}</div>`;
            }
            const startFmt = formatQueueRemaining((slots[index - 1] || 0) - now);
            const endFmt = formatQueueRemaining((slots[index] || 0) - now);
            return (startFmt ? `<div style="margin-top:3px;border-top:1px solid #c1a264;padding-top:3px;">${t('buildQueue.startsIn', { time: startFmt })}</div>` : '')
                + (endFmt ? `<div>${t('buildQueue.finishesIn', { time: endFmt })}</div>` : `<div style="color:#aaa;">${t('buildQueue.finishingSoon')}</div>`);
        }

        var anchor = document.createElement('a');
        anchor.style.display = 'inline-flex';
        anchor.style.border = '1px solid #7d510f';

        var span = document.createElement('span');
        span.className = 'icon header village active_queue';
        span.style.backgroundImage = 'url(https://dspt.innogamescdn.com/asset/95eda994/graphic/buildings/mid/' + id + '.png)';
        span.style.backgroundPosition = '0px 0px';
        span.style.backgroundSize = 'contain';
        span.style.backgroundRepeat = 'no-repeat';
        span.style.width = '18px';
        span.style.height = '18px';
        span.style.marginRight = '3px';
        span.style.position = 'relative';
        span.style.display = 'inline-block';

        var progressBar = document.createElement('div');
        progressBar.style.position = 'absolute';
        progressBar.style.bottom = '0';
        progressBar.style.left = '0';
        progressBar.style.width = '100%';
        progressBar.style.height = '3px';
        progressBar.style.backgroundColor = '#4caf50';
        span.appendChild(progressBar);

        anchor.appendChild(span);
        cell.appendChild(anchor);

        attachLiveQueueTooltip(anchor, span, `<b>${escapeHtml(buildingName)}</b>`, getBodyHtml);
    });
}

/**
 * Renders the WAITING (fake/local, not yet submitted to the server) queue items for a village:
 * one icon per item, orange progress bar, tooltip shows "Next attempt in" (first item, live
 * countdown to the script's next retry) or "Position N in waiting queue" (further items) — same
 * colour/logic as the per-village widget's injectFakeQueueList.
 * @param {HTMLElement} cell
 * @param {string|number} villageId
 * @param {string[]} allBuildingsImgs - All building image URLs from this village's main page (for icons at the correct level).
 * @param {Document} doc
 */
function renderFakeQueueIcons(cell, villageId, allBuildingsImgs, doc) {
    const queueItems = getBuildQueueItems(villageId);
    if (!queueItems.length) return;

    // Scheduled time (ms epoch) when addToBuildQueue() will next fire for this village
    const scheduledEndTime = parseInt(localStorage.getItem('endTime_' + getBuildQueueTimeoutId(villageId))) || 0;

    queueItems.forEach(function ({ buildId: id }, fakeIndex) {
        const buildingName = getBuildingDisplayName(id, doc);

        function getBodyHtml() {
            if (fakeIndex === 0 && scheduledEndTime > 0) {
                const fmt = formatQueueRemaining(scheduledEndTime - Date.now());
                return fmt
                    ? `<div style="margin-top:3px;border-top:1px solid #c1a264;padding-top:3px;color:#888;">${t('buildQueue.nextAttemptIn', { time: fmt })}</div>`
                    : `<div style="margin-top:3px;color:#aaa;">${t('buildQueue.retryingSoon')}</div>`;
            }
            if (fakeIndex > 0) {
                return `<div style="margin-top:3px;border-top:1px solid #c1a264;padding-top:3px;color:#aaa;">${t('buildQueue.positionInQueue', { position: fakeIndex + 1 })}</div>`;
            }
            return '';
        }

        var anchor = document.createElement('a');
        anchor.style.display = 'inline-flex';
        anchor.style.border = '1px solid #7d510f';

        var span = document.createElement('span');
        span.className = 'icon header village';
        const matchedImg = allBuildingsImgs.find(el => new RegExp('/' + id + '\\d+\\.').test(el));
        span.style.backgroundImage = 'url(' + (matchedImg || ('https://dspt.innogamescdn.com/asset/95eda994/graphic/buildings/mid/' + id + '.png')) + ')';
        span.style.backgroundPosition = '0px 0px';
        span.style.backgroundSize = 'contain';
        span.style.backgroundRepeat = 'no-repeat';
        span.style.width = '18px';
        span.style.height = '18px';
        span.style.marginRight = '3px';
        span.style.position = 'relative';
        span.style.display = 'inline-block';

        var progressBar = document.createElement('div');
        progressBar.style.position = 'absolute';
        progressBar.style.bottom = '0';
        progressBar.style.left = '0';
        progressBar.style.width = '100%';
        progressBar.style.height = '3px';
        progressBar.style.backgroundColor = 'orange';
        span.appendChild(progressBar);

        anchor.appendChild(span);
        cell.appendChild(anchor);

        attachLiveQueueTooltip(anchor, span, `<b>${escapeHtml(buildingName)}</b>`, getBodyHtml);
    });
}

/**
 * Fills a table cell (already appended to a row of #production_table) with a compact summary
 * of a village's build queue: active (green) items followed by waiting/fake (orange) items,
 * each a small building icon with a live-countdown hover tooltip. Shows a dash if both queues
 * are empty. Building names/icons are resolved from `doc`, the village's own fetched
 * main-building page, since the overview_villages page itself has no building label DOM to
 * read from.
 * @param {HTMLElement} cell
 * @param {string|number} villageId
 * @param {Document} doc - Parsed main-building page HTML for this village.
 * @param {string[]} allBuildingsImgs - All building image URLs from this village's main page.
 */
function renderBuildQueueOverviewCell(cell, villageId, doc, allBuildingsImgs) {
    cell.innerHTML = '';
    cell.style.color = '';
    cell.style.display = '';
    cell.style.minHeight = '';
    cell.removeAttribute('aria-busy');

    const hasActive = (bqGet('building_queue_active', villageId) || []).length > 0;
    const hasWaiting = getBuildQueueItems(villageId).length > 0;

    if (!hasActive && !hasWaiting) {
        cell.textContent = '\u2013';
        cell.style.textAlign = 'center';
        cell.style.color = '#999';
        return;
    }

    cell.style.textAlign = 'left';
    cell.style.display = 'grid';
    cell.style.gridTemplateColumns = 'repeat(3, auto)'; // max 3 items per line
    cell.style.gap = '2px 0';
    cell.style.justifyContent = 'start';
    renderActiveQueueIcons(cell, villageId, doc);
    renderFakeQueueIcons(cell, villageId, allBuildingsImgs, doc);
    applyBuildQueueOverviewCollapse(cell);
}

/**
 * Updates queue cells from the shared snapshot, including detached production rows. The
 * quick-links overlay can supply a newer document after adding/removing/cancelling an item.
 * @param {string|number} villageId
 * @param {Document} doc - Parsed main-building page HTML for this village.
 * @param {string[]} allBuildingsImgs - All building image URLs from this village's main page.
 */
function refreshOverviewVillagesBuildQueueRow(villageId, doc, allBuildingsImgs) {
    if (doc) {
        overviewVillagesTabsState.refreshState.main.snapshots.set(String(villageId), { doc, allBuildingsImgs });
    }
    const row = overviewVillagesTabsState.villages.find(village => String(village.id) === String(villageId))?.row
        || document.getElementById('production_table')?.querySelector('.quickedit-vn[data-id="' + villageId + '"]')?.closest('tr');
    const cell = row?.querySelector('.build-queue-overview-cell');
    if (cell) renderOverviewVillagesCachedBuildQueueCell(cell, villageId);
    if (doc) refreshOverviewVillagesBuildingsRow(villageId);
}

function renderOverviewVillagesCachedBuildQueueCell(cell, villageId) {
    const id = String(villageId);
    const state = overviewVillagesTabsState.refreshState.main;
    const snapshot = state.snapshots.get(id);
    cell.removeAttribute('title');
    if (state.errors.has(id)) {
        cell.textContent = '?';
        cell.style.color = '#c33';
        cell.title = t('overviewVillages.buildQueueLoadError');
        cell.removeAttribute('aria-busy');
    } else if (snapshot && !state.inFlight.has(id)) {
        renderBuildQueueOverviewCell(cell, villageId, snapshot.doc, snapshot.allBuildingsImgs);
    } else {
        cell.replaceChildren(createOverviewVillagesLoadingImage());
        cell.setAttribute('aria-busy', 'true');
        cell.style.textAlign = 'center';
    }
}

/**
 * Whether build-queue cells show every row (true) or are clipped to just the first row of 3
 * icons (false, default). Shared across all rows, toggled via the header icon.
 */
let buildQueueOverviewExpanded = false;

/**
 * Clips a build-queue cell to a single 3-icon row (overflow hidden) when collapsed, or shows
 * the full queue when expanded, per the current `buildQueueOverviewExpanded` state.
 * @param {HTMLElement} cell
 */
function applyBuildQueueOverviewCollapse(cell) {
    if (buildQueueOverviewExpanded) {
        cell.style.maxHeight = '';
        cell.style.overflow = '';
    } else {
        cell.style.maxHeight = '20px'; // one row of icons
        cell.style.overflow = 'hidden';
    }
}

/**
 * Refreshes visible production rows through the main-page batch shared with Buildings.
 */
function refreshOverviewVillagesBuildQueue(villages) {
    const table = document.getElementById('production_table');
    if (!table) return Promise.resolve();
    const visibleVillages = villages || getOverviewVillagesVisibleVillages();
    const villagesWithQueue = visibleVillages.filter(function (village) {
        const row = table.querySelector('.quickedit-vn[data-id="' + village.id + '"]')?.closest('tr');
        return !!row?.querySelector('.build-queue-overview-cell');
    });
    return refreshOverviewVillagesMainPages(villagesWithQueue);
}

function createOverviewVillagesBuildQueueHeader() {
    const th = document.createElement('th');
    th.className = 'build-queue-overview-header';
    th.style.position = 'relative';
    th.style.textAlign = 'center';
    th.textContent = t('buildQueue.title');
    const toggleIcon = document.createElement('img');
    toggleIcon.className = 'build-queue-overview-toggle';
    toggleIcon.style.cssText = 'position:absolute;top:2px;left:2px;width:12px;height:12px;cursor:pointer;';
    function updateToggle(icon) {
        icon.src = 'https://dspt.innogamescdn.com/asset/95eda994/graphic//icons/slide_' + (buildQueueOverviewExpanded ? 'up' : 'down') + '.png';
        icon.alt = t(buildQueueOverviewExpanded ? 'overviewVillages.showOneRow' : 'overviewVillages.showFullQueue');
        icon.setAttribute('data-title', icon.alt);
    }
    updateToggle(toggleIcon);
    toggleIcon.addEventListener('mouseenter', function () { toggleTooltip(toggleIcon, true); });
    toggleIcon.addEventListener('mouseleave', function () { toggleTooltip(toggleIcon, false); });
    toggleIcon.addEventListener('click', function (event) {
        event.preventDefault();
        buildQueueOverviewExpanded = !buildQueueOverviewExpanded;
        document.querySelectorAll('.build-queue-overview-toggle').forEach(updateToggle);
        document.querySelectorAll('.build-queue-overview-cell').forEach(applyBuildQueueOverviewCollapse);
    });
    th.appendChild(toggleIcon);
    return th;
}

function injectOverviewVillagesBuildQueueColumn() {
    if (!settings_cookies.general['show__overview_villages_queue']) return;
    if (!game_data?.player?.villages || game_data.player.villages < 2) return;

    const table = document.getElementById('production_table');
    if (!table) return;

    const headerRow = table.querySelector('thead tr');
    if (!headerRow) return;
    if (!headerRow.querySelector('.build-queue-overview-header')) {
        headerRow.appendChild(createOverviewVillagesBuildQueueHeader());
    }

    table.querySelectorAll('tbody tr').forEach(function (row) {
        const villageId = row.querySelector('.quickedit-vn[data-id]')?.getAttribute('data-id');
        if (!villageId || row.querySelector('.build-queue-overview-cell')) return;

        const cell = document.createElement('td');
        cell.className = 'build-queue-overview-cell';
        renderOverviewVillagesCachedBuildQueueCell(cell, villageId);
        row.appendChild(cell);

    });

}

const RECRUIT_QUEUE_OVERVIEW_CACHE_TTL_MS = 30 * 60 * 1000;

function renderRecruitQueueOverviewCell(cell, villageId) {
    const queueData = bqGet('train_queue_data', villageId);
    const queuedUnits = Object.entries(queueData || {})
        .map(([unit, count]) => [unit, Number(count)])
        .filter(([, count]) => count > 0);

    cell.replaceChildren();
    cell.style.cssText = 'text-align:left;min-width:76px;max-width:84px;';
    cell.removeAttribute('aria-busy');
    cell.removeAttribute('title');

    if (!queuedUnits.length) {
        cell.textContent = '\u2013';
        cell.style.color = '#999';
        cell.style.textAlign = 'center';
        return;
    }

    let unitMetadata = {};
    try {
        unitMetadata = JSON.parse(localStorage.getItem('unit_managers_meta') || '{}');
    } catch (error) {
        unitMetadata = {};
    }

    const iconList = document.createElement('div');
    iconList.style.cssText = 'display:flex;flex-wrap:wrap;justify-content:flex-start;align-items:center;gap:2px;';
    cell.appendChild(iconList);

    queuedUnits.forEach(function ([unit, count]) {
        const unitName = unitMetadata[unit]?.name || unit;
        const anchor = document.createElement('a');
        anchor.href = '#';
        anchor.style.cssText = 'display:inline-flex;width:18px;height:18px;align-items:center;justify-content:center;';
        anchor.setAttribute('data-title', '<b>' + escapeHtml(unitName) + '</b>');
        anchor.setAttribute('data-tooltip-tpl', '<div>' + escapeHtml(t('overviewVillages.troopQueueAmount', { count: count })) + '</div>');

        const image = document.createElement('img');
        image.src = unitMetadata[unit]?.img || ('graphic/unit/unit_' + unit + '.webp');
        image.alt = unitName;
        image.style.cssText = 'width:16px;height:16px;';
        image.addEventListener('mouseenter', function (event) { toggleTooltip(event.target, true); });
        image.addEventListener('mouseleave', function (event) { toggleTooltip(event.target, false); });
        anchor.addEventListener('click', event => event.preventDefault());
        anchor.appendChild(image);
        iconList.appendChild(anchor);
    });
}

function shouldRefreshRecruitQueueOverview(villageId, force) {
    if (force) return true;

    const queueData = bqGet('train_queue_data', villageId);
    if (!queueData || typeof queueData !== 'object') return true;

    const fetchedAt = Number(getTrainFinishTimes(villageId)?.fetchedAt || 0);
    return !fetchedAt || Date.now() - fetchedAt >= RECRUIT_QUEUE_OVERVIEW_CACHE_TTL_MS;
}

function refreshOverviewVillagesRecruitQueue(villages, force = false) {
    const table = document.getElementById('production_table');
    if (!table || !table.querySelector('.recruit-queue-overview-cell')) return Promise.resolve();

    const state = overviewVillagesTabsState.refreshState.recruitQueue;
    const visibleVillages = villages || getOverviewVillagesVisibleVillages();
    const rowsToFetch = visibleVillages.map(function (village) {
        const villageId = String(village.id);
        if (!shouldRefreshRecruitQueueOverview(villageId, force) || state.inFlight.has(villageId)) return null;

        const row = table.querySelector('.quickedit-vn[data-id="' + villageId + '"]')?.closest('tr');
        const cell = row?.querySelector('.recruit-queue-overview-cell');
        if (!cell) return null;

        cell.replaceChildren(createOverviewVillagesLoadingImage());
        cell.setAttribute('aria-busy', 'true');
        return { villageId, cell };
    }).filter(Boolean);

    return runWithConcurrencyLimit(rowsToFetch, function ({ villageId, cell }) {
        const request = fetchTrainPage(villageId)
            .then(function () {
                renderRecruitQueueOverviewCell(cell, villageId);
            })
            .catch(function () {
                if (bqGet('train_queue_data', villageId)) {
                    renderRecruitQueueOverviewCell(cell, villageId);
                    cell.setAttribute('data-title', t('overviewVillages.recruitQueueLoadError'));
                    cell.addEventListener('mouseenter', function () { toggleTooltip(cell, true); });
                    cell.addEventListener('mouseleave', function () { toggleTooltip(cell, false); });
                } else {
                    cell.textContent = '?';
                    cell.style.color = '#c33';
                    cell.setAttribute('data-title', t('overviewVillages.recruitQueueLoadError'));
                    cell.addEventListener('mouseenter', function () { toggleTooltip(cell, true); });
                    cell.addEventListener('mouseleave', function () { toggleTooltip(cell, false); });
                    cell.removeAttribute('aria-busy');
                }
            })
            .finally(function () { state.inFlight.delete(villageId); });
        state.inFlight.set(villageId, request);
        return request;
    }, { concurrency: 1, minDelay: 100, maxDelay: 500 });
}

function renderOverviewVillagesRecruitQueueRow(villageId) {
    const table = document.getElementById('production_table');
    if (!table) return;

    const cell = table.querySelector('.quickedit-vn[data-id="' + villageId + '"]')
        ?.closest('tr')?.querySelector('.recruit-queue-overview-cell');
    if (cell) renderRecruitQueueOverviewCell(cell, villageId);
}

function injectOverviewVillagesRecruitQueueColumn() {
    if (!settings_cookies.general['show__overview_villages_recruit_queue']) return;
    if (!game_data?.player?.villages || game_data.player.villages < 2) return;

    const table = document.getElementById('production_table');
    if (!table) return;

    const headerRow = table.querySelector('thead tr');
    if (!headerRow) return;
    if (!headerRow.querySelector('.recruit-queue-overview-header')) {
        const th = document.createElement('th');
        th.className = 'recruit-queue-overview-header';
        th.style.cssText = 'text-align:center;white-space:nowrap;';
        const refreshIcon = document.createElement('a');
        refreshIcon.href = '#';
        refreshIcon.setAttribute('data-title', t('overviewVillages.refreshRecruitQueue'));
        refreshIcon.addEventListener('mouseenter', function () { toggleTooltip(refreshIcon, true); });
        refreshIcon.addEventListener('mouseleave', function () { toggleTooltip(refreshIcon, false); });
        refreshIcon.setAttribute('aria-label', refreshIcon.title);
        refreshIcon.style.cssText = 'display:inline-block;vertical-align:middle;margin-right:3px;text-decoration:none;cursor:pointer;font-size:12px;';
        refreshIcon.textContent = '\u21bb';
        refreshIcon.addEventListener('click', function (event) {
            event.preventDefault();
            if (refreshIcon.dataset.refreshing === 'true') return;
            refreshIcon.dataset.refreshing = 'true';
            refreshIcon.style.opacity = '0.4';
            refreshIcon.style.pointerEvents = 'none';
            refreshOverviewVillagesRecruitQueue(getOverviewVillagesVisibleVillages(), true)
                .finally(function () {
                    refreshIcon.dataset.refreshing = 'false';
                    refreshIcon.style.opacity = '';
                    refreshIcon.style.pointerEvents = '';
                });
        });
        th.appendChild(refreshIcon);
        th.appendChild(document.createTextNode(t('overviewVillages.recruitQueueHeader')));
        headerRow.appendChild(th);
    }

    table.querySelectorAll('tbody tr').forEach(function (row) {
        const villageId = row.querySelector('.quickedit-vn[data-id]')?.getAttribute('data-id');
        if (!villageId || row.querySelector('.recruit-queue-overview-cell')) return;

        const cell = document.createElement('td');
        cell.className = 'recruit-queue-overview-cell';
        row.appendChild(cell);
        renderRecruitQueueOverviewCell(cell, villageId);
    });

}

// Fixed column order for the per-unit troop columns (screen=overview_villages), matches the
// game's own unit ordering (also used by navigationBar.js's icon picker).
const storageOverviewTimesCache = {};

/**
 * Fetches a village's /storage page and extracts its wood/stone/iron fill end-times, by
 * delegating to pageFetchManager.js's fetchStoragePage (shared with
 * features/overview.js:getStorageTime, dedupes concurrent requests for the same village).
 * Only cached in-memory here (storageOverviewTimesCache) — never re-read from localStorage —
 * which is what enforces this feature's own same-page-load-only refresh rule.
 * @param {string|number} villageId
 * @returns {Promise<Object|null>} { wood, stone, iron } end-times, or null on failure.
 */
function fetchVillageStorageTimes(villageId) {
    if (storageOverviewTimesCache[villageId]) return Promise.resolve(storageOverviewTimesCache[villageId]);

    return fetchStoragePage(villageId).then(function () {
        const times = getStorageFillTimes(villageId);
        storageOverviewTimesCache[villageId] = times;
        return times;
    }).catch(function () { return null; });
}

/**
 * Binds hover behaviour to a village's storage-capacity cell: on mouseenter, shows the native
 * tooltip (same card used by the build queue column) with a live per-second countdown to when
 * each resource fills up, fetching the data on first hover (or reusing this page's cache on
 * subsequent hovers of the same village — see storageOverviewTimesCache).
 * @param {HTMLElement} cell
 * @param {string|number} villageId
 */
function attachStorageOverviewHover(cell, villageId) {
    cell.style.cursor = 'help';
    cell.setAttribute('data-title', '<b>' + t('overviewVillages.storageHeader') + '</b>');

    const RESOURCE_LABELS = { wood: t('common.wood'), stone: t('common.clay'), iron: t('common.iron') };

    function getBodyHtml() {
        const times = storageOverviewTimesCache[villageId];
        if (!times) return '<div style="color:#aaa;">' + t('common.loading') + '</div>';

        return Object.keys(RESOURCE_LABELS).map(function (res) {
            const remainingSeconds = Math.max(0, Math.floor((times[res] * 1000 - Timing.getCurrentServerTime()) / 1000));
            return { res, remainingSeconds };
        }).sort((first, second) => first.remainingSeconds - second.remainingSeconds).map(function ({ res, remainingSeconds }, index) {
            const days = Math.floor(remainingSeconds / 86400);
            const hours = Math.floor((remainingSeconds % 86400) / 3600);
            const minutes = Math.floor((remainingSeconds % 3600) / 60);
            const seconds = remainingSeconds % 60;
            const hasDays = days > 0;
            const hasHours = hasDays || hours > 0;
            const hasMinutes = hasHours || minutes > 0;
            const formatTimePart = (value, unit, show) => show ? (unit === 'd' ? String(value) : String(value).padStart(2, '0')) + unit : '';
            const style = index === 0 ? 'margin-top:3px;border-top:1px solid #c1a264;padding-top:3px;' : '';
            const timeStyle = 'display:grid;grid-template-columns:repeat(4,auto);gap:0 5px;justify-content:end;text-align:right;white-space:nowrap;vertical-align:middle;';
            const unitStyle = 'min-width:18px;';
            const timeHtml = `<span style="${timeStyle}"><b style="${unitStyle}">${formatTimePart(days, 'd', hasDays)}</b><b style="${unitStyle}">${formatTimePart(hours, 'h', hasHours)}</b><b style="${unitStyle}">${formatTimePart(minutes, 'm', hasMinutes)}</b><b style="${unitStyle}">${formatTimePart(seconds, 's', remainingSeconds > 0)}</b></span>`;
            const valueHtml = remainingSeconds > 0 ? timeHtml : '<span class="warn" style="grid-column:2 / span 4;text-align:right;">' + t('common.full') + '</span>';
            const iconHtml = `<span class="icon ${res}" title="${RESOURCE_LABELS[res]}"></span>`;
            return `<div style="${style}display:grid;grid-template-columns:18px auto;align-items:center;column-gap:8px;vertical-align:middle;">${iconHtml}${valueHtml}</div>`;
        }).join('');
    }

    attachLiveTooltip(cell, function () {
        cell.setAttribute('data-tooltip-tpl', getBodyHtml());
    }, { canShow: () => isOverviewVillageVisible(villageId) });

    cell.addEventListener('mouseenter', function () {
        if (!isOverviewVillageVisible(villageId)) return;
        fetchVillageStorageTimes(villageId).then(function () {
            cell.setAttribute('data-tooltip-tpl', getBodyHtml());
        });
    });
}

/**
 * Adds hover-to-fetch storage fill-time tooltips to the native "Armaz\u00e9m" (storage capacity)
 * column of #production_table on screen=overview_villages. No data is fetched up-front — only on
 * first hover per village (see fetchVillageStorageTimes/attachStorageOverviewHover).
 */
function injectOverviewVillagesStorageHover() {
    if (!game_data?.player?.villages || game_data.player.villages < 2) return;

    const table = document.getElementById('production_table');
    if (!table) return;

    const columnIndex = getOverviewVillagesColumnIndex(table, 'storage_max');
    if (columnIndex === -1) return;

    table.querySelectorAll('tbody tr').forEach(function (row) {
        const villageId = row.querySelector('.quickedit-vn[data-id]')?.getAttribute('data-id');
        if (!villageId) return;

        const cell = row.children[columnIndex];
        if (!cell || cell.dataset.storageHoverBound) return;
        cell.dataset.storageHoverBound = '1';

        attachStorageOverviewHover(cell, villageId);
    });
}

