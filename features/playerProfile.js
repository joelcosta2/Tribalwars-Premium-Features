// Feature: Player Profile TWStats History
// Injects the player's TWStats history table (points/villages/OD evolution over time) into the
// native "screen=info_player" page, placed at the top of the right-hand column (next to the
// achievements/awards section).
// Data is fetched via gmFetch, or extracted in a TWStats tab when the request is blocked.
//
// Note: we intentionally avoid parsing TWStats by matching localized (PT) label text — that's
// fragile and breaks silently if TWStats changes its wording or the player views the site in a
// different language. Instead we grab the whole `table#history` element by its structural id,
// which TWStats keeps consistent across languages/worlds, and sanitize it before rendering.

var TWSTATS_CACHE_TTL_MS = 60 * 60 * 1000;
var twstatsHistoryListener = null;
var twstatsHistoryStatusListener = null;
var twstatsHistoryListenerKey = null;
var twstatsHistoryPending = null;
var twstatsHistoryMessageTimer = null;

/**
 * Builds the TWStats player profile URL (info tab) for the current world/market.
 * Used only for the "view full profile" link shown above the history table.
 * @param {string|number} playerId
 * @returns {string|null} Full URL, or null if world/market can't be determined.
 */
function getTWStatsPlayerUrl(playerId) {
    const baseUrl = getTWStatsBaseUrl();
    return baseUrl ? baseUrl + '?page=player&id=' + playerId : null;
}

/**
 * Builds the TWStats player history URL (daily view) for the current world/market.
 * @param {string|number} playerId
 * @returns {string|null} Full URL, or null if world/market can't be determined.
 */
function getTWStatsPlayerHistoryUrl(playerId) {
    const baseUrl = getTWStatsBaseUrl();
    return baseUrl ? baseUrl + '?page=player&id=' + playerId + '&tab=history&view=daily' : null;
}

/**
 * Locates the right-hand column of the native player page (the one holding the
 * achievements/".award-group" blocks) so we can insert our history table at its top.
 * Falls back to the sibling <td> of the #player_info table if no award group is present
 * (e.g. a player with no achievements yet).
 * @returns {{ container: Element, before: Node|null }|null}
 */
function getPlayerProfileRightColumn() {
    var anchor = document.querySelector('.award-group');
    if (anchor && anchor.parentElement) {
        return { container: anchor.parentElement, before: anchor };
    }

    var playerInfoTable = document.getElementById('player_info');
    var leftTd = playerInfoTable && playerInfoTable.closest('td');
    var rightTd = leftTd && leftTd.nextElementSibling;
    if (rightTd) {
        return { container: rightTd, before: rightTd.firstChild };
    }

    return null;
}

/**
 * Creates (once) the wrapper holding the TWStats history table, inserted at the top of the
 * right-hand column. Safe to call repeatedly — reuses the existing wrapper.
 * @param {string} profileUrl - Link to the full TWStats profile (opens in a new tab).
 * @returns {Element|null}
 */
function ensureTWStatsHistoryContainer(profileUrl) {
    var wrapper = document.getElementById('twstats_player_history');

    if (!wrapper) {
        var target = getPlayerProfileRightColumn();
        if (!target) return null;

        wrapper = document.createElement('div');
        wrapper.id = 'twstats_player_history';
        wrapper.style.marginBottom = '10px';
        wrapper.innerHTML = '<table class="vis" width="100%"><tbody>' +
            '<tr><th>TWStats<a href="' + profileUrl + '" target="_blank" class="float_right" id="twstats_player_link">' + t('playerProfile.openProfile') + '</a></th></tr>' +
            '</tbody></table>';

        target.container.insertBefore(wrapper, target.before || null);
    } else {
        var link = wrapper.querySelector('#twstats_player_link');
        if (link) link.href = profileUrl;
    }

    return wrapper;
}

/**
 * Renders the fetched TWStats `table#history` element into the wrapper, replacing any
 * previously rendered table (e.g. stale cached data followed by a fresh fetch). Relative
 * links inside the table are rewritten to absolute twstats.com URLs opening in a new tab.
 * @param {Element|null} historyTableEl - The `table#history` element scraped from TWStats, or null.
 * @param {string} profileUrl
 * @param {string} historyPageUrl - URL the table was fetched from, used to resolve relative links.
 */
