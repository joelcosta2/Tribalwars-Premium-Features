/**
 * Watches the user's own actions on screen=market and keeps market_transports in step, without
 * fetching: sending resources, accepting offers and creating/removing own offers.
 * The game's forms usually navigate away, so an action is saved as a pending record and committed on
 * the next page load. If the game accepts the offer through AJAX instead, it is committed when that call succeeds.
 */

const MARKET_PENDING_ACTION_KEY = 'tw_market_pending_action';
const MARKET_DEBUG_KEY = 'tw_market_debug';
const MARKET_PENDING_ACTION_TTL_MS = 2 * 60 * 1000;
const MARKET_RESOURCE_TYPES = ['wood', 'stone', 'iron'];
const MARKET_TARGET_GROUP_FILTER_CLASS = 'market-target-group-filter';
const MARKET_SORT_NEAREST_STORAGE_PREFIX = 'tw_market_sort_nearest_v1';

var marketActionsBound = false;
var marketTargetGroupFilterObserver = null;
var marketTargetGroupOriginalHiddenRows = new WeakMap();
var marketTargetPopupOriginalRowOrder = new WeakMap();

// Console output is wiped by the page reload that follows an action, so the trail is also kept in sessionStorage.
function logMarketAction(message, details) {
    console.info('[TW Market] ' + message, details || '');
    try {
        const trail = JSON.parse(sessionStorage.getItem(MARKET_DEBUG_KEY) || '[]');
        trail.push({ at: new Date().toISOString(), message: message, details: details || null });
        sessionStorage.setItem(MARKET_DEBUG_KEY, JSON.stringify(trail.slice(-20)));
    } catch (error) {
        // Debug trail only.
    }
}

function savePendingMarketAction(action) {
    try {
        sessionStorage.setItem(MARKET_PENDING_ACTION_KEY, JSON.stringify(Object.assign({
            villageId: String(game_data.village.id),
            submittedAtMs: marketNowMs(),
            savedAtMs: Date.now()
        }, action)));
    } catch (error) {
        console.warn('[TW Market] Could not save pending action', error);
    }
}

function takePendingMarketAction() {
    try {
        const raw = sessionStorage.getItem(MARKET_PENDING_ACTION_KEY);
        sessionStorage.removeItem(MARKET_PENDING_ACTION_KEY);
        const action = JSON.parse(raw || 'null');
        return action && Date.now() - action.savedAtMs <= MARKET_PENDING_ACTION_TTL_MS ? action : null;
    } catch (error) {
        return null;
    }
}

function readMarketFormResources(form) {
    return MARKET_RESOURCE_TYPES.reduce(function (resources, resource) {
        resources[resource] = Number(form.querySelector('input[name="' + resource + '"]')?.value) || 0;
        return resources;
    }, {});
}

function onMarketConfirmSubmit(form) {
    const schedule = parseMarketConfirmationSchedule(form);
    const targetId = form.querySelector('input[name="target_id"]')?.value;
    if (!schedule || !/^\d+$/.test(String(targetId))) {
        logMarketAction('Send confirmation not readable', { schedule: schedule, targetId: targetId });
        return;
    }

    const link = form.querySelector('a[href*="screen=info_village"]');
    const destination = parseMarketVillageLink(link?.parentElement);
    savePendingMarketAction({
        kind: 'send',
        to: { id: String(targetId), name: destination.villageName, coords: destination.coords },
        resources: readMarketFormResources(form),
        schedule: schedule
    });
    logMarketAction('Send pending', { targetId: targetId });
}

/**
 * Reads one row of the "other offers" table: [received][paid][player][one-way duration][ratio][count][form].
 * The seller's village is not in the row, only the player; offered is what we receive, wanted what we pay.
 * @returns {?{seller:Object, offered:Object, wanted:Object, travelMs:number}} null when anything is ambiguous.
 */
