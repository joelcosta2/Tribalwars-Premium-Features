
// Build Extra List

/**
 * Returns a unique timeout identifier for the building queue of the given (or current) village.
 * @param {string|number} [villageId] - Village id. Defaults to the currently loaded village.
 * @returns {string}
 */
function getBuildQueueTimeoutId(villageId) {
    const vId = villageId || game_data?.village?.id;
    return 'building_queue_' + (vId || '');
}

/**
 * Returns the maximum number of simultaneous active build queue slots.
 * Premium accounts support up to 15; free accounts support 2.
 * Premium status is account-wide, so this is valid for any village.
 * @returns {number}
 */
function getMaxBuildQueueSize() {
    return game_data?.features?.Premium?.active ? 5 : 2;
}

/**
 * Builds the game.php base URL (ending right before the screen name) for an arbitrary village,
 * derived from the current game_data.link_base_pure by swapping the village id. This lets the
 * script perform requests (fetch main page, upgrade a building, etc.) for any village belonging
 * to the account, regardless of which village is currently loaded/displayed in the browser tab.
 * The session CSRF token (game_data.csrf / window.csrf_token) is account-wide, not village-scoped,
 * so it remains valid for these cross-village requests.
 * @param {string|number} [villageId] - Target village id. Defaults to the currently loaded village.
 * @returns {string}
 */
function getVillageLinkBase(villageId) {
    const currentId = game_data?.village?.id;
    if (!villageId || villageId == currentId) return game_data.link_base_pure;
    return game_data.link_base_pure.replace(/village=\d+/, 'village=' + villageId);
}

/**
 * Returns the ids of every village known for this account, parsed from villages_info.
 * @returns {string[]}
 */
function getAllVillageIds() {
    const villages = JSON.parse(localStorage.getItem('villages_info') || '[]');
    return villages
        .map(v => (v.url.match(/village=(\d+)/) || [])[1])
        .filter(Boolean);
}

/**
 * Returns the display name for a village id, looked up from villages_info.
 * Falls back to the raw id if the name isn't known.
 * @param {string|number} villageId
 * @returns {string}
 */
function getVillageName(villageId) {
    const villages = JSON.parse(localStorage.getItem('villages_info') || '[]');
    const match = villages.find(v => (v.url.match(/village=(\d+)/) || [])[1] == villageId);
    return match?.name || String(villageId);
}

/**
 * Counts the server-side build slots still occupied for a village, derived from the persisted
 * slot end times so it stays correct after a reload and once a slot has finished since the last
 * fetch.
 * @param {string|number} [villageId] - Defaults to the currently loaded village.
 * @returns {number}
 */
function getOccupiedBuildSlotCount(villageId) {
    const vId = villageId || game_data?.village?.id;
    const now = getServerNowMs();
    // A slot whose end time couldn't be parsed is assumed to still be running.
    return (bqGet('building_queue_slots', vId) || []).map(Number).filter(ts => !(ts > 0) || ts > now).length;
}

/**
 * Returns whether the real (server-side) build queue is currently full for the given village.
 * @param {string|number} [villageId] - Defaults to the currently loaded village.
 * @returns {boolean}
 */
function isVillageQueueFull(villageId) {
    return getOccupiedBuildSlotCount(villageId) >= getMaxBuildQueueSize();
}

/**
 * Milliseconds until the earliest running slot finishes, or null when no slot has a usable end time.
 * @param {string|number} [villageId] - Defaults to the currently loaded village.
 * @returns {number|null}
 */
function getMsUntilNextBuildSlotFree(villageId) {
    const vId = villageId || game_data?.village?.id;
    const now = getServerNowMs();
    const remaining = (bqGet('building_queue_slots', vId) || []).map(Number).filter(ts => ts > now).map(ts => ts - now);
    return remaining.length ? Math.min(...remaining) : null;
}

// Prevents concurrent triggers (restored timeout, early-resource check, timers, polling) from
// racing each other and sending duplicate upgrade requests for the same village's queue head.
var buildQueueRequestInFlightByVillage = {};

// Delays for consecutive unexplained failures; the attempt after the last one pauses the item.
const BUILD_FAILURE_BACKOFF_MS = [1, 2, 5, 10].map(minutes => minutes * 60 * 1000);
const BUILD_FAILURE_MAX_ATTEMPTS = 5;
// Covers the gap before another tab's bqSet broadcast reaches this one after it released the lock.
const DUPLICATE_UPGRADE_WINDOW_MS = 10 * 1000;

// Pause is lifted once per page load, so a paused item is retried on the next navigation.
var buildQueuePauseResetDone = false;

/**
 * Classifies a fetched/parsed screen=main response so callers never persist state derived from a
 * login, captcha, maintenance or error page.
 * @param {Document|null} doc
 * @returns {'ok'|'bot_protection'|'invalid'}
 */
function inspectMainPageDoc(doc) {
    if (!doc || typeof doc.querySelector !== 'function') return 'invalid';
    if (doc.querySelector('td.bot-protection-row, #botprotection_quest, .captcha')) return 'bot_protection';
    return doc.querySelector('#buildings') && doc.querySelector('#content_value') ? 'ok' : 'invalid';
}

function blockOnBotProtection() {
    window.PremiumFeaturesBotProtection?.block?.();
}

function isBotProtectionActive() {
    return !!window.PremiumFeaturesBotProtection?.isActive?.();
}

/**
 * Reads the warehouse capacity from the shared game header of a parsed page.
 * @param {Document} doc
 * @returns {number|null}
 */
function readStorageCapacity(doc) {
    const value = parseInt((doc.querySelector('#storage')?.textContent || '').replace(/\D/g, ''), 10);
    return Number.isFinite(value) && value > 0 ? value : null;
}

function formatRetryDelay(ms) {
    return Math.max(1, Math.round(ms / 60000)) + ' min';
}

/**
 * Server-synced "now"; falls back to the client clock when the game's Timing object is missing.
 * @returns {number}
 */
function getServerNowMs() {
    return typeof Timing !== 'undefined' && typeof Timing.getCurrentServerTime === 'function'
        ? Timing.getCurrentServerTime()
        : Date.now();
}

/**
 * Records one failed attempt for the village's head build and returns the next backoff step.
 * @param {string|number} villageId
 * @param {string} buildId
 * @param {boolean} [forcePause=false] - Pause immediately (failure that can't resolve on its own).
 * @returns {{count:number, paused:boolean, delayMs:number}}
 */
function recordBuildFailure(villageId, buildId, forcePause = false) {
    const previous = bqGet('build_failure_state', villageId);
    const count = forcePause
        ? BUILD_FAILURE_MAX_ATTEMPTS
        : (previous && previous.buildId === buildId ? previous.count : 0) + 1;
    const paused = count >= BUILD_FAILURE_MAX_ATTEMPTS;
    bqSet('build_failure_state', villageId, { buildId, count, paused });
    if (paused) clearVillageBuildQueueTimeout(villageId);
    return { count, paused, delayMs: BUILD_FAILURE_BACKOFF_MS[Math.min(count, BUILD_FAILURE_BACKOFF_MS.length) - 1] };
}

function clearBuildFailure(villageId) {
    if (bqGet('build_failure_state', villageId)) bqRemove('build_failure_state', villageId);
}

/**
 * Whether the village's head waiting build was paused after repeated failures.
 * @param {string|number} [villageId] - Defaults to the currently loaded village.
 * @returns {boolean}
 */
function isVillageBuildPaused(villageId) {
    const vId = villageId || game_data?.village?.id;
    const state = bqGet('build_failure_state', vId);
    return !!state?.paused && getBuildQueueItems(vId)[0]?.buildId === state.buildId;
}

/**
 * Runs an upgrade request under a cross-tab lock for the village so two tabs can't send it twice.
 * @param {string|number} villageId
 * @param {() => Promise<*>} task
 * @returns {Promise<*>} Resolves false when another tab holds the lock; otherwise the task's result.
 */
function runExclusiveUpgrade(villageId, task) {
    if (!navigator.locks?.request) return task();
    return navigator.locks.request('tw_bq_upgrade_' + villageId, { ifAvailable: true }, lock => lock ? task() : false);
}

function getBuildingMaxLevel(buildId) {
    try {
        const levels = JSON.parse(localStorage.getItem('buildings_data') || '{}')[buildId];
        const numericLevels = Object.keys(levels || {})
            .map(level => parseInt(level, 10))
            .filter(level => !isNaN(level));
        return numericLevels.length ? Math.max(...numericLevels) : null;
    } catch (error) {
        return null;
    }
}

/**
 * Resolves a building's currently built level for a village, trying (in order) the caller's hint,
 * the last parsed main page, the stored per-village building levels and, for the loaded village,
 * the live game_data.
 * @param {string} buildId
 * @param {string|number} [villageId] - Defaults to the currently loaded village.
 * @param {number} [hint] - Level read from the page the caller is rendering.
 * @returns {number|null} Null when no source knows it.
 */
function getBuildingCurrentLevel(buildId, villageId, hint) {
    const vId = villageId || game_data?.village?.id;
    const candidates = [
        hint,
        bqGet('nextLevelBuildsQueueInfo', vId)?.[buildId]?.currentLevel,
        typeof getVillageBuildingLevels === 'function' ? getVillageBuildingLevels(vId)?.[buildId] : undefined,
        vId == game_data?.village?.id ? game_data?.village?.buildings?.[buildId] : undefined
    ];
    for (const value of candidates) {
        if (value === undefined || value === null || value === '') continue;
        const level = Number(value);
        if (Number.isFinite(level)) return level;
    }
    return null;
}

/**
 * Target level of a build at a position in the waiting queue: current level, plus the same
 * building already running or queued ahead of it, plus one. The single place target levels are
 * computed (UI labels, queue entries and requests all use it).
 * @param {string} buildId
 * @param {string|number} [villageId] - Defaults to the currently loaded village.
 * @param {number} [position] - Index in the waiting queue; defaults to appending at the end.
 * @param {number} [currentLevelHint] - See getBuildingCurrentLevel.
 * @returns {number} 0 when the building's current level isn't known, so nothing is guessed.
 */
function getNextBuildLevel(buildId, villageId, position, currentLevelHint) {
    const vId = villageId || game_data?.village?.id;
    const currentLevel = getBuildingCurrentLevel(buildId, vId, currentLevelHint);
    if (currentLevel === null) return 0;

    const activeCount = (bqGet('building_queue_active', vId) || []).filter(id => id.replace(/\d+/g, '') === buildId).length;
    const waiting = getBuildQueueItems(vId);
    const waitingAhead = waiting.slice(0, position ?? waiting.length).filter(item => item.buildId === buildId).length;
    return currentLevel + activeCount + waitingAhead + 1;
}

function isBuildLevelAtMaximum(buildId, targetLevel) {
    const maxLevel = getBuildingMaxLevel(buildId);
    return maxLevel !== null && Number(targetLevel) > maxLevel;
}

function showBuildMaximumMessage(villageId, buildId) {
    showAutoHideBox('[' + getVillageName(villageId) + '] ' + t('buildQueue.maxLevelReached', { name: getBuildingDisplayName(buildId, document) }), false);
}

function setBuildQueueButtonLoading(button, isLoading) {
    if (!button) return;

    if (isLoading) {
        if (button.dataset.originalContent == null) {
            button.dataset.originalContent = button.innerHTML;
        }
        button.dataset.originalPointerEvents = button.style.pointerEvents;
        button.setAttribute('aria-busy', 'true');
        button.style.pointerEvents = 'none';
        button.innerHTML = '<img src="https://dsbr.innogamescdn.com/asset/f441272cc5/graphic/loading.gif" alt="" style="height:14px;vertical-align:middle;">';
        return;
    }

    button.removeAttribute('aria-busy');
    button.style.pointerEvents = button.dataset.originalPointerEvents || '';
    button.innerHTML = button.dataset.originalContent || '';
    delete button.dataset.originalContent;
    delete button.dataset.originalPointerEvents;
}

