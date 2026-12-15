// Map entry point: reports heatmap sync, large-map option and bootstrap wiring for the other features/map/* files.

/**
 * Rebuilds the attack-report heatmap as MapSdk squares (one per attacked coordinate),
 * replacing the previous DOM-dot overlay. Called only when the reports cache changes —
 * MapSdk auto-redraws newly panned-into sectors on its own, so this never needs to run
 * on every map drag.
 * Intensity = 70% frequency weight + 30% recency weight over a 14-day window.
 */
function rebuildReportHeatmapMapSdkElements() {
    return window.TWPFMapReports?.rebuild();
}

/**
 * Fetches attack reports from the server for the default and "all" groups,
 * merges them with any previously stored data (keeping the most recent per coordinate),
 * and saves the result to localStorage.
 */
async function getReportsList() {
    if (!window.TWPFMapReports || !isMapHoverInfoEnabled('lastAttack')) return;
    return window.TWPFMapReports.sync({ force: true });
}

/**
 * Synchronizes attack reports when the map is entered, so the heatmap does not
 * depend on a later village hover to discover newer reports.
 */
async function syncMapReportsOnLoad() {
    const reportsManager = window.TWPFMapReports;
    if (!reportsManager) return;

    const syncResult = await reportsManager.sync({ force: true });
    if (syncResult?.changed || reportsManager.needsInitialBuild?.()) {
        await reportsManager.rebuild?.();
    }
}

/**
 * Adjusts the TribalWars map size based on user input and persists settings.
 * Handles the teardown and re-initialization of the TWMap object.
 */
function setMapSize() {
    const mapWrap = document.getElementById('map_wrap');
    if (!mapWrap) return;

    // 1. Gather all necessary DOM elements once
    const elements = {
        map: document.getElementById('map'),
        container: document.getElementById('map_container'),
        boundary: document.getElementById('map_go_home_boundary'),
        coordY: document.getElementById('map_coord_y_wrap'),
        coordX: document.getElementById('map_coord_x_wrap'),
        heightInput: document.querySelector('#map_custom_height'),
        widthInput: document.querySelector('#map_custom_width')
    };

    // 2. Handle Configuration Persistence
    const storedConfig = JSON.parse(localStorage.getItem('mapConfig')) || {};

    // Save original dimensions only if they don't exist yet
    if (!storedConfig.originalWidth) {
        const firstImg = elements.map.querySelector('img');
        Object.assign(storedConfig, {
            originalWidth: elements.map.style.width || 'auto',
            originalHeight: elements.map.style.height || 'auto',
            originalMapImgWidth: firstImg?.style.width || 'auto',
            originalMapImgHeight: firstImg?.style.height || 'auto'
        });
        localStorage.setItem('mapConfig', JSON.stringify(storedConfig));
    }

    // 3. Update Custom Dimensions in Storage
    const newHeight = elements.heightInput?.value || localStorage.getItem('map_custom_height');
    const newWidth = elements.widthInput?.value || localStorage.getItem('map_custom_width');

    localStorage.setItem('map_custom_height', newHeight);
    localStorage.setItem('map_custom_width', newWidth);

    const mapHeightPx = `${newHeight}px`;
    const mapWidthPx = `${newWidth}px`;

    // 4. Apply Styles efficiently
    const resizeTargets = [mapWrap, elements.map, elements.coordX];
    resizeTargets.forEach(el => { if (el) el.style.width = mapWidthPx; });

    [mapWrap, elements.map, elements.coordY].forEach(el => { if (el) el.style.height = mapHeightPx; });

    // Reset image scaling to prevent distortion on larger maps
    elements.map.querySelectorAll('img').forEach(img => {
        Object.assign(img.style, { width: 'auto', height: 'auto' });
    });

    // 5. Re-initialize Game Map
    // We remove elements that TWMap.init() will recreate
    elements.container?.remove();
    elements.boundary?.remove();

    // TWMap.init() creates a fresh FreeMap + mover + click-to-jump handler for #map/#minimap
    // but never removes the previous ones — jQuery's .click() stacks handlers, so the stale
    // one (whose own mover never saw this drag, so its moveDirty guard wrongly passes) still
    // fires TWMap.focus() with stale coords on minimap-drag-release, causing a coord "snap".
    // Strip the leftovers so init() re-creates exactly one of each.
    document.getElementById('map_mover')?.remove();
    document.getElementById('minimap_mover')?.remove();
    $('#map, #minimap').off('click');

    // Set internal game map size (grid blocks) and restart engine
    TWMap.size = [15, 15]; // Expanded grid for larger custom maps
    TWMap.init();
    // TWMap.init() doesn't recompute minimap_offset for the new #map size on its own —
    // without this, minimap drag miscalculates its target and snaps to the wrong coord.
    if (typeof TWMap.scaleMinimap === 'function') {
        TWMap.scaleMinimap();
    }

    // 6. Focus Update
    // Using a short timeout to ensure the DOM has settled after TWMap.init()
    setTimeout(() => {
        if (typeof TWMap.focusSubmit === 'function') {
            TWMap.focusSubmit();
        }
    }, 100);
}

/**
 * Injects UI controls for the Large Map feature into the game's map configuration table.
 */
