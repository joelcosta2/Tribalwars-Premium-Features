// Map context menu: Farm Assistant quick-attack buttons shown around the focused village.

let lastFocusId = -1;
let _farmContextRenderToken = 0;
const _farmContextButtons = new Map();
let _farmContextSyncFrame = null;
let _farmContextObserver = null;

const FARM_CONTEXT_SLOT_OFFSETS = [
    { left: -64, top: 0 }, // unused
    { left: 64, top: 0 }, // unused
    { left: 32, top: -16 }, // A farm button
    { left: 32, top: 16 }, // B farm button
    { left: 32, top: 48 }, // C farm button
    { left: 64, top: 32 }, // unused
    { left: 0, top: 32 }  // Copy coords
    //{ left: 64, top: 32 }, possivel posiçao
];

function getFarmContextButtonPosition(index, fallbackElement) {
    const offset = FARM_CONTEXT_SLOT_OFFSETS[index];
    const left = parseFloat(fallbackElement?.style.left);
    const top = parseFloat(fallbackElement?.style.top);
    if (!offset || !Number.isFinite(left) || !Number.isFinite(top)) return null;

    // mp_info is the stable centre anchor. Never derive positions from the
    // native button grid: that grid is rebuilt asynchronously during a jump.
    const centerX = left + (fallbackElement.offsetWidth || 32) / 2;
    const centerY = top + (fallbackElement.offsetHeight || 32) / 2;
    return {
        left: centerX - 12 + offset.left,
        top: centerY - 12 + offset.top
    };
}

function syncFarmContextButtons() {
    _farmContextSyncFrame = null;
    const referenceElement = document.getElementById('mp_info');
    const referenceStyle = referenceElement ? window.getComputedStyle(referenceElement) : null;
    const isHidden = !referenceStyle || referenceStyle.display === 'none' || referenceStyle.opacity === '0';

    _farmContextButtons.forEach((buttonData, button) => {
        if (!button.isConnected) {
            _farmContextButtons.delete(button);
            return;
        }

        if (isHidden) {
            button.style.display = referenceStyle?.display || 'none';
            button.style.visibility = referenceStyle?.visibility || 'hidden';
            button.style.opacity = referenceStyle?.opacity || '0';
            button.style.pointerEvents = 'none';
            return;
        }

        button.style.display = referenceStyle.display;
        button.style.visibility = referenceStyle.visibility;
        button.style.opacity = referenceStyle.opacity;
        button.style.pointerEvents = 'auto';

        const position = getFarmContextButtonPosition(buttonData.index, referenceElement);
        if (!position) return;
        button.style.left = `${position.left}px`;
        button.style.top = `${position.top}px`;
    });
}

function scheduleFarmContextSync() {
    if (_farmContextSyncFrame !== null) return;
    _farmContextSyncFrame = requestAnimationFrame(syncFarmContextButtons);
}

function registerFarmContextButton(button, index, isBarbarian) {
    _farmContextButtons.set(button, { index, isBarbarian });
    scheduleFarmContextSync();
}

function clearFarmContextButtons() {
    _farmContextButtons.forEach((_buttonData, button) => button.remove());
    _farmContextButtons.clear();
    if (_farmContextSyncFrame !== null) {
        cancelAnimationFrame(_farmContextSyncFrame);
        _farmContextSyncFrame = null;
    }
}

function startFarmContextSync() {
    if (_farmContextObserver || typeof MutationObserver === 'undefined') return;
    _farmContextObserver = new MutationObserver((mutations) => {
        if (mutations.some(mutation => !mutation.target.closest?.('.fake-farm-assistant-button, .map-coordinate-copy-button'))) {
            scheduleFarmContextSync();
        }
    });
    _farmContextObserver.observe(document.body, {
        subtree: true,
        attributes: true,
        attributeFilter: ['style', 'class', 'hidden']
    });
}

function shouldShowFarmContextButtons(village) {
    const ownerId = village?.owner;
    return ownerId === undefined || ownerId === null || String(ownerId) === '0';
}