/**
 * Fetches a village's main-building page. Delegates to pageFetchManager.js's fetchMainPage,
 * which dedupes concurrent requests for the same village (shared with
 * utils/managers/buildingsManager.js:fetchAndStoreVillageBuildingLevels).
 * @param {string|number} villageId
 * @returns {Promise<{doc: Document, html: string}>}
 */
function fetchVillageMainPage(villageId) {
    return fetchMainPage(villageId).then(function (result) {
        const status = inspectMainPageDoc(result.doc);
        if (status === 'bot_protection') blockOnBotProtection();
        if (status !== 'ok') throw new Error('unexpected main page (' + status + ')');
        return result;
    }).catch(function (e) {
        const detail = e?.message || [e?.status, e?.statusText].filter(Boolean).join(' ');
        const error = new Error('Failed to fetch village ' + villageId + ' main page: ' + detail, { cause: e });
        error.status = e?.status;
        throw error;
    });
}

/**
 * Reads wood/stone/iron/population amounts from a parsed HTML document (e.g. a fetched village
 * page). The pop labels are part of the game's shared header, present on every screen.
 * @param {Document} doc
 * @returns {{wood: number, stone: number, iron: number, pop: number, popMax: number}|null}
 */
function readResourcesFromDoc(doc) {
    return readVillageResourceSnapshot(doc);
}

/**
 * Checks whether the given resource snapshot covers a build's full cost, including free
 * population (farm space) — not just wood/stone/iron. Population is only enforced when known.
 * @param {{wood:number, stone:number, iron:number, pop?:number, popMax?:number}|null} resources
 * @param {{wood:number, stone:number, iron:number, pop?:number}|null} buildInfo
 * @returns {boolean}
 */
function hasEnoughForBuild(resources, buildInfo) {
    if (!resources || !buildInfo) return false;
    if (resources.wood < buildInfo.wood || resources.stone < buildInfo.stone || resources.iron < buildInfo.iron) return false;
    if (buildInfo.pop && typeof resources.pop === 'number' && typeof resources.popMax === 'number') {
        return (resources.popMax - resources.pop) >= buildInfo.pop;
    }
    return true;
}

/**
 * Reads wood/stone/iron amounts directly from the live DOM. Only valid for the currently
 * displayed village — returns null for any other village id.
 * @param {string|number} [villageId] - Defaults to the currently loaded village.
 * @returns {{wood: number, stone: number, iron: number, pop: number, popMax: number}|null}
 */
function readCurrentVillageDomResources(villageId) {
    const vId = villageId || game_data?.village?.id;
    if (vId != game_data?.village?.id) return null;
    return readVillageResourceSnapshot(document);
}

// Static id -> navIcon i18n key fallback for building names. .visual-label-X (see
// getBuildingDisplayName) only exists in the live DOM of screen=overview — never on screen=main,
// whether live or fetched/parsed, which is what the build-queue list is actually rendered from.
const BUILDING_NAME_KEYS = {
    main: 'mainBuilding', barracks: 'barracks', stable: 'stable', garage: 'workshop',
    church: 'church', church_f: 'church', watchtower: 'watchtower', snob: 'academy',
    smith: 'smithy', place: 'rallyPoint', statue: 'statue', market: 'market',
    wood: 'wood', stone: 'clayPit', iron: 'ironMine', farm: 'farm',
    storage: 'warehouse', hide: 'hidingPlace', wall: 'wall'
};

/**
 * Resolves a building's localized display name: prefers the live overview screen's visual-label
 * tooltip (richest, matches the game's own exact wording) and falls back to this script's own
 * navIcon.* translations, then the raw id, so names still resolve when doc has no such element
 * (any fetched/parsed snapshot, e.g. screen=main, used by the overview_villages build-queue popup).
 * @param {string} buildId
 * @param {Document} doc
 * @returns {string}
 */
function getBuildingDisplayName(buildId, doc) {
    return doc.querySelector('.visual-label-' + buildId)?.getAttribute('data-title')
        || (BUILDING_NAME_KEYS[buildId] && t('navIcon.' + BUILDING_NAME_KEYS[buildId]))
        || buildId;
}

/**
 * Builds the active-queue header + full upgradeable-buildings list as a standalone DOM
 * fragment (not inserted anywhere) — shared by the sidebar widget (injectBuildQueue) and the
 * overview_villages build-queue overlay (openVillageBuildQueueOverlay in
 * overviewVillages.js), which renders it for a village that isn't the loaded page.
 * @param {string[]} availableBuildingsImgs - Image URLs of buildings that can currently be upgraded.
 * @param {string[]} buildingImgs - Image URLs used to determine if a building can be queued.
 * @param {number[]} availableBuildingLevels - Current level of each building in availableBuildingsImgs.
 * @param {HTMLElement} buildQueueElment - Pre-built TD element containing the active/fake queue icons.
 * @param {string|number} [villageId] - Defaults to the currently loaded village.
 * @param {Document} [doc=document] - Where building name labels are read from (the village's own
 * fetched /main page for another village, or the live page for the current one).
 * @param {{wood:number, stone:number, iron:number}} [resources] - Resource snapshot for cost
 * warnings; defaults to live DOM (only valid when villageId is the currently loaded village).
 * @param {Function} [onAction] - Called once a click's request has settled, with the post-action
 * main page Document when the server returned one (so callers can re-render without another
 * request), or with no argument when the caller has to re-fetch.
 * @returns {HTMLElement} Container div with both tables.
 */
function buildBuildQueueContent(availableBuildingsImgs, buildingImgs, availableBuildingLevels, buildQueueElment, villageId, doc = document, resources, onAction) {
    const vId = villageId || game_data?.village?.id;

    //Create the extra build queue table
    var extraBuildQueueTable = document.createElement('table');
    extraBuildQueueTable.id = 'build_queue_table_' + vId;
    extraBuildQueueTable.className = 'vis bordered-table';
    extraBuildQueueTable.setAttribute('width', '100%');
    extraBuildQueueTable.style.verticalAlign = 'middle';

    var tbody = document.createElement('tbody');
    var tr = document.createElement('tr');
    tr.appendChild(buildQueueElment);
    tbody.appendChild(tr);
    extraBuildQueueTable.appendChild(tbody);

    // Create the builds list table
    var buildsListTable = document.createElement('table');
    buildsListTable.className = 'vis bordered-table';
    buildsListTable.id = 'auto-construckt_' + vId;
    buildsListTable.style.verticalAlign = 'middle';
    buildsListTable.style.width = '100%';

    //Create the table with all available builds
    availableBuildingsImgs.forEach(function (url, index) {
        var buildId = url.match(/([^/]+?)(?=\d+\.\w+$)/)[1];
        var buildLvel = url.match(/([^/]+?)(?=\.\w+$)/)[1];
        var row = document.createElement('tr');
        row.id = 'main_buildrow_' + index;

        const nextLevel = getNextBuildLevel(buildId, vId, undefined, parseInt(availableBuildingLevels[index], 10));

        if (isBuildLevelAtMaximum(buildId, nextLevel)) return;

        const canAddToQueue = buildingImgs.includes(url);

        var cell = document.createElement('td');
        cell.style.display = 'flex';
        cell.style.alignItems = 'center';
        cell.style.padding = '0';

        var imgLink = document.createElement('a');
        imgLink.href = getVillageLinkBase(vId) + '' + buildId;
        var img = document.createElement('img');
        img.className = 'bmain_list_img';
        img.style.marginRight = '3px';
        img.src = url;
        img.loading = 'lazy';
        img.setAttribute('data-title', buildLvel);
        imgLink.appendChild(img);
        cell.appendChild(imgLink);

        var textLink = document.createElement('a');
        textLink.href = getVillageLinkBase(vId) + '' + buildId;
        textLink.textContent = getBuildingDisplayName(buildId, doc);
        cell.appendChild(textLink);

        var br = document.createElement('br');
        cell.appendChild(br);

        // Create the link for upgrading the building
        var upgradeLink = document.createElement('a');
        upgradeLink.className = canAddToQueue ? 'btn btn-build' : 'btn evt-cancel-btn btn-confirm-no';
        upgradeLink.setAttribute('data-building', (buildId + nextLevel));
        upgradeLink.setAttribute('data-level-next', nextLevel);

        upgradeLink.id = 'main_buildlink_' + buildId + '_' + nextLevel;
        upgradeLink.style.width = '-webkit-fill-available';
        upgradeLink.style.margin = '0';
        upgradeLink.style.setProperty('font-size', '11px', 'important');
        upgradeLink.style.padding = '1px 3px';
        upgradeLink.textContent = t('buildQueue.level', { level: nextLevel || '?' });
        upgradeLink.onclick = function () {
            if (upgradeLink.getAttribute('aria-busy') === 'true') return;
            setBuildQueueButtonLoading(upgradeLink, true);
            if (typeof toggleTooltip === 'function') toggleTooltip(upgradeLink, false);
            addToBuildQueue(buildId, vId, upgradeLink, onAction);
        }

        upgradeLink.addEventListener('mouseenter', function (event) {
            toggleTooltip(event.target, true);
        });
        upgradeLink.addEventListener('mouseleave', function (event) {
            toggleTooltip(event.target, false);
        });

        var upgradeCell = document.createElement('td');
        const dataTitle = canAddToQueue ?
            t('buildQueue.addToQueue') :
            t('buildQueue.addToWaitingQueue');
        const dataText = createResourceElementsString(buildId, nextLevel, vId, resources);
        upgradeCell.setAttribute('data-title', dataTitle);
        upgradeCell.setAttribute('data-tooltip-tpl', dataText);
        upgradeCell.appendChild(upgradeLink);

        row.appendChild(cell);
        row.appendChild(upgradeCell);
        buildsListTable.appendChild(row);
    });
    var extraBuildDiv = document.createElement('div');

    extraBuildDiv.appendChild(extraBuildQueueTable);
    extraBuildDiv.appendChild(buildsListTable);

    return extraBuildDiv;
}

/**
 * Renders the extra building queue widget into the sidebar: thin wrapper around
 * buildBuildQueueContent() for the currently loaded village.
 * @param {string[]} availableBuildingsImgs - Image URLs of buildings that can currently be upgraded.
 * @param {string[]} buildingImgs - Image URLs used to determine if a building can be queued.
 * @param {number[]} availableBuildingLevels - Current level of each building in availableBuildingsImgs.
 * @param {HTMLElement} buildQueueElment - Pre-built TD element containing the active/fake queue icons.
 * @param {boolean} [update=false] - If true, replaces an existing widget instead of inserting a new one.
 */
function injectBuildQueue(availableBuildingsImgs, buildingImgs, availableBuildingLevels, buildQueueElment, update = false) {
    const widgetConfig = settings_cookies.widgets.find(widget => widget.name === 'building_queue');
    const columnToUse = widgetConfig?.column ?? LEFT_COLUMN;
    const extraBuildDiv = buildBuildQueueContent(availableBuildingsImgs, buildingImgs, availableBuildingLevels, buildQueueElment, game_data?.village?.id, document);

    createWidgetElement({ identifier: t('buildQueue.title'), contents: extraBuildDiv, columnToUse, update, extra_name: '', description: '', widgetKey: 'building_queue' });
}

/**
 * Parses active queue slots and building cost/level data out of a village's main-building
 * page and persists them (via bqSet), scoped to the given village. Shared by the current
 * village's widget rendering (getCurrentQueueListElement) and background processing of other
 * villages (refreshBackgroundVillageQueue) — this function never touches the DOM widget.
 * @param {Document} tempElement - Parsed HTML document of the main building screen.
 * @param {string|number} villageId - Village this page belongs to.
 * @returns {{queueBuildIdsActive: string[], queueBuildLevelsActive: number[]}|null} Null (and no
 * state written) when tempElement isn't a valid main-building page.
 */
