// Map hover popup: extra rows injected into the native #map_popup (reports, morale, travel time, own-village details).

// Cache for unit speed data — set once at startup, safe to hold in memory.
let _unitSpeedsCache = null;

// Per-session morale cache keyed by enemy player ID.
// Avoids a POST request on every re-hover of the same player's village.
const _moraleCache = new Map();

/**
 * Builds a "<th>label</th><td>icon+value icon+value icon+value</td>" row for a wood/stone/iron
 * amounts object. Returns null if amounts is missing (nothing to show).
 * @param {string} labelText
 * @param {{wood:number, stone:number, iron:number}|null} amounts
 * @returns {HTMLTableRowElement|null}
 */
function createResourceAmountsRow(labelText, amounts) {
    if (!amounts) return null;
    const row = document.createElement('tr');
    row.classList.add('premium-report-row');
    const th = document.createElement('th');
    th.textContent = labelText;
    const td = document.createElement('td');
    ['wood', 'stone', 'iron'].forEach(res => {
        const icon = document.createElement('span');
        icon.className = 'icon header ' + res;
        icon.style.marginRight = '2px';
        td.appendChild(icon);
        td.appendChild(document.createTextNode(String(amounts[res]) + ' '));
    });
    row.append(th, td);
    return row;
}

/**
 * Injects report data (last attack date, loot, and spy results) into the Map Popup.
 * @param {Object} report - The report record (see reportGet/reportSet shape in
 * utils/core/core_indexeddb.js), with `loot`/`spyDiscover` populated once fetchedFull is true.
 */
function insertReportData(report, popUpBody) {
    if (!popUpBody) return;

    // 1. Cleanup: Remove existing "Last Attack" info to prevent row stacking
    const existingEntry = document.getElementById("info_last_attack");
    if (existingEntry) existingEntry.remove();

    // 2. Create the main "Last Attack" row
    const lastAttackRow = document.createElement('tr');
    lastAttackRow.id = "info_last_attack";

    // Use textContent for the labels to ensure clean rendering
    const header = document.createElement('th');
    header.textContent = t('map.lastAttack');

    const data = document.createElement('td');
    if (report.dot) {
        const dotImg = document.createElement('img');
        dotImg.src = report.dot.src;
        dotImg.setAttribute('data-title', report.dot.title);
        dotImg.addEventListener('mouseenter', function () { toggleTooltip(dotImg, true); });
        dotImg.addEventListener('mouseleave', function () { toggleTooltip(dotImg, false); });
        dotImg.style.cssText = 'vertical-align:middle;margin-right:4px;';
        data.appendChild(dotImg);
    }
    data.appendChild(document.createTextNode(report.date));

    lastAttackRow.append(header, data);
    popUpBody.appendChild(lastAttackRow);

    // 3. Loot/spy-discovery rows, rendered from structured numbers (not cached HTML)
    const lootLabel = report.loot
        ? t('map.loot') + ' (' + report.loot.popLooted + '/' + report.loot.popTotal + ')'
        : t('map.loot');
    const lootRow = createResourceAmountsRow(lootLabel, report.loot);
    if (lootRow) popUpBody.appendChild(lootRow);

    const spyRow = createResourceAmountsRow(t('map.discoveredResources'), report.spyDiscover);
    if (spyRow) popUpBody.appendChild(spyRow);
}

/**
 * Injects a "reserved by / expires" row for a village reserved via the ally-reservations
 * planner (features/allyReservations.js) — replicates the premium map popup's own reservation
 * display using our non-premium reservation tracking instead.
 * @param {Object} tgtVillage - Village object from TWMap.villages (needs `.id`).
 * @param {HTMLElement} popUpBody
 */
