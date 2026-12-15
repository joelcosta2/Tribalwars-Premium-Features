// Custom Map Village Color Groups
// Lets non-premium accounts recolor arbitrary villages on the world map by defining
// named groups (matched by village coordinates, player names, tribe tags or custom filters), managed
// from a popup opened through a new row injected into the native #map_legend.

const _CUSTOM_MAP_GROUPS_STORAGE_PREFIX = 'twpf_custom_map_groups_v1';

/**
 * Returns the localStorage key for this account's custom map groups, scoped per world+player
 * so groups don't leak across different accounts/worlds sharing the same browser profile.
 */
function getCustomMapGroupsStorageKey() {
    const world = game_data?.world || window.location.hostname || 'unknown_world';
    const player = game_data?.player?.id || 'unknown_player';
    return `${_CUSTOM_MAP_GROUPS_STORAGE_PREFIX}_${world}_${player}`;
}

// In-memory cache of the parsed groups array; null until first load.
let _customMapGroupsCache = null;
// Lowercased/trimmed value Set per group id, rebuilt whenever groups change — keeps matching O(1).
let _customMapGroupsLookup = new Map();

// Fixed shape sizes (tile units unless noted) — tweak here to adjust every group at once.
const MAP_GROUP_SHAPE_SIZES = {
    circle: 0.5,
    square: 1,
    indicator: 0.1,
    iconMap: 20,
    iconMini: 10,
    // Square drawn on the minimap for circle/square/indicator shapes when showOnMinimap is on.
    minimapSquare: 1
};

// Fixed border/fill styling — tweak here to adjust every group's shape look at once.
const MAP_GROUP_SHAPE_STYLE = {
    strokeWidth: 1,
    strokeWidthMini: 0,
    fillOpacity: 0.35,
    indicatorStrokeColor: '#000000',
    indicatorStrokeWidth: 1,
    indicatorFillOpacity: 0.9
};

/**
 * Default MapSdk drawing config for a group: no shape selected, minimap mirroring off.
 */
function defaultMapSdkConfig() {
    return { shape: 'none', value: '', url: '', showOnMinimap: false };
}

/**
 * Fills in any missing mapSdk fields, migrating groups saved with the older per-shape
 * checkbox format (independent enable+size per shape) down to a single selected shape.
 */
function normalizeGroup(group) {
    const existing = group.mapSdk || {};
    const isLegacyFormat = existing.circle || existing.square || existing.indicator || existing.text || existing.icon;

    if (isLegacyFormat) {
        const shape = ['circle', 'square', 'indicator', 'text', 'icon'].find(key => existing[key]?.enabled) || 'none';
        group.mapSdk = {
            shape,
            value: existing.text?.value || '',
            url: existing.icon?.url || '',
            showOnMinimap: !!existing[shape]?.showOnMinimap
        };
    } else {
        group.mapSdk = Object.assign(defaultMapSdkConfig(), existing);
    }
    return group;
}

/**
 * Loads (and caches) the ordered list of custom map groups. Array order is priority:
 * the first active group that matches a village wins.
 * @returns {Array<{id:string, name:string, color:string, active:boolean, matchType:'villages'|'players'|'tribes'|'custom', values:string[], customCriteria?:object, mapSdk:object}>}
 */
function loadCustomMapGroups() {
    if (_customMapGroupsCache) return _customMapGroupsCache;

    let groups = [];
    try {
        const raw = localStorage.getItem(getCustomMapGroupsStorageKey());
        const parsed = raw ? JSON.parse(raw) : [];
        groups = Array.isArray(parsed) ? parsed : [];
    } catch {
        groups = [];
    }

    groups = groups.map(normalizeGroup);

    _customMapGroupsCache = groups;
    rebuildCustomMapGroupsLookup(groups);
    return groups;
}

/**
 * Persists the groups array and refreshes every dependent piece of UI/state:
 * the match lookup, the legend row and the actual village colors on the map.
 * @param {Array} groups
 */
function saveCustomMapGroups(groups) {
    _customMapGroupsCache = groups;
    localStorage.setItem(getCustomMapGroupsStorageKey(), JSON.stringify(groups));
    rebuildCustomMapGroupsLookup(groups);
    renderCustomMapGroupsLegend();
    applyCustomMapGroupColors();
    rebuildCustomMapGroupsMapSdkElements();
}

/**
 * Rebuilds the per-group normalized (lowercase, trimmed) value Sets used for matching.
 * @param {Array} groups
 */
function rebuildCustomMapGroupsLookup(groups) {
    _customMapGroupsLookup = new Map();
    groups.forEach(group => {
        const set = new Set((group.values || []).map(v => String(v).trim().toLowerCase()).filter(Boolean));
        _customMapGroupsLookup.set(group.id, set);
    });
}

/**
 * Converts a "#rrggbb" hex string into a CSS rgb(...) string.
 * @param {string} hex
 * @returns {string}
 */
function hexToRgbString(hex) {
    const clean = (hex || '').replace('#', '');
    const r = parseInt(clean.substring(0, 2), 16) || 0;
    const g = parseInt(clean.substring(2, 4), 16) || 0;
    const b = parseInt(clean.substring(4, 6), 16) || 0;
    return `rgb(${r},${g},${b})`;
}

/**
 * Converts an rgb(...) color string into a translucent rgba(...) string.
 * @param {string} rgb
 * @param {number} alpha
 * @returns {string}
 */
function rgbToRgbaString(rgb, alpha = 0.35) {
    const match = rgb.match(/rgb\((\d+),\s*(\d+),\s*(\d+)\)/i);
    if (!match) return rgb;
    return `rgba(${match[1]},${match[2]},${match[3]},${alpha})`;
}

function getDefaultCustomMapGroupCenter() {
    const mapCenter = typeof TWMap !== 'undefined' ? TWMap.map?.getCenter?.() : null;
    return Array.isArray(mapCenter) && mapCenter.every(Number.isFinite)
        ? `${Math.round(mapCenter[0])}|${Math.round(mapCenter[1])}`
        : '';
}

function normalizeCustomMapGroupCriteria(criteria = {}) {
    return {
        barbariansOnly: criteria.barbariansOnly === true,
        minPoints: criteria.minPoints == null ? '' : String(criteria.minPoints),
        maxPoints: criteria.maxPoints == null ? '' : String(criteria.maxPoints),
        radius: criteria.radius == null ? '15' : String(criteria.radius),
        center: criteria.center || getDefaultCustomMapGroupCenter()
    };
}