function parseAndStoreQueueState(tempElement, villageId) {
    if (inspectMainPageDoc(tempElement) !== 'ok') return null;

    storeVillageBuildingLevels(tempElement, villageId);

    var queueBuildIdsActive = [];
    var cancelButtons = tempElement.querySelectorAll('.btn-cancel');
    var dateNextSlot, dateLastSlot;

    //Get times from the cancel buttons row
    if (cancelButtons.length > 0) {
        const allSlotTimestamps = Array.from(cancelButtons).map(btn =>
            extractBuildTimestampFromHTML(btn.parentElement.parentElement.children[3].textContent)
        );
        bqSet('building_queue_slots', villageId, allSlotTimestamps);

        dateNextSlot = allSlotTimestamps[0];
        bqSet('building_queue_next_slot', villageId, dateNextSlot);

        if (cancelButtons.length >= 2) {
            dateLastSlot = allSlotTimestamps[allSlotTimestamps.length - 1];
            bqSet('building_queue_last_slot', villageId, dateLastSlot);
        } else {
            bqRemove('building_queue_last_slot', villageId);
        }
        setCancelBuildIds(cancelButtons, villageId);
    } else {
        bqRemove('building_queue_next_slot', villageId);
        bqRemove('building_queue_slots', villageId);
    }

    var queueBuildLevelsActive = [];
    cancelButtons.forEach(function (element) {
        const row = element.parentElement.parentElement;
        queueBuildIdsActive.push(row.querySelector('.lit-item > img').src.split('/').pop().replace(/\.[^/.]+$/, ''));
        // Extract actual building level from .lit-item text content — last number is language-agnostic
        // e.g. "Ferreiro\nN\u00edvel 19" → 19
        const litText = row.querySelector('.lit-item')?.textContent || '';
        const lvlMatch = litText.trim().match(/(\d+)\s*$/);
        queueBuildLevelsActive.push(lvlMatch ? parseInt(lvlMatch[1], 10) : 0);
    })

    // Store current building levels and actual next-level build time (HTML-sourced, includes
    // world-speed + main-building bonus). Costs (wood/stone/iron/pop) come from buildings_data on demand.
    const buildingLevelsInfo = {};
    tempElement.querySelectorAll("[id^='main_buildrow_']").forEach(row => {
        const buildId = row.id.replace("main_buildrow_", "");
        const tds = row.querySelectorAll("td");
        if (tds.length > 2) {
            // Level from span text content (same as getAllBuildingsImages) — the image filename
            // uses a visual tier number (0-4), NOT the actual building level
            const span = tds[0]?.querySelector('span');
            const lvlMatch = span?.textContent.match(/\d+/);
            const currentLevel = lvlMatch ? parseInt(lvlMatch[0], 10) : 0;
            // Server-rendered time for the next level (exact: includes world speed + main building bonus)
            const nextLevelTimeStr = tds[4]?.innerText.trim() || '';
            buildingLevelsInfo[buildId] = { currentLevel, nextLevelTimeStr };
        }

        const serverCost = getServerBuildCost(tempElement, buildId);
        if (serverCost) updateCachedBuildCost(buildId, serverCost);
    });

    bqSet('nextLevelBuildsQueueInfo', villageId, buildingLevelsInfo);
    bqSet('building_queue_active', villageId, queueBuildIdsActive);
    bqSet('building_queue_active_levels', villageId, queueBuildLevelsActive);

    reconcilePendingUpgrade(villageId, queueBuildIdsActive, queueBuildLevelsActive);

    return { queueBuildIdsActive, queueBuildLevelsActive };
}

/**
 * After a request whose outcome was unknown (network error/timeout), drops the head of the
 * waiting queue if the fresh server state shows that exact upgrade is already active, so it
 * isn't sent a second time.
 * @param {string|number} villageId
 * @param {string[]} activeIds
 * @param {number[]} activeLevels
 */
function reconcilePendingUpgrade(villageId, activeIds, activeLevels) {
    const pending = bqGet('pending_upgrade_check', villageId);
    if (!pending) return;
    bqRemove('pending_upgrade_check', villageId);

    const queue = getBuildQueueItems(villageId);
    const wentThrough = activeIds.some((activeId, index) =>
        activeId.replace(/\d+/g, '') === pending.buildId && activeLevels[index] === pending.level);
    if (!wentThrough || queue[0]?.buildId !== pending.buildId) return;

    queue.shift();
    setBuildQueueItems(villageId, queue);
}

/**
 * Parses the main building page HTML for the CURRENTLY DISPLAYED village, persists queue/cost
 * state (via parseAndStoreQueueState), and returns a TD element containing the
 * rendered queue icons. Only meaningful for the currently loaded village — other villages have
 * no DOM widget to render into (see refreshBackgroundVillageQueue for those).
 * @param {Document} tempElement - Parsed HTML document of the main building screen.
 * @param {string[]} allBuildingsImgs - All building image URLs (used for fake queue icons).
 * @param {string|number} [villageId] - Defaults to the currently loaded village.
 * @returns {HTMLElement} TD element with active and fake queue icons injected.
 */
function getCurrentQueueListElement(tempElement, allBuildingsImgs, villageId) {
    const vId = villageId || game_data?.village?.id;
    var buildQueueElment = document.createElement('td');

    const { queueBuildIdsActive } = parseAndStoreQueueState(tempElement, vId) || { queueBuildIdsActive: [] };

    // inject active real queue
    injectAtiveQueueList(queueBuildIdsActive, buildQueueElment, vId, document)
    // inject waiting fake queue
    injectFakeQueueList(queueBuildIdsActive, buildQueueElment, allBuildingsImgs, vId, document);

    return buildQueueElment;
}

/**
 * Reads the server-calculated cost for the next upgrade from a main page response.
 * The data-cost attributes are preferable to translated text and already include the
 * world's current rules and modifiers.
 * @param {Document} doc - Parsed main page response.
 * @param {string} buildId - Building identifier.
 * @returns {{level:number, wood:number, stone:number, iron:number, pop:number}|null}
 */
function getServerBuildCost(doc, buildId) {
    const row = doc.querySelector('#main_buildrow_' + buildId);
    if (!row) return null;

    const levelLink = row.querySelector('a[data-level-next]');
    const level = Number(levelLink?.getAttribute('data-level-next'));
    const getCost = selector => {
        const value = Number(row.querySelector(selector)?.getAttribute('data-cost'));
        return Number.isFinite(value) && value >= 0 ? value : null;
    };
    const wood = getCost('.cost_wood[data-cost]');
    const stone = getCost('.cost_stone[data-cost]');
    const iron = getCost('.cost_iron[data-cost]');
    const popText = row.querySelector('.population')?.parentElement?.textContent || '';
    const popMatch = popText.match(/\d+/);
    const pop = popMatch ? Number(popMatch[0]) : 0;

    if (!Number.isInteger(level) || level <= 0 || wood === null || stone === null || iron === null) {
        return null;
    }

    return { level, wood, stone, iron, pop };
}

/**
 * Updates one cached building level with costs supplied by the game server.
 * @param {string} buildId - Building identifier.
 * @param {{level:number, wood:number, stone:number, iron:number, pop:number}} serverCost
 * @returns {boolean} Whether the cached cost changed.
 */
function updateCachedBuildCost(buildId, serverCost) {
    const allBuildingsData = JSON.parse(localStorage.getItem('buildings_data') || '{}');
    const currentCost = allBuildingsData[buildId]?.[serverCost.level];
    if (currentCost &&
        currentCost.wood === serverCost.wood &&
        currentCost.stone === serverCost.stone &&
        currentCost.iron === serverCost.iron &&
        currentCost.pop === serverCost.pop) {
        return false;
    }

    allBuildingsData[buildId] = allBuildingsData[buildId] || {};
    allBuildingsData[buildId][serverCost.level] = {
        ...currentCost,
        wood: serverCost.wood,
        stone: serverCost.stone,
        iron: serverCost.iron,
        pop: serverCost.pop
    };
    localStorage.setItem('buildings_data', JSON.stringify(allBuildingsData));
    return true;
}

/**
 * Builds an HTML string showing resource icons and costs for the next level of a building.
 * Used as tooltip content on upgrade buttons.
 * @param {string} buildId - Building identifier (e.g. 'barracks', 'wall').
 * @param {number} nextLevel
 * @param {string|number} [villageId] - Defaults to the currently loaded village.
 * @param {{wood:number, stone:number, iron:number}} [resources] - Resource amounts to compare
 * costs against for the insufficient-resource warning; defaults to live DOM (only valid when
 * villageId is the currently loaded village — see readCurrentVillageDomResources).
 * @returns {string} HTML string, or empty string if data is unavailable.
 */
function createResourceElementsString(buildId, nextLevel, villageId, resources) {
    const vId = villageId || game_data?.village?.id;
    const allBuildingsData = JSON.parse(localStorage.getItem('buildings_data') || '{}');
    const buildInfo = allBuildingsData[buildId]?.[nextLevel];
    if (!buildInfo) return '';

    const res = resources || readCurrentVillageDomResources(vId) || { wood: 0, stone: 0, iron: 0 };
    const currentWood = res.wood;
    const currentStone = res.stone;
    const currentIron = res.iron;

    // Build time:
    // - Immediate next level: use server-rendered time from HTML (exact — includes world speed + main building bonus)
    // - Deeper queue levels: TWStats base time / worldSpeed * main building reduction factor
    //   Factor table (% of base time) per main building level, index 0 = not built (100%):
    const MAIN_BUILDING_FACTORS = [
        1, 0.95, 0.91, 0.86, 0.82, 0.78, 0.75, 0.71, 0.68, 0.64, 0.61,
        0.58, 0.56, 0.53, 0.51, 0.48, 0.46, 0.44, 0.42, 0.40, 0.38,
        0.36, 0.34, 0.33, 0.31, 0.30, 0.28, 0.27, 0.26, 0.24, 0.23
    ];
    const levelsInfo = bqGet('nextLevelBuildsQueueInfo', vId) || {};
    const levelEntry = levelsInfo[buildId];
    let timeStr = '';
    if (levelEntry?.nextLevelTimeStr && nextLevel === levelEntry.currentLevel + 1) {
        // Exact time from the last server-rendered page
        timeStr = levelEntry.nextLevelTimeStr;
    } else if (buildInfo.timeSec) {
        // Approximation for deeper levels: apply main building reduction
        const mainLevel = Math.min(
            levelsInfo['main']?.currentLevel ?? parseInt(game_data?.village?.buildings?.main || '0'),
            30
        );
        const mainFactor = MAIN_BUILDING_FACTORS[mainLevel] ?? 1;
        timeStr = formatMinutesToTime(Math.round(buildInfo.timeSec / getWorldSpeed() * mainFactor) / 60);
    }

    function createSpan(className, value, warn) {
        const span = document.createElement("span");
        span.className = `icon header ${className}`;
        span.style.margin = '0';
        const textNode = document.createTextNode(` ${value}`);
        const wrapper = document.createElement("span");
        if (warn) wrapper.className = 'warn';
        wrapper.appendChild(span);
        wrapper.appendChild(textNode);
        wrapper.style.marginRight = '1px';
        return wrapper.outerHTML;
    }

    const hasPopData = typeof res.pop === 'number' && typeof res.popMax === 'number';
    const popWarn = hasPopData && (res.popMax - res.pop) < buildInfo.pop;

    return (`<div>` +
        createSpan("wood", buildInfo.wood, currentWood < buildInfo.wood) +
        createSpan("stone", buildInfo.stone, currentStone < buildInfo.stone) +
        createSpan("iron", buildInfo.iron, currentIron < buildInfo.iron) +
        `<div>` +
        createSpan("time", timeStr) +
        (buildInfo.pop ? createSpan("population", buildInfo.pop, popWarn) : '') +
        `</div>` +
        `</div>`
    );
}