function insertReservationInfoRow(tgtVillage, popUpBody) {
    if (!popUpBody || typeof getReservationForVillage !== 'function') return;

    const reservation = getReservationForVillage(tgtVillage?.id);
    if (!reservation) return;

    const row = document.createElement('tr');
    row.id = 'info_reservation';
    const th = document.createElement('th');
    th.textContent = t('map.reservationLabel');
    const td = document.createElement('td');
    td.textContent = t('map.reservation.reservedBy', {
        name: reservation.reservingPlayerName || '?',
        date: reservation.expiresAtText || '?'
    });
    row.append(th, td);
    popUpBody.appendChild(row);
}

/**
 * Injects the locally stored profile note for a non-owned village into the map popup.
 * @param {Object} tgtVillage - Village object from TWMap.villages (needs `.id`).
 * @param {HTMLElement} popUpBody
 */
function insertOtherVillageNoteRow(tgtVillage, popUpBody) {
    document.getElementById('info_other_village_note')?.remove();
    if (!popUpBody || !tgtVillage?.id || typeof villageProfileNoteGet !== 'function') return;

    const note = villageProfileNoteGet(tgtVillage.id);
    if (!note || !note.trim()) return;

    const noteRow = document.createElement('tr');
    noteRow.id = 'info_other_village_note';
    const noteTd = document.createElement('td');
    noteTd.colSpan = 2;
    noteTd.appendChild(document.createElement('hr'));

    const label = document.createElement('u');
    label.textContent = t('map.notepadNote') + ':';
    noteTd.appendChild(label);

    const noteDiv = document.createElement('div');
    noteDiv.style.whiteSpace = 'pre-wrap';
    noteDiv.innerHTML = convertBBCodeToHTML(note);
    if (typeof resolveNotepadBBCodeLinks === 'function') resolveNotepadBBCodeLinks(noteDiv);
    noteTd.appendChild(noteDiv);

    noteRow.appendChild(noteTd);
    popUpBody.appendChild(noteRow);
}

const OWN_VILLAGE_DATA_TTL_MS = 5 * 60 * 1000;
const OWN_VILLAGE_HOVER_INTENT_MS = 500;
let _ownVillageHoverIntentTimer = null;
const _ownVillageFetchInFlight = new Set();
const _ownVillageRefreshCompleted = new Set();

/**
 * True when the troop or building snapshot for this village is missing or older than the TTL.
 * @param {string|number} villageId
 * @returns {boolean}
 */
function isOwnVillageDataStale(villageId) {
    const troopsFetchedAt = Number(bqGet('troop_place_fetched_at_v4', villageId) || 0);
    const buildingsStale = typeof isVillageBuildingLevelsStale === 'function'
        ? isVillageBuildingLevelsStale(villageId, OWN_VILLAGE_DATA_TTL_MS)
        : true;
    return (Date.now() - troopsFetchedAt >= OWN_VILLAGE_DATA_TTL_MS) || buildingsStale;
}

/**
 * Debounced (hover-intent) active refresh of an own village's troops/buildings/resources.
 * Each village is refreshed once per map page load; the in-flight and completed guards prevent
 * duplicate requests when the same popup is rebuilt or revisited during that page session.
 * @param {Object} tgtVillage - Village object from TWMap.villages (needs `.id`).
 */
function scheduleOwnVillageRefresh(tgtVillage) {
    clearTimeout(_ownVillageHoverIntentTimer);
    const villageId = tgtVillage?.id;
    const villageKey = villageId == null ? null : String(villageId);
    if (!villageKey || _ownVillageFetchInFlight.has(villageKey) || _ownVillageRefreshCompleted.has(villageKey)) return;

    _ownVillageHoverIntentTimer = setTimeout(() => {
        if (TWMap.popup._currentVillage !== villageId || _ownVillageFetchInFlight.has(villageKey)
            || _ownVillageRefreshCompleted.has(villageKey)) return;
        _ownVillageFetchInFlight.add(villageKey);

        Promise.all([
            typeof fetchAndStoreVillageTroopCounts === 'function'
                ? fetchAndStoreVillageTroopCounts(villageId, { mode: 'place' })
                : Promise.resolve(),
            typeof fetchAndStoreVillageBuildingLevels === 'function'
                ? fetchAndStoreVillageBuildingLevels(villageId)
                : Promise.resolve()
        ]).then(() => {
            _ownVillageRefreshCompleted.add(villageKey);
        }).finally(() => {
            _ownVillageFetchInFlight.delete(villageKey);
            // Popup may have moved to a different village (or closed) while we waited.
            if (TWMap.popup._currentVillage !== villageId) return;
            const liveBody = document.getElementById('map_popup')?.querySelector('tbody');
            if (liveBody) {
                insertOwnVillageDetailsRows(tgtVillage, liveBody);
                updateOwnVillageTroopCountsInTravelTable(villageId);
            }
        });
    }, OWN_VILLAGE_HOVER_INTENT_MS);
}

