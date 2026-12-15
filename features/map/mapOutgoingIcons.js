// Map overlays: outgoing commands, ally reservations and temporary "just sent" attack icons.

// In-memory set of coords attacked via Farm Assistant or the native command popup this session.
// Intentionally not persisted — icons are temporary and reset on page refresh.
const _farmAttackCoordsSet = new Set();

let _nativeCommandHookInstalled = false;
let _nativeCommandSubmitSnapshot = null;

// In-memory caches for localStorage data read on every map drag.
// Avoids repeated JSON.parse(localStorage.getItem(...)) on each onMovePixel call.
// Updated whenever the underlying data is written.
let _outgoingCommandsCache = null;

// Per-command detail (endtime/arrival/source) backing the map popup's "Own commands" table —
// parallel to _outgoingCommandsCache, which stays aggregated for the map icon overlay.
let _outgoingCommandsDetailedCache = null;

// Session-only TTL for outgoing commands fetch — resets on every page load
// so a refresh always gets fresh data from the server.
let _outgoingCommandsLastFetch = 0;

function getKnownVillageIdsForMap() {
    const villageIds = new Set();
    const currentVillageId = game_data?.village?.id;
    if (currentVillageId != null) villageIds.add(String(currentVillageId));

    try {
        const villages = JSON.parse(localStorage.getItem('villages_info') || '[]');
        if (Array.isArray(villages)) {
            villages.forEach(village => {
                const villageId = village?.url?.match(/[?&]village=(\d+)/)?.[1];
                if (villageId) villageIds.add(villageId);
            });
        }
    } catch (error) {
        console.warn('[Outgoing Commands] Failed to read village list:', error);
    }

    return Array.from(villageIds);
}

const COMMAND_EXPIRY_REFRESH_COOLDOWN_MS = 30 * 1000;
const commandExpiryRefreshAt = new Map();

function getStoredOutgoingCommands() {
    if (typeof bqGet !== 'function' || typeof COMMANDS_FIELD === 'undefined') return [];

    const nowMs = Timing.getCurrentServerTime();
    const expiredVillageIds = new Set();
    const commands = getKnownVillageIdsForMap().flatMap(villageId => {
        const snapshot = bqGet(COMMANDS_FIELD, villageId);
        if (!Array.isArray(snapshot?.outgoing)) return [];

        const outgoing = snapshot.outgoing.filter(command => {
            const isExpired = command.endTimeSec && command.endTimeSec * 1000 <= nowMs;
            if (isExpired) expiredVillageIds.add(String(villageId));
            return !isExpired;
        });
        if (outgoing.length !== snapshot.outgoing.length && typeof pruneExpiredCommands === 'function') {
            pruneExpiredCommands(villageId);
        }
        return outgoing.map(command => Object.assign({}, command, {
            sourceVillageId: String(villageId)
        }));
    });

    expiredVillageIds.forEach(villageId => {
        if (typeof refreshCommandsForVillage !== 'function') return;
        const lastRefreshAt = commandExpiryRefreshAt.get(villageId) || 0;
        if (Date.now() - lastRefreshAt < COMMAND_EXPIRY_REFRESH_COOLDOWN_MS) return;
        commandExpiryRefreshAt.set(villageId, Date.now());
        refreshCommandsForVillage(villageId).then(function () {
            scheduleMapIconsRefresh();
        });
    });
    return commands;
}

function getCommandIconName(icon) {
    const src = typeof icon === 'string' ? icon : icon?.img;
    const match = src?.match(/\/([^/]+)\.(?:png|webp)$/);
    return match ? match[1] : null;
}

function getMapCommandType(commandType) {
    if (commandType === 'attack' || commandType === 'support') return commandType;
    if (commandType === 'return' || commandType === 'back' || commandType === 'other_back') return 'return';
    return null;
}

function buildOutgoingMapData(commands) {
    const outgoingUnitsMap = new Map();
    commands.forEach(command => {
        const targetCoords = command.targetCoords || command.label?.match(/\((\d+\|\d+)\)/)?.[1];
        if (!targetCoords) return;
        const mapCommandType = getMapCommandType(command.type);
        if (!mapCommandType) return;
        const existing = outgoingUnitsMap.get(targetCoords) || {
            name: targetCoords,
            imgs: [],
            commandTypes: { attack: 0, support: 0, return: 0 }
        };
        (command.icons || []).map(getCommandIconName).filter(Boolean).forEach(icon => existing.imgs.push(icon));
        existing.commandTypes[mapCommandType]++;
        outgoingUnitsMap.set(targetCoords, existing);
    });
    return Array.from(outgoingUnitsMap.values()).map(entry => ({
        name: entry.name,
        imgs: entry.imgs.join(','),
        commandTypes: entry.commandTypes
    }));
}