/**
 * Injects icons for buildings currently in the real (server-side) build queue.
 * Each icon shows a rich live-countdown tooltip (building name, costs, finish time,
 * cancel hint) and opens a confirmation dialog before cancelling.
 * @param {string[]} queueBuildIdsActive - Ordered list of building ids in the active queue.
 * @param {HTMLElement} buildQueueElment - Container TD to append the icons into.
 * @param {string|number} [villageId] - Defaults to the currently loaded village.
 * @param {Document} [doc=document] - Where building name labels are read from.
 * @param {Function} [onAction] - Called once the cancel request settles (success or failure).
 */
function injectAtiveQueueList(queueBuildIdsActive, buildQueueElment, villageId, doc = document, onAction) {
    const vId = villageId || game_data?.village?.id;
    if (queueBuildIdsActive.length) {
        queueBuildIdsActive.forEach(function (id, index) {
            const buildingId = id.replace(/[0-9]/g, '');
            const buildingName = getBuildingDisplayName(buildingId, doc);

            var anchor = document.createElement('a');
            anchor.className = '';
            anchor.style.display = 'inline-flex';
            anchor.style.alignItems = 'center';
            anchor.setAttribute('data-title', `<b>${buildingName}</b>`);

            function fmtMs(ms) {
                if (ms <= 0) return null;
                const s = Math.floor((ms / 1000) % 60);
                const m = Math.floor((ms / 1000 / 60) % 60);
                const h = Math.floor((ms / 1000 / 60 / 60) % 24);
                const d = Math.floor(ms / 1000 / 60 / 60 / 24);
                return (d > 0 ? d + 'd ' : '') + (h > 0 ? h + 'h ' : '') + (m > 0 ? m + 'm ' : '') + s + 's';
            }

            function buildTooltipBody() {
                const now = Date.now();
                const allSlots = (bqGet('building_queue_slots', vId) || []).map(Number);

                let timeHtml = '';
                if (index === 0) {
                    const fmt = fmtMs((allSlots[0] || 0) - now);
                    timeHtml = fmt
                        ? `<div style="margin-top:3px;border-top:1px solid #c1a264;padding-top:3px;">${t('buildQueue.finishesIn', { time: fmt })}</div>`
                        : `<div style="margin-top:3px;color:#aaa;">${t('buildQueue.finishingSoon')}</div>`;
                } else {
                    const startFmt = fmtMs((allSlots[index - 1] || 0) - now);
                    const endFmt = fmtMs((allSlots[index] || 0) - now);
                    timeHtml = (startFmt ? `<div style="margin-top:3px;border-top:1px solid #c1a264;padding-top:3px;">${t('buildQueue.startsIn', { time: startFmt })}</div>` : '')
                        + (endFmt ? `<div>${t('buildQueue.finishesIn', { time: endFmt })}</div>` : `<div style="color:#aaa;">${t('buildQueue.finishingSoon')}</div>`);
                }

                const cancelHint = `<div style="margin-top:4px;border-top:1px solid #c1a264;padding-top:3px;color:#e06060;">${t('buildQueue.clickToCancel')}</div>`;
                return timeHtml + cancelHint;
            }

            anchor.style.border = '1px solid #7d510f';

            anchor.onclick = function () {
                hideLiveTooltip();
                UI.ConfirmationBox(
                    t('buildQueue.cancelConfirm', { name: escapeHtml(buildingName) }),
                    [{
                        text: t('button.ok'),
                        callback: function () { removeFromActiveBuildQueue(index, vId).then(() => { if (onAction) onAction(); }); },
                        confirm: true
                    }],
                    'tw_cancel_active_build_' + index,
                    false,
                    true
                );
            };

            var span = document.createElement('span');
            span.className = 'icon header village active_queue';
            span.style.backgroundImage = 'url(https://dspt.innogamescdn.com/asset/95eda994/graphic/buildings/mid/' + id + '.png)';
            span.style.backgroundPosition = '0px 0px';
            span.style.backgroundSize = 'contain';
            span.style.backgroundRepeat = 'no-repeat';
            span.style.width = '24px';
            span.style.marginRight = '4px';
            span.style.position = 'relative';
            span.style.display = 'inline-block';
            span.style.cursor = 'pointer';

            const hideLiveTooltip = attachLiveTooltip(span, function () {
                anchor.setAttribute('data-tooltip-tpl', buildTooltipBody());
            });

            var progressBar = document.createElement('div');
            progressBar.style.position = 'absolute';
            progressBar.style.bottom = '0';
            progressBar.style.left = '0';
            progressBar.style.width = '100%';
            progressBar.style.height = '4px';
            progressBar.style.backgroundColor = '#4caf50';

            span.appendChild(progressBar);
            anchor.appendChild(span);
            buildQueueElment.appendChild(anchor);
        });
    }
}

/**
 * Reorders one item in the local waiting queue and keeps its target levels aligned with the
 * resulting order.
 * @param {number} fromIndex
 * @param {number} insertionIndex - Position before which the item should be inserted.
 * @param {string|number} villageId
 * @returns {boolean} Whether the queue order changed.
 */
function reorderBuildQueueItem(fromIndex, insertionIndex, villageId) {
    const queueItems = getBuildQueueItems(villageId);
    if (!Number.isInteger(fromIndex) || !Number.isInteger(insertionIndex)
        || fromIndex < 0 || fromIndex >= queueItems.length
        || insertionIndex < 0 || insertionIndex > queueItems.length) return false;

    const oldHead = queueItems[0];
    const toIndex = insertionIndex > fromIndex ? insertionIndex - 1 : insertionIndex;
    if (toIndex === fromIndex) return false;
    const [item] = queueItems.splice(fromIndex, 1);
    queueItems.splice(toIndex, 0, item);

    const activeBuilds = bqGet('building_queue_active', villageId) || [];
    const waitingCounts = {};
    queueItems.forEach(queueItem => {
        const buildId = queueItem.buildId;
        const currentLevel = getBuildingCurrentLevel(buildId, villageId);
        const activeCount = activeBuilds.filter(id => id.replace(/\d+/g, '') === buildId).length;
        const targetLevel = currentLevel === null
            ? 0
            : currentLevel + activeCount + (waitingCounts[buildId] || 0) + 1;
        if (targetLevel > 0) queueItem.level = targetLevel;
        else queueItem.level = queueItem.level || 0;
        waitingCounts[buildId] = (waitingCounts[buildId] || 0) + 1;
    });
    setBuildQueueItems(villageId, queueItems);

    if (oldHead !== queueItems[0]) {
        clearVillageBuildQueueTimeout(villageId);
        clearBuildFailure(villageId);
        bqSet('waiting_for_queue', villageId, {});
        if (villageId != game_data?.village?.id) decideNextQueueAction(villageId);
    }
    return true;
}

/**
 * Injects icons for buildings waiting in the local (fake) queue, i.e. queued by the script
 * but not yet submitted to the server. Each icon allows removal on click.
 * The first item's tooltip shows a live countdown to the next retry attempt;
 * subsequent items show their position in the queue.
 * @param {string[]} queueBuildIdsActive - Active queue ids (unused; kept for call-site compatibility).
 * @param {HTMLElement} buildQueueElment - Container TD to append the icons into.
 * @param {string[]} allBuildingsImgs - All building image URLs, used to resolve the icon src.
 * @param {string|number} [villageId] - Defaults to the currently loaded village.
 * @param {Document} [doc=document] - Where building name labels are read from.
 * @param {{wood:number, stone:number, iron:number}} [resources] - Passed through to
 * createResourceElementsString for the cost tooltip.
 * @param {Function} [onAction] - Called right after a waiting item is removed (synchronous).
 */
function injectFakeQueueList(queueBuildIdsActive, buildQueueElment, allBuildingsImgs, villageId, doc = document, resources, onAction) {
    const vId = villageId || game_data?.village?.id;
    var queueItems = getBuildQueueItems(vId);
    if (!queueItems.length) return;

    // Scheduled time (ms epoch) when addToBuildQueue() will next fire for this village
    const scheduledEndTime = parseInt(localStorage.getItem('endTime_' + getBuildQueueTimeoutId(vId))) || 0;

    queueItems.forEach(function ({ buildId: id, level: targetLevel }, fakeIndex) {
        const buildingName = getBuildingDisplayName(id, doc);

        var anchor = document.createElement('a');
        anchor.className = '';
        anchor.style.display = 'inline-flex';
        anchor.style.alignItems = 'center';
        anchor.style.cursor = 'grab';
        anchor.draggable = true;
        anchor.setAttribute('data-build-queue-index', fakeIndex);
        anchor.setAttribute('data-title', `<b>${buildingName}</b>`);
        anchor.style.border = '1px solid #7d510f';
        let suppressClickAfterDrag = false;
        anchor.onclick = function () {
            if (suppressClickAfterDrag) return;
            hideLiveTooltip();
            removeFromBuildQueue(fakeIndex, vId);
            if (onAction) onAction();
        }
        anchor.addEventListener('dragstart', function (event) {
            if (buildQueueRequestInFlightByVillage[vId]) {
                event.preventDefault();
                return;
            }
            suppressClickAfterDrag = true;
            event.dataTransfer?.setData('text/plain', String(fakeIndex));
            if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
            anchor.style.opacity = '0.5';
        });
        anchor.addEventListener('dragend', function () {
            anchor.style.opacity = '';
            setTimeout(() => { suppressClickAfterDrag = false; }, 0);
        });
        anchor.addEventListener('dragover', function (event) {
            if (!buildQueueRequestInFlightByVillage[vId]) event.preventDefault();
        });
        anchor.addEventListener('drop', function (event) {
            event.preventDefault();
            if (buildQueueRequestInFlightByVillage[vId]) return;

            const fromIndex = Number(event.dataTransfer?.getData('text/plain'));
            if (!Number.isInteger(fromIndex)) return;
            const rect = anchor.getBoundingClientRect();
            const dropAfterTarget = event.clientX > rect.left + rect.width / 2;
            const insertionIndex = fakeIndex + (dropAfterTarget ? 1 : 0);
            if (reorderBuildQueueItem(fromIndex, insertionIndex, vId)) {
                if (onAction) onAction();
                else if (vId == game_data?.village?.id) fetchBuildQueueWidget(true);
            }
        });

        const costHtml = createResourceElementsString(id, targetLevel || 0, vId, resources) || '';

        // Builds tooltip body: resource costs + time info line
        function buildTooltipBody() {
            let timeHtml = '';
            if (fakeIndex === 0 && isVillageBuildPaused(vId)) {
                timeHtml = `<div style="margin-top:3px;border-top:1px solid #c1a264;padding-top:3px;color:#e06060;">${t('buildQueue.pausedTooltip')}</div>`;
            } else if (fakeIndex === 0 && scheduledEndTime > 0) {
                const remaining = scheduledEndTime - Date.now();
                if (remaining > 0) {
                    const s = Math.floor((remaining / 1000) % 60);
                    const m = Math.floor((remaining / 1000 / 60) % 60);
                    const h = Math.floor((remaining / 1000 / 60 / 60) % 24);
                    const d = Math.floor(remaining / 1000 / 60 / 60 / 24);
                    const fmt = (d > 0 ? d + 'd ' : '') + (h > 0 ? h + 'h ' : '') + (m > 0 ? m + 'm ' : '') + s + 's';
                    timeHtml = `<div style="margin-top:3px;border-top:1px solid #c1a264;padding-top:3px;color:#888;">${t('buildQueue.nextAttemptIn', { time: fmt })}</div>`;
                } else {
                    timeHtml = `<div style="margin-top:3px;color:#aaa;">${t('buildQueue.retryingSoon')}</div>`;
                }
            } else if (fakeIndex > 0) {
                timeHtml = `<div style="margin-top:3px;border-top:1px solid #c1a264;padding-top:3px;color:#aaa;">${t('buildQueue.positionInQueue', { position: fakeIndex + 1 })}</div>`;
            }
            const removeHint = `<div style="margin-top:4px;border-top:1px solid #c1a264;padding-top:3px;color:#e06060;">${t('buildQueue.clickToRemove')}</div>`;
            return costHtml + timeHtml + removeHint;
        }

        anchor.setAttribute('data-tooltip-tpl', buildTooltipBody());

        var span = document.createElement('span');
        span.className = 'icon header village';
        span.style.backgroundImage = 'url(' + allBuildingsImgs.find(el => new RegExp('/' + id + '\\d+\\.').test(el)) + ')';
        //span.style.backgroundImage = 'url(https://dspt.innogamescdn.com/asset/95eda994/graphic/buildings/mid/' + id + '.png)'
        span.style.backgroundPosition = '0px 0px';
        span.style.backgroundSize = 'contain';
        span.style.backgroundRepeat = 'no-repeat';
        span.style.width = '24px';
        span.style.marginRight = '4px';
        span.style.position = 'relative';
        span.style.display = 'inline-block';
        span.style.cursor = 'grab';

        var progressBar = document.createElement('div');
        progressBar.style.position = 'absolute';
        progressBar.style.bottom = '0';
        progressBar.style.left = '0';
        progressBar.style.width = '100%';
        progressBar.style.height = '4px';
        progressBar.style.backgroundColor = 'orange';

        span.appendChild(progressBar);

        // Only the first waiting item has a live countdown
        const hideLiveTooltip = attachLiveTooltip(span, function () {
            anchor.setAttribute('data-tooltip-tpl', buildTooltipBody());
        }, { live: fakeIndex === 0 && scheduledEndTime > 0 });

        anchor.appendChild(span);
        buildQueueElment.appendChild(anchor);
    });
}