function parseMarketOfferRow(row) {
    if (!row?.cells) return null;
    const resourceCells = Array.from(row.cells).filter(function (cell) {
        return !cell.querySelector('form') && cell.querySelector('.icon.header.wood, .icon.header.stone, .icon.header.iron');
    });
    const offered = parseMarketResourceCell(resourceCells[0]);
    const wanted = parseMarketResourceCell(resourceCells[1]);
    const durationCell = Array.from(row.cells).find(cell => /^\d+:\d{2}:\d{2}$/.test(marketText(cell)));
    const travelMs = durationCell ? marketDurationMs(marketText(durationCell)) : null;
    if (!Object.keys(offered).length || !Object.keys(wanted).length || !Number.isFinite(travelMs)) return null;

    const villageLink = row.querySelector('a[href*="screen=info_village"]');
    const village = parseMarketVillageLink(villageLink?.parentElement);
    const playerLink = row.querySelector('a[href*="screen=info_player"]');
    return {
        seller: {
            id: village.villageId,
            name: village.villageName,
            coords: village.coords,
            playerId: (playerLink?.getAttribute('href') || '').match(/[?&]id=(\d+)/)?.[1] || null,
            playerName: playerLink ? marketText(playerLink) : null
        },
        offered: offered,
        wanted: wanted,
        travelMs: travelMs
    };
}

function findMarketOfferRow(offerId) {
    return document.getElementById('offer_' + offerId) ||
        document.querySelector('form.market_accept_offer input[name="id"][value="' + offerId + '"]')?.closest('tr') ||
        null;
}

// Fires on the form's submit; the game may then post it via AJAX (see onMarketAcceptOfferComplete) or let it navigate.
function onMarketAcceptOfferSubmit(form) {
    const count = parseInt(form.querySelector('input[name="count"]')?.value, 10);
    const offerId = form.querySelector('input[name="id"]')?.value;
    const offer = Number.isSafeInteger(count) && count > 0 ? parseMarketOfferRow(form.closest('tr')) : null;
    savePendingMarketAction(Object.assign({ kind: 'accept', offerId: offerId, count: count }, offer || { unreadable: true }));
    logMarketAction('Accept pending', { offerId: offerId, count: count, offer: offer });
}

// Accepting through TribalWars.post never navigates; failed or expired offers must not leave a pending record behind.
function onMarketAcceptOfferComplete(xhr, settings) {
    takePendingMarketAction();
    let response = xhr.responseJSON;
    if (!response) {
        try {
            response = JSON.parse(xhr.responseText);
        } catch (error) {
            return;
        }
    }
    const result = response?.response;
    if (!response || response.error || (result && typeof result === 'object' && 'expired' in result)) {
        logMarketAction('Accept rejected', response);
        return;
    }

    const body = new URLSearchParams(settings.data || '');
    const count = parseInt(body.get('count'), 10);
    const offer = parseMarketOfferRow(findMarketOfferRow(body.get('id')));
    logMarketAction('Offer accepted (ajax)', { id: body.get('id'), count: count, offer: offer });
    try {
        commitMarketAccept(Object.assign({
            kind: 'accept',
            villageId: String(game_data.village.id),
            submittedAtMs: marketNowMs(),
            count: count
        }, Number.isSafeInteger(count) && count > 0 && offer ? offer : { unreadable: true }), true);
    } catch (error) {
        console.warn('[TW Market] Failed to record accepted offer', error);
    }
}

function sumMarketResources(resources) {
    return Object.values(resources).reduce((total, amount) => total + amount, 0);
}

function scaleMarketResources(resources, factor) {
    return Object.fromEntries(Object.entries(resources).map(([resource, amount]) => [resource, amount * factor]));
}

function commitMarketSend(action, adjustMerchants) {
    const fromId = action.villageId;
    const recorded = recordMarketTransfer({
        from: { id: fromId, name: game_data.village?.name, coords: marketVillageCoords(fromId) },
        to: action.to,
        resources: action.resources,
        merchants: action.schedule.merchants,
        arrivalAtMs: action.schedule.arrivalAtMs,
        returnAtMs: action.schedule.returnAtMs,
        arrivalText: action.schedule.arrivalText,
        returnText: action.schedule.returnText
    }, { adjustMerchants: adjustMerchants });
    if (!recorded) markMarketTransportsStale(fromId, 'send');
}