/** Refreshes outgoing commands from the rally point page and derives the map projections. */
async function refreshOutgoingCommandsForMap() {
    const { general } = settings_cookies;
    // Early exit if features are disabled
    if (!isMapHoverInfoEnabled() && !general['show__outgoingInfo_map']) {
        return;
    }

    // Time-gate: skip fetch if synced within the last 3 minutes.
    // Uses a session variable (not localStorage) so every page load fetches fresh data.
    const OUTGOING_TTL_MS = 3 * 60 * 1000;
    if ((Date.now() - _outgoingCommandsLastFetch) < OUTGOING_TTL_MS) {
        if (general['show__outgoingInfo_map'] && typeof mapReady === 'function') {
            await mapReady();
            addOutgoingIcons();
        }
        return;
    }

    try {
        await refreshCommandsForVillage(game_data?.village?.id);
        const outgoingCommands = getStoredOutgoingCommands();
        const outgoingUnits = buildOutgoingMapData(outgoingCommands);
        _outgoingCommandsLastFetch = Date.now();
        _outgoingCommandsCache = outgoingUnits;
        _outgoingCommandsDetailedCache = outgoingCommands;
        if (general['show__outgoingInfo_map'] && typeof mapReady === 'function') {
            await mapReady();
            addOutgoingIcons();
        }
    } catch (error) {
        console.error('[Outgoing Commands] Failed to fetch place command data:', error);
    }
}

const mapReady = () => new Promise(resolve => {
    const check = setInterval(() => {
        if (document.querySelector("[id^='map_village_']")) {
            clearInterval(check);
            resolve();
        }
    }, 200);
    setTimeout(() => { clearInterval(check); resolve(); }, 10000);
});

function addOutgoingIcons() {
    // Re-read the per-village snapshots on every redraw. The commands tab may have
    // refreshed one of them after the map cache was first projected.
    const outgoingCommands = getStoredOutgoingCommands();
    const confirmedAttackCoords = new Set(outgoingCommands
        .filter(command => command.type === 'attack' && command.targetCoords)
        .map(command => command.targetCoords));
    confirmedAttackCoords.forEach(coords => _farmAttackCoordsSet.delete(coords));
    _outgoingCommandsCache = buildOutgoingMapData(outgoingCommands);
    _outgoingCommandsDetailedCache = outgoingCommands;
    const mapContainer = document.getElementById('map_container');
    if (!mapContainer) return;
    document.querySelectorAll('.outgoing_units_overlay').forEach(el => el.remove());

    _outgoingCommandsCache.forEach(command => {
        const villageCoords = command.name.replace('|', '');
        const villageInfo = TWMap.villages[villageCoords];
        if (!villageInfo) return;
        const villageElement = document.getElementById(`map_village_${villageInfo.id}`);
        if (!villageElement?.parentNode) return;

        const commandTypes = command.commandTypes || {};
        const visibleTypes = ['attack', 'support', 'return'].filter(type => Number(commandTypes[type]) > 0);
        if (!visibleTypes.length) return;

        const iconSize = 16;
        const iconGap = 1;
        const overlayWidth = visibleTypes.length * iconSize + (visibleTypes.length - 1) * iconGap;
        const top = parseFloat(villageElement.style.top);
        const left = parseFloat(villageElement.style.left);
        if (!Number.isFinite(top) || !Number.isFinite(left)) return;

        const fragment = document.createDocumentFragment();

        visibleTypes.forEach(type => {
            const cell = document.createElement('div');
            cell.className = 'outgoing_command_marker';
            cell.dataset.commandType = type;
            Object.assign(cell.style, { position: 'relative', width: `${iconSize}px`, height: `${iconSize}px` });
            const icon = document.createElement('img');
            icon.src = type === 'support' ? '/graphic/command/support.png' : `/graphic/map/${type}.png`;
            icon.alt = '';
            Object.assign(icon.style, { width: `${iconSize}px`, height: `${iconSize}px`, display: 'block' });
            cell.appendChild(icon);
            const count = Number(commandTypes[type]);
            if (count > 1) {
                const badge = document.createElement('span');
                badge.textContent = `${count}x`;
                Object.assign(badge.style, {
                    position: 'absolute', top: '-4px', right: '-7px', padding: '0 2px', minWidth: '12px',
                    height: '11px', lineHeight: '11px', fontSize: '9px', fontWeight: 'bold', textAlign: 'center',
                    color: '#fff', background: 'rgba(0,0,0,0.75)', borderRadius: '6px',
                    boxShadow: '0 0 0 1px rgba(255,255,255,0.35)'
                });
                cell.appendChild(badge);
            }
            fragment.appendChild(cell);
        });

        const overlay = document.createElement('div');
        overlay.id = `outgoing_overlay_${villageCoords}`;
        overlay.className = 'outgoing_units_overlay';
        Object.assign(overlay.style, {
            position: 'absolute',
            top: `${top + 1}px`,
            left: `${left + (villageElement.offsetWidth || 32) - overlayWidth - 1}px`,
            zIndex: '10',
            pointerEvents: 'none',
            display: 'flex',
            gap: `${iconGap}px`,
            width: `${overlayWidth}px`,
            height: `${iconSize}px`,
            alignItems: 'start'
        });
        overlay.appendChild(fragment);
        villageElement.parentNode.insertBefore(overlay, villageElement);
    });
}