/**
 * Entry point for rendering the building queue widget from raw main-screen HTML of the
 * CURRENTLY DISPLAYED village. Parses the HTML, extracts building data, builds the queue
 * element, injects the widget, and decides the next automatic queue action.
 * @param {string} mainElement - Raw HTML string of the main building page.
 * @param {boolean} update - If true, replaces the existing widget in the DOM.
 * @param {string|number} [villageId] - Defaults to the currently loaded village.
 * @param {{skipDecision?: boolean}} [options] - skipDecision: leave the next-action decision to the
 * caller (used right after an upgrade, which decides once its request has released the lock).
 */
function injectQueues(mainElement, update, villageId, { skipDecision = false } = {}) {
    const vId = villageId || game_data?.village?.id;
    if (mainElement) {
        const parser = new DOMParser();
        const tempElement = parser.parseFromString(mainElement, 'text/html');

        const pageStatus = inspectMainPageDoc(tempElement);
        if (pageStatus !== 'ok') {
            if (pageStatus === 'bot_protection') blockOnBotProtection();
            else showAutoHideBox('[' + getVillageName(vId) + '] ' + t('buildQueue.invalidResponse'), true);
            return;
        }

        var { availableBuildingsImgs, availableBuildingLevels, allBuildingsImgs, allAvailableBuildingLevels } = getAllBuildingsImages(tempElement);
        var buildQueueElment = getCurrentQueueListElement(tempElement, allBuildingsImgs, vId);

        if (settings_cookies.general['show__building_queue_all']) {
            injectBuildQueue(allBuildingsImgs, availableBuildingsImgs, allAvailableBuildingLevels, buildQueueElment, update);
        } else {
            injectBuildQueue(availableBuildingsImgs, availableBuildingsImgs, availableBuildingLevels, buildQueueElment, update);
        }
        setOngoingBuildingLevels();
        scheduleCompletionNotification(vId);
        // Refresh the main building's visual-label-extra with the updated queue end time.
        if (typeof getMainQueueTime === 'function') getMainQueueTime();
        // After fresh data: if a slot is free and there's a waiting item, decide immediately.
        if (!skipDecision) decideNextQueueAction(vId, readCurrentVillageDomResources(vId));
    }
}

/**
 * Shared decision logic: given a village's current queue/resource state, either promotes the
 * next waiting item immediately (resources available and a slot is free) or (re)schedules the
 * next automatic check. Used both for the currently displayed village (from injectQueues, with
 * live DOM resources) and for background villages (from refreshBackgroundVillageQueue, with
 * resources parsed from a freshly fetched page).
 * @param {string|number} [villageId] - Defaults to the currently loaded village.
 * @param {{wood:number, stone:number, iron:number}|null} [resources] - Known current resources.
 */
function decideNextQueueAction(villageId, resources) {
    const vId = villageId || game_data?.village?.id;
    const _bq = getBuildQueueItems(vId);
    const _wfq = bqGet('waiting_for_queue', vId) || {};
    if (!_bq.length || isVillageBuildPaused(vId)) return;

    if (!isVillageQueueFull(vId) && !_wfq.buildId) {
        // Slot free, not already waiting for resources — compare costs against known resources now.
        const _allBuildingsData = JSON.parse(localStorage.getItem('buildings_data') || '{}');
        const buildInfo = _allBuildingsData[_bq[0].buildId]?.[_bq[0].level || 0];
        const hasResources = hasEnoughForBuild(resources, buildInfo);
        if (hasResources) {
            addToBuildQueue(undefined, vId); // resources available — promote immediately
        } else {
            updateBuildQueueTimers(vId); // not enough resources (or unknown) — maintain scheduled retry
        }
    } else {
        updateBuildQueueTimers(vId); // queue full or already waiting for resources
    }
}

/**
 * Scans the buildings table and returns categorised image URL and level arrays.
 * Separates buildings that are currently upgradeable from the full building list.
 * @param {Document} tempElement - Parsed HTML document of the main building screen.
 * @returns {{ availableBuildingsImgs: string[], availableBuildingLevels: string[], allBuildingsImgs: string[], allAvailableBuildingLevels: string[] }}
 */
function getAllBuildingsImages(tempElement) {
    var buildingsElement = tempElement.querySelector('#buildings');
    var allBuildingsImgs = [], availableBuildingsImgs = [], allAvailableBuildingLevels = [], availableBuildingLevels = [];
    if (buildingsElement) {
        var trs = buildingsElement.querySelectorAll('tr');
        trs.forEach(function (tr) {
            if (tr.id !== '') {
                var tds = tr.querySelectorAll('td');
                if (tds.length > 2) {
                    var buildButtons = tr.querySelector('.btn-build');
                    if (buildButtons) {
                        const span = tds[0].querySelector('span');
                        const lvl = span ? (span.textContent.match(/\d+/) || ['0']) : null;
                        const a = tds[0].querySelector('a');

                        //get lvls and images for available buildings only
                        if (buildButtons.style.display !== 'none') {
                            if (lvl) availableBuildingLevels.push(lvl[0]);
                            if (a && lvl) availableBuildingsImgs.push(a.querySelector('img').src);
                        }
                        //get lvls and images for all buildings
                        if (lvl) allAvailableBuildingLevels.push(lvl[0]);
                        if (a && lvl) allBuildingsImgs.push(a.querySelector('img').src);
                    }
                }
            }
        });
    }

    return { availableBuildingsImgs, availableBuildingLevels, allBuildingsImgs, allAvailableBuildingLevels };
}

/**
 * Extracts the server-side order ids from cancel buttons and stores them (via bqSet)
 * so they can be used later to cancel active queue slots.
 * @param {NodeList} cancelButtons - Cancel button elements from the active build queue rows.
 * @param {string|number} [villageId] - Defaults to the currently loaded village.
 */
function setCancelBuildIds(cancelButtons, villageId) {
    var ids = [];
    cancelButtons.forEach(btn => {
        var id = new URLSearchParams(new URL(btn.href).search).get('id');
        if (id) ids.push(id);
    });
    bqSet('queue_cancelIds', villageId, ids);
}

/**
 * Adds a building to the queue or immediately upgrades it if a slot is free.
 * If called without an id, attempts to promote the first waiting entry in the fake queue.
 * @param {string} [build_id] - Building id to queue. Omit to process the next queued item.
 * @param {string|number} [villageId] - Village to act on. Defaults to the currently loaded village.
 * @param {HTMLElement} [actionButton] - Button to show as loading while the action runs.
 * @param {Function} [onSettled] - Called once the action's outcome is known (see callUpgradeBuilding).
 * @returns {boolean} True when an upgrade request was dispatched (and will call onSettled).
 */
function addToBuildQueue(build_id, villageId, actionButton, onSettled) {
    const vId = villageId || game_data?.village?.id;
    const isCurrent = vId == game_data?.village?.id;
    if (build_id) {
        const targetLevel = getNextBuildLevel(build_id, vId);
        if (isBuildLevelAtMaximum(build_id, targetLevel)) {
            setBuildQueueButtonLoading(actionButton, false);
            showBuildMaximumMessage(vId, build_id);
            return false;
        }
        const hasPendingQueue = getBuildQueueItems(vId).length > 0
            || !!(bqGet('waiting_for_queue', vId) || {}).buildId;
        if (!isVillageQueueFull(vId) && !hasPendingQueue) {
            return callUpgradeBuilding(build_id, vId, actionButton, { onSettled });
        } else {
            // The target level is fixed now, when the entry is added.
            const queueItems = getBuildQueueItems(vId);
            queueItems.push({ buildId: build_id, level: targetLevel });
            setBuildQueueItems(vId, queueItems);

            // A free slot with older entries still waiting: the head goes first, the click keeps its place.
            const canPromoteNow = !isVillageQueueFull(vId) && !(bqGet('waiting_for_queue', vId) || {}).buildId && !isVillageBuildPaused(vId);
            if (!canPromoteNow) updateBuildQueueTimers(vId);
            // A dispatched promotion reports back through onSettled; otherwise nothing else will.
            const promotedHere = canPromoteNow && !isCurrent && addToBuildQueue(undefined, vId, undefined, onSettled);

            // No cached page to patch anymore — always fetch a fresh copy for the current village.
            if (isCurrent) {
                fetchBuildQueueWidget(true, function () {
                    setBuildQueueButtonLoading(actionButton, false);
                    if (onSettled) onSettled();
                });
            } else {
                // With onSettled the caller re-renders (replacing the button), so it stays loading until then.
                if (!onSettled) setBuildQueueButtonLoading(actionButton, false);
                if (!promotedHere && onSettled) onSettled();
            }
            showAutoHideBox('[' + getVillageName(vId) + '] ' + t('buildQueue.addedToWaitingQueue'), false);
        }
    } else {
        const queueItems = getBuildQueueItems(vId);
        const waitingFor = bqGet('waiting_for_queue', vId) || {};
        if (!isVillageQueueFull(vId) && queueItems.length && !isVillageBuildPaused(vId)) {
            const waitingBuildId = queueItems[0].buildId;
            const queuedTargetLevel = queueItems[0].level || getNextBuildLevel(waitingBuildId, vId, 0);
            if (isBuildLevelAtMaximum(waitingBuildId, queuedTargetLevel)) {
                queueItems.shift();
                setBuildQueueItems(vId, queueItems);
                clearVillageBuildQueueTimeout(vId);
                bqSet('waiting_for_queue', vId, {});
                showBuildMaximumMessage(vId, waitingBuildId);
                if (isCurrent) fetchBuildQueueWidget(true);
                return false;
            }
            // If a build was waiting for resources, the timer just fired meaning resources should now be available.
            // Clear the waiting state so callUpgradeBuilding can proceed normally.
            if (waitingFor.buildId) {
                bqSet('waiting_for_queue', vId, {});
            }
            return callUpgradeBuilding(waitingBuildId, vId, undefined, { fromQueue: true, onSettled });
        }
        if (queueItems.length && !isVillageBuildPaused(vId) && isVillageQueueFull(vId)) {
            // Fired before a slot actually freed up: without a new trigger the head would stall.
            scheduleVillageQueueRefresh(vId, Math.max(getMsUntilNextBuildSlotFree(vId) ?? 0, 60 * 1000));
        }
    }
    return false;
}