/**
 * Builds a bordered icon+value table (same visual style as the native troops/buildings tables
 * in the premium popup: alternating #F8F4E8/#DED3B9 cell backgrounds, icon row on top, value
 * row below) instead of a generic CSS grid — matches the original markup far more closely.
 * @param {Array<{icon:string, title:string, valueHtml:string}>} items
 * @returns {HTMLTableElement|null}
 */
function createBorderedIconValueTable(items) {
    if (!items || !items.length) return null;
    const table = document.createElement('table');
    table.style.cssText = 'border:1px solid #DED3B9';
    table.width = '100%';
    table.cellPadding = 0;
    table.cellSpacing = 0;

    const iconRow = document.createElement('tr');
    iconRow.className = 'center';
    const valueRow = document.createElement('tr');
    valueRow.className = 'center';

    items.forEach((item, index) => {
        const bg = index % 2 === 0 ? '#F8F4E8' : '#DED3B9';

        const iconTd = document.createElement('td');
        iconTd.style.cssText = `padding:2px;background-color:${bg}`;
        const img = document.createElement('img');
        img.src = item.icon;
        img.setAttribute('data-title', item.title);
        img.addEventListener('mouseenter', function () { toggleTooltip(img, true); });
        img.addEventListener('mouseleave', function () { toggleTooltip(img, false); });
        iconTd.appendChild(img);
        iconRow.appendChild(iconTd);

        const valueTd = document.createElement('td');
        valueTd.style.cssText = `padding:2px;background-color:${bg}`;
        valueTd.innerHTML = item.valueHtml || '';
        valueRow.appendChild(valueTd);
    });

    table.append(iconRow, valueRow);
    return table;
}

function getOwnVillageDetailsAnchor(popUpBody) {
    let anchor = popUpBody.querySelector('#info_own_village_anchor');
    if (anchor) return anchor;

    anchor = document.createElement('tr');
    anchor.id = 'info_own_village_anchor';
    anchor.style.display = 'none';
    const extraRow = popUpBody.querySelector('#map_popup_extra');
    if (extraRow?.parentNode === popUpBody) extraRow.after(anchor);
    else popUpBody.appendChild(anchor);
    return anchor;
}

/**
 * Renders resources/population/trader/troops/buildings/note rows for the player's own village,
 * replicating the premium map popup's own-village panel as closely as possible in both content
 * AND layout (resources inline table, population+trader sharing one row, bordered troops/
 * buildings tables) from actively-refreshed local caches (see scheduleOwnVillageRefresh for the
 * fetch side). Shows a throbber while data is stale — never mixes fresh and stale numbers.
 * @param {Object} tgtVillage - Village object from TWMap.villages (needs `.id`).
 * @param {HTMLElement} popUpBody
 */