function createBigMapOption() {
    const mapConfig = document.getElementById('map_config');
    const mapSearch = document.getElementById('map_search');
    if (!mapConfig || !mapSearch) return;

    // Helper to create the checkbox row
    const createCheckboxRow = () => {
        const tr = document.createElement('tr');

        const tdCheckbox = document.createElement('td');
        const input = Object.assign(document.createElement('input'), {
            type: 'checkbox',
            id: 'show_biggermap',
            checked: settings_cookies.general['show__big_map']
        });

        input.onclick = () => {
            const isEnabled = !settings_cookies.general['show__big_map'];
            settings_cookies.general['show__big_map'] = isEnabled;
            safeLocalStorageSet('settings_cookies', JSON.stringify(settings_cookies));

            isEnabled ? setMapSize() : location.reload();
        };

        const tdLabel = Object.assign(document.createElement('td'), { colSpan: 2 });

        const label = Object.assign(document.createElement('label'), {
            textContent: ' ' + t('map.showLargeMap'),
            htmlFor: 'show_biggermap'
        });

        tdCheckbox.appendChild(input);
        tdLabel.appendChild(label);
        tr.append(tdCheckbox, tdLabel);
        return tr;
    };

    // Helper to create the input row with debouncing
    const createSizeRow = () => {
        const tr = document.createElement('tr');

        // Internal helper for numeric inputs
        const createInput = (id, labelText) => {
            const td = Object.assign(document.createElement('td'), { className: 'nowrap' });
            const label = document.createTextNode(labelText);
            const input = Object.assign(document.createElement('input'), {
                type: 'number',
                id: id,
                value: localStorage.getItem(id) || 600,
                step: 100
            });
            input.style.width = '60px';

            // Debounce logic: prevents setMapSize from firing on every keypress
            let timeout;
            input.oninput = () => {
                clearTimeout(timeout);
                timeout = setTimeout(() => {
                    if (settings_cookies.general['show__big_map']) setMapSize();
                }, 400);
            };

            td.append(label, input);
            return td;
        };

        tr.append(
            createInput('map_custom_height', t('map.height') + ': '),
            createInput('map_custom_width', ' ' + t('map.width') + ': ')
        );
        return tr;
    };

    const mapOptionsTable = document.createElement('table');
    mapOptionsTable.className = 'vis';
    mapOptionsTable.style.cssText = 'border-spacing:0px;border-collapse:collapse;';
    mapOptionsTable.width = '100%';

    const tbody = document.createElement('tbody');
    const headerRow = document.createElement('tr');
    const headerCell = document.createElement('th');
    headerCell.colSpan = 3;
    headerCell.textContent = t('map.options');
    headerRow.appendChild(headerCell);
    tbody.appendChild(headerRow);

    // Injection
    const rowToggle = createCheckboxRow();
    const rowInputs = createSizeRow();

    tbody.append(rowToggle, rowInputs);
    mapOptionsTable.appendChild(tbody);
    mapConfig.insertBefore(mapOptionsTable, mapSearch);
}

if (typeof TWMap !== 'undefined' && !isPremiumRestrictionActive()) {
    installNativeCommandMapHook();

    // Hide native Farm Assistant context buttons if the feature is not active for this account
    if (!game_data.features?.FarmAssistent?.active) {
        const style = document.createElement('style');
        style.textContent = '#mp_farm_a, #mp_farm_b, .farmassistant-tooltip { display: none !important; }';
        document.head.appendChild(style);
    }

    //initiate target_village as 0
    GM_setValue("target_village", 0);
    refreshOutgoingCommandsForMap();
    createBigMapOption();
    // Check for new reports on every map page entry, independently of map display settings.
    syncMapReportsOnLoad();
    if (isMapHoverInfoEnabled()) {
        var originalHandleMouseMove = TWMap.popup.handleMouseMove;
        TWMap.popup.handleMouseMove = function (e) {
            TWMap.popup.extraInfo = true;
            originalHandleMouseMove.call(this, e);
            var villageHoverCoords = TWMap.map.coordByEvent(e);
            const currentCoords = villageHoverCoords.join('|');
            var mapPopupElement = document.getElementById('map_popup');
            const currentPopUpBody = mapPopupElement.getElementsByTagName('tbody')[0];

            var tr = document.createElement('tr');
            tr.className = 'nowrap';
            tr.id = 'map_popup_extra';

            if (currentPopUpBody && !currentPopUpBody.querySelector('#map_popup_extra')) {
                currentPopUpBody.appendChild(tr);
                document.querySelectorAll("#info_last_attack, #info_outgoing_units, #info_travel_time, #info_morale, #info_reservation, #info_other_village_note, #info_outgoing_commands_table, .info-own-village-row").forEach(el => el.remove());
                getReportInfoToMap(currentCoords, currentPopUpBody);
            }
        };
    }
    if (settings_cookies.general['show__big_map']) {
        setMapSize();
    }
    if (settings_cookies.general['show__outgoingInfo_map']
        || window.TWPFMapReports?.isEnabled()
        || typeof reservationsGetAll === 'function') {
        if (TWMap.mapHandler) {
            // Fires only when a sector actually spawns (far rarer than onMovePixel's per-pixel
            // drag events) — chains after any other spawnSector wrapper (e.g. MapSdk's own).
            var _previousSpawnSector = TWMap.mapHandler.spawnSector;
            TWMap.mapHandler.spawnSector = function (data, sector) {
                _previousSpawnSector.call(this, data, sector);
                scheduleMapIconsRefresh();
                if (window.TWPFMapReports?.isEnabled() && window.TWPFMapReports.needsInitialBuild?.()) {
                    window.TWPFMapReports.notifyUpdated();
                }
            }
        }
    }

    installOutgoingIconsContextHook();

    if (typeof reservationsGetAll === 'function') {
        mapReady().then(addReservationIcons);
    }

    startMapContextWatcher();
}