/**
 * Removes an entry from the local (fake) waiting queue by index and refreshes the widget.
 * If the removed item was first in line, its associated timeout is also cleared.
 * @param {number} build_index - Zero-based index into the fake queue array.
 * @param {string|number} [villageId] - Defaults to the currently loaded village.
 */
function removeFromBuildQueue(build_index, villageId) {
    const vId = villageId || game_data?.village?.id;
    const queueItems = getBuildQueueItems(vId);
    queueItems.splice(build_index, 1);
    setBuildQueueItems(vId, queueItems);

    if (build_index === 0) {
        clearVillageBuildQueueTimeout(vId);
        clearBuildFailure(vId);
        bqSet('waiting_for_queue', vId, {});
    }
    // Only the loaded village has a sidebar widget to refresh.
    if (vId == game_data?.village?.id) fetchBuildQueueWidget(true);
    showAutoHideBox('[' + getVillageName(vId) + '] ' + t('buildQueue.removedFromWaitingQueue'), false);
}

/**
 * Cancels an active (server-side) build queue slot by index and refreshes the widget.
 * @param {number} build_index - Zero-based index into the active queue array.
 * @param {string|number} [villageId] - Defaults to the currently loaded village.
 */
async function removeFromActiveBuildQueue(build_index, villageId) {
    const vId = villageId || game_data?.village?.id;
    const cancelIds = bqGet('queue_cancelIds', vId);
    try {
        const cancelResponse = await callRemoveFromActiveBuildingQueue(cancelIds[build_index], vId);

        var building_active_queue = bqGet('building_queue_active', vId);
        building_active_queue.splice(build_index, 1);
        bqSet('building_queue_active', vId, building_active_queue);
        var _activeLevels = bqGet('building_queue_active_levels', vId) || [];
        _activeLevels.splice(build_index, 1);
        bqSet('building_queue_active_levels', vId, _activeLevels);
        const activeSlots = bqGet('building_queue_slots', vId) || [];
        activeSlots.splice(build_index, 1);
        bqSet('building_queue_slots', vId, activeSlots);

        // Only the loaded village has a sidebar widget to refresh.
        if (vId == game_data?.village?.id) fetchBuildQueueWidget(true);
    } catch (error) {
        showAutoHideBox('[' + getVillageName(vId) + '] ' + t('buildQueue.errorRemoving'), error);
        console.error('Error removing building:', error);
    }
}

/**
 * Sends a GET request to upgrade the given building. Handles both success (slot freed)
 * and error (insufficient resources or full queue) cases, updating the fake queue accordingly.
 * Works for the currently displayed village (refreshes the DOM widget) as well as any other
 * account village (updates its persisted state only — there's no widget to refresh for it).
 * @param {string|null} id - Building id to upgrade, or null to trigger a queue cleanup.
 * @param {string|number} [villageId] - Defaults to the currently loaded village.
 * @param {HTMLElement} [actionButton] - Button to show as loading/busy while the request runs.
 * @param {{fromQueue?: boolean, onSettled?: Function}} [options] - fromQueue: `id` is the head of
 * the waiting queue (as opposed to a direct click), so success removes that head entry.
 * onSettled: called once the request has been processed, with the post-upgrade main page
 * Document when the server returned a usable one, else with null.
 * @returns {boolean} True when a request was dispatched, false when it was skipped.
 */
function callUpgradeBuilding(id, villageId, actionButton, { fromQueue = false, onSettled } = {}) {
    const vId = villageId || game_data?.village?.id;
    const isCurrent = vId == game_data?.village?.id;
    if (id) {
        if (isBotProtectionActive()) {
            setBuildQueueButtonLoading(actionButton, false);
            return false;
        }
        const targetLevel = fromQueue
            ? getBuildQueueItems(vId)[0]?.level || getNextBuildLevel(id, vId, 0)
            : getNextBuildLevel(id, vId);
        if (isBuildLevelAtMaximum(id, targetLevel)) {
            setBuildQueueButtonLoading(actionButton, false);
            showBuildMaximumMessage(vId, id);
            return false;
        }
        const lastRequest = bqGet('last_upgrade_request', vId);
        const isDuplicate = !!lastRequest && lastRequest.buildId === id && lastRequest.level === targetLevel
            && Date.now() - lastRequest.at < DUPLICATE_UPGRADE_WINDOW_MS;
        if (buildQueueRequestInFlightByVillage[vId] || isDuplicate) {
            releaseBusyUpgrade(vId, actionButton);
            return false;
        }
        buildQueueRequestInFlightByVillage[vId] = true;
        setBuildQueueButtonLoading(actionButton, true);
        Promise.resolve(runExclusiveUpgrade(vId, () => sendUpgradeRequest(id, vId, targetLevel, fromQueue, isCurrent, onSettled)))
            .then(result => ({ ran: result !== false, doc: result?.doc || null }), error => {
                console.error('[TW BuildQueue] Upgrade request failed', error);
                return { ran: true, doc: null };
            })
            .then(({ ran, doc }) => {
                delete buildQueueRequestInFlightByVillage[vId];
                setBuildQueueButtonLoading(actionButton, false);
                if (!ran) releaseBusyUpgrade(vId, actionButton);
                else if (doc) continueQueueAfterUpgrade(vId, doc);
            });
        return true;
    } else {
        // Reset: drop any invalid entries that may have been left in the queue
        setBuildQueueItems(vId, getBuildQueueItems(vId).filter(item => item?.buildId));
        bqRemove('building_queue_next_slot', vId);

        showAutoHideBox('[' + getVillageName(vId) + '] ' + t('buildQueue.invalidQueueReset'), true);
        if (isCurrent) fetchBuildQueueWidget(true);
    }
}

/**
 * Called when an upgrade was skipped because the village already has a request in transit (this
 * tab or another one). Only a user click gets feedback; automatic triggers stay silent.
 * @param {string|number} villageId
 * @param {HTMLElement} [actionButton]
 */
function releaseBusyUpgrade(villageId, actionButton) {
    if (!actionButton) return;
    setBuildQueueButtonLoading(actionButton, false);
    showAutoHideBox('[' + getVillageName(villageId) + '] ' + t('buildQueue.requestInProgress'), true);
}

/**
 * Decides the next queue action once an upgrade request has fully settled (lock and in-flight flag
 * released, so a promotion can actually be sent), using the post-upgrade resources. Skipped when the
 * response was a refusal, which already scheduled its own retry.
 * @param {string|number} villageId
 * @param {Document} doc - The main page returned by the upgrade.
 */
function continueQueueAfterUpgrade(villageId, doc) {
    if ((bqGet('waiting_for_queue', villageId) || {}).buildId) return;
    decideNextQueueAction(villageId, readResourcesFromDoc(doc));
}

/**
 * Sends the upgrade GET and resolves once it has settled and its response has been processed,
 * so the caller's cross-tab lock covers the whole exchange.
 * @param {Function} [onSettled] - Called with the post-upgrade main page Document, or null.
 * @returns {Promise<{doc: Document|null}>} The main page the response yielded, if usable.
 */
function sendUpgradeRequest(id, vId, targetLevel, fromQueue, isCurrent, onSettled) {
    const settle = function (doc) {
        try {
            if (onSettled) onSettled(doc);
        } catch (e) {
            console.error('[TW BuildQueue] Error in onSettled callback', e);
        }
    };
    return new Promise(function (resolve) {
        let settledDoc = null;
        bqSet('last_upgrade_request', vId, { buildId: id, level: targetLevel, at: Date.now() });
        $.ajax({
            'url': getVillageLinkBase(vId) + 'main&action=upgrade_building&id=' + id + '&type=main&h=' + game_data.csrf,
            'type': 'GET',
            // Without a timeout a hung request would hold the cross-tab lock until the page closes.
            'timeout': 30000,
            'success': function (data) {
                try {
                    settledDoc = handleUpgradeResponse(data, id, vId, targetLevel, fromQueue, isCurrent);
                } catch (e) {
                    console.error('[TW BuildQueue] Error handling upgrade response', e);
                }
                settle(settledDoc);
            },
            'error': function (jqXHR) {
                try {
                    handleUpgradeRequestError(jqXHR, id, vId, targetLevel, fromQueue);
                } catch (e) {
                    console.error('[TW BuildQueue] Error handling upgrade failure', e);
                }
                settle(null);
            },
            'complete': function () { resolve({ doc: settledDoc }); }
        });
    });
}

/**
 * Handles an upgrade request that never produced a usable answer (network error, timeout, HTTP
 * error, or a page that isn't the main screen). The upgrade may or may not have been applied, so
 * nothing is resent blindly: a later refresh re-reads the server state first.
 * @param {number} [retryAfterMs] - Minimum delay requested by the server (429 Retry-After).
 */
function recoverFromFailedUpgrade(vId, id, targetLevel, fromQueue, retryAfterMs) {
    const villageTag = '[' + getVillageName(vId) + '] ';
    bqRemove('last_upgrade_request', vId);
    if (!fromQueue) {
        showAutoHideBox(villageTag + t('buildQueue.requestFailedManual'), true);
        return;
    }

    bqSet('pending_upgrade_check', vId, { buildId: id, level: targetLevel });
    const failure = recordBuildFailure(vId, id);
    if (failure.paused) {
        showAutoHideBox(villageTag + t('buildQueue.pausedAfterFailures'), true);
        return;
    }
    const delayMs = Math.max(failure.delayMs, retryAfterMs || 0);
    showAutoHideBox(villageTag + t('buildQueue.requestFailed', { time: formatRetryDelay(delayMs) }), true);
    scheduleVillageQueueRefresh(vId, delayMs);
}

function handleUpgradeRequestError(jqXHR, id, vId, targetLevel, fromQueue) {
    const status = jqXHR?.status || 0;
    if (status === 403) {
        bqRemove('last_upgrade_request', vId);
        blockOnBotProtection();
        return;
    }
    let retryAfterMs = 0;
    if (status === 429) {
        const seconds = Number(jqXHR.getResponseHeader?.('Retry-After'));
        if (Number.isFinite(seconds) && seconds > 0) retryAfterMs = seconds * 1000;
    }
    recoverFromFailedUpgrade(vId, id, targetLevel, fromQueue, retryAfterMs);
}

/**
 * Processes a completed upgrade response: success (slot used), a recognised refusal (waiting for
 * resources/slot, warehouse or farm too small, unexplained), or an unexpected page.
 * @returns {Document|null} The parsed main page (whose state was just persisted), or null when the
 * response wasn't a usable main page.
 */