// Accepting makes two trips (ours and the seller's) that leave now; the row's duration is the one-way travel time.
function commitMarketAccept(action, adjustMerchants) {
    const meId = action.villageId;
    const carry = getMarketMerchantCarry(meId);
    const oneWayMs = Number.isFinite(action.travelMs) ? action.travelMs : null;
    if (action.unreadable || carry === null || oneWayMs === null) {
        logMarketAction('Accepted offer not recorded; transports marked stale', {
            unreadable: Boolean(action.unreadable), carry: carry, oneWayMs: oneWayMs, seller: action.seller
        });
        markMarketTransportsStale(meId, 'accept_offer');
        return;
    }

    const me = { id: meId, name: game_data.village?.name, coords: marketVillageCoords(meId) };
    const arrivalAtMs = Math.round(action.submittedAtMs + oneWayMs);
    const returnAtMs = Math.round(arrivalAtMs + oneWayMs);
    const ours = scaleMarketResources(action.wanted, action.count);
    const theirs = scaleMarketResources(action.offered, action.count);
    const sellerCarry = action.seller.id == null ? null : getMarketMerchantCarry(action.seller.id);

    const recorded = recordMarketTransfer({
        from: me, to: action.seller, resources: ours, merchants: Math.ceil(sumMarketResources(ours) / carry),
        arrivalAtMs: arrivalAtMs, returnAtMs: returnAtMs, estimated: true
    }, { adjustMerchants: adjustMerchants });
    // The seller's merchants were reserved when the offer was created, so their count does not change here.
    recordMarketTransfer({
        from: action.seller, to: me, resources: theirs,
        merchants: sellerCarry === null ? null : Math.ceil(sumMarketResources(theirs) / sellerCarry),
        arrivalAtMs: arrivalAtMs, returnAtMs: returnAtMs, estimated: true
    }, { adjustMerchants: false });
    if (!recorded) markMarketTransportsStale(meId, 'accept_offer');
    logMarketAction('Accepted offer recorded', { recorded: recorded, ours: ours, theirs: theirs, arrivalAtMs: arrivalAtMs });
}

function commitPendingMarketAction() {
    const action = takePendingMarketAction();
    if (!action) return;
    // A rejected request or a page that still asks for confirmation means nothing was sent.
    if (document.querySelector('.error_box') || document.getElementById('market-confirm-form')) {
        logMarketAction('Pending action dropped: page shows an error or confirmation', { kind: action.kind });
        return;
    }
    // The transports page is a full observation and has already replaced the snapshot.
    if (game_data.screen === 'market' && game_data.mode === 'transports') return;

    const hasStatusBar = Boolean(document.getElementById('market_merchant_available_count'));
    logMarketAction('Committing pending action', { kind: action.kind, hasStatusBar: hasStatusBar });
    try {
        if (action.kind === 'send') commitMarketSend(action, !hasStatusBar);
        else if (action.kind === 'accept') commitMarketAccept(action, !hasStatusBar);
    } catch (error) {
        console.warn('[TW Market] Failed to commit pending action', error);
    }
}

function storeMarketOwnOffersFromPage(villageId) {
    const table = document.getElementById('own_offers_table');
    const isAllOwnOffersPage = game_data?.mode === 'all_own_offer';
    if (!table && !isAllOwnOffersPage) return;

    const offers = Array.from((table || document).querySelectorAll('tr.offer_container'))
        .filter(row => !row.dataset.village || String(row.dataset.village) === String(villageId))
        .map(function (row) {
            return {
                id: row.dataset.id,
                count: Number(row.dataset.count),
                offered: parseMarketResourceCell(row.cells[1]),
                wanted: MARKET_RESOURCE_TYPES.reduce(function (wanted, resource) {
                    wanted[resource] = Number(row.dataset['wanted_' + resource]) || 0;
                    return wanted;
                }, {})
            };
        });
    const snapshot = bqGet(MARKET_TRANSPORTS_FIELD, villageId) ||
        { schemaVersion: MARKET_TRANSPORTS_SCHEMA_VERSION, villageId: String(villageId) };
    storeMarketTransports(villageId, Object.assign({}, snapshot, { offers: offers, offersObservedAtMs: marketNowMs() }));
}