function addReservationIcons() {
    if (typeof reservationsGetAll !== 'function') return;

    document.querySelectorAll('.reservation_map_overlay').forEach(el => el.remove());

    const reservations = reservationsGetAll();
    if (!reservations) return;

    Object.values(reservations).forEach(reservation => {
        const villageInfo = TWMap.villages?.[reservation.coords?.replace('|', '')];
        if (!villageInfo) return;

        const villageElement = document.getElementById(`map_village_${villageInfo.id}`);
        if (!villageElement?.parentNode) return;

        const top = parseFloat(villageElement.style.top);
        const left = parseFloat(villageElement.style.left);
        if (!Number.isFinite(top) || !Number.isFinite(left)) return;

        const overlay = document.createElement('div');
        overlay.className = 'reservation_map_overlay';
        Object.assign(overlay.style, {
            position: 'absolute',
            top: `${top + 17}px`,
            left: `${left}px`,
            width: '18px',
            height: '18px',
            zIndex: '4',
            pointerEvents: 'none'
        });

        const icon = document.createElement('img');
        const isMine = String(reservation.reservingPlayerId) === String(game_data?.player?.id);
        icon.src = `/graphic/map/${isMine ? 'reserved_player' : 'reserved_ally'}.png`;
        icon.alt = '';
        Object.assign(icon.style, { width: '18px', height: '18px', display: 'block' });
        overlay.appendChild(icon);
        villageElement.parentNode.insertBefore(overlay, villageElement);
    });
}

/**
 * Renders a temporary attack icon for commands sent through the farm assistant
 * or the native command popup until the outgoing-command cache is refreshed.
 */
function addFarmAttackIcons() {
    const savedData = Array.from(_farmAttackCoordsSet);
    if (!savedData.length) return;

    const farmAttackCoords = savedData;
    const mapContainer = document.getElementById('map_container');
    if (!mapContainer) return;

    // Remove standalone overlays and any previously appended temporary icons.
    document.querySelectorAll('.farm_attack_overlay').forEach(el => el.remove());
    document.querySelectorAll('.farm_attack_img').forEach(el => el.remove());

    farmAttackCoords.forEach(coords => {
        const villageCoords = coords.replace('|', '');
        const villageInfo = TWMap.villages[villageCoords];
        if (!villageInfo) return;

        const villageElement = document.getElementById(`map_village_${villageInfo.id}`);
        if (!villageElement) return;

        const farmIcon = document.createElement('img');
        farmIcon.src = '/graphic/map/attack.png';
        farmIcon.alt = '';
        farmIcon.className = 'farm_attack_img';
        Object.assign(farmIcon.style, { width: '16px', height: '16px', display: 'block' });

        const existingOverlay = document.getElementById(`outgoing_overlay_${villageCoords}`);
        if (existingOverlay) {
            // Extend the same right-aligned outgoing overlay by one icon.
            existingOverlay.appendChild(farmIcon);
            const overlayWidth = existingOverlay.offsetWidth || parseFloat(existingOverlay.style.width) || 0;
            const newWidth = overlayWidth + 17;
            const top = parseFloat(villageElement.style.top);
            const left = parseFloat(villageElement.style.left);
            if (Number.isFinite(top) && Number.isFinite(left)) {
                Object.assign(existingOverlay.style, {
                    left: `${left + (villageElement.offsetWidth || 32) - newWidth - 1}px`,
                    width: `${newWidth}px`
                });
            }
        } else {
            // No outgoing overlay yet — create a standalone right-aligned overlay.
            const top = parseFloat(villageElement.style.top);
            const left = parseFloat(villageElement.style.left);
            if (!Number.isFinite(top) || !Number.isFinite(left)) return;
            const overlay = document.createElement('div');
            overlay.id = `outgoing_overlay_${villageCoords}`;
            overlay.className = 'farm_attack_overlay';
            Object.assign(overlay.style, {
                position: 'absolute',
                top: `${top + 1}px`,
                left: `${left + (villageElement.offsetWidth || 32) - 16 - 1}px`,
                zIndex: '11',
                pointerEvents: 'none',
                display: 'flex',
                gap: '1px',
                width: '16px',
                height: '16px',
                alignItems: 'start'
            });
            overlay.appendChild(farmIcon);
            villageElement.parentNode.insertBefore(overlay, villageElement);
        }
    });
}