function handleUpgradeResponse(data, id, vId, targetLevel, fromQueue, isCurrent) {
    const tempElement = new DOMParser().parseFromString(data, 'text/html');
    const pageStatus = inspectMainPageDoc(tempElement);
    if (pageStatus === 'bot_protection') {
        bqRemove('last_upgrade_request', vId);
        blockOnBotProtection();
        return null;
    }
    if (pageStatus !== 'ok') {
        recoverFromFailedUpgrade(vId, id, targetLevel, fromQueue);
        return null;
    }

    const main = tempElement.querySelector('#building_wrapper');
    const isError = tempElement.querySelector('.error_box');
    const queueItems = getBuildQueueItems(vId);
    const wasFromQueue = fromQueue && queueItems[0]?.buildId === id;
    const villageTag = '[' + getVillageName(vId) + '] ';
    const applyServerState = function () {
        // The next-action decision happens in continueQueueAfterUpgrade, once the lock is released.
        if (isCurrent) injectQueues(data, true, vId, { skipDecision: true });
        else parseAndStoreQueueState(tempElement, vId);
    };

    if (isError === null && main) {
        // Success: only now shift if item was at queue[0], then clear waiting state
        if (wasFromQueue) {
            queueItems.shift();
            setBuildQueueItems(vId, queueItems);
        }
        clearBuildFailure(vId);
        clearVillageBuildQueueTimeout(vId);
        bqSet('waiting_for_queue', vId, {});
        showAutoHideBox(villageTag + t('buildQueue.buildSentToQueue'), false);
        applyServerState(); // updates building_queue_next_slot via bqSet
        if (!isCurrent) scheduleCompletionNotification(vId);
        return tempElement;
    }

    // The head changed while the request was in flight (e.g. the user removed it): just resync.
    if (fromQueue && !wasFromQueue) {
        applyServerState();
        return tempElement;
    }

    // Detect full queue from the response HTML in case the cached flag is stale
    const queueFullInResponse = tempElement.querySelectorAll('.btn-cancel').length >= getMaxBuildQueueSize();
    const serverCost = getServerBuildCost(tempElement, id);
    if (serverCost) {
        updateCachedBuildCost(id, serverCost);
    }
    // Refused: item was NOT removed — if it came from a direct click (not queue), add to front
    if (!fromQueue) {
        queueItems.unshift({ buildId: id, level: targetLevel });
    } else {
        queueItems[0].level = targetLevel;
    }
    setBuildQueueItems(vId, queueItems);

    const buildInfo = (JSON.parse(localStorage.getItem('buildings_data') || '{}')[id] || {})[targetLevel];
    const resources = readResourcesFromDoc(tempElement);
    const storageCapacity = readStorageCapacity(tempElement);
    const inactiveCell = tempElement.querySelector('#main_buildrow_' + id + ' .inactive');
    // Prefer the server's own end timestamp; the localized text parse is only a fallback.
    const availableAtSeconds = parseInt(inactiveCell?.querySelector('[data-endtime]')?.getAttribute('data-endtime'), 10);
    const hasEndTimestamp = Number.isFinite(availableAtSeconds);
    const timeAvailable = !hasEndTimestamp && inactiveCell ? extractBuildTimeFromHTML(inactiveCell.textContent) : null;

    if (hasEndTimestamp || timeAvailable) {
        clearBuildFailure(vId);
        if (hasEndTimestamp) {
            const availableAtMs = availableAtSeconds * 1000;
            const localAvailableAt = new Date(availableAtMs + serverTimezoneOffsetMs);
            const dayOffset = Math.floor((availableAtMs + serverTimezoneOffsetMs) / 86400000)
                - Math.floor((getServerNowMs() + serverTimezoneOffsetMs) / 86400000);
            showAutoHideBox(villageTag + t('buildQueue.addedToQueueAt', {
                day: dayOffset <= 0 ? t('common.today') : t('common.tomorrow'),
                time: String(localAvailableAt.getUTCHours()).padStart(2, '0') + ':' + String(localAvailableAt.getUTCMinutes()).padStart(2, '0')
            }));
            bqSet('waiting_for_queue', vId, { buildId: id, endTimeMs: availableAtMs });
        } else {
            showAutoHideBox(villageTag + t('buildQueue.addedToQueueAt', { day: timeAvailable[0] == '0' ? t('common.today') : t('common.tomorrow'), time: timeAvailable[1] + ':' + timeAvailable[2] }));
            bqSet('waiting_for_queue', vId, { buildId: id, time: timeAvailable });
        }
        updateBuildQueueTimers(vId);
    } else if (queueFullInResponse) {
        clearBuildFailure(vId);
        showAutoHideBox(villageTag + t('buildQueue.queueFull'), false);
        bqSet('waiting_for_queue', vId, { buildId: id });
        updateBuildQueueTimers(vId);
    } else if (buildInfo && storageCapacity && Math.max(buildInfo.wood, buildInfo.stone, buildInfo.iron) > storageCapacity) {
        // Never affordable until the warehouse grows, so don't keep retrying.
        bqSet('waiting_for_queue', vId, { buildId: id });
        recordBuildFailure(vId, id, true);
        showAutoHideBox(villageTag + t('buildQueue.storageTooSmall'), true);
    } else if (buildInfo?.pop && resources && typeof resources.pop === 'number' && typeof resources.popMax === 'number'
        && (resources.popMax - resources.pop) < buildInfo.pop) {
        bqSet('waiting_for_queue', vId, { buildId: id });
        const failure = recordBuildFailure(vId, id);
        if (failure.paused) {
            showAutoHideBox(villageTag + t('buildQueue.pausedAfterFailures'), true);
        } else {
            showAutoHideBox(villageTag + t('buildQueue.populationFull'), true);
            scheduleVillageAddToBuildQueue(vId, failure.delayMs);
        }
    } else if (buildInfo && resources && !hasEnoughForBuild(resources, buildInfo)) {
        // Resources are simply still arriving; the resource polling also covers this.
        clearBuildFailure(vId);
        showAutoHideBox(villageTag + t('buildQueue.retryingResources'), false);
        bqSet('waiting_for_queue', vId, { buildId: id });
        scheduleVillageAddToBuildQueue(vId, 60 * 1000);
    } else {
        // Refused although nothing explains it locally: back off and eventually pause.
        bqSet('waiting_for_queue', vId, { buildId: id });
        const failure = recordBuildFailure(vId, id);
        if (failure.paused) {
            showAutoHideBox(villageTag + t('buildQueue.pausedAfterFailures'), true);
        } else {
            showAutoHideBox(villageTag + t('buildQueue.requestFailed', { time: formatRetryDelay(failure.delayMs) }), true);
            scheduleVillageAddToBuildQueue(vId, failure.delayMs);
        }
    }
    startBuildQueueResourcePolling(vId);
    applyServerState();
    return tempElement;
}

/**
 * Sends a POST request to cancel a specific active build order on the server.
 * @param {string} idToRemove - Server-side order id to cancel.
 * @param {string|number} [villageId] - Defaults to the currently loaded village.
 * @returns {Promise<void>} Resolves on success, rejects on HTTP error.
 */
function callRemoveFromActiveBuildingQueue(idToRemove, villageId) {
    const vId = villageId || game_data?.village?.id;
    return new Promise((resolve, reject) => {
        var xhr = new XMLHttpRequest();
        xhr.open('POST', getVillageLinkBase(villageId) + 'main&ajaxaction=cancel_order&type=main', true);
        xhr.setRequestHeader('Content-Type', 'application/x-www-form-urlencoded; charset=UTF-8');
        xhr.setRequestHeader('Tribalwars-Ajax', '1');
        xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');

        xhr.onreadystatechange = function () {
            if (xhr.readyState === 4) {
                if (xhr.status === 200) {
                    try {
                        const data = JSON.parse(xhr.responseText);
                        if (data?.response?.success) {
                            showAutoHideBox('[' + getVillageName(vId) + '] ' + t('buildQueue.activeBuildCancelled'), false);
                            resolve(data.response);
                        } else {
                            reject(new Error('Server reported cancel failure'));
                        }
                    } catch (e) {
                        // JSON parse failed — treat as success, no response data
                        showAutoHideBox('[' + getVillageName(vId) + '] ' + t('buildQueue.activeBuildCancelled'), false);
                        resolve(null);
                    }
                } else {
                    showAutoHideBox('[' + getVillageName(vId) + '] ' + t('buildQueue.errorRemoving'), xhr.status, xhr.statusText);
                    reject(new Error('HTTP error: ' + xhr.status));
                }
            }
        };

        var body = 'id=' + idToRemove + '&destroy=0&h=' + game_data.csrf;
        xhr.send(body);
    });
}

/**
 * Clears any pending scheduled timeout (in-memory and persisted) for a village's build queue.
 * @param {string|number} [villageId] - Defaults to the currently loaded village.
 */
function clearVillageBuildQueueTimeout(villageId) {
    const bqId = getBuildQueueTimeoutId(villageId);
    localStorage.removeItem('function_' + bqId);
    localStorage.removeItem('handler_' + bqId);
    localStorage.removeItem('endTime_' + bqId);
    if (activeTimeouts[bqId]) {
        clearTimeout(activeTimeouts[bqId]);
        delete activeTimeouts[bqId];
    }
}

/**
 * Schedules addToBuildQueue() to run for a specific village after waitTime ms, surviving page
 * reloads/village switches. Uses setHandlerOnTimeOut (villageId passed as a plain JSON arg, not
 * baked into eval'd code) since eval/new Function were found to be unreliable across some of
 * Tampermonkey's execution contexts (CSP blocks them outright there).
 * @param {string|number} villageId
 * @param {number} waitTime - Delay in milliseconds.
 */
function scheduleVillageAddToBuildQueue(villageId, waitTime) {
    setHandlerOnTimeOut(getBuildQueueTimeoutId(villageId), 'addToBuildQueue', [undefined, villageId], waitTime);
}

/**
 * Schedules a background refresh (refreshBackgroundVillageQueue) for a specific village after
 * waitTime ms. Used as a fallback when the exact next-slot time couldn't be parsed. Same
 * handler-registry rationale as scheduleVillageAddToBuildQueue.
 * @param {string|number} villageId
 * @param {number} waitTime - Delay in milliseconds.
 */
function scheduleVillageQueueRefresh(villageId, waitTime) {
    setHandlerOnTimeOut(getBuildQueueTimeoutId(villageId) + '_refresh', 'refreshBackgroundVillageQueue', [villageId], waitTime);
}

function hasPendingVillageQueueTimeout(villageId) {
    const timeouts = [
        { id: getBuildQueueTimeoutId(villageId), handlerName: 'addToBuildQueue', villageArgIndex: 1 },
        { id: getBuildQueueTimeoutId(villageId) + '_refresh', handlerName: 'refreshBackgroundVillageQueue', villageArgIndex: 0 }
    ];

    return timeouts.some(({ id, handlerName, villageArgIndex }) => {
        const endTime = Number(localStorage.getItem('endTime_' + id));
        if (!Number.isFinite(endTime) || endTime <= Date.now()) return false;

        const handlerRaw = localStorage.getItem('handler_' + id);
        if (!handlerRaw) {
            // Older scheduler entries persisted function source instead of a named handler.
            return !!localStorage.getItem('function_' + id);
        }

        let persistedHandler;
        try {
            persistedHandler = JSON.parse(handlerRaw);
        } catch (e) {
            console.warn('[TW BuildQueue] Invalid persisted queue timer for village ' + villageId, e);
            return false;
        }

        return persistedHandler?.handlerName === handlerName
            && Array.isArray(persistedHandler.args)
            && String(persistedHandler.args[villageArgIndex]) === String(villageId);
    });
}

// Registered so setHandlerOnTimeOut/restoreTimeouts (utils/core/core_scheduler.js) can call these by name
// after a reload, without ever needing eval/new Function.
if (typeof registerTimeoutHandler === 'function') {
    registerTimeoutHandler('addToBuildQueue', addToBuildQueue);
    registerTimeoutHandler('refreshBackgroundVillageQueue', refreshBackgroundVillageQueue);
}

/**
 * Schedules the next automatic queue action via setTimeout, for the given (or current) village.
 * If a build is waiting for resources, schedules for when resources become available.
 * Otherwise, schedules for when the next active build slot finishes.
 * @param {string|number} [villageId] - Defaults to the currently loaded village.
 */