function getCustomMapGroupVillageDetails(village) {
    const xy = Number(village?.xy ?? NaN);
    if (!Number.isSafeInteger(xy)) return null;
    const x = Math.floor(xy / 1000);
    const y = xy % 1000;
    // Sector data uses the same localized points text as the village tooltip (e.g. 10.346).
    const pointsText = String(village.points ?? '').trim();
    const points = /^\d+$|^\d{1,3}([., '\u00a0\u202f])\d{3}(?:\1\d{3})*$/.test(pointsText)
        ? Number(pointsText.replace(/\D/g, ''))
        : NaN;
    if (x < 0 || x > 999 || y < 0 || y > 999 || !Number.isFinite(points)) return null;
    return { x, y, points, owner: String(village.owner) };
}

function customMapGroupVillageMatchesDetails(details, criteria) {
    if (!details || !Number.isInteger(details.x) || details.x < 0 || details.x > 999
        || !Number.isInteger(details.y) || details.y < 0 || details.y > 999
        || !Number.isFinite(details.points)) return false;
    if (criteria.barbariansOnly && details.owner !== '0') return false;

    const minPoints = criteria.minPoints === '' ? null : Number(criteria.minPoints);
    const maxPoints = criteria.maxPoints === '' ? null : Number(criteria.maxPoints);
    if (minPoints !== null && details.points < minPoints) return false;
    if (maxPoints !== null && details.points > maxPoints) return false;

    const centerMatch = String(criteria.center || '').match(/^(\d{1,3})\|(\d{1,3})$/);
    if (criteria.radius !== '') {
        if (!centerMatch) return false;
        const distance = Math.hypot(details.x - Number(centerMatch[1]), details.y - Number(centerMatch[2]));
        if (distance > Number(criteria.radius)) return false;
    }

    return true;
}

function getCustomMapGroupVillageResults(raw, criteria, limit = 50) {
    const centerMatch = String(criteria.center || '').match(/^(\d{1,3})\|(\d{1,3})$/);
    const center = centerMatch ? { x: Number(centerMatch[1]), y: Number(centerMatch[2]) } : null;
    let total = 0;
    const villages = [];
    const compareResults = (a, b) => a.distance - b.distance || a.x - b.x || a.y - b.y;
    let lineStart = 0;

    while (lineStart < raw.length) {
        let lineEnd = raw.indexOf('\n', lineStart);
        if (lineEnd < 0) lineEnd = raw.length;
        const line = raw.slice(lineStart, lineEnd);
        lineStart = lineEnd + 1;
        if (!line) continue;

        const fields = line.split(',');
        if (fields.length < 6) continue;
        const x = Number(fields[2]);
        const y = Number(fields[3]);
        const details = {
            x, y, owner: fields[4], points: Number(fields[5])
        };
        if (!Number.isInteger(x) || !Number.isInteger(y) || !customMapGroupVillageMatchesDetails(details, criteria)) continue;

        total++;
        const distance = center ? Math.hypot(x - center.x, y - center.y) : null;
        const result = { x, y, points: details.points, distance };
        if (limit === 0 || (!center && villages.length === limit)) continue;
        if (villages.length === limit && compareResults(result, villages[limit - 1]) >= 0) continue;
        const insertAt = center ? villages.findIndex(item => compareResults(result, item) < 0) : -1;
        if (insertAt === -1) villages.push(result);
        else villages.splice(insertAt, 0, result);
        if (villages.length > limit) villages.pop();
    }
    return { total, villages };
}

async function renderCustomMapGroupResults(container, criteria, isCurrent = () => true, onCount = () => {}) {
    container.replaceChildren();
    const status = document.createElement('p');
    status.textContent = t('map.customResultsLoading');
    container.appendChild(status);

    if (typeof mapDataGetRaw !== 'function') {
        status.textContent = t('map.customResultsUnavailable');
        onCount(null);
        return;
    }

    if (typeof mapDataHydrationPromise !== 'undefined') await mapDataHydrationPromise;
    if (!isCurrent()) return;
    let raw = mapDataGetRaw('map_villages');
    if (!raw && typeof updateMapInfoVillages === 'function') {
        await updateMapInfoVillages();
        if (!isCurrent()) return;
        raw = mapDataGetRaw('map_villages');
    }
    if (!isCurrent()) return;
    if (!raw) {
        status.textContent = t('map.customResultsUnavailable');
        onCount(null);
        return;
    }

    const { total, villages } = getCustomMapGroupVillageResults(raw, criteria);
    if (!isCurrent()) return;
    onCount(total);
    if (total > villages.length) {
        status.textContent = t('map.customResultsLimited', { shown: villages.length, count: total });
    } else {
        status.remove();
    }

    if (!villages.length) return;
    const list = document.createElement('ul');
    list.className = 'map-group-results-list';
    villages.forEach(village => {
        const item = document.createElement('li');
        const link = document.createElement('a');
        link.href = '#';
        link.textContent = `${village.x}|${village.y}`;
        link.onclick = event => {
            event.preventDefault();
            if (typeof TWMap.map?.centerPos === 'function') TWMap.map.centerPos(village.x, village.y);
        };
        const details = document.createElement('span');
        const distance = village.distance === null ? ''
            : ` · ${village.distance.toFixed(1)} ${t('map.customDistanceUnit')}`;
        details.textContent = ` · ${village.points} ${t('map.customPointsUnit')}${distance}`;
        item.append(link, details);
        list.appendChild(item);
    });
    container.appendChild(list);
}

/**
 * Checks whether a village matches a single group's coordinate/player/tribe values.
 * @param {Object} village - A TWMap.villages entry (has owner, ally_id, xy, ...).
 * @param {Object} group
 * @returns {boolean}
 */
function villageMatchesGroup(village, group) {
    if (group.matchType === 'custom') {
        return customMapGroupVillageMatchesDetails(
            getCustomMapGroupVillageDetails(village),
            normalizeCustomMapGroupCriteria(group.customCriteria)
        );
    }

    const values = _customMapGroupsLookup.get(group.id);
    if (!values || !values.size) return false;

    if (group.matchType === 'villages') {
        const x = Math.floor(village.xy / 1000);
        const y = village.xy % 1000;
        return values.has(`${x}|${y}`);
    }
    if (group.matchType === 'players') {
        const ownerName = TWMap.players?.[village.owner]?.name;
        return !!ownerName && values.has(ownerName.trim().toLowerCase());
    }
    if (group.matchType === 'tribes') {
        const tag = TWMap.allies?.[village.ally_id]?.tag;
        return !!tag && values.has(tag.trim().toLowerCase());
    }
    return false;
}

/**
 * Resolves the first active group (priority = array order) that matches a village, or null.
 * @param {Object} village
 * @returns {Object|null}
 */
function resolveFirstMatchingGroup(village) {
    for (const group of loadCustomMapGroups()) {
        if (group.active && villageMatchesGroup(village, group)) return group;
    }
    return null;
}

function getMapGroupShape(group) {
    const shape = group.mapSdk.shape;
    if (shape && shape !== 'none') return shape;
    return group.matchType === 'custom' ? 'indicator' : 'none';
}

// Cache of loaded Image objects per icon URL, shared across all groups/villages.
const _mapGroupIconCache = new Map();

function getCachedMapGroupIcon(url) {
    if (_mapGroupIconCache.has(url)) return _mapGroupIconCache.get(url);
    const image = new Image();
    image.onload = () => MapSdk.redraw();
    image.src = url;
    _mapGroupIconCache.set(url, image);
    return image;
}

/**
 * Pushes MapSdk elements for one coordinate's selected shape into the global MapSdk arrays,
 * tagged with the owning group id for later cleanup/dedupe. Only one shape per group.
 */
function pushMapSdkElementsForGroup(x, y, group) {
    const sdk = group.mapSdk;
    const shape = getMapGroupShape(group);
    if (shape === 'none') return;

    const stroke = hexToRgbString(group.color);
    const translucentFill = rgbToRgbaString(stroke, MAP_GROUP_SHAPE_STYLE.fillOpacity);
    const opaqueFill = rgbToRgbaString(stroke, MAP_GROUP_SHAPE_STYLE.indicatorFillOpacity);
    const tag = { _twpfGroupId: group.id };
    const translucentStyling = {
        main: { fillStyle: translucentFill, strokeStyle: stroke, lineWidth: MAP_GROUP_SHAPE_STYLE.strokeWidth },
        mini: { fillStyle: translucentFill, strokeStyle: stroke, lineWidth: MAP_GROUP_SHAPE_STYLE.strokeWidthMini }
    };
    // Borderless, fully opaque — used for the fixed-size square mirrored onto the minimap.
    const minimapSquareStyling = { mini: { fillStyle: stroke } };

    if (shape === 'circle') {
        MapSdk.circles.push({
            ...tag, x, y, radius: MAP_GROUP_SHAPE_SIZES.circle,
            styling: translucentStyling, drawOnMap: true, drawOnMini: false
        });
    } else if (shape === 'square') {
        pushMapGroupSquarePolygon(tag, x, y, MAP_GROUP_SHAPE_SIZES.square, translucentStyling, true, false);
    } else if (shape === 'indicator') {
        // Mimics the native color chip: an opaque circle nested exactly into the tile's corner.
        MapSdk.circles.push({
            ...tag, x, y, radius: MAP_GROUP_SHAPE_SIZES.indicator, anchor: 'cornerFit',
            styling: {
                main: { fillStyle: opaqueFill, strokeStyle: MAP_GROUP_SHAPE_STYLE.indicatorStrokeColor, lineWidth: MAP_GROUP_SHAPE_STYLE.indicatorStrokeWidth },
                mini: { fillStyle: opaqueFill, strokeStyle: MAP_GROUP_SHAPE_STYLE.indicatorStrokeColor, lineWidth: MAP_GROUP_SHAPE_STYLE.indicatorStrokeWidth }
            },
            drawOnMap: true, drawOnMini: false
        });
    } else if (shape === 'text') {
        MapSdk.texts.push({
            ...tag, x, y, text: sdk.value || group.name,
            color: '#ffffff', font: '11px Arial', miniFont: '9px Arial',
            drawOnMap: true, drawOnMini: sdk.showOnMinimap
        });
    } else if (shape === 'icon' && sdk.url) {
        MapSdk.icons.push({
            ...tag, x, y, img: getCachedMapGroupIcon(sdk.url),
            mapSize: MAP_GROUP_SHAPE_SIZES.iconMap, miniSize: MAP_GROUP_SHAPE_SIZES.iconMini,
            drawOnMap: true, drawOnMini: sdk.showOnMinimap
        });
    }

    // circle/square/indicator mirror onto the minimap as a fixed-size square instead of their own shape.
    if (sdk.showOnMinimap && ['circle', 'square', 'indicator'].includes(shape)) {
        pushMapGroupSquarePolygon(tag, x, y, MAP_GROUP_SHAPE_SIZES.minimapSquare, minimapSquareStyling, false, true);
    }
}

function pushMapGroupSquarePolygon(tag, x, y, size, styling, drawOnMap, drawOnMini) {
    const right = x + size;
    const bottom = y + size;
    MapSdk.polygons.push({
        ...tag, coords: [{ x, y }, { x: right, y }, { x: right, y: bottom }, { x, y: bottom }], anchor: 'topLeft',
        styling, drawOnMap, drawOnMini
    });
}

/**
 * Builds MapSdk elements directly from a 'villages' matchType group's stored coordinates —
 * no dependency on TWMap.villages, since the coordinate list is already fully known.
 */
function buildMapSdkElementsForGroup(group) {
    (group.values || []).forEach(value => {
        const match = String(value).trim().match(/^(\d{1,3})\|(\d{1,3})$/);
        if (!match) return;
        pushMapSdkElementsForGroup(Number(match[1]), Number(match[2]), group);
    });
}

function stripCustomMapGroupSdkElements() {
    ['circles', 'polygons', 'texts', 'icons'].forEach(collection => {
        MapSdk[collection] = MapSdk[collection].filter(element => !element._twpfGroupId);
    });
}

// Coordinate+group keys already drawn — avoids duplicate elements across rebuilds/reactive adds.
let _mapGroupDrawnSdkKeys = new Set();

/**
 * Fully rebuilds every MapSdk element owned by custom map groups, then triggers one redraw.
 * 'villages' matchType groups are built eagerly; dynamic groups are resolved from
 * whatever villages are currently known in TWMap.villages (more arrive reactively while panning).
 */
function rebuildCustomMapGroupsMapSdkElements() {
    if (typeof MapSdk === 'undefined' || typeof TWMap === 'undefined') return;

    stripCustomMapGroupSdkElements();
    _mapGroupDrawnSdkKeys = new Set();

    loadCustomMapGroups()
        .filter(group => group.active && group.matchType === 'villages' && getMapGroupShape(group) !== 'none')
        .forEach(buildMapSdkElementsForGroup);

    Object.values(TWMap.villages || {}).forEach(village => {
        const group = resolveFirstMatchingGroup(village);
        addDynamicMapGroupShape(village, group);
    });

    MapSdk.redraw();
}

// Batches reactive redraws so panning through several newly-discovered villages triggers
// a single MapSdk.redraw() instead of one per village.
let _pendingMapSdkRedraw = false;
let _mapSdkRedrawScheduled = false;

function scheduleMapSdkRedraw() {
    _pendingMapSdkRedraw = true;
    if (_mapSdkRedrawScheduled) return;

    _mapSdkRedrawScheduled = true;
    setTimeout(() => {
        _mapSdkRedrawScheduled = false;
        if (_pendingMapSdkRedraw) {
            _pendingMapSdkRedraw = false;
            MapSdk.redraw();
        }
    }, 0);
}

/**
 * Reactively adds MapSdk elements for a single village as it's discovered (e.g. while panning),
 * only for dynamic groups — 'villages' groups are already fully built.
 */
function addDynamicMapGroupShape(village, group) {
    if (!group || group.matchType === 'villages' || getMapGroupShape(group) === 'none') return false;

    const x = Math.floor(village.xy / 1000);
    const y = village.xy % 1000;
    const key = `${group.id}_${x}_${y}`;
    if (_mapGroupDrawnSdkKeys.has(key)) return false;

    _mapGroupDrawnSdkKeys.add(key);
    pushMapSdkElementsForGroup(x, y, group);
    return true;
}

function installCustomMapGroupSectorHook() {
    const handler = TWMap.mapHandler;
    if (typeof handler?.spawnSector !== 'function' || typeof MapSdk === 'undefined') return;

    const spawnSector = handler.spawnSector;
    handler.spawnSector = function (data, sector) {
        if (loadCustomMapGroups().some(group => group.active && group.matchType === 'custom')) {
            // Village data is available before spawnSector; MapSdk draws the sector immediately after it.
            const size = TWMap.mapSubSectorSize;
            for (let x = sector.x; x < sector.x + size; x++) {
                for (let y = sector.y; y < sector.y + size; y++) {
                    const village = TWMap.villages?.[x * 1000 + y];
                    if (!village) continue;
                    const group = resolveFirstMatchingGroup(village);
                    if (group?.matchType === 'custom' && addDynamicMapGroupShape(village, group) && group.mapSdk.showOnMinimap) {
                        scheduleMapSdkRedraw();
                    }
                }
            }
        }
        return spawnSector.call(this, data, sector);
    };
}

// Set once installMapHighlighterHook() runs; lets us repaint with native colors on demand.
let _origColorVillage = null;

/**
 * Wraps MapHighlighter.colorVillage so every native recolor (initial load, drag redraw,
 * hover-driven refresh) also runs our MapSdk shape resolution for that village.
 */
function installMapHighlighterHook() {
    if (typeof MapHighlighter === 'undefined' || _origColorVillage) return;

    _origColorVillage = MapHighlighter.colorVillage.bind(MapHighlighter);
    MapHighlighter.colorVillage = function (village) {
        _origColorVillage(village);
        if (typeof MapSdk !== 'undefined' && addDynamicMapGroupShape(village, resolveFirstMatchingGroup(village))) {
            scheduleMapSdkRedraw();
        }
    };
}

/**
 * Re-runs the MapSdk shape resolution for every currently loaded village.
 * Relies on the MapHighlighter.colorVillage wrapper above to do the actual work.
 */
function applyCustomMapGroupColors() {
    if (typeof TWMap === 'undefined' || typeof MapHighlighter === 'undefined' || !TWMap.villages) return;
    Object.values(TWMap.villages).forEach(village => MapHighlighter.colorVillage(village));
}

/**
 * Repaints every loaded village using ONLY the native color logic, bypassing our override.
 * Used when the master toggle is switched off.
 */
function restoreNativeMapColors() {
    if (typeof TWMap === 'undefined' || !_origColorVillage || !TWMap.villages) return;
    Object.values(TWMap.villages).forEach(village => _origColorVillage(village));
}

const CUSTOM_MAP_GROUPS_LEGEND_ROW_ID = 'map_legend_custom_groups_row';

/**
 * (Re)builds the custom-groups row inside the native #map_legend table: one swatch+name
 * per group (click toggles visibility) plus a link below the label to open the manage popup.
 * Safe to call repeatedly — removes and recreates the row each time.
 */
function renderCustomMapGroupsLegend() {
    const legendBody = document.querySelector('#map_legend table tbody');
    document.getElementById(CUSTOM_MAP_GROUPS_LEGEND_ROW_ID)?.remove();
    if (!legendBody) return;

    const tr = document.createElement('tr');
    tr.id = CUSTOM_MAP_GROUPS_LEGEND_ROW_ID;

    const tdLabel = document.createElement('td');
    tdLabel.className = 'small';
    tdLabel.valign = 'top';
    tdLabel.textContent = t('map.groupsLegendLabel') + ':';

    const tdEntries = document.createElement('td');

    loadCustomMapGroups().forEach(group => {
        const entry = document.createElement('div');
        entry.className = 'map_legend';
        entry.dataset.id = group.id;
        entry.dataset.active = group.active ? '1' : '0';
        entry.style.cursor = 'pointer';
        entry.style.maxWidth = '100%';
        entry.style.whiteSpace = 'normal';
        entry.style.overflowWrap = 'anywhere';
        entry.setAttribute('data-title', t('map.clickToToggleGroup'));
        entry.addEventListener('mouseenter', function () { toggleTooltip(entry, true); });
        entry.addEventListener('mouseleave', function () { toggleTooltip(entry, false); });
        if (!group.active) entry.style.opacity = '0.4';

        const swatch = document.createElement('div');
        swatch.style.backgroundColor = hexToRgbString(group.color);

        const span = document.createElement('span');
        span.textContent = group.name;

        entry.append(swatch, document.createTextNode(' '), span);
        entry.onclick = () => {
            group.active = !group.active;
            saveCustomMapGroups(loadCustomMapGroups());
        };

        tdEntries.appendChild(entry);
    });

    const manageLink = document.createElement('a');
    manageLink.id = 'map_groups_manage_btn';
    manageLink.href = '#';
    manageLink.style.display = 'block';
    manageLink.textContent = t('map.manageGroups');
    manageLink.onclick = (e) => { e.preventDefault(); openMapGroupsPopup(); };
    tdLabel.appendChild(manageLink);

    tr.append(tdLabel, tdEntries);
    legendBody.appendChild(tr);
}

// Cached popup element, created lazily on first open.
let _mapGroupsPopup = null;
// Undefined with no editor open, null for a new group, otherwise the saved group ID.
let _mapGroupsEditingId;

/**
 * Creates (once) the manage-groups popup and appends it to <body>.
 * Reuses the script's own popup CSS classes for visual consistency with the settings popup.
 * @returns {HTMLElement}
 */
function getOrCreateMapGroupsPopup() {
    if (_mapGroupsPopup) return _mapGroupsPopup;

    const popup = document.createElement('div');
    popup.id = 'map_groups_popup';
    popup.classList.add('popup_style', 'borderimage', 'popup_box', 'script-settings-popup');
    popup.style.display = 'none';
    popup.style.width = '960px';
    popup.style.zIndex = '11999';

    const closePopup = () => {
        if (_mapGroupsEditingId === null) {
            clearMapGroupsForm();
            renderMapGroupsList();
        }
        popup.style.display = 'none';
    };

    const header = document.createElement('div');
    header.className = 'script-popup-header';
    const heading = document.createElement('div');
    heading.className = 'map-groups-heading';
    const title = document.createElement('span');
    title.textContent = t('map.manageGroups');
    const addButton = document.createElement('button');
    addButton.type = 'button';
    addButton.className = 'btn';
    addButton.textContent = t('button.addNew');
    addButton.onclick = () => openMapGroupsForm(null);
    heading.append(title, addButton);

    const closeLink = document.createElement('a');
    closeLink.className = 'script-popup-close';
    closeLink.textContent = t('button.close');
    closeLink.onclick = (e) => { e.preventDefault(); closePopup(); };
    header.append(heading, closeLink);

    const listContainer = document.createElement('div');
    listContainer.id = 'map_groups_list_container';

    const body = document.createElement('div');
    body.className = 'map-groups-layout';
    const sidebar = document.createElement('div');
    sidebar.className = 'map-groups-sidebar';

    const editor = document.createElement('div');
    editor.className = 'map-groups-editor';
    const editorHint = document.createElement('p');
    editorHint.id = 'map_groups_editor_hint';
    editorHint.textContent = t('map.selectGroupHint');

    const formContainer = document.createElement('div');
    formContainer.id = 'map_groups_form_container';
    formContainer.style.display = 'none';

    sidebar.appendChild(listContainer);
    editor.append(editorHint, formContainer);
    body.append(sidebar, editor);
    popup.append(header, body);
    document.body.appendChild(popup);

    // Escape / click-outside to close — scoped to this popup, independent from the settings popup.
    $(document).off('keydown.map_groups_popup').on('keydown.map_groups_popup', function (e) {
        if (e.key !== 'Escape') return;
        if (popup.style.display !== 'none') closePopup();
    });
    $(document).off('mousedown.map_groups_popup').on('mousedown.map_groups_popup', function (e) {
        if (popup.style.display === 'none') return;
        if (e.target.closest('#fader')) return;
        if (!popup.contains(e.target) && !e.target.closest('#map_groups_manage_btn')) closePopup();
    });

    _mapGroupsPopup = popup;
    return popup;
}

/**
 * Opens the manage-groups popup, refreshing the group list every time.
 */
function openMapGroupsPopup() {
    const popup = getOrCreateMapGroupsPopup();
    clearMapGroupsForm();
    renderMapGroupsList();
    popup.style.display = 'block';
}

function clearMapGroupsForm() {
    _mapGroupsEditingId = undefined;
    document.getElementById('map_groups_form_container').style.display = 'none';
    document.getElementById('map_groups_editor_hint').hidden = false;
}

/**
 * Renders selectable group rows with reorder, visibility and delete controls.
 */
function renderMapGroupsList() {
    const container = document.getElementById('map_groups_list_container');
    if (!container) return;
    container.innerHTML = '';

    const groups = loadCustomMapGroups();
    const isCreatingGroup = _mapGroupsEditingId === null;
    if (!groups.length && !isCreatingGroup) {
        const empty = document.createElement('p');
        empty.textContent = t('map.noGroupsYet');
        container.appendChild(empty);
        return;
    }

    const table = document.createElement('table');
    table.className = 'vis';
    table.style.width = '100%';
    const tbody = document.createElement('tbody');

    const matchTypeLabels = {
        villages: t('map.matchTypeVillages'),
        players: t('map.matchTypePlayers'),
        tribes: t('map.matchTypeTribes'),
        custom: t('map.matchTypeCustom')
    };

    groups.forEach((group, index) => {
        const row = document.createElement('tr');
        row.dataset.groupId = group.id;
        row.className = 'map-groups-row';
        row.classList.toggle('map-groups-selected', group.id === _mapGroupsEditingId);
        row.classList.toggle('map-groups-inactive', !group.active);
        row.setAttribute('aria-selected', String(group.id === _mapGroupsEditingId));
        row.tabIndex = 0;
        row.onclick = (event) => {
            if (event.target.closest('input, a, button') || _mapGroupsEditingId === group.id) return;
            openMapGroupsForm(group.id);
        };
        row.onkeydown = (event) => {
            if (event.target !== row || (event.key !== 'Enter' && event.key !== ' ')) return;
            event.preventDefault();
            row.click();
        };
        row.draggable = true;

        row.ondragstart = (e) => {
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', group.id);
            row.style.opacity = '0.5';
        };
        row.ondragend = () => {
            row.style.opacity = '';
        };
        row.ondragover = (e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            row.style.outline = '2px solid #7d510f';
        };
        row.ondragleave = () => { row.style.outline = ''; };
        row.ondrop = (e) => {
            e.preventDefault();
            row.style.outline = '';
            const draggedId = e.dataTransfer.getData('text/plain');
            const draggedIndex = groups.findIndex(item => item.id === draggedId);
            if (draggedIndex < 0 || draggedIndex === index) return;

            const [draggedGroup] = groups.splice(draggedIndex, 1);
            groups.splice(draggedIndex < index ? index - 1 : index, 0, draggedGroup);
            saveCustomMapGroups(groups);
            renderMapGroupsList();
        };

        const tdDragHandle = document.createElement('td');
        tdDragHandle.style.width = '20px';
        tdDragHandle.style.textAlign = 'center';
        tdDragHandle.onclick = (event) => event.stopPropagation();
        const dragHandle = document.createElement('span');
        dragHandle.textContent = '\u2630';
        dragHandle.setAttribute('data-title', t('map.dragToReorder'));
        dragHandle.addEventListener('mouseenter', function () { toggleTooltip(dragHandle, true); });
        dragHandle.addEventListener('mouseleave', function () { toggleTooltip(dragHandle, false); });
        dragHandle.style.cursor = 'grab';
        dragHandle.style.fontSize = '16px';
        tdDragHandle.appendChild(dragHandle);

        const tdActive = document.createElement('td');
        const activeCheckbox = Object.assign(document.createElement('input'), {
            type: 'checkbox',
            checked: group.active
        });
        activeCheckbox.draggable = false;
        activeCheckbox.onclick = (event) => {
            event.stopPropagation();
            group.active = activeCheckbox.checked;
            row.classList.toggle('map-groups-inactive', !group.active);
            saveCustomMapGroups(groups);
        };
        tdActive.appendChild(activeCheckbox);

        const swatch = document.createElement('div');
        Object.assign(swatch.style, {
            width: '12px', height: '12px', display: 'inline-block',
            backgroundColor: hexToRgbString(group.color), border: '1px solid #7d510f'
        });
        const tdName = document.createElement('td');
        tdName.className = 'map-groups-name';
        const name = document.createElement('strong');
        name.textContent = group.name;
        const details = document.createElement('small');
        details.textContent = group.matchType === 'custom'
            ? matchTypeLabels.custom
            : `${matchTypeLabels[group.matchType] || group.matchType} (${(group.values || []).length})`;
        tdName.append(swatch, document.createTextNode(' '), name, details);

        const tdActions = document.createElement('td');
        tdActions.className = 'map-groups-row-actions';

        const deleteBtn = document.createElement('a');
        deleteBtn.href = '#';
        deleteBtn.draggable = false;
        deleteBtn.setAttribute('data-title', t('button.remove'));
        deleteBtn.addEventListener('mouseenter', () => toggleTooltip(deleteBtn, true));
        deleteBtn.addEventListener('mouseleave', () => toggleTooltip(deleteBtn, false));
        const deleteImage = document.createElement('img');
        deleteImage.src = '/graphic/delete_14.png';
        deleteImage.alt = t('button.remove');
        deleteImage.width = 14;
        deleteImage.height = 14;
        deleteImage.draggable = false;
        deleteBtn.appendChild(deleteImage);
        deleteBtn.onclick = (e) => {
            e.preventDefault();
            e.stopPropagation();
            UI.ConfirmationBox(
                t('map.confirmDeleteGroup', { name: escapeHtml(group.name) }),
                [{
                    text: t('button.ok'),
                    callback: function () {
                        saveCustomMapGroups(loadCustomMapGroups().filter(g => g.id !== group.id));
                        if (_mapGroupsEditingId === group.id) clearMapGroupsForm();
                        renderMapGroupsList();
                    },
                    confirm: true
                }],
                'tw_delete_map_group_' + group.id,
                false,
                true
            );
        };

        tdActions.appendChild(deleteBtn);
        row.append(tdActive, tdName, tdActions, tdDragHandle);
        tbody.appendChild(row);
    });

    if (isCreatingGroup) {
        const draftRow = tbody.insertRow();
        draftRow.className = 'map-groups-draft map-groups-selected';
        draftRow.setAttribute('aria-selected', 'true');
        const cell = draftRow.insertCell();
        cell.colSpan = 4;
        const label = document.createElement('strong');
        label.textContent = t('button.new');
        cell.appendChild(label);
    }

    table.appendChild(tbody);
    container.appendChild(table);
}

function parseCustomMapGroupCoordinates(text) {
    const coordinates = Array.from(text.matchAll(/\b(\d{1,3})[ \t]*\|[ \t]*(\d{1,3})\b/g),
        match => `${Number(match[1])}|${Number(match[2])}`);
    return [...new Set(coordinates)];
}

/**
 * Builds the full add/edit group form (name, color, match type, values, shape, shape value,
 * minimap toggle) into `formContainer`, wiring Save/Cancel to the given callbacks. Shared by the
 * manage-groups popup (openMapGroupsForm) and mapGroupQuickLinks.js's "New" flow, so both
 * places offer the exact same set of fields.
 * @param {Element} formContainer
 * @param {{group?: Object|null, defaultMatchType?: string, defaultValues?: string[], allowCustomMatchType?: boolean, onSaved: (groups:Array) => void, onCancel: () => void}} options
 */
function renderGroupForm(formContainer, options) {
    const {
        group = null, defaultMatchType = 'villages', defaultValues = [],
        allowCustomMatchType = true, onSaved, onCancel
    } = options;
    // Working copy so mapSdk field edits only take effect once "Save" is clicked.
    const formMapSdk = normalizeGroup(group ? { mapSdk: JSON.parse(JSON.stringify(group.mapSdk)) } : {}).mapSdk;

    formContainer.innerHTML = '';
    formContainer.style.display = 'block';

    const form = document.createElement('form');
    form.className = 'map-group-form';

    const section = (labelKey) => {
        const fieldset = document.createElement('fieldset');
        const legend = document.createElement('legend');
        legend.textContent = t(labelKey);
        fieldset.appendChild(legend);
        form.appendChild(fieldset);
        return fieldset;
    };
    const field = (labelKey, input) => {
        const label = document.createElement('label');
        const title = document.createElement('span');
        title.textContent = t(labelKey);
        label.append(title, input);
        return label;
    };

    const detailsSection = section('map.groupDetails');
    detailsSection.className = 'map-group-details';

    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.name = 'name';
    nameInput.required = true;
    nameInput.value = group?.name || '';

    const colorInput = document.createElement('input');
    colorInput.type = 'color';
    colorInput.name = 'color';
    colorInput.value = group?.color || '#ff0000';
    detailsSection.append(field('map.groupName', nameInput), field('map.groupColor', colorInput));

    const matchingSection = section('map.groupMatching');

    const typeSelect = document.createElement('select');
    typeSelect.name = 'matchType';
    [
        { value: 'villages', label: t('map.matchTypeVillages') },
        { value: 'players', label: t('map.matchTypePlayers') },
        { value: 'tribes', label: t('map.matchTypeTribes') },
        ...(allowCustomMatchType ? [{ value: 'custom', label: t('map.matchTypeCustom') }] : [])
    ].forEach(opt => {
        const option = Object.assign(document.createElement('option'), { value: opt.value, textContent: opt.label });
        typeSelect.appendChild(option);
    });
    typeSelect.value = group?.matchType || defaultMatchType;

    const valuesTextarea = document.createElement('textarea');
    valuesTextarea.name = 'values';
    valuesTextarea.rows = 7;
    valuesTextarea.value = (group?.values || defaultValues).join('\n');

    const valuesHelp = document.createElement('small');
    valuesHelp.style.display = 'block';
    valuesHelp.className = 'map-group-help';
    valuesTextarea.oninput = () => valuesTextarea.setCustomValidity('');
    valuesTextarea.addEventListener('paste', (event) => {
        if (typeSelect.value !== 'villages') return;
        const pasted = event.clipboardData?.getData('text/plain') || '';
        const coordinates = parseCustomMapGroupCoordinates(pasted);
        if (!coordinates.length) return;
        event.preventDefault();
        const before = valuesTextarea.value.slice(0, valuesTextarea.selectionStart);
        const after = valuesTextarea.value.slice(valuesTextarea.selectionEnd);
        valuesTextarea.value = parseCustomMapGroupCoordinates(`${before}\n${coordinates.join('\n')}\n${after}`).join('\n');
        valuesTextarea.dispatchEvent(new Event('input', { bubbles: true }));
    });

    const valuesHelpKeys = {
        villages: 'valuesHelpVillages',
        players: 'valuesHelpPlayers',
        tribes: 'valuesHelpTribes',
        custom: 'valuesHelpCustom'
    };
    const updateValuesHelp = () => {
        const isCustom = typeSelect.value === 'custom';
        valuesGroup.hidden = isCustom;
        valuesTextarea.disabled = isCustom;
        customSection.hidden = !isCustom;
        customSection.disabled = !isCustom;
        shapeSelect.options[0].textContent = t(isCustom ? 'map.customColorMarker' : 'map.shapeNone');
        valuesHelp.textContent = t('map.' + valuesHelpKeys[typeSelect.value]);
        if (isCustom) scheduleCustomResults();
        else {
            clearTimeout(customResultsTimer);
            customResultsRequest++;
        }
    };
    const valuesGroup = document.createElement('div');
    valuesGroup.className = 'map-group-values';
    valuesGroup.append(field('map.groupValues', valuesTextarea), valuesHelp);
    const customCriteria = normalizeCustomMapGroupCriteria(group?.customCriteria);
    const customSection = section('map.customFilters');
    customSection.className = 'map-group-custom';
    customSection.hidden = true;

    const barbariansCheckbox = Object.assign(document.createElement('input'), {
        type: 'checkbox', checked: customCriteria.barbariansOnly
    });
    const barbariansLabel = field('map.customBarbariansOnly', barbariansCheckbox);
    barbariansLabel.className = 'map-group-inline-field';
    customSection.appendChild(barbariansLabel);

    const minPointsInput = document.createElement('input');
    minPointsInput.type = 'number';
    minPointsInput.min = '0';
    minPointsInput.step = '1';
    minPointsInput.value = customCriteria.minPoints;
    minPointsInput.name = 'customMinPoints';

    const maxPointsInput = document.createElement('input');
    maxPointsInput.type = 'number';
    maxPointsInput.min = '0';
    maxPointsInput.step = '1';
    maxPointsInput.value = customCriteria.maxPoints;
    maxPointsInput.name = 'customMaxPoints';

    const radiusInput = document.createElement('input');
    radiusInput.type = 'number';
    radiusInput.min = '0';
    radiusInput.step = 'any';
    radiusInput.value = customCriteria.radius;
    radiusInput.name = 'customRadius';

    const centerInput = document.createElement('input');
    centerInput.type = 'text';
    centerInput.value = getDefaultCustomMapGroupCenter();
    centerInput.name = 'customCenter';
    centerInput.placeholder = '000|000';

    const centerRow = document.createElement('div');
    centerRow.className = 'map-group-center-row';
    centerRow.appendChild(field('map.customCenter', centerInput));
    const useMapCenterButton = document.createElement('button');
    useMapCenterButton.type = 'button';
    useMapCenterButton.className = 'btn';
    useMapCenterButton.textContent = t('map.customUseMapCenter');
    useMapCenterButton.onclick = () => {
        const mapCenter = typeof TWMap !== 'undefined' ? TWMap.map?.getCenter?.() : null;
        if (!Array.isArray(mapCenter) || !mapCenter.every(Number.isFinite)) return;
        centerInput.value = `${Math.round(mapCenter[0])}|${Math.round(mapCenter[1])}`;
        centerInput.dispatchEvent(new Event('input', { bubbles: true }));
    };
    centerRow.appendChild(useMapCenterButton);

    const customFields = document.createElement('div');
    customFields.className = 'map-group-custom-fields';
    customFields.append(
        field('map.customMinPoints', minPointsInput),
        field('map.customMaxPoints', maxPointsInput),
        field('map.customRadius', radiusInput),
        centerRow
    );
    customSection.appendChild(customFields);

    const resultsDetails = document.createElement('details');
    resultsDetails.className = 'map-group-found';
    const resultsSummary = document.createElement('summary');
    const resultsCount = document.createElement('span');
    resultsCount.setAttribute('aria-live', 'polite');
    resultsSummary.append(t('map.customVillagesFound') + ' (', resultsCount, ')');
    resultsDetails.appendChild(resultsSummary);
    const customResults = document.createElement('div');
    customResults.className = 'map-group-results';
    customResults.setAttribute('aria-live', 'polite');
    resultsDetails.appendChild(customResults);
    const customResultsNote = document.createElement('p');
    customResultsNote.className = 'map-group-results-note';
    customResultsNote.textContent = t('map.customResultsSnapshot');
    resultsDetails.appendChild(customResultsNote);
    customSection.appendChild(resultsDetails);
    matchingSection.append(field('map.groupMatchType', typeSelect), valuesGroup);
    matchingSection.appendChild(customSection);

    const getCustomCriteriaFromForm = () => ({
        barbariansOnly: barbariansCheckbox.checked,
        minPoints: minPointsInput.value.trim(),
        maxPoints: maxPointsInput.value.trim(),
        radius: radiusInput.value.trim(),
        center: centerInput.value.trim()
    });
    const validateCustomCriteria = criteria => {
        const validCenter = /^(\d{1,3})\|(\d{1,3})$/.test(criteria.center)
            && criteria.center.split('|').every(value => Number(value) <= 999);
        const minPoints = criteria.minPoints === '' ? null : Number(criteria.minPoints);
        const maxPoints = criteria.maxPoints === '' ? null : Number(criteria.maxPoints);
        const radius = criteria.radius === '' ? null : Number(criteria.radius);
        centerInput.setCustomValidity(criteria.radius !== '' && !validCenter
            ? t('map.customCenterRequired') : '');
        minPointsInput.setCustomValidity(criteria.minPoints !== '' && (!Number.isInteger(minPoints) || minPoints < 0)
            ? t('map.customInvalidNumber') : '');
        maxPointsInput.setCustomValidity(criteria.maxPoints !== '' && (!Number.isInteger(maxPoints) || maxPoints < 0)
            ? t('map.customInvalidNumber') : '');
        if (minPointsInput.validity.valid && maxPointsInput.validity.valid
            && minPoints !== null && maxPoints !== null && minPoints > maxPoints) {
            maxPointsInput.setCustomValidity(t('map.customInvalidPointRange'));
        }
        radiusInput.setCustomValidity(criteria.radius !== '' && (!Number.isFinite(radius) || radius < 0)
            ? t('map.customInvalidNumber') : '');
        return [centerInput, minPointsInput, maxPointsInput, radiusInput]
            .every(input => input.validity.valid);
    };
    let customResultsTimer = null;
    let customResultsRequest = 0;
    const scheduleCustomResults = () => {
        const request = ++customResultsRequest;
        clearTimeout(customResultsTimer);
        const criteria = getCustomCriteriaFromForm();
        const valid = validateCustomCriteria(criteria);
        resultsCount.replaceChildren();
        resultsCount.setAttribute('aria-busy', String(valid));
        if (valid) {
            const loading = document.createElement('img');
            loading.src = 'https://dsbr.innogamescdn.com/asset/f441272cc5/graphic/loading.gif';
            loading.width = 14;
            loading.height = 14;
            loading.alt = t('common.loading');
            resultsCount.appendChild(loading);
        } else {
            resultsCount.textContent = '?';
        }
        customResults.replaceChildren();
        const message = document.createElement('p');
        message.textContent = t(valid ? 'map.customResultsLoading' : 'map.customCriteriaInvalid');
        customResults.appendChild(message);
        if (valid) {
            customResultsTimer = setTimeout(() =>
                renderCustomMapGroupResults(customResults, criteria, () => request === customResultsRequest, count => {
                    resultsCount.textContent = count === null ? '?' : String(count);
                    resultsCount.setAttribute('aria-busy', 'false');
                }), 250);
        }
    };
    const customInputs = [barbariansCheckbox, minPointsInput, maxPointsInput, radiusInput, centerInput];
    customInputs.forEach(input => {
        input.addEventListener(input.type === 'checkbox' ? 'change' : 'input', () => {
            if (input === centerInput) centerInput.value = centerInput.value.replace(/\s+/g, '');
            if (typeSelect.value === 'custom') scheduleCustomResults();
        });
    });
    typeSelect.onchange = () => {
        valuesTextarea.setCustomValidity('');
        updateValuesHelp();
    };

    const appearanceSection = section('map.groupAppearance');
    appearanceSection.className = 'map-group-appearance';
    const shapeSelect = document.createElement('select');
    shapeSelect.name = 'shape';
    [
        { value: 'none', label: t('map.shapeNone') },
        { value: 'circle', label: t('map.groupCircleEnabled') },
        { value: 'square', label: t('map.groupSquareEnabled') },
        { value: 'indicator', label: t('map.groupIndicatorEnabled') },
        { value: 'text', label: t('map.groupTextEnabled') },
        { value: 'icon', label: t('map.groupIconEnabled') }
    ].forEach(opt => {
        const option = Object.assign(document.createElement('option'), { value: opt.value, textContent: opt.label });
        shapeSelect.appendChild(option);
    });
    shapeSelect.value = formMapSdk.shape;
    updateValuesHelp();
    appearanceSection.appendChild(field('map.groupShape', shapeSelect));

    const textInput = (value, placeholder, onChange) => {
        const el = document.createElement('input');
        Object.assign(el, { type: 'text', value, placeholder: placeholder || '' });
        el.oninput = () => onChange(el.value);
        return el;
    };

    // Shown only for the 'text'/'icon' shapes — circle/square/indicator need no extra value.
    const shapeValueRow = document.createElement('label');
    shapeValueRow.className = 'map-group-shape-value';
    const shapeValueLabel = document.createElement('span');
    const shapeValueInput = document.createElement('span');
    shapeValueRow.append(shapeValueLabel, shapeValueInput);

    const renderShapeValueInput = () => {
        shapeValueLabel.textContent = '';
        shapeValueInput.innerHTML = '';
        shapeValueRow.style.display = 'none';

        if (shapeSelect.value === 'text') {
            shapeValueRow.style.display = '';
            shapeValueLabel.textContent = t('map.groupTextEnabled');
            shapeValueInput.appendChild(textInput(formMapSdk.value, t('map.groupName'), v => formMapSdk.value = v));
        } else if (shapeSelect.value === 'icon') {
            shapeValueRow.style.display = '';
            shapeValueLabel.textContent = t('map.groupIconUrl');
            shapeValueInput.appendChild(textInput(formMapSdk.url, t('map.groupIconUrl'), v => formMapSdk.url = v));
        }
    };
    shapeSelect.onchange = () => { formMapSdk.shape = shapeSelect.value; renderShapeValueInput(); };
    renderShapeValueInput();

    const minimapCheckbox = Object.assign(document.createElement('input'), { type: 'checkbox', checked: formMapSdk.showOnMinimap });
    minimapCheckbox.name = 'showOnMinimap';
    minimapCheckbox.onchange = () => { formMapSdk.showOnMinimap = minimapCheckbox.checked; };
    const minimapLabel = field('map.groupShowOnMinimap', minimapCheckbox);
    minimapLabel.className = 'map-group-minimap';
    appearanceSection.append(minimapLabel, shapeValueRow);

    const actions = document.createElement('div');
    actions.className = 'map-group-form-actions';
    const status = document.createElement('span');
    status.setAttribute('role', 'status');
    const saveBtn = document.createElement('button');
    saveBtn.type = 'submit';
    saveBtn.className = 'btn';
    saveBtn.textContent = t('button.save');
    form.onsubmit = (e) => {
        e.preventDefault();
        const name = nameInput.value.trim();
        nameInput.setCustomValidity(name ? '' : t('map.groupNameRequired'));
        const rawValues = valuesTextarea.value;
        const savedCustomCriteria = getCustomCriteriaFromForm();
        if (typeSelect.value === 'custom') validateCustomCriteria(savedCustomCriteria);
        const values = typeSelect.value === 'custom' ? []
            : typeSelect.value === 'villages'
                ? parseCustomMapGroupCoordinates(rawValues)
                : rawValues.split('\n').map(v => v.trim()).filter(Boolean);
        valuesTextarea.setCustomValidity(typeSelect.value === 'villages' && rawValues.trim() && !values.length
            ? t('map.groupCoordinatesRequired') : '');
        if (!form.reportValidity()) return;

        const groups = loadCustomMapGroups();

        if (group) {
            const existing = groups.find(g => g.id === group.id);
            Object.assign(existing, {
                name, color: colorInput.value, matchType: typeSelect.value, values,
                customCriteria: savedCustomCriteria, mapSdk: formMapSdk
            });
        } else {
            groups.push({
                id: 'group_' + Date.now(), name, color: colorInput.value, active: true,
                matchType: typeSelect.value, values, customCriteria: savedCustomCriteria, mapSdk: formMapSdk
            });
        }

        saveCustomMapGroups(groups);
        onSaved(groups);
    };

    nameInput.oninput = () => nameInput.setCustomValidity('');
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn';
    cancelBtn.textContent = t('button.cancel');
    cancelBtn.onclick = (e) => { e.preventDefault(); onCancel(); };

    actions.append(saveBtn, cancelBtn, status);
    form.appendChild(actions);
    formContainer.appendChild(form);
}

/**
 * Shows the manage-popup's add/edit form pre-filled for the given group id, or empty for a new
 * group.
 * @param {string|null} groupId
 */
function openMapGroupsForm(groupId) {
    const isCreatingGroup = groupId === null;
    if (isCreatingGroup && _mapGroupsEditingId === null) return;

    _mapGroupsEditingId = groupId;
    const group = groupId ? loadCustomMapGroups().find(g => g.id === groupId) : null;
    const formContainer = document.getElementById('map_groups_form_container');
    const listContainer = document.getElementById('map_groups_list_container');
    document.getElementById('map_groups_editor_hint').hidden = true;
    renderMapGroupsList();

    renderGroupForm(formContainer, {
        group,
        onSaved: (groups) => {
            openMapGroupsForm(groupId || groups[groups.length - 1].id);
            if (isCreatingGroup) listContainer.scrollTop = listContainer.scrollHeight;
            formContainer.querySelector('[role="status"]').textContent = t('map.groupSaved');
        },
        onCancel: () => {
            clearMapGroupsForm();
            renderMapGroupsList();
        }
    });
    if (isCreatingGroup) listContainer.scrollTop = listContainer.scrollHeight;
}

if (typeof TWMap !== 'undefined' && !isPremiumRestrictionActive()) {
    installMapHighlighterHook();
    installCustomMapGroupSectorHook();

    mapReady().then(() => {
        renderCustomMapGroupsLegend();
        applyCustomMapGroupColors();
        rebuildCustomMapGroupsMapSdkElements();
    });

    if (TWMap.map) {
        // Chain after whatever handler is already assigned (e.g. map.js's own
        // wrapper) instead of replacing it, so both files' drag-repaint logic keeps running.
        const _previousOnMovePixel = TWMap.map.handler.onMovePixel;
        TWMap.map.handler.onMovePixel = function (e, a) {
            _previousOnMovePixel.call(this, e, a);
            applyCustomMapGroupColors();
        };
    }
}