function insertOwnVillageDetailsRows(tgtVillage, popUpBody) {
    popUpBody?.querySelectorAll('.info-own-village-row').forEach(el => el.remove());
    if (!popUpBody || !tgtVillage?.id || !isMapHoverInfoEnabled('ownVillageInfo')) return;

    const villageId = tgtVillage.id;
    const assetBase = _getNavAssetBase();
    const anchor = getOwnVillageDetailsAnchor(popUpBody);
    const appendRow = row => {
        if (!row) return;
        row.classList.add('info-own-village-row');
        popUpBody.insertBefore(row, anchor);
    };

    if (isOwnVillageDataStale(villageId)) {
        const loadingRow = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = 2;
        const throbber = document.createElement('img');
        throbber.src = '/graphic/throbber.gif';
        throbber.alt = t('common.loading');
        td.appendChild(throbber);
        loadingRow.appendChild(td);
        appendRow(loadingRow);
    } else {
        const resources = getVillageResources(villageId);
        if (resources) {
            // Single inline table (wood/stone/iron/total), matching #info_resources_row's
            // nested <table> in the native premium popup.
            const resourcesRow = document.createElement('tr');
            const resourcesTd = document.createElement('td');
            resourcesTd.colSpan = 2;
            const resourcesTable = document.createElement('table');
            resourcesTable.cellPadding = 0;
            resourcesTable.className = 'nowrap';
            const resourcesTr = document.createElement('tr');
            const total = (resources.wood || 0) + (resources.stone || 0) + (resources.iron || 0);
            [
                ['wood', t('common.wood'), resources.wood],
                ['stone', t('common.clay'), resources.stone],
                ['iron', t('common.iron'), resources.iron],
                ['ressources', t('common.resources'), total]
            ].forEach(([cls, title, value]) => {
                const cell = document.createElement('td');
                const icon = document.createElement('span');
                icon.className = 'icon header ' + cls;
                icon.setAttribute('data-title', title);
                icon.addEventListener('mouseenter', function () { toggleTooltip(icon, true); });
                icon.addEventListener('mouseleave', function () { toggleTooltip(icon, false); });
                cell.append(icon, document.createTextNode(String(value)));
                resourcesTr.appendChild(cell);
            });
            resourcesTable.appendChild(resourcesTr);
            resourcesTd.appendChild(resourcesTable);
            resourcesRow.appendChild(resourcesTd);
            appendRow(resourcesRow);
        }

        // Population + trader share a single row (two <td>s), same as the native popup.
        const merchants = bqGet('market_transports', villageId)?.status?.merchants;
        const hasPop = resources && Number.isFinite(resources.pop) && Number.isFinite(resources.popMax);
        const hasMerchants = merchants && (merchants.available != null || merchants.total != null);
        if (hasPop || hasMerchants) {
            const popTraderRow = document.createElement('tr');
            const popTd = document.createElement('td');
            popTd.style.cssText = 'white-space:nowrap;vertical-align:middle';
            if (hasPop) {
                const popIcon = document.createElement('img');
                popIcon.src = assetBase + 'face.webp';
                popIcon.style.cssText = 'vertical-align:middle;margin-right:4px';
                popTd.append(popIcon, document.createTextNode(`${resources.pop}/${resources.popMax}`));
            }
            const traderTd = document.createElement('td');
            traderTd.style.verticalAlign = 'middle';
            if (hasMerchants) {
                const traderIcon = document.createElement('img');
                traderIcon.src = assetBase + 'overview/trader.webp';
                traderIcon.style.cssText = 'vertical-align:middle;margin-right:4px';
                traderTd.append(traderIcon, document.createTextNode(`${merchants.available ?? '-'}/${merchants.total ?? '-'}`));
            }
            popTraderRow.append(popTd, traderTd);
            appendRow(popTraderRow);
        }

        if (String(villageId) === String(game_data?.village?.id)) {
            const troopCounts = bqGet('overview_village_troop_counts_v4', villageId);
            if (troopCounts?.home) {
                const unitOrder = typeof getOverviewVillagesTroopUnitOrder === 'function'
                    ? getOverviewVillagesTroopUnitOrder()
                    : (game_data?.units?.length ? game_data.units : Object.keys(troopCounts.home));
                const troopItems = unitOrder
                    .filter(unit => Object.prototype.hasOwnProperty.call(troopCounts.home, unit))
                    .map(unit => ({
                        icon: assetBase + 'unit/unit_' + unit + '.webp',
                        title: getUnitDisplayName(unit),
                        valueHtml: String(troopCounts.home[unit] ?? 0)
                    }));
                const troopsTable = createBorderedIconValueTable(troopItems);
                if (troopsTable) {
                    const troopsRow = document.createElement('tr');
                    const troopsTd = document.createElement('td');
                    troopsTd.colSpan = 2;
                    troopsTd.appendChild(troopsTable);
                    troopsRow.appendChild(troopsTd);
                    appendRow(troopsRow);
                }
            }
        }

        // Buildings: bordered table, one column per building found in the fetched screen=main.
        const buildingLevels = getVillageBuildingLevels(villageId);
        if (buildingLevels) {
            const buildingItems = Object.keys(buildingLevels).map(buildingId => ({
                icon: assetBase + 'buildings/' + buildingId + '.webp',
                title: getBuildingDisplayName(buildingId, document),
                valueHtml: String(buildingLevels[buildingId])
            }));
            const buildingsTable = createBorderedIconValueTable(buildingItems);
            if (buildingsTable) {
                const buildingsRow = document.createElement('tr');
                const buildingsTd = document.createElement('td');
                buildingsTd.colSpan = 2;
                buildingsTd.appendChild(buildingsTable);
                buildingsRow.appendChild(buildingsTd);
                appendRow(buildingsRow);
            }
        }
    }

    // Notepad note — <hr> + label + content in one cell, matching the native "Bloco de notas:" row.
    const note = notepadGetAll()[String(villageId)];
    if (note) {
        const noteRow = document.createElement('tr');
        noteRow.id = 'info_own_village_note';
        const noteTd = document.createElement('td');
        noteTd.colSpan = 2;
        noteTd.appendChild(document.createElement('hr'));
        const label = document.createElement('u');
        label.textContent = t('map.notepadNote') + ':';
        noteTd.appendChild(label);
        const noteDiv = document.createElement('div');
        noteDiv.style.whiteSpace = 'pre-wrap';
        noteDiv.innerHTML = convertBBCodeToHTML(note);
        noteTd.appendChild(noteDiv);
        noteRow.appendChild(noteTd);
        appendRow(noteRow);
    }
}