function renderTWStatsPlayerHistory(historyTableEl, profileUrl, historyPageUrl) {
    var wrapper = ensureTWStatsHistoryContainer(profileUrl);
    if (!wrapper) return;

    var existingTable = wrapper.querySelector('table[data-twstats-history]');
    var existingError = wrapper.querySelector('[data-twstats-history-error]');
    if (existingTable) existingTable.remove();
    if (existingError && !twstatsHistoryPending) existingError.remove();

    if (!historyTableEl) {
        var errorBox = document.createElement('div');
        errorBox.className = 'error_box';
        errorBox.setAttribute('data-twstats-history-error', '1');
        errorBox.innerHTML = '<div class="content"></div>';
        errorBox.querySelector('.content').textContent = t('playerProfile.historyUnavailable');
        wrapper.appendChild(errorBox);
        return;
    }

    var clone = historyTableEl.cloneNode(true);
    clone.removeAttribute('id'); // avoid clashing with a real #history id already on this page
    clone.setAttribute('data-twstats-history', '1');
    clone.style.width = '100%';
    clone.style.marginTop = '0';

    clone.querySelectorAll('a[href]').forEach(function (a) {
        var href = a.getAttribute('href');
        if (!href) return;
        try {
            a.setAttribute('href', new URL(href, historyPageUrl).href);
        } catch (e) { /* leave malformed hrefs untouched */ }
        a.setAttribute('target', '_blank');
    });

    wrapper.appendChild(clone);
}

function showTWStatsHistoryMessage(profileUrl, messageKey, boxClass, historyPageUrl, onClick) {
    var wrapper = ensureTWStatsHistoryContainer(profileUrl);
    if (!wrapper) return;
    if (twstatsHistoryMessageTimer !== null) {
        clearTimeout(twstatsHistoryMessageTimer);
        twstatsHistoryMessageTimer = null;
    }
    var box = wrapper.querySelector('[data-twstats-history-error]') || document.createElement('div');
    box.className = boxClass;
    box.setAttribute('data-twstats-history-error', '1');
    var content = document.createElement('div');
    content.className = 'content';
    box.onclick = null;
    box.style.cursor = '';
    if (onClick) {
        var link = document.createElement('a');
        link.href = historyPageUrl;
        link.style.display = 'block';
        link.textContent = t(messageKey);
        box.onclick = function (event) {
            event.preventDefault();
            onClick();
        };
        box.style.cursor = 'pointer';
        content.appendChild(link);
    } else {
        content.textContent = t(messageKey);
    }
    box.replaceChildren(content);
    wrapper.insertBefore(box, wrapper.querySelector('table[data-twstats-history]'));
    if (messageKey === 'playerProfile.historyUpdated') {
        twstatsHistoryMessageTimer = setTimeout(function () {
            box.remove();
            twstatsHistoryMessageTimer = null;
        }, 5000);
    }
}

function showTWStatsHistoryUnavailable(profileUrl) {
    showTWStatsHistoryMessage(profileUrl, 'playerProfile.historyUnavailable', 'error_box');
}

/**
 * Entry point for the "screen=info_player" page. Reads cached TWStats history (rendering it
 * immediately if present) then re-fetches in the background once TWSTATS_CACHE_TTL_MS has
 * elapsed, so the page stays fast while data stays reasonably fresh.
 */