function isMarketOwnTargetsLink(link) {
    const onclick = link?.getAttribute('onclick') || '';
    const match = onclick.match(/loadTargetsPopup\(event,\s*(['"])(.*?)\1/);
    if (!match) return false;

    try {
        const url = new URL(match[2].replace(/&amp;/g, '&'), window.location.origin);
        return url.searchParams.get('screen') === 'targets'
            && url.searchParams.get('ajax') === 'own'
            && url.searchParams.get('building') === 'market';
    } catch (error) {
        return false;
    }
}

function getMarketOwnVillageCache() {
    try {
        const cached = JSON.parse(localStorage.getItem('villages_info') || '[]');
        return Array.isArray(cached) ? cached : Object.values(cached || {});
    } catch (error) {
        return [];
    }
}

function getMarketSortNearestStorageKey() {
    const world = game_data?.world || window.location.hostname || 'unknown_world';
    const player = game_data?.player?.id || 'unknown_player';
    return `${MARKET_SORT_NEAREST_STORAGE_PREFIX}_${world}_${player}`;
}

function isMarketSortNearestEnabled() {
    try {
        return localStorage.getItem(getMarketSortNearestStorageKey()) === 'true';
    } catch (error) {
        return false;
    }
}

function getMarketOwnTargetVillageIdsByCoords(villages) {
    const villageIdsByCoords = new Map();
    villages.forEach(function (village) {
        if (!village) return;
        const coords = String(village.coords || '').match(/^(\d{1,3})\|(\d{1,3})$/);
        if (!coords) return;

        let villageId = village.id;
        if (!villageId && village.url) {
            try {
                villageId = new URL(village.url, window.location.origin).searchParams.get('village');
            } catch (error) {
                villageId = null;
            }
        }
        if (villageId != null) villageIdsByCoords.set(coords[1] + '|' + coords[2], String(villageId));
    });
    return villageIdsByCoords;
}

function filterMarketOwnTargetRows(popup, groupId, villages, sortByNearest) {
    const groupVillageIds = new Set(groupId
        && typeof getOverviewGroupVillageIds === 'function'
        ? getOverviewGroupVillageIds(groupId, villages).map(String)
        : []);
    const villageIdsByCoords = getMarketOwnTargetVillageIdsByCoords(villages);
    const rows = new Set(Array.from(popup.querySelectorAll('a[href^="javascript:selectTarget("]'))
        .map(link => link.closest('tr'))
        .filter(Boolean));
    let originalRowOrder = marketTargetPopupOriginalRowOrder.get(popup);
    if (!originalRowOrder) {
        originalRowOrder = new Map();
        marketTargetPopupOriginalRowOrder.set(popup, originalRowOrder);
    }

    rows.forEach(function (row) {
        if (!originalRowOrder.has(row)) originalRowOrder.set(row, originalRowOrder.size);
        if (!marketTargetGroupOriginalHiddenRows.has(row)) {
            marketTargetGroupOriginalHiddenRows.set(row, row.hidden);
        }
        const href = row.querySelector('a[href^="javascript:selectTarget("]')?.getAttribute('href') || '';
        const coords = href.match(/selectTarget\(\s*(\d{1,3})\s*,\s*(\d{1,3})/);
        const villageId = coords ? villageIdsByCoords.get(coords[1] + '|' + coords[2]) : null;
        row.hidden = marketTargetGroupOriginalHiddenRows.get(row)
            || Boolean(groupId && villageId && !groupVillageIds.has(villageId));
    });

    const orderedRows = Array.from(rows);
    if (sortByNearest) {
        const originMatch = String(marketVillageCoords(game_data?.village?.id) || '').match(/^(\d{1,3})\|(\d{1,3})$/);
        const origin = originMatch ? originMatch.slice(1).map(Number) : null;
        const distance = function (row) {
            if (!origin) return Number.POSITIVE_INFINITY;
            const href = row.querySelector('a[href^="javascript:selectTarget("]')?.getAttribute('href') || '';
            const match = href.match(/selectTarget\(\s*(\d{1,3})\s*,\s*(\d{1,3})/);
            if (!match) return Number.POSITIVE_INFINITY;
            return Math.hypot(Number(match[1]) - origin[0], Number(match[2]) - origin[1]);
        };
        orderedRows.sort((left, right) => distance(left) - distance(right)
            || originalRowOrder.get(left) - originalRowOrder.get(right));
    } else {
        orderedRows.sort((left, right) => originalRowOrder.get(left) - originalRowOrder.get(right));
    }

    const tableBody = orderedRows[0]?.parentElement;
    if (tableBody) orderedRows.forEach(row => tableBody.appendChild(row));
}

function enhanceMarketOwnTargetsPopup() {
    if (game_data?.screen !== 'market') return;

    const popup = document.getElementById('village_targets');
    if (!popup || popup.querySelector('.' + MARKET_TARGET_GROUP_FILTER_CLASS)) return;
    const ownVillagesLink = Array.from(popup.querySelectorAll('a[onclick*="loadTargetsPopup"]'))
        .find(isMarketOwnTargetsLink);
    if (!ownVillagesLink) return;

    const groups = typeof getOverviewAllGroups === 'function' ? getOverviewAllGroups() : [];
    const villages = getMarketOwnVillageCache();
    const select = document.createElement('select');
    select.className = MARKET_TARGET_GROUP_FILTER_CLASS;
    select.setAttribute('aria-label', t('overviewVillages.manualGroupsGroups'));
    select.style.marginLeft = '6px';
    select.appendChild(new Option(t('overviewVillages.manualGroupsAllVillages'), ''));
    groups.forEach(group => select.appendChild(new Option(group.name, group.id)));
    const nearestLabel = document.createElement('label');
    nearestLabel.style.marginLeft = '8px';
    nearestLabel.style.whiteSpace = 'nowrap';
    const nearestCheckbox = document.createElement('input');
    nearestCheckbox.type = 'checkbox';
    nearestCheckbox.checked = isMarketSortNearestEnabled();
    nearestCheckbox.setAttribute('aria-label', t('marketActions.sortByNearest'));
    nearestCheckbox.style.marginRight = '3px';
    nearestLabel.appendChild(nearestCheckbox);
    nearestLabel.appendChild(document.createTextNode(t('marketActions.sortByNearest')));
    select.addEventListener('change', function () {
        filterMarketOwnTargetRows(popup, select.value, villages, nearestCheckbox.checked);
    });
    nearestCheckbox.addEventListener('change', function () {
        try {
            localStorage.setItem(getMarketSortNearestStorageKey(), String(nearestCheckbox.checked));
        } catch (error) {
            // Keep the current session usable when storage is unavailable.
        }
        filterMarketOwnTargetRows(popup, select.value, villages, nearestCheckbox.checked);
    });

    const linkCell = ownVillagesLink.closest('td') || ownVillagesLink.parentElement;
    linkCell.appendChild(select);
    linkCell.appendChild(nearestLabel);
    if (nearestCheckbox.checked) filterMarketOwnTargetRows(popup, select.value, villages, true);
}

function bindMarketOwnTargetsGroupFilter() {
    if (marketTargetGroupFilterObserver || !document.body) return;
    marketTargetGroupFilterObserver = new MutationObserver(function () {
        if (game_data?.screen !== 'market') {
            marketTargetGroupFilterObserver.disconnect();
            marketTargetGroupFilterObserver = null;
            return;
        }
        enhanceMarketOwnTargetsPopup();
    });
    marketTargetGroupFilterObserver.observe(document.body, { childList: true, subtree: true });
    enhanceMarketOwnTargetsPopup();
}

function bindMarketActionListeners() {
    if (marketActionsBound) return;
    marketActionsBound = true;
    // Capture phase: the game's own handlers may stop propagation or navigate right away.
    document.addEventListener('submit', function (event) {
        const form = event.target;
        if (form?.id === 'market-confirm-form') onMarketConfirmSubmit(form);
        else if (form?.matches?.('form.market_accept_offer')) onMarketAcceptOfferSubmit(form);
    }, true);
    $(document).off('ajaxComplete.premium_market').on('ajaxComplete.premium_market', function (event, xhr, settings) {
        if (String(settings?.url).includes('ajaxaction=accept_offer')) onMarketAcceptOfferComplete(xhr, settings);
    });
}

function initMarketActions() {
    const villageId = game_data?.village?.id;
    if (villageId == null) return;

    commitPendingMarketAction();
    if (game_data.screen !== 'market') return;

    bindMarketActionListeners();
    bindMarketOwnTargetsGroupFilter();
    logMarketAction('Market page ready', { mode: game_data.mode });
    // The transports page is already stored in full by captureCurrentVillageMarketTransports.
    if (game_data.mode !== 'transports') storeMarketStatusFromPage(document, villageId);
    storeMarketOwnOffersFromPage(villageId);
}