function updateOwnVillageTroopCountsInTravelTable(villageId) {
    const travelTable = document.querySelector('#info_travel_time table');
    if (!travelTable) return;

    travelTable.querySelector('#info_own_village_troops')?.remove();
    if (isOwnVillageDataStale(villageId)) return;

    const troopCounts = bqGet('village_unit_counts', villageId);
    if (!troopCounts) return;

    const iconCells = Array.from(travelTable.rows[0]?.cells || []);
    if (!iconCells.length) return;

    const troopRow = document.createElement('tr');
    troopRow.id = 'info_own_village_troops';
    troopRow.className = 'center';
    iconCells.forEach((iconCell, index) => {
        const unit = iconCell.dataset.unit;
        const [homeStr, totalStr] = String(troopCounts[unit] || '0/0').split('/');
        const home = parseInt(homeStr, 10) || 0;
        const total = parseInt(totalStr, 10) || home;
        const backgroundColor = index % 2 === 0 ? '#F8F4E8' : '#DED3B9';
        const countCell = document.createElement('td');
        countCell.style.cssText = `padding:2px;background-color:${backgroundColor}`;
        countCell.innerHTML = total > 0
            ? `${total}<br><span class="unit_count_home">(${home})</span>`
            : '';
        troopRow.appendChild(countCell);
    });
    travelTable.appendChild(troopRow);
}

/**
 * Injects report data (last attack, loot, outgoing units) into the active map popup
 * for the village currently under the cursor. Fetches and caches full report details
 * on first access via fetch.
 */