/**
 * Monitors the map's context menu focus.
 * When a village is selected, it updates the target data and troop templates.
 * Uses event-driven overrides on TWMap.context.spawn/hide instead of setInterval polling.
 */
function startMapContextWatcher() {
    startFarmContextSync();
    const _origSpawn = TWMap.context.spawn.bind(TWMap.context);
    TWMap.context.spawn = function(village, x, y) {
        // Hide our buttons before the game repositions mp_att — prevents them from
        // visibly jumping from the previous village's position to the new one.
        clearFarmContextButtons();
        _origSpawn(village, x, y);
        const newFocus = 1000 * x + y;
        if (newFocus !== lastFocusId) {
            lastFocusId = newFocus;
            const renderToken = ++_farmContextRenderToken;
            if (isMapContextButtonEnabled('attackButtons') && shouldShowFarmContextButtons(village)) {
                const focusCoords = `${x}|${y}`;
                GM_setValue('target_village', village.id);
                GM_setValue('target_distance', calculateDistanceToTarget(focusCoords));
                initializeTroopTemplates(village.id, parseInt(village.owner, 10) === 0, renderToken);
            }
        }
        addMapCoordinateCopyButton(x, y);
    };

    const _origHide = TWMap.context.hide.bind(TWMap.context);
    TWMap.context.hide = function() {
        _origHide();
        ++_farmContextRenderToken;
        clearFarmContextButtons();
        lastFocusId = -1;
    };
}

const MAP_COORDINATE_COPY_ICON_URL = 'https://media.innogamescdn.com/TribalWars/emoji/1f4e5.png';

function copyMapCoordinates(coordinates) {
    GM_setClipboard(coordinates, 'text');
    UI.SuccessMessage(t('map.copyCoordinatesSuccess', { coords: coordinates }));
}

function addMapCoordinateCopyButton(x, y) {
    const ctxButtons = document.getElementById('map-ctx-buttons');
    if (!ctxButtons) return;

    const coordinates = `${x}|${y}`;
    const button = createCtxButtonElement({
        id: 'mp_copy_coordinates',
        dataTitle: t('map.copyCoordinatesButtonTitle'),
        className: 'mp custom-map-ctx-button map-coordinate-copy-button',
        iconUrl: MAP_COORDINATE_COPY_ICON_URL
    });
    button.onmouseover = () => toggleTooltip(button, true);
    button.onmouseleave = () => toggleTooltip(button, false);
    button.onclick = event => {
        event.preventDefault();
        event.stopPropagation();
        copyMapCoordinates(coordinates);
    };

    registerFarmContextButton(button, 6, false);
    ctxButtons.appendChild(button);
}

registerCtxCustomAction({
    id: 'copy-coordinates',
    slot: 7,
    title: t('map.copyCoordinatesButtonTitle'),
    className: 'custom-map-ctx-button map-coordinate-copy-button',
    iconUrl: MAP_COORDINATE_COPY_ICON_URL,
    render: context => !context.coords ? false : undefined,
    onClick: context => copyMapCoordinates(context.coords)
});

const FARM_ASSISTANT_MAP_SLOT_DESCRIPTORS = [
    { key: 'a', index: 0, buttonIndex: 2, translationKey: 'farmAssistant.templateA' },
    { key: 'b', index: 1, buttonIndex: 3, translationKey: 'farmAssistant.templateB' },
    { key: 'c', index: 2, buttonIndex: 4, translationKey: 'farmAssistant.templateC' }
];

/**
 * Initializes the three Farm Assistant quick attack buttons for a target village.
 * @param {string|number} targetID - The ID of the target village.
 */