function updateBuildQueueTimers(villageId) {
    const vId = villageId || game_data?.village?.id;
    if (isVillageBuildPaused(vId)) return;
    // Schedule the next automatic queue trigger
    var building_queue = getBuildQueueItems(vId);
    var waiting_for_queue = bqGet('waiting_for_queue', vId) || {};
    if (waiting_for_queue.time || waiting_for_queue.endTimeMs) {
        // Build is waiting for resources — schedule for when resources become available
        var waitTime;
        if (waiting_for_queue.endTimeMs) {
            waitTime = waiting_for_queue.endTimeMs - getServerNowMs();
        } else {
            var nextTimeDate = waiting_for_queue.time;
            var targetEpoch = twWallClockToEpochMs(
                parseInt(nextTimeDate[1]),
                parseInt(nextTimeDate[2]),
                parseInt(nextTimeDate[3] || '0'),
                parseInt(nextTimeDate[0])
            );
            waitTime = targetEpoch - Date.now();
        }
        if (waitTime > 0) {
            scheduleVillageAddToBuildQueue(vId, waitTime);
        } else {
            addToBuildQueue(undefined, vId);
        }
    } else {
        // Build is waiting for an active slot to free up
        if (building_queue.length) {
            const rawSlot = parseInt(bqGet('building_queue_next_slot', vId));
            if (!isNaN(rawSlot) && rawSlot > 0) {
                var waitTime = rawSlot - getServerNowMs();
                if (waitTime > 0) {
                    scheduleVillageAddToBuildQueue(vId, waitTime);
                } else {
                    addToBuildQueue(undefined, vId);
                }
            } else {
                // Slot time not parseable (e.g. different server locale) —
                // if queue is known free, try to promote now; otherwise poll every 5 min.
                if (!isVillageQueueFull(vId)) {
                    addToBuildQueue(undefined, vId);
                } else {
                    console.warn('[TW BuildQueue] building_queue_next_slot not parseable for village ' + vId + ', refreshing in 5 min');
                    scheduleVillageQueueRefresh(vId, 5 * 60 * 1000);
                }
            }
        }
    }
}

/**
 * Checks whether current in-page resource counts already cover the cost of the
 * waiting build. If so, triggers the build immediately; the request's outcome owns the timer
 * and waiting state, so a request already in transit is never raced.
 * Called on DOM resource updates to catch early availability without waiting for the timer.
 * Only meaningful for the currently displayed village (relies on live DOM values).
 * @param {string|number} [villageId] - Defaults to the currently loaded village.
 */
function checkEarlyBuildOpportunity(villageId) {
    const vId = villageId || game_data?.village?.id;
    const waitingFor = bqGet('waiting_for_queue', vId) || {};
    if (!waitingFor.buildId) return;
    if (buildQueueRequestInFlightByVillage[vId] || isVillageBuildPaused(vId)) return;
    if (isVillageQueueFull(vId)) return;

    const _allBuildingsData = JSON.parse(localStorage.getItem('buildings_data') || '{}');
    const buildInfo = _allBuildingsData[waitingFor.buildId]?.[getBuildQueueItems(vId)[0]?.level || 0];
    if (!buildInfo) return;

    const resources = readCurrentVillageDomResources(vId);
    if (!resources) return;

    if (hasEnoughForBuild(resources, buildInfo)) {
        showAutoHideBox('[' + getVillageName(vId) + '] ' + t('buildQueue.resourcesAvailableEarly'), false);
        callUpgradeBuilding(waitingFor.buildId, vId, undefined, { fromQueue: true });
    }
}

// Per-village lists of pending completion-notification setTimeout ids. Replaces the old single
// global array, which was cleared on every call and could wipe out other villages' timeouts.
var buildCompletionTimeoutsByVillage = {};

/**
 * Schedules a notification + refresh for when each active build slot finishes, for the given
 * (or current) village. Called every time that village's queue state is (re)parsed so timestamps
 * stay fresh. For the currently displayed village this refreshes the visible widget; for any
 * other village it triggers a background-only refresh (no DOM widget exists for it).
 * @param {string|number} [villageId] - Defaults to the currently loaded village.
 */
function scheduleCompletionNotification(villageId) {
    const vId = villageId || game_data?.village?.id;
    const isCurrent = vId == game_data?.village?.id;

    (buildCompletionTimeoutsByVillage[vId] || []).forEach(t => clearTimeout(t));
    const timeouts = [];

    const _storedSlots = bqGet('building_queue_slots', vId) || [];
    const slots = _storedSlots.length > 0
        ? _storedSlots.map(Number)
        : [
            parseInt(bqGet('building_queue_next_slot', vId)),
            parseInt(bqGet('building_queue_last_slot', vId))
          ];

    slots.forEach(function (slot) {
        if (isNaN(slot) || slot <= 0) return;
        const msUntil = slot - Date.now();
        if (msUntil > 0) {
            timeouts.push(setTimeout(function () {
                showAutoHideBox('[' + getVillageName(vId) + '] ' + t('buildQueue.buildComplete'), false);
                // Delay fetch by 2s to give the server time to process the completion
                setTimeout(function () {
                    if (isCurrent) {
                        fetchBuildQueueWidget(true);
                    } else {
                        refreshBackgroundVillageQueue(vId);
                    }
                }, 2000);
            }, msUntil));
        }
    });

    buildCompletionTimeoutsByVillage[vId] = timeouts;

    // Re-arm the instant-free bot with updated queue timing (building_queue_next_slot just updated)
    if (typeof checkAndScheduleBuildInstantFree === 'function') checkAndScheduleBuildInstantFree(vId);
}

/**
 * Fetches a village's queue/resource state in the background (via AJAX) and re-evaluates the
 * next queue action, WITHOUT touching any DOM widget — used to keep other villages' build
 * queues progressing while a different village is displayed in the tab.
 * @param {string|number} villageId
 */
async function refreshBackgroundVillageQueue(villageId) {
    const isCurrent = villageId == game_data?.village?.id;
    if (isCurrent) {
        // The village is now the one displayed — use the normal DOM-refresh path instead.
        fetchBuildQueueWidget(true);
        return;
    }
    try {
        const { doc } = await fetchVillageMainPage(villageId);
        parseAndStoreQueueState(doc, villageId);
        scheduleCompletionNotification(villageId);
        const resources = readResourcesFromDoc(doc);
        decideNextQueueAction(villageId, resources);
    } catch (e) {
        console.warn('[TW BuildQueue] Failed to refresh background village ' + villageId, e);
        if (e?.status === 403) blockOnBotProtection();
        if (isBotProtectionActive()) return;
        scheduleVillageQueueRefresh(villageId, 5 * 60 * 1000);
    }
}

// Per-village resource-polling interval ids. Replaces the old single global interval, which
// prevented a second village from ever starting its own polling loop.
var buildQueueResourcePollIntervalsByVillage = {};

/**
 * Starts a periodic check (every 3 minutes) that reads the waiting village's resource counters
 * and compares them against the waiting build's cost. If resources are sufficient, triggers the
 * build immediately. For the currently displayed village, resources are read from the live DOM
 * (no network needed); for any other village, a lightweight background page fetch is used.
 * Stops automatically once the build fires or the waiting entry is cleared.
 * @param {string|number} [villageId] - Defaults to the currently loaded village.
 */
function startBuildQueueResourcePolling(villageId) {
    const vId = villageId || game_data?.village?.id;
    const waitingFor = bqGet('waiting_for_queue', vId) || {};
    if (!waitingFor.buildId || buildQueueResourcePollIntervalsByVillage[vId]) return;

    buildQueueResourcePollIntervalsByVillage[vId] = setInterval(async () => {
        const waiting = bqGet('waiting_for_queue', vId) || {};
        if (!waiting.buildId) {
            clearInterval(buildQueueResourcePollIntervalsByVillage[vId]);
            delete buildQueueResourcePollIntervalsByVillage[vId];
            return;
        }

        if (buildQueueRequestInFlightByVillage[vId] || isVillageBuildPaused(vId) || isVillageQueueFull(vId)) return;

        const isCurrent = vId == game_data?.village?.id;
        let resources;
        if (isCurrent) {
            resources = readCurrentVillageDomResources(vId);
        } else {
            try {
                const { doc } = await fetchVillageMainPage(vId);
                resources = readResourcesFromDoc(doc);
            } catch (e) {
                return;
            }
        }
        if (!resources) return;

        const _allBuildingsData = JSON.parse(localStorage.getItem('buildings_data') || '{}');
        const buildInfo = _allBuildingsData[waiting.buildId]?.[getBuildQueueItems(vId)[0]?.level || 0];
        if (!buildInfo) return;

        if (hasEnoughForBuild(resources, buildInfo)) {
            showAutoHideBox('[' + getVillageName(vId) + '] ' + t('buildQueue.resourcesAvailableNow'), false);
            // The request's outcome clears the waiting state, which is also what stops this interval.
            callUpgradeBuilding(waiting.buildId, vId, undefined, { fromQueue: true });
        }
    }, 3 * 60 * 1000);
}

/**
 * Fetches the main building page and re-renders the building queue widget for the CURRENTLY
 * DISPLAYED village. Also starts resource polling if a build is waiting for resources.
 * @param {boolean} [update=false] - If true, replaces the existing widget element.
 */
function fetchBuildQueueWidget(update = false, onComplete) {
    if (settings_cookies.general['show__building_queue']) {
        const initialColumn = typeof update === 'string' ? update : null;
        const shouldReplace = initialColumn ? false : update;
        if (initialColumn) {
            const loadingContainer = document.createElement('div');
            loadingContainer.id = 'building_queue_loading';
            loadingContainer.appendChild(createWidgetLoadingElement());
            createWidgetElement({ identifier: t('buildQueue.title'), contents: loadingContainer, columnToUse: initialColumn, update: false, description: t('buildQueue.description'), widgetKey: 'building_queue', loading: true });
        }
        if (!buildQueuePauseResetDone) {
            buildQueuePauseResetDone = true;
            if (isVillageBuildPaused()) clearBuildFailure(game_data?.village?.id);
        }
        startBuildQueueResourcePolling();
        fetchVillageMainPage().then(function ({ html }) {
            injectQueues(html, initialColumn ? true : shouldReplace);
        }).catch(function (e) {
            console.warn('[TW BuildQueue] Failed to refresh the queue widget', e);
            const loading = document.getElementById('building_queue_loading');
            if (loading) loading.textContent = t('overviewVillages.buildQueueLoadError');
        }).finally(function () {
            if (onComplete) onComplete();
        });
    }
}

/**
 * Safety-net sweep: periodically re-checks every other village's build queue state via a
 * lightweight AJAX fetch, so queues keep progressing even if a precise timer drifts or is lost
 * (e.g. the tab was closed/reloaded around when a timer should have fired). Skips the currently
 * displayed village, which is already kept fresh by the live widget. Idempotent — safe to call
 * multiple times, only ever starts one interval. Also re-arms the instant-free timer for every
 * village from cached data (no extra fetch), catching ones with no local fake/waiting queue.
 * Queue fetches are skipped when a valid future action or recovery timeout is already scheduled.
 */
var backgroundQueueSweepInterval = null;
function initBackgroundVillageQueueSweep() {
    if (backgroundQueueSweepInterval) return;
    // Completion timers live only in memory, so a reload loses them for every other village.
    getAllVillageIds().forEach(vId => {
        if (vId != game_data?.village?.id && (bqGet('building_queue_slots', vId) || []).length) scheduleCompletionNotification(vId);
    });
    backgroundQueueSweepInterval = setInterval(() => {
        const currentId = game_data?.village?.id;
        getAllVillageIds().forEach(vId => {
            if (vId == currentId) return;
            if (typeof checkAndScheduleBuildInstantFree === 'function') checkAndScheduleBuildInstantFree(vId);
            const hasQueue = getBuildQueueItems(vId).length > 0;
            const waiting = (bqGet('waiting_for_queue', vId) || {}).buildId;
            if ((hasQueue || waiting) && !hasPendingVillageQueueTimeout(vId)) {
                refreshBackgroundVillageQueue(vId);
            }
        });
    }, 10 * 60 * 1000);
}