async function getReportInfoToMap(currentCoords, currentPopUpBody) {
    if (!isMapHoverInfoEnabled()) return;

    // --- Morale (server-authoritative via the game's calculate_morale API) ---
    // The formula-based approach is unreliable: it ignores whether morale is enabled
    // in this world, and misses the time-based component. The API is the ground truth.
    document.getElementById('info_morale')?.remove();
    const tgtCoords = currentCoords.replace('|', '');
    const tgtVillage = TWMap?.villages?.[tgtCoords];
    // Own villages (including ones just conquered) shouldn't show morale or old
    // enemy-report data — the village's current owner is what matters, not who
    // owned it when the report was generated.
    const isOwnVillage = tgtVillage?.owner != null
        && String(tgtVillage.owner) === String(game_data?.player?.id);

    // Reserve the first custom row for morale so its position does not depend on the API response.
    if (isMapHoverInfoEnabled('morale') && tgtVillage?.owner && !isOwnVillage
        && TWMap.players?.[tgtVillage.owner]?.points > 0) {
        const moraleRow = document.createElement('tr');
        moraleRow.id = 'info_morale';
        const moraleTh = document.createElement('th');
        moraleTh.textContent = t('map.morale');
        const moraleTd = document.createElement('td');
        const throbber = document.createElement('img');
        throbber.src = '/graphic/throbber.gif';
        throbber.alt = t('common.loading');
        moraleTd.appendChild(throbber);
        moraleRow.append(moraleTh, moraleTd);
        const extraRow = currentPopUpBody.querySelector('#map_popup_extra');
        currentPopUpBody.insertBefore(moraleRow, extraRow?.nextSibling || null);
    }

    // --- Reservation (via features/allyReservations.js, not native premium data) ---
    document.getElementById('info_reservation')?.remove();
    if (isMapHoverInfoEnabled('reservation') && !isOwnVillage) {
        insertReservationInfoRow(tgtVillage, currentPopUpBody);
    }

    // --- Own village details (resources/population/buildings/troops/trader/note) ---
    document.querySelectorAll('.info-own-village-row').forEach(el => el.remove());
    if (isOwnVillage) {
        insertOwnVillageDetailsRows(tgtVillage, currentPopUpBody);
        scheduleOwnVillageRefresh(tgtVillage);
    }

    if (isMapHoverInfoEnabled('morale') && tgtVillage?.owner && !isOwnVillage) {
        const defPoints = TWMap.players?.[tgtVillage.owner]?.points;
        const defName   = TWMap.players?.[tgtVillage.owner]?.name || '';
        const ownerId   = tgtVillage.owner;

        if (defPoints > 0) {
            // Helper: inject the morale row into the popup.
            // Uses a live DOM query instead of the captured currentPopUpBody reference —
            // the game rebuilds #map_popup innerHTML ~100ms after hover (popup server data),
            // which detaches the original tbody before the morale POST resolves.
            // TWMap.popup._currentVillage guards against injecting into a different village's popup.
            const injectMoraleRow = (morale) => {
                if (TWMap.popup._currentVillage !== tgtVillage.id) return;
                const liveBody = document.getElementById('map_popup')?.querySelector('tbody');
                if (!liveBody) return;
                const color = morale >= 90 ? '#4caf50' : morale >= 70 ? '#ff9800' : morale >= 50 ? '#ff5722' : '#f44336';
                const moraleTd = liveBody.querySelector('#info_morale td');
                if (!moraleTd) return;
                moraleTd.textContent = `${morale}%`;
                moraleTd.style.cssText = `color:${color};font-weight:bold`;
            };

            if (_moraleCache.has(ownerId)) {
                injectMoraleRow(_moraleCache.get(ownerId));
            } else {
                // Async: fire the same POST the game's MoraleCalculator uses.
                // Passes the defender name so the server can resolve days_played server-side.
                (async () => {
                    try {
                        // When defender_name is known, pass empty defender_points so
                        // the server does a full player lookup (resolves real points +
                        // days_played for accurate time-based morale).
                        // Fall back to local points only if name is unavailable.
                        const body = new URLSearchParams({
                            attacker_points: game_data.player.points,
                            defender_name:   defName,
                            defender_points: defName ? '' : defPoints,
                            days_played:     0,
                            perspective:     'attacker',
                            h:               game_data.csrf
                        });
                        const resp = await fetch(
                            `${game_data.link_base_pure}place&ajax=calculate_morale&type=morale`,
                            { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' }, body: body.toString() }
                        );
                        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
                        const json = await resp.json();
                        const morale = json?.morale;
                        if (morale != null) {
                            _moraleCache.set(ownerId, morale);
                            injectMoraleRow(morale);
                        }
                    } catch (e) {
                        console.warn('[Morale] API call failed:', e);
                    }
                })();
            }
        }
    }

    const reports_list = window.TWPFMapReports
        ? await window.TWPFMapReports.hydrate()
        : [];

    if (isMapHoverInfoEnabled('lastAttack') && reports_list && !isOwnVillage) {
        for (let i = 0; i < reports_list.length; i++) {
            const report = reports_list[i];

            if (report.coords.includes(currentCoords)) {
                const hydratedReport = await window.TWPFMapReports.hydrateFullReport(report);
                if (hydratedReport) insertReportData(hydratedReport, currentPopUpBody);
                break;
            }
        }
    }

    // --- Travel time: all units, matching the native two-row table ---
    document.getElementById('info_travel_time')?.remove();
    if (isMapHoverInfoEnabled('troopDistance') && typeof calculateDistanceToTarget === 'function' && game_data?.units) {
        if (_unitSpeedsCache === null) {
            _unitSpeedsCache = JSON.parse(localStorage.getItem('units_speed') || '{}');
        }
        const unitSpeeds = _unitSpeedsCache;
        const distance = calculateDistanceToTarget(currentCoords);
        const units = game_data.units.filter(u => unitSpeeds[u] > 0 && unitSpeeds[u] * distance >= 1);

        if (units.length > 0 && distance > 0) {
            const assetBase = _getNavAssetBase();
            const travelRow = document.createElement('tr');
            travelRow.id = 'info_travel_time';
            const travelTd = document.createElement('td');
            travelTd.colSpan = 2;
            travelTd.style.padding = '2px';

            const travelTable = document.createElement('table');
            travelTable.style.width = '100%';
            travelTable.cellPadding = 0;
            travelTable.cellSpacing = 0;

            const iconRow = document.createElement('tr');
            iconRow.className = 'center';
            const timeRow = document.createElement('tr');
            timeRow.className = 'center';

            // Row 1: unit icons
            units.forEach((unit, index) => {
                const backgroundColor = index % 2 === 0 ? '#F8F4E8' : '#DED3B9';
                const iconCell = document.createElement('td');
                iconCell.style.cssText = `padding:2px;background-color:${backgroundColor}`;
                iconCell.dataset.unit = unit;
                const img = document.createElement('img');
                img.src = `${assetBase}unit/unit_${unit}.png`;
                img.setAttribute('data-title', getUnitDisplayName(unit));
                img.addEventListener('mouseenter', function () { toggleTooltip(img, true); });
                img.addEventListener('mouseleave', function () { toggleTooltip(img, false); });
                img.alt = getUnitDisplayName(unit);
                iconCell.appendChild(img);
                iconRow.appendChild(iconCell);
            });

            // Row 2: full H:MM:SS travel times
            units.forEach((unit, index) => {
                const backgroundColor = index % 2 === 0 ? '#F8F4E8' : '#DED3B9';
                const timeCell = document.createElement('td');
                timeCell.style.cssText = `padding:2px;background-color:${backgroundColor}`;
                const totalMins = unitSpeeds[unit] * distance;
                const timeText = typeof formatMinutesToTime === 'function'
                    ? formatMinutesToTime(totalMins)
                    : '';
                timeCell.textContent = timeText;
                timeRow.appendChild(timeCell);
            });

            travelTable.append(iconRow, timeRow);
            travelTd.appendChild(travelTable);
            travelRow.appendChild(travelTd);
            currentPopUpBody.appendChild(travelRow);
            if (isOwnVillage) updateOwnVillageTroopCountsInTravelTable(tgtVillage.id);
        }
    }

    document.getElementById('info_outgoing_commands_table')?.remove();
    if (isMapHoverInfoEnabled('lastAttack')) {
        insertOutgoingCommandsTable(currentCoords, currentPopUpBody);
    }

    if (!isOwnVillage) {
        insertOtherVillageNoteRow(tgtVillage, currentPopUpBody);
    }
    document.querySelectorAll('#info_other_village_note').forEach(noteRow => {
        currentPopUpBody.appendChild(noteRow);
    });
}

/**
 * Renders a mini "Own commands" table (icons + source + absolute arrival + countdown) for every
 * own outgoing command heading to the currently hovered village — replicates the premium map
 * popup's own commands list, replacing the old title-icon-only version.
 * @param {string} currentCoords
 * @param {HTMLElement} currentPopUpBody
 */
function insertOutgoingCommandsTable(currentCoords, currentPopUpBody) {
    if (_outgoingCommandsDetailedCache === null) {
        _outgoingCommandsDetailedCache = getStoredOutgoingCommands();
    }
    const commands = (_outgoingCommandsDetailedCache || []).filter(cmd => cmd.targetCoords === currentCoords);
    if (!commands.length) return;

    const wrapperRow = document.createElement('tr');
    wrapperRow.id = 'info_outgoing_commands_table';
    const wrapperTd = document.createElement('td');
    wrapperTd.colSpan = 2;

    const table = document.createElement('table');
    table.className = 'vis';
    table.style.width = '100%';

    const headRow = document.createElement('tr');
    const headLabels = [
        t('map.ownCommandsIncoming', { count: commands.length }),
        t('map.arrival'),
        t('map.arrivesIn')
    ];
    headLabels.forEach(label => {
        const th = document.createElement('th');
        th.textContent = label;
        headRow.appendChild(th);
    });
    table.appendChild(headRow);

    const renderCountdown = endTimeSec => {
        if (endTimeSec == null) return '';
        const remainingMs = Number(endTimeSec) * 1000 - Timing.getCurrentServerTime();
        if (typeof formatCommandCountdown === 'function') {
            return formatCommandCountdown(remainingMs);
        }
        const remaining = typeof endTimeToTimer === 'function' ? endTimeToTimer(endTimeSec) : null;
        return remaining ? remaining.join(':') : '0:00:00';
    };

    commands.forEach(cmd => {
        const row = document.createElement('tr');
        if (cmd.endTimeSec != null) row.dataset.endTimeSec = String(cmd.endTimeSec);

        const iconsTd = document.createElement('td');
        (cmd.icons || []).forEach(icon => {
            const img = document.createElement('img');
            const iconName = getCommandIconName(icon);
            if (!iconName) return;
            img.src = typeof icon === 'object' && icon.img
                ? icon.img
                : _getNavAssetBase() + 'command/' + iconName + '.png';
            img.alt = '';
            iconsTd.appendChild(img);
        });
        const sourceLabel = (cmd.label || '').replace(/\s*\(\d+\|\d+\)\s*$/, '').trim();
        iconsTd.appendChild(document.createTextNode(' ' + sourceLabel));

        const arrivalTd = document.createElement('td');
        arrivalTd.textContent = cmd.arrivalText || '';

        const countdownTd = document.createElement('td');
        countdownTd.className = 'command-countdown-cell';
        countdownTd.textContent = renderCountdown(cmd.endTimeSec);

        row.append(iconsTd, arrivalTd, countdownTd);
        table.appendChild(row);
    });

    wrapperTd.appendChild(table);
    wrapperRow.appendChild(wrapperTd);
    currentPopUpBody.appendChild(wrapperRow);

    const updateCountdowns = () => {
        if (!table.isConnected) return false;
        Array.from(table.rows).forEach(row => {
            if (!row.dataset.endTimeSec) return;
            const countdownCell = row.querySelector('.command-countdown-cell');
            if (countdownCell) countdownCell.textContent = renderCountdown(row.dataset.endTimeSec);
        });
        return true;
    };
    const countdownInterval = setInterval(() => {
        if (!updateCountdowns()) clearInterval(countdownInterval);
    }, 1000);
}