function initializeTroopTemplates(targetID, isBarbarian = false, renderToken = _farmContextRenderToken) {
    if (!targetID) return;

    if (renderToken !== _farmContextRenderToken) return;
    clearFarmContextButtons();

    const slots = typeof getFarmAssistantMapSlots === 'function'
        ? getFarmAssistantMapSlots()
        : [null, null];

    slots.forEach((slot, index) => {
        if (!slot) return;
        if (index === 2 && typeof getFarmAssistantTemplateCMode === 'function'
            && getFarmAssistantTemplateCMode() === 'auto') return;
        const descriptor = FARM_ASSISTANT_MAP_SLOT_DESCRIPTORS[index];
        if (!descriptor) return;
        const template = {
            id: 'farm_assistant_' + descriptor.key,
            player_id: String(game_data?.player?.id || 'farm_assistant'),
            name: slot.name || t(descriptor.translationKey),
            units: slot.units || {}
        };

        (game_data.units || []).forEach(unit => {
            template[unit] = String(parseInt(slot.units?.[unit], 10) || 0);
        });
        addFakeFarmAssistantButton(template, descriptor.buttonIndex, isBarbarian, descriptor);
    });
}

/**
 * Creates and injects a custom attack button into the map context menu for a given troop template.
 * @param {Object} template - A TroopTemplate object.
 * @param {number} index - Zero-based index; index 0 also clears buttons from the previous village.
 */