async function injectPlayerProfileTWStats() {
    var playerInfoTable = document.getElementById('player_info');
    if (!playerInfoTable) return; // e.g. mode=awards / mode=stats_own tabs don't have this table

    var urlParams = new URLSearchParams(window.location.search);
    var playerId = urlParams.get('id') || (game_data.player && game_data.player.id);
    if (!playerId) return;
    if (!/^\d+$/.test(String(playerId))) {
        console.warn('[TW PlayerProfile] Invalid player id:', playerId);
        return;
    }

    var profileUrl = getTWStatsPlayerUrl(playerId);
    var historyPageUrl = getTWStatsPlayerHistoryUrl(playerId);
    if (!profileUrl || !historyPageUrl) return;

    var cacheKey = 'twstats_player_history_' + playerId;
    var world = String(game_data.world || '').toLowerCase();
    var market = String(game_data.market || world.replace(/\d+$/, '')).toLowerCase();
    var sharedKey = getTWStatsHistoryStorageKey(market, world, playerId);
    var statusKey = sharedKey + '_status';

    function isCurrentPlayer() {
        var params = new URLSearchParams(window.location.search);
        var currentPlayer = params.get('id') || String(game_data.player && game_data.player.id);
        return Boolean(document.getElementById('player_info')) && String(currentPlayer) === String(playerId);
    }

    function renderCache(value) {
        if (!value || typeof value.html !== 'string' || !Number.isFinite(value.timestamp) ||
            value.timestamp > Date.now()) return false;
        try {
            var source = new DOMParser().parseFromString(value.html, 'text/html').querySelector('table');
            var table = sanitizeTWStatsHistoryTable(source, historyPageUrl);
            if (isCurrentPlayer()) {
                renderTWStatsPlayerHistory(table, profileUrl, historyPageUrl);
                if (twstatsHistoryPending && twstatsHistoryPending.key === sharedKey) {
                    showTWStatsHistoryMessage(profileUrl, 'playerProfile.historyUpdating', 'warning_box');
                }
            }
            safeLocalStorageSet(cacheKey, JSON.stringify({ timestamp: value.timestamp, html: table.outerHTML }));
            return true;
        } catch (error) {
            console.warn('[TW PlayerProfile] Invalid cached TWStats history:', error.message);
            return false;
        }
    }

    function showManualFailure() {
        if (!isCurrentPlayer()) return;
        showTWStatsHistoryMessage(profileUrl, 'playerProfile.historyUpdateFailed', 'error_box',
            historyPageUrl, startManualUpdate);
    }

    function startManualUpdate() {
        var requestId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
        var manualUrl = new URL(historyPageUrl);
        manualUrl.searchParams.set('twpf_update', '1');
        manualUrl.searchParams.set('twpf_request', requestId);
        twstatsHistoryPending = { key: sharedKey, requestId: requestId };
        showTWStatsHistoryMessage(profileUrl, 'playerProfile.historyUpdating', 'warning_box');
        try {
            var tab = GM_openInTab(manualUrl.href, { active: false, insert: true, setParent: true });
            if (tab) {
                tab.onclose = function () {
                    setTimeout(function () {
                        if (twstatsHistoryPending && twstatsHistoryPending.requestId === requestId) {
                            twstatsHistoryPending = null;
                            var latest = GM_getValue(sharedKey, null);
                            if (isCurrentPlayer() && latest && latest.requestId === requestId && renderCache(latest)) {
                                showTWStatsHistoryMessage(profileUrl, 'playerProfile.historyUpdated', 'info_box');
                            } else {
                                showManualFailure();
                            }
                        }
                    }, 1000);
                };
            }
        } catch (error) {
            console.warn('[TW PlayerProfile] Could not open a background tab:', error);
            twstatsHistoryPending = null;
            showManualFailure();
        }
    }

    if (twstatsHistoryListenerKey !== sharedKey) {
        if (twstatsHistoryListener !== null) GM_removeValueChangeListener(twstatsHistoryListener);
        if (twstatsHistoryStatusListener !== null) GM_removeValueChangeListener(twstatsHistoryStatusListener);
        twstatsHistoryPending = null;
        twstatsHistoryListenerKey = sharedKey;
        twstatsHistoryListener = GM_addValueChangeListener(sharedKey, function (key, oldValue, newValue, remote) {
            if (!remote || twstatsHistoryListenerKey !== key) return;
            if (!isCurrentPlayer()) return;
            var pending = twstatsHistoryPending && twstatsHistoryPending.key === key &&
                newValue && newValue.requestId === twstatsHistoryPending.requestId;
            var rendered = renderCache(newValue);
            if (pending) {
                twstatsHistoryPending = null;
                if (rendered) showTWStatsHistoryMessage(profileUrl, 'playerProfile.historyUpdated', 'info_box');
                else showManualFailure();
            }
        });
        twstatsHistoryStatusListener = GM_addValueChangeListener(statusKey, function (key, oldValue, newValue, remote) {
            if (!remote || twstatsHistoryListenerKey !== sharedKey || !isCurrentPlayer()) return;
            if (!twstatsHistoryPending || twstatsHistoryPending.key !== sharedKey ||
                !newValue || newValue.status !== 'failed' ||
                newValue.requestId !== twstatsHistoryPending.requestId) return;
            twstatsHistoryPending = null;
            showManualFailure();
        });
    }

    var cached = null;
    try {
        cached = JSON.parse(localStorage.getItem(cacheKey));
    } catch (e) {
        console.warn('[TW PlayerProfile] Failed to read cached TWStats history:', e.message);
        cached = null;
    }

    var shared = GM_getValue(sharedKey, null);
    if (shared && Number.isFinite(shared.timestamp) &&
        (!cached || !Number.isFinite(cached.timestamp) || shared.timestamp > cached.timestamp)) {
        if (renderCache(shared)) cached = shared;
    }

    if (renderCache(cached)) {
        if ((Date.now() - cached.timestamp) < TWSTATS_CACHE_TTL_MS) {
            return; // cache is fresh enough, skip the network round-trip entirely
        }
    }
    if (twstatsHistoryPending && twstatsHistoryPending.key === sharedKey) return;

    var fetchStarted = Date.now();
    try {
        var html = await gmFetch(historyPageUrl);
        var doc = new DOMParser().parseFromString(html, 'text/html');
        var historyTableEl = sanitizeTWStatsHistoryTable(doc.querySelector('table#history'), historyPageUrl);
        var latest = GM_getValue(sharedKey, null);
        if (latest && latest.timestamp > fetchStarted && renderCache(latest)) return;
        var result = { timestamp: Date.now(), html: historyTableEl.outerHTML };
        GM_setValue(sharedKey, result);
        renderCache(result);
    } catch (e) {
        console.warn('[TW PlayerProfile] Failed to fetch TWStats data:', e.message);
        var latest = GM_getValue(sharedKey, null);
        if (latest && latest.timestamp > fetchStarted && renderCache(latest)) return;
        if (twstatsHistoryPending && twstatsHistoryPending.key === sharedKey) return;
        if (e.status === 403) {
            if (isCurrentPlayer()) {
                showTWStatsHistoryMessage(profileUrl, 'playerProfile.historyBlocked', 'warning_box',
                    historyPageUrl, startManualUpdate);
            }
            return;
        }
        if (isCurrentPlayer()) showTWStatsHistoryUnavailable(profileUrl);
    }
}
