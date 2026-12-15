// Saved Map Positions
// Stores named map coordinates per world/player and adds quick navigation to the map legend.

const SAVED_MAP_POSITIONS_STORAGE_PREFIX = 'twpf_saved_map_positions_v1';
const SAVED_MAP_POSITIONS_ROW_ID = 'map_legend_custom_saved_positions_row';

function getSavedMapPositionsStorageKey() {
    const world = game_data?.world || window.location.hostname || 'unknown_world';
    const player = game_data?.player?.id || 'unknown_player';
    return `${SAVED_MAP_POSITIONS_STORAGE_PREFIX}_${world}_${player}`;
}

function getCurrentMapPosition() {
    const match = window.location.hash.match(/^#(\d{1,3});(\d{1,3})$/);
    if (!match) return null;

    const x = Number(match[1]);
    const y = Number(match[2]);
    if (x > 999 || y > 999) return null;
    return { x, y };
}

function loadSavedMapPositions() {
    try {
        const parsed = JSON.parse(localStorage.getItem(getSavedMapPositionsStorageKey()) || '[]');
        if (!Array.isArray(parsed)) return [];
        return parsed.filter(position =>
            position
            && typeof position.id === 'string'
            && typeof position.name === 'string'
            && Number.isInteger(position.x) && position.x >= 0 && position.x <= 999
            && Number.isInteger(position.y) && position.y >= 0 && position.y <= 999
        );
    } catch {
        return [];
    }
}

function saveSavedMapPositions(positions) {
    localStorage.setItem(getSavedMapPositionsStorageKey(), JSON.stringify(positions));
}

function removeSavedMapPosition(id) {
    saveSavedMapPositions(loadSavedMapPositions().filter(position => position.id !== id));
    renderSavedMapPositionsLegend();
}

function getSavedMapPositionsLegendRow() {
    const groupsRow = document.getElementById(CUSTOM_MAP_GROUPS_LEGEND_ROW_ID);
    if (!groupsRow?.parentElement) return null;

    let row = document.getElementById(SAVED_MAP_POSITIONS_ROW_ID);
    if (!row) {
        row = document.createElement('tr');
        row.id = SAVED_MAP_POSITIONS_ROW_ID;
        row.append(document.createElement('td'), document.createElement('td'));
    }

    if (row.parentElement !== groupsRow.parentElement || row.previousElementSibling !== groupsRow) {
        groupsRow.after(row);
    }
    return row;
}

function renderSavedMapPositionsLegend() {
    const row = getSavedMapPositionsLegendRow();
    if (!row) return;

    const [labelCell, entriesCell] = row.children;
    labelCell.className = 'small';
    labelCell.valign = 'top';
    labelCell.textContent = t('map.savedPositions') + ':';
    entriesCell.replaceChildren();

    const positions = loadSavedMapPositions();
    positions.forEach(position => {
        const entry = document.createElement('div');
        entry.className = 'map_legend';
        entry.style.maxWidth = '100%';
        entry.style.whiteSpace = 'normal';
        entry.style.overflowWrap = 'anywhere';

        const link = document.createElement('a');
        link.href = '#';
        link.style.display = 'inline-flex';
        link.style.alignItems = 'center';
        link.style.maxWidth = '100%';
        link.appendChild(document.createTextNode(`${position.name} (${position.x}|${position.y})`));
        link.onclick = (event) => {
            event.preventDefault();
            if (typeof TWMap.map?.centerPos !== 'function') return;
            TWMap.map.centerPos(position.x, position.y);
        };

        const removeIcon = document.createElement('img');
        removeIcon.src = '/graphic/delete_14.png';
        removeIcon.alt = t('button.remove');
        removeIcon.setAttribute('data-title', t('button.remove'));
        removeIcon.addEventListener('mouseenter', function () { toggleTooltip(removeIcon, true); });
        removeIcon.addEventListener('mouseleave', function () { toggleTooltip(removeIcon, false); });
        removeIcon.style.marginLeft = '4px';
        removeIcon.style.flexShrink = '0';
        removeIcon.style.position = 'relative';
        removeIcon.style.top = '2px';
        removeIcon.onclick = (event) => {
            event.preventDefault();
            event.stopPropagation();
            removeSavedMapPosition(position.id);
        };
        link.appendChild(removeIcon);
        entry.appendChild(link);
        entriesCell.appendChild(entry);
    });

    const currentPosition = getCurrentMapPosition();
    const addLink = document.createElement('a');
    addLink.id = 'saved_map_position_add';
    addLink.style.display = 'block';
    addLink.textContent = t('map.addSavedPosition');
    if (currentPosition) {
        addLink.href = '#';
        addLink.onclick = (event) => {
            event.preventDefault();
            openSavedMapPositionPopup();
        };
    } else {
        addLink.setAttribute('role', 'link');
        addLink.setAttribute('aria-disabled', 'true');
    }
    addLink.setAttribute('data-title', currentPosition
        ? t('map.addSavedPositionTitle')
        : t('map.savedPositionRequiresCoordinates'));
    addLink.addEventListener('mouseenter', function () { toggleTooltip(addLink, true); });
    addLink.addEventListener('mouseleave', function () { toggleTooltip(addLink, false); });
    labelCell.appendChild(addLink);
}

let _savedMapPositionPopup = null;

function getOrCreateSavedMapPositionPopup() {
    if (_savedMapPositionPopup) return _savedMapPositionPopup;

    const popup = document.createElement('div');
    popup.id = 'saved_map_position_popup';
    popup.classList.add('popup_style', 'borderimage', 'popup_box', 'script-settings-popup');
    popup.style.display = 'none';
    popup.style.width = '360px';

    const header = document.createElement('div');
    header.className = 'script-popup-header';

    const title = document.createElement('span');
    title.textContent = t('map.addSavedPosition');

    const closeLink = document.createElement('a');
    closeLink.className = 'script-popup-close';
    closeLink.textContent = t('button.close');
    closeLink.onclick = (event) => {
        event.preventDefault();
        popup.style.display = 'none';
    };
    header.append(title, closeLink);

    const form = document.createElement('div');
    form.style.marginTop = '10px';

    const positionLabel = document.createElement('div');
    positionLabel.textContent = t('map.savedPositionCoordinates');

    const coordinates = document.createElement('strong');
    coordinates.id = 'saved_map_position_coordinates';
    coordinates.style.display = 'block';
    coordinates.style.marginBottom = '8px';

    const nameLabel = document.createElement('label');
    nameLabel.textContent = t('map.savedPositionName');
    nameLabel.htmlFor = 'saved_map_position_name';

    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.id = 'saved_map_position_name';
    nameInput.maxLength = 60;
    nameInput.style.width = '95%';
    nameInput.style.display = 'block';
    nameInput.style.margin = '4px 0 10px';

    const saveButton = document.createElement('button');
    saveButton.type = 'button';
    saveButton.className = 'btn';
    saveButton.textContent = t('button.save');
    saveButton.onclick = () => {
        const name = nameInput.value.trim();
        const currentPosition = getCurrentMapPosition();
        if (!name || !currentPosition) return;

        const positions = loadSavedMapPositions();
        positions.push({
            id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
            name,
            ...currentPosition
        });
        saveSavedMapPositions(positions);
        renderSavedMapPositionsLegend();
        popup.style.display = 'none';
    };

    const cancelButton = document.createElement('button');
    cancelButton.type = 'button';
    cancelButton.className = 'btn';
    cancelButton.style.marginLeft = '6px';
    cancelButton.textContent = t('button.cancel');
    cancelButton.onclick = () => { popup.style.display = 'none'; };

    form.append(positionLabel, coordinates, nameLabel, nameInput, saveButton, cancelButton);
    popup.append(header, form);
    document.body.appendChild(popup);

    $(document).off('keydown.saved_map_position_popup').on('keydown.saved_map_position_popup', (event) => {
        if (event.key === 'Escape' && popup.style.display !== 'none') popup.style.display = 'none';
    });
    $(document).off('mousedown.saved_map_position_popup').on('mousedown.saved_map_position_popup', (event) => {
        if (popup.style.display !== 'none' && !popup.contains(event.target)
            && !event.target.closest('#saved_map_position_add')) {
            popup.style.display = 'none';
        }
    });

    _savedMapPositionPopup = popup;
    return popup;
}

function openSavedMapPositionPopup() {
    const currentPosition = getCurrentMapPosition();
    if (!currentPosition) return;

    const popup = getOrCreateSavedMapPositionPopup();
    popup.querySelector('#saved_map_position_coordinates').textContent = `${currentPosition.x}|${currentPosition.y}`;
    popup.querySelector('#saved_map_position_name').value = '';
    popup.style.display = 'block';
    popup.querySelector('#saved_map_position_name').focus();
}

function initializeSavedMapPositions() {
    const legendBody = document.querySelector('#map_legend table tbody');
    if (!legendBody) return;

    renderSavedMapPositionsLegend();
    new MutationObserver(() => getSavedMapPositionsLegendRow())
        .observe(legendBody, { childList: true });
}

if (typeof TWMap !== 'undefined' && !isPremiumRestrictionActive()) {
    mapReady().then(initializeSavedMapPositions);
}