function addFakeFarmAssistantButton(template, index, isBarbarian = false, slotDescriptor = null) {
    const ctxButtons = document.getElementById("map-ctx-buttons");

    //remove previous buttons
    if (index === 0) {
        clearFarmContextButtons();
    }

    if (!ctxButtons) {
        console.warn("[MapCTX] #map-ctx-buttons not found.");
        return;
    }

    // create ctx button for map
    const newButton = document.createElement("a");
    newButton.className = "mp custom-map-ctx-button fake-farm-assistant-button";
    newButton.id = "mp_farm_f" + (index - 2);
    newButton.style.borderRadius = '5px';
    const isLoading = !template;
    if (isLoading) {
        newButton.style.backgroundImage = 'url(https://dsbr.innogamescdn.com/asset/f441272cc5/graphic/loading.gif)';
        newButton.style.cursor = 'wait';
        newButton.style.pointerEvents = 'none';
        newButton.setAttribute('aria-label', t('common.loading'));
    } else {
        newButton.setAttribute("data-tooltip-tpl", generateTemplateTooltipData(template));
    }

    const descriptor = slotDescriptor || FARM_ASSISTANT_MAP_SLOT_DESCRIPTORS[index - 2];
    if (descriptor?.key === 'a') {
        newButton.style.backgroundImage = 'url(data:image/png;base64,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)'
    } else {
        // Subsequent templates (index > 0) use a different icon
        newButton.style.backgroundImage = 'url(data:image/png;base64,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)'
    }

    newButton.classList.add('farm_icon', 'farm_icon_' + (descriptor?.key || 'a'));
    if (!isLoading) newButton.style.backgroundImage = '';

    newButton.onmouseover = function () {
        toggleTooltip(newButton, true)
    }

    newButton.onmouseleave = function () {
        toggleTooltip(newButton, false)
    }

    newButton.onclick = async function fetchData() {
        if (isLoading) return;
        const originalBackgroundImage = newButton.style.backgroundImage;
        // Capture focus synchronously at click time — lastFocusId can change
        // during the async launchAttack() if the user moves focus elsewhere.
        const focusAtClick = lastFocusId;
        try {
            newButton.style.backgroundImage = 'url(https://dsbr.innogamescdn.com/asset/f441272cc5/graphic/loading.gif)';

            // 1. Define the list of game units to extract from the template
            const unitTypes = game_data.units;

            // 2. Build the units object dynamically
            const unitsToLaunch = {};

            unitTypes.forEach(unit => {
                // Convert string value from template to integer
                const amount = parseInt(template[unit], 10);

                // Only add to the request if amount is greater than 0
                if (amount > 0) {
                    unitsToLaunch[unit] = amount;
                }
            });

            // 3. Get target from GM_getValue (Tampermonkey storage)
            const targetId = GM_getValue("target_village");

            if (!targetId) {
                throw new Error("Target village ID not found in storage.");
            }

            console.log(`Launching attack from template '${template.name}' on target ${targetId}`);

            const focusStr = focusAtClick > 0 ? focusAtClick.toString().padStart(6, '0') : '';
            const targetCoords = focusStr
                ? focusStr.substring(0, 3) + '|' + focusStr.substring(3, 6)
                : '';
            const baseline = targetCoords && typeof getQuickFarmAttackReportBaseline === 'function'
                ? getQuickFarmAttackReportBaseline(targetCoords)
                : {};

            // 4. Call the previously defined launch function
            const attackSucceeded = await launchAttack(unitsToLaunch, targetId);

            // 5. Only update map icons if the attack was actually sent.
            // Use focusAtClick (captured before the await) — not lastFocusId,
            // which may have changed while the request was in flight.
            if (attackSucceeded) {
                if (targetCoords) {
                    // Add a temporary barracks icon to show the attack was sent.
                    // This is replaced by real outgoing-command icons on next page load.
                    _farmAttackCoordsSet.add(targetCoords);
                    if (typeof addFarmAttackIcons === 'function') addFarmAttackIcons();
                }

                if (typeof recordQuickFarmAttack === 'function') {
                    recordQuickFarmAttack({
                        sourceVillageId: game_data.village.id,
                        targetVillageId: targetId,
                        targetCoords,
                        units: unitsToLaunch,
                        previousReportId: baseline.previousReportId,
                        previousReportAtMs: baseline.previousReportAtMs,
                        templateName: template.name,
                        templateSlot: descriptor?.key || 'a',
                        origin: 'map-context',
                        playerId: game_data.player?.id,
                        world: game_data.world
                    });
                }
            }

        } catch (error) {
            console.warn("Error sending attack:", error);
        } finally {
            newButton.style.backgroundImage = originalBackgroundImage;
        }
    };

    registerFarmContextButton(newButton, index, isBarbarian);

    /**
     * Builds the HTML tooltip content for a troop template button.
     * Shows unit icons, counts, total carry capacity, and travel time to the target.
     * @param {Object} template - A TroopTemplate object.
     * @returns {string} HTML string for use in data-tooltip-tpl.
     */
    function generateTemplateTooltipData(template) {
        let tooltipHtml = "";
        const units = game_data.units;

        // Load data from storage
        const unitSpeeds = JSON.parse(localStorage.getItem('units_speed') || '{}');
        const unitCarry = JSON.parse(localStorage.getItem('units_carry') || '{}');

        let slowestUnitSpeed = 0;
        let totalCarry = 0;
        let hasVariableCarry = false; // To track if 'use_all' is used

        units.forEach(unit => {
            const value = parseInt(template[unit], 10) || 0;
            const isUseAll = template.use_all && template.use_all.includes(unit);

            if (value > 0 || isUseAll) {
                const iconUrl = `${_getNavAssetBase()}unit/unit_${unit}.webp`;
                const displayValue = isUseAll ? t('common.all') : value;

                tooltipHtml += `<img src="${iconUrl}" alt="${getUnitDisplayName(unit)}" /> ${displayValue}<br />`;

                // Track slowest unit
                if (unitSpeeds[unit] && unitSpeeds[unit] > slowestUnitSpeed) {
                    slowestUnitSpeed = unitSpeeds[unit];
                }

                // Calculate Carry
                if (unitCarry[unit]) {
                    if (isUseAll) {
                        hasVariableCarry = true;
                    } else {
                        totalCarry += value * unitCarry[unit];
                    }
                }
            }
        });

        // ---- Carry Capacity Display ----
        const carryDisplay = hasVariableCarry ? `${totalCarry}+` : totalCarry;
        tooltipHtml += `
            <img src="${_getNavAssetBase()}res.png" title="${t('common.resources')}" />
            ${carryDisplay}<br />
        `;

        // ---- Distance time calculation ----
        let distanceTimeText = "--:--:--";
        const targetDist = GM_getValue("target_distance");

        if (slowestUnitSpeed > 0 && targetDist) {
            const totalMinutes = slowestUnitSpeed * targetDist;
            distanceTimeText = formatMinutesToTime(totalMinutes);
        }

        tooltipHtml += `
            <span style="line-height: 20px;">
                ${distanceTimeText}
            </span>
        `;

        return tooltipHtml;
    }

    // Append the new CTX button to the map context menu
    ctxButtons.appendChild(newButton);
}