function readNativeCommandSubmitSnapshot(form) {
    if (!form || form.id !== 'command-data-form') return null;

    const data = new FormData(form);
    const targetWidget = typeof CommandPopup !== 'undefined' ? CommandPopup.target_widget : null;
    const clickedButton = String(targetWidget?.clicked_button || '').toLowerCase();
    const hasAttackField = data.has('attack') || data.has('target_attack');
    const hasSupportField = data.has('support') || data.has('target_support');
    const commandType = clickedButton.includes('support') || (hasSupportField && !hasAttackField)
        ? 'support'
        : clickedButton.includes('attack') || hasAttackField
            ? 'attack'
            : null;
    const x = String(data.get('x') || '').trim();
    const y = String(data.get('y') || '').trim();

    if (!commandType || !/^\d{1,3}$/.test(x) || !/^\d{1,3}$/.test(y)) return null;

    return {
        commandType,
        coords: `${x}|${y}`,
        targetId: String(data.get('target') || '').trim(),
        sourceVillageId: String(data.get('source_village') || '').trim()
    };
}

function handleNativeCommandSubmit(event) {
    const snapshot = readNativeCommandSubmitSnapshot(event.target);
    if (snapshot) _nativeCommandSubmitSnapshot = snapshot;
}

function markNativeAttackOnMap() {
    const snapshot = _nativeCommandSubmitSnapshot;
    _nativeCommandSubmitSnapshot = null;
    if (!snapshot) return;

    const sourceVillageId = snapshot.sourceVillageId || game_data?.village?.id;
    if (sourceVillageId != null && typeof refreshCommandsForVillage === 'function') {
        refreshCommandsForVillage(sourceVillageId).then(function () {
            scheduleMapIconsRefresh();
        });
    }
    if (snapshot.commandType !== 'attack' || !snapshot.coords) return;

    _farmAttackCoordsSet.add(snapshot.coords);
    addFarmAttackIcons();
}

function installNativeCommandMapHook() {
    if (_nativeCommandHookInstalled || typeof CommandPopup === 'undefined'
        || typeof CommandPopup.hookCommandSent !== 'function') return;

    _nativeCommandHookInstalled = true;
    document.addEventListener('submit', handleNativeCommandSubmit, true);
    CommandPopup.hookCommandSent(markNativeAttackOnMap);
}

// Batches icon refreshes so several sectors spawning during one drag gesture trigger a
// single rebuild instead of one per sector.
let _mapIconsRefreshScheduled = false;
function scheduleMapIconsRefresh() {
    if (_mapIconsRefreshScheduled) return;
    _mapIconsRefreshScheduled = true;
    setTimeout(() => {
        _mapIconsRefreshScheduled = false;
        if (settings_cookies.general['show__outgoingInfo_map']) addOutgoingIcons();
        addFarmAttackIcons();
        addReservationIcons();
    }, 0);
}

let _outgoingIconsContextHookInstalled = false;
function installOutgoingIconsContextHook() {
    if (_outgoingIconsContextHookInstalled || !settings_cookies.general['show__outgoingInfo_map']
        || typeof TWMap?.context?.spawn !== 'function') return;

    _outgoingIconsContextHookInstalled = true;
    const originalSpawn = TWMap.context.spawn.bind(TWMap.context);
    TWMap.context.spawn = function (village, x, y) {
        originalSpawn(village, x, y);
        scheduleMapIconsRefresh();
    };
}
