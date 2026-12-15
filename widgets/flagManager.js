// Flag manager widget: per-village flag overview with edit/remove actions.

var flagManagerState = {
    popup: null,
    dialog: null,
    unregisterEscape: null,
    opening: false,
    loadToken: 0,
    timerInterval: null,
    villages: [],
    flagCellsById: {},
    actionsPopup: null,
    table: null,
    loadingElement: null,
    statusElement: null
};

function getFlagManagerStorageKey() {
    return 'flag_manager_' + (game_data?.world || window.location.hostname);
}

function loadFlagManagerCache() {
    try {
        const stored = JSON.parse(localStorage.getItem(getFlagManagerStorageKey()) || 'null');
        if (stored && typeof stored === 'object') {
            return {
                villages: stored.villages && typeof stored.villages === 'object' ? stored.villages : {},
                inventory: stored.inventory && typeof stored.inventory === 'object' ? stored.inventory : {},
                flagMeta: stored.flagMeta && typeof stored.flagMeta === 'object' ? stored.flagMeta : {},
                cooldownHours: Number(stored.cooldownHours) || null
            };
        }
    } catch { }
    return { villages: {}, inventory: {}, flagMeta: {}, cooldownHours: null };
}

function saveFlagManagerCache(cache) {
    try {
        localStorage.setItem(getFlagManagerStorageKey(), JSON.stringify(cache));
    } catch (error) {
        console.warn('[FlagManager] Could not save cache', error);
    }
}

function getFlagManagerColumns() {
    const value = parseInt(localStorage.getItem(getFlagManagerStorageKey() + '_columns'), 10);
    return value >= 1 && value <= 10 ? value : 2;
}

function setFlagManagerColumns(count) {
    try { localStorage.setItem(getFlagManagerStorageKey() + '_columns', String(count)); } catch { }
}

function getFlagManagerVillageUrl(villageId) {
    return getVillageLinkBase(villageId) + 'flags';
}

function parseFlagManagerDuration(text) {
    const parts = String(text || '').trim().split(':').map(part => parseInt(part, 10));
    if (!parts.length || parts.some(part => !Number.isFinite(part))) return 0;
    const multipliers = [1, 60, 3600, 86400];
    return parts.reverse().reduce((total, part, index) => total + part * (multipliers[index] || 0), 0);
}

function parseFlagManagerCooldownUntil(container) {
    const timer = container?.querySelector('[data-endtime], .cooldown, .timer');
    if (!timer) return 0;
    const endTime = Number(timer.getAttribute('data-endtime'));
    if (Number.isFinite(endTime) && endTime > 0) return endTime * 1000;
    const seconds = parseFlagManagerDuration(timer.textContent);
    return seconds > 0 ? Date.now() + seconds * 1000 : 0;
}

function parseFlagManagerFlagImage(src) {
    const match = String(src || '').match(/flags\/\w+\/(\d+)_(\d+)\./);
    return match ? { type: Number(match[1]), level: Number(match[2]) } : null;
}

function parseFlagManagerCurrentFlag(doc) {
    const current = doc.querySelector('#current_flag');
    const currentVisible = current && !/display\s*:\s*none/i.test(current.getAttribute('style') || '');
    const currentImage = current?.querySelector('img');
    if (!currentVisible || !currentImage) return null;
    const icon = currentImage.getAttribute('src') || '';
    const parsed = parseFlagManagerFlagImage(icon);
    if (!parsed) return null;
    return {
        type: parsed.type,
        level: parsed.level,
        name: current.querySelector('strong')?.textContent.trim() || '',
        description: current.querySelector('p')?.textContent.replace(/\s+/g, ' ').trim() || '',
        icon
    };
}

function parseFlagManagerInventoryFromScript(text) {
    const countsMatch = String(text || '').match(/FlagsScreen\.setFlagCounts\(\s*(\{\s*\}|\{[\s\S]*?\}\s*\}|\[\s*\])\s*\)/);
    if (!countsMatch) return null;
    try { return normalizeFlagManagerInventory(JSON.parse(countsMatch[1])); } catch { return null; }
}

/**
 * Parses a village `screen=flags` page into the current flag, cooldown and the
 * account-wide flag inventory. Returns null when the world has no flag system.
 */
function parseFlagManagerPage(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    if (!doc.querySelector('#flags_container')) return null;

    return {
        flag: parseFlagManagerCurrentFlag(doc),
        cooldownUntil: parseFlagManagerCooldownUntil(doc.querySelector('#cooldown_container')),
        inventory: parseFlagManagerInventoryFromScript(html),
        flagMeta: parseFlagManagerFlagMeta(doc),
        cooldownHours: Number(html.match(/FlagsScreen\.cooldown_hours\s*=\s*'?(\d+)/)?.[1]) || null
    };
}

function parseFlagManagerFlagMeta(doc) {
    const flagMeta = {};
    doc.querySelectorAll('#flags_container .flag_box[id^="flag_box_"]').forEach(box => {
        const match = box.id.match(/^flag_box_(\d+)_(\d+)$/);
        if (!match) return;
        const icon = (box.getAttribute('style') || '').match(/url\((['"]|&quot;)?(.*?)\1?\)/)?.[2] || '';
        flagMeta[match[1]] = flagMeta[match[1]] || {};
        flagMeta[match[1]][match[2]] = {
            name: box.getAttribute('data-name') || '',
            title: box.getAttribute('data-title') || '',
            icon
        };
    });
    return flagMeta;
}

function normalizeFlagManagerInventory(counts) {
    const inventory = {};
    if (!counts || typeof counts !== 'object' || Array.isArray(counts)) return inventory;
    Object.entries(counts).forEach(([type, levels]) => {
        if (!levels || typeof levels !== 'object') return;
        Object.entries(levels).forEach(([level, count]) => {
            const value = parseInt(count, 10) || 0;
            inventory[type] = inventory[type] || {};
            inventory[type][level] = value;
        });
    });
    return inventory;
}

async function fetchFlagManagerPage(url) {
    const maxRetries = 2;
    for (let retryCount = 0; retryCount <= maxRetries; retryCount++) {
        const response = await fetch(url, { credentials: 'include' });
        if (response.status !== 429 || retryCount === maxRetries) return response;
        const fallbackMs = 1000 * Math.pow(2, retryCount);
        await wait(parseRetryAfterMs(response.headers.get('Retry-After'), fallbackMs) / 1000);
    }
}

/** Fetches one village's flag page and merges the result into the cache. */
async function fetchFlagManagerVillage(villageId, cache) {
    const response = await fetchFlagManagerPage(getFlagManagerVillageUrl(villageId));
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const data = parseFlagManagerPage(await response.text());
    if (!data) return null;
    cache.villages[String(villageId)] = {
        flag: data.flag,
        cooldownUntil: data.cooldownUntil,
        fetchedAt: Date.now()
    };
    if (data.inventory) cache.inventory = data.inventory;
    if (Object.keys(data.flagMeta).length) cache.flagMeta = data.flagMeta;
    if (data.cooldownHours) cache.cooldownHours = data.cooldownHours;
    saveFlagManagerCache(cache);
    return data;
}

function flagManagerPlainText(value) {
    const text = String(value ?? '');
    if (!/[<&]/.test(text)) return text;
    return new DOMParser().parseFromString(text, 'text/html').body.textContent.trim();
}

async function postFlagManagerAction(villageId, action, params) {
    const url = getVillageLinkBase(villageId) + 'flags&ajaxaction=' + action + '&h=' + encodeURIComponent(game_data.csrf);
    const response = await fetch(url, {
        method: 'POST',
        credentials: 'include',
        body: new URLSearchParams(params),
        headers: { 'TribalWars-Ajax': '1', 'X-Requested-With': 'XMLHttpRequest' }
    });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const json = await response.json();
    const error = json?.error ?? json?.response?.error;
    if (error) throw new Error(flagManagerPlainText(Array.isArray(error) ? error[0] : error));
    return json?.response ?? json;
}

async function fetchFlagManagerVillages() {
    await refreshOverviewVillagesResources();
    let cached;
    try {
        cached = JSON.parse(localStorage.getItem('villages_info') || '[]');
    } catch {
        cached = [];
    }
    return (Array.isArray(cached) ? cached : Object.values(cached || {})).map(village => {
        try {
            const id = new URL(village.url, window.location.origin).searchParams.get('village');
            return id ? { id: String(id), name: village.name || id } : null;
        } catch {
            return null;
        }
    }).filter(Boolean);
}

function isFlagManagerVillageLocked(entry) {
    return Number(entry?.cooldownUntil) > Date.now();
}

function formatFlagManagerRemaining(untilMs) {
    const total = Math.max(0, Math.ceil((untilMs - Date.now()) / 1000));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = total % 60;
    return hours + ':' + String(minutes).padStart(2, '0') + ':' + String(seconds).padStart(2, '0');
}

function setFlagManagerLoading(isLoading) {
    const loading = flagManagerState.loadingElement;
    if (!loading) return;
    loading.style.display = isLoading ? 'inline-flex' : 'none';
    loading.setAttribute('aria-busy', String(isLoading));
}

function setFlagManagerStatus(text) {
    if (flagManagerState.statusElement) flagManagerState.statusElement.textContent = text || '';
}

function createFlagManagerLoadingImage() {
    const image = document.createElement('img');
    image.src = 'https://dsbr.innogamescdn.com/asset/d624386d/graphic/loading2.gif';
    image.alt = '';
    image.style.cssText = 'vertical-align: middle;';
    return image;
}

function createFlagManagerFlagIcon(flag, size) {
    const image = document.createElement('img');
    image.src = flag?.icon || '/graphic/flags/flag_disabled.webp';
    image.alt = flag?.name || t('flagManager.noFlag');
    image.style.cssText = 'width:' + size + 'px; height:' + size + 'px; vertical-align:middle;';
    const title = flag?.description || (!flag?.icon ? t('flagManager.noFlag') : '');
    if (title) {
        image.setAttribute('data-title', title);
        image.addEventListener('mouseenter', function () { toggleTooltip(image, true); });
        image.addEventListener('mouseleave', function () { toggleTooltip(image, false); });
    }
    return image;
}

function createFlagManagerButton(label, onClick) {
    const button = document.createElement('input');
    button.type = 'button';
    button.className = 'btn';
    button.value = label;
    button.addEventListener('click', onClick);
    return button;
}

function renderFlagManagerRow(villageId) {
    const flagCell = flagManagerState.flagCellsById[villageId];
    if (!flagCell) return;
    const entry = flagManagerState.cache.villages[villageId];
    const village = flagManagerState.villages.find(item => item.id === villageId);

    if (!entry) {
        flagCell.replaceChildren(createFlagManagerLoadingImage());
        return;
    }

    const link = document.createElement('a');
    link.href = '#';
    link.style.cssText = 'display:inline-flex; align-items:center; gap:4px; text-decoration:none;';
    link.appendChild(createFlagManagerFlagIcon(entry.flag, 24));
    if (isFlagManagerVillageLocked(entry)) link.style.cssText += ' filter:grayscale(1); opacity:0.5;';
    link.addEventListener('click', event => {
        event.preventDefault();
        openFlagManagerActionsPopup(village, link);
    });
    flagCell.replaceChildren(link);
}

/** Closes any open anchored popup; returns false when it was already open for this anchor (toggle off). */
function toggleFlagManagerAnchor(anchorEl) {
    const previous = flagManagerState.actionsPopup;
    closeFlagManagerActionsPopup();
    return !(previous && previous.__anchor === anchorEl);
}

function openFlagManagerSettingsPopup(anchorEl) {
    if (!toggleFlagManagerAnchor(anchorEl)) return;
    const content = document.createElement('div');
    content.className = 'popup_content';
    content.style.cssText = 'padding:8px; white-space:nowrap;';
    const label = document.createElement('label');
    label.textContent = t('flagManager.columns') + ' ';
    const select = document.createElement('select');
    for (let count = 1; count <= 10; count++) {
        const option = new Option(String(count), String(count));
        option.selected = count === getFlagManagerColumns();
        select.appendChild(option);
    }
    select.addEventListener('change', () => {
        setFlagManagerColumns(Number(select.value));
        if (flagManagerState.table) renderFlagManagerTable(flagManagerState.table);
    });
    label.appendChild(select);
    content.appendChild(label);
    showFlagManagerAnchoredPopup(anchorEl, content);
}

function closeFlagManagerActionsPopup() {
    flagManagerState.actionsPopup?.__close();
}

function openFlagManagerActionsPopup(village, anchorEl) {
    if (!village) return;
    if (!toggleFlagManagerAnchor(anchorEl)) return;

    const entry = flagManagerState.cache.villages[village.id];
    const locked = isFlagManagerVillageLocked(entry);
    const content = document.createElement('div');
    content.className = 'popup_content';
    content.style.cssText = 'padding:8px; text-align:center; white-space:nowrap;';

    const run = handler => () => { closeFlagManagerActionsPopup(); handler(village); };
    const editButton = createFlagManagerButton(t('flagManager.edit'), run(openFlagManagerEditDialog));
    const removeButton = createFlagManagerButton(t('flagManager.remove'), run(openFlagManagerRemoveDialog));
    editButton.disabled = locked;
    removeButton.disabled = locked || !entry?.flag;
    content.append(editButton, document.createTextNode(' '), removeButton);
    if (locked) {
        const timer = document.createElement('div');
        timer.className = 'flag-manager-timer';
        timer.dataset.villageId = village.id;
        timer.dataset.until = String(entry.cooldownUntil);
        timer.style.cssText = 'margin-top:6px; font-size:11px;';
        timer.textContent = t('flagManager.locked', { time: formatFlagManagerRemaining(entry.cooldownUntil) });
        content.appendChild(timer);
    }
    showFlagManagerAnchoredPopup(anchorEl, content);
}

function showFlagManagerAnchoredPopup(anchorEl, content) {
    const popup = document.createElement('div');
    popup.className = 'popup_style flag-manager-actions-popup';
    popup.style.cssText = 'position:fixed; z-index:20005; display:block; width:max-content; max-width:calc(100vw - 16px);';
    popup.__anchor = anchorEl;
    popup.appendChild(content);
    document.body.appendChild(popup);

    const rect = anchorEl.getBoundingClientRect();
    const width = popup.getBoundingClientRect().width;
    popup.style.left = Math.max(4, Math.min(rect.left, window.innerWidth - width - 8)) + 'px';
    popup.style.top = (rect.bottom + 4) + 'px';

    const onOutside = event => {
        if (!popup.contains(event.target) && !anchorEl.contains(event.target)) closeFlagManagerActionsPopup();
    };
    const unregisterEscape = registerPopupEscapeHandler(closeFlagManagerActionsPopup);
    popup.__close = () => {
        document.removeEventListener('mousedown', onOutside);
        unregisterEscape();
        popup.remove();
        if (flagManagerState.actionsPopup === popup) flagManagerState.actionsPopup = null;
    };
    setTimeout(() => document.addEventListener('mousedown', onOutside), 0);
    flagManagerState.actionsPopup = popup;
}

function tickFlagManagerTimers() {
    if (!flagManagerState.popup) return;
    document.querySelectorAll('.flag-manager-timer').forEach(timer => {
        const until = Number(timer.dataset.until);
        if (until > Date.now()) {
            timer.textContent = t('flagManager.locked', { time: formatFlagManagerRemaining(until) });
        } else {
            closeFlagManagerActionsPopup();
            renderFlagManagerRow(timer.dataset.villageId);
        }
    });
}

function closeFlagManagerDialog() {
    const dialog = flagManagerState.dialog;
    if (!dialog) return;
    flagManagerState.dialog = null;
    dialog.unregisterEscape?.();
    dialog.element.remove();
}

function openFlagManagerDialog(title) {
    closeFlagManagerDialog();
    const backdrop = document.createElement('div');
    backdrop.className = 'flag-manager-dialog-backdrop';
    backdrop.style.cssText = 'position:fixed; top:0; left:0; width:100%; height:100%; background:rgba(0,0,0,0.3); z-index:20003; display:block;';

    const box = document.createElement('div');
    box.className = 'popup_style';
    box.style.cssText = 'position:fixed; top:50%; left:50%; transform:translate(-50%,-50%); min-width:320px; max-width:90vw; max-height:80vh; overflow-y:auto; z-index:20004; display:block;';

    const header = document.createElement('div');
    header.className = 'popup_menu';
    header.style.cssText = 'font-size:14px; font-weight:bold;';
    header.appendChild(document.createTextNode(title));
    const close = document.createElement('a');
    close.href = '#';
    close.textContent = t('button.close');
    close.style.cssText = 'cursor:pointer; font-weight:bold; text-decoration:none; margin-left:auto; padding-left:10px; flex-shrink:0;';
    close.onclick = event => { event.preventDefault(); closeFlagManagerDialog(); };
    header.appendChild(close);

    const content = document.createElement('div');
    content.className = 'popup_content';
    content.style.cssText = 'padding:10px;';
    box.append(header, content);
    backdrop.appendChild(box);
    document.body.appendChild(backdrop);
    backdrop.addEventListener('mousedown', event => {
        if (event.target === backdrop) closeFlagManagerDialog();
    });
    if (typeof makeOverlayDraggable === 'function') makeOverlayDraggable(box, header);

    flagManagerState.dialog = {
        element: backdrop,
        content,
        unregisterEscape: registerPopupEscapeHandler(closeFlagManagerDialog)
    };
    return flagManagerState.dialog;
}

async function refreshFlagManagerVillageAfterAction(villageId) {
    try {
        await fetchFlagManagerVillage(villageId, flagManagerState.cache);
    } catch (error) {
        console.warn('[FlagManager] Could not refresh village', villageId, error);
    }
    renderFlagManagerRow(villageId);
}

function openFlagManagerRemoveDialog(village) {
    if (!village) return;
    const dialog = openFlagManagerDialog(t('flagManager.remove'));
    const entry = flagManagerState.cache.villages[village.id];
    const message = document.createElement('p');
    message.textContent = t('flagManager.confirmRemove', { village: village.name });
    dialog.content.appendChild(message);
    if (entry?.flag?.icon) {
        const flagInfo = document.createElement('p');
        flagInfo.append(createFlagManagerFlagIcon(entry.flag, 40), document.createTextNode(' ' + (entry.flag.name || '')));
        dialog.content.appendChild(flagInfo);
    }
    const status = document.createElement('p');
    status.className = 'flag-manager-dialog-status';

    const confirm = createFlagManagerButton(t('flagManager.confirm'), async () => {
        confirm.disabled = true;
        cancel.disabled = true;
        status.textContent = t('common.loading');
        try {
            const result = await postFlagManagerAction(village.id, 'unassign_flag', { village_id: village.id });
            const cached = flagManagerState.cache.villages[village.id];
            if (cached) cached.flag = null;
            if (result?.flags) flagManagerState.cache.inventory = normalizeFlagManagerInventory(result.flags);
            saveFlagManagerCache(flagManagerState.cache);
            closeFlagManagerDialog();
            setFlagManagerStatus(t('flagManager.removed'));
            await refreshFlagManagerVillageAfterAction(village.id);
        } catch (error) {
            status.textContent = error.message || t('flagManager.errorAction');
            confirm.disabled = false;
            cancel.disabled = false;
        }
    });
    confirm.classList.add('btn-confirm-yes');
    const cancel = createFlagManagerButton(t('button.cancel'), closeFlagManagerDialog);
    const buttons = document.createElement('div');
    buttons.style.cssText = 'text-align:center;';
    buttons.append(confirm, document.createTextNode(' '), cancel);
    dialog.content.append(buttons, status);
}

function renderFlagManagerFlagGrid(dialog, village) {
    const cache = flagManagerState.cache;
    const entry = cache.villages[village.id];
    const content = dialog.content;
    content.replaceChildren();

    if (isFlagManagerVillageLocked(entry)) {
        const info = document.createElement('div');
        info.className = 'info_box';
        info.textContent = t('flagManager.villageLocked', { time: formatFlagManagerRemaining(entry.cooldownUntil) });
        content.appendChild(info);
        return;
    }

    const types = Object.keys(cache.inventory)
        .filter(type => Object.values(cache.inventory[type] || {}).some(count => count > 0))
        .sort((left, right) => Number(left) - Number(right));
    if (!types.length) {
        const info = document.createElement('div');
        info.className = 'info_box';
        info.textContent = t('flagManager.noAvailableFlags');
        content.appendChild(info);
        return;
    }

    const status = document.createElement('p');
    const table = document.createElement('table');
    table.className = 'vis';
    table.style.width = '100%';
    let busy = false;

    types.forEach(type => {
        const levels = Object.keys(cache.inventory[type])
            .filter(level => cache.inventory[type][level] > 0)
            .sort((left, right) => Number(left) - Number(right));
        const meta = cache.flagMeta[type] || {};
        const row = table.insertRow();
        const nameCell = document.createElement('th');
        nameCell.style.cssText = 'white-space:nowrap;';
        nameCell.textContent = Object.values(meta)[0]?.name || ('#' + type);
        row.appendChild(nameCell);
        const flagsCell = row.insertCell();
        levels.forEach(level => {
            const levelMeta = meta[level] || {};
            const isCurrent = entry?.flag?.type === Number(type) && entry?.flag?.level === Number(level);
            const option = document.createElement('a');
            option.href = '#';
            option.className = 'flag-manager-option';
            option.style.cssText = 'display:inline-block; position:relative; margin:2px; text-align:center; text-decoration:none;' +
                (isCurrent ? ' outline:2px solid #c00;' : '');
            option.title = levelMeta.title || '';
            const image = document.createElement('img');
            image.src = levelMeta.icon || ('/graphic/flags/medium/' + type + '_' + level + '.webp');
            image.alt = levelMeta.title || '';
            image.style.cssText = 'width:40px; height:40px; display:block;';
            const count = document.createElement('span');
            count.style.cssText = 'position:absolute; right:1px; bottom:1px; background:rgba(255,255,255,0.85); font-size:10px; font-weight:bold; padding:0 2px;';
            count.textContent = String(cache.inventory[type][level]);
            option.append(image, count);
            option.addEventListener('click', async event => {
                event.preventDefault();
                if (busy) return;
                busy = true;
                status.textContent = t('common.loading');
                try {
                    const result = await postFlagManagerAction(village.id, 'assign_flag', {
                        flag_type: type,
                        level,
                        village_id: village.id
                    });
                    const cached = cache.villages[village.id] || (cache.villages[village.id] = {});
                    cached.flag = {
                        type: Number(type),
                        level: Number(level),
                        name: result?.flag?.name || levelMeta.name || '',
                        description: flagManagerPlainText(result?.flag?.description || levelMeta.title || ''),
                        icon: result?.flag?.img || image.src
                    };
                    if (result?.flags) cache.inventory = normalizeFlagManagerInventory(result.flags);
                    const cooldownUntil = result?.cooldown
                        ? parseFlagManagerCooldownUntil(new DOMParser().parseFromString(result.cooldown, 'text/html').body)
                        : 0;
                    cached.cooldownUntil = cooldownUntil || (cache.cooldownHours ? Date.now() + cache.cooldownHours * 3600000 : 0);
                    saveFlagManagerCache(cache);
                    closeFlagManagerDialog();
                    setFlagManagerStatus(t('flagManager.assigned'));
                    await refreshFlagManagerVillageAfterAction(village.id);
                } catch (error) {
                    status.textContent = error.message || t('flagManager.errorAction');
                    busy = false;
                }
            });
            flagsCell.appendChild(option);
        });
    });
    content.append(table, status);
}

async function openFlagManagerEditDialog(village) {
    if (!village) return;
    const dialog = openFlagManagerDialog(t('flagManager.selectFlagTitle', { village: village.name }));
    const loading = document.createElement('p');
    loading.append(createFlagManagerLoadingImage(), document.createTextNode(' ' + t('common.loading')));
    dialog.content.appendChild(loading);
    try {
        // Refetch so the inventory and cooldown are current before offering choices.
        await fetchFlagManagerVillage(village.id, flagManagerState.cache);
        renderFlagManagerRow(village.id);
    } catch (error) {
        console.warn('[FlagManager] Could not refresh village before edit', error);
    }
    if (flagManagerState.dialog !== dialog) return;
    renderFlagManagerFlagGrid(dialog, village);
}

function closeFlagManagerPopup() {
    flagManagerState.loadToken++;
    closeFlagManagerActionsPopup();
    closeFlagManagerDialog();
    if (flagManagerState.timerInterval) {
        clearInterval(flagManagerState.timerInterval);
        flagManagerState.timerInterval = null;
    }
    if (flagManagerState.unregisterEscape) {
        flagManagerState.unregisterEscape();
        flagManagerState.unregisterEscape = null;
    }
    flagManagerState.popup?.remove();
    flagManagerState.popup = null;
    flagManagerState.flagCellsById = {};
    flagManagerState.table = null;
    flagManagerState.loadingElement = null;
    flagManagerState.statusElement = null;
}

function renderFlagManagerTable(table) {
    flagManagerState.table = table;
    closeFlagManagerActionsPopup();
    table.replaceChildren();
    flagManagerState.flagCellsById = {};
    const villages = flagManagerState.villages;
    table.style.width = '100%';
    const popupBox = flagManagerState.popup?.firstElementChild;
    if (popupBox) popupBox.style.width = Math.max(420, getFlagManagerColumns() * 250 + 40) + 'px';

    const columns = getFlagManagerColumns();
    const header = table.insertRow();
    for (let column = 0; column < columns; column++) {
        [t('common.village'), t('flagManager.flag')].forEach(label => {
            const cell = document.createElement('th');
            cell.textContent = label;
            header.appendChild(cell);
        });
    }
    for (let index = 0; index < villages.length; index += columns) {
        const row = table.insertRow();
        for (let column = 0; column < columns; column++) {
            const village = villages[index + column];
            const nameCell = row.insertCell();
            const flagCell = row.insertCell();
            const background = (index + column) % 2 === 0 ? '#f0e2be' : '#fff5da';
            nameCell.style.background = background;
            flagCell.className = 'center';
            flagCell.style.background = background;
            flagCell.style.width = '60px';
            if (!village) continue;
            const link = document.createElement('a');
            link.href = getFlagManagerVillageUrl(village.id);
            link.textContent = village.name;
            nameCell.appendChild(link);
            flagManagerState.flagCellsById[village.id] = flagCell;
            renderFlagManagerRow(village.id);
        }
    }
}

/** Fetches pages for villages missing from the cache (or all villages when forced). */
async function syncFlagManagerVillages(loadToken, forceAll) {
    const cache = flagManagerState.cache;
    const currentIds = new Set(flagManagerState.villages.map(village => village.id));
    Object.keys(cache.villages).forEach(id => {
        if (!currentIds.has(id)) delete cache.villages[id];
    });
    saveFlagManagerCache(cache);

    const pending = flagManagerState.villages.filter(village => forceAll || !cache.villages[village.id]);
    if (forceAll) pending.forEach(village => {
        delete cache.villages[village.id];
        renderFlagManagerRow(village.id);
    });
    if (!pending.length) return;

    let unsupported = false;
    let failures = 0;
    setFlagManagerLoading(true);
    try {
        await runWithConcurrencyLimit(pending, async village => {
            if (unsupported || flagManagerState.loadToken !== loadToken) return;
            try {
                const data = await fetchFlagManagerVillage(village.id, cache);
                if (!data) {
                    unsupported = true;
                    return;
                }
            } catch (error) {
                failures++;
                console.warn('[FlagManager] Could not load village', village.id, error);
            }
            if (flagManagerState.loadToken === loadToken) renderFlagManagerRow(village.id);
        }, { concurrency: 2 });
    } finally {
        if (flagManagerState.loadToken === loadToken) setFlagManagerLoading(false);
    }

    if (flagManagerState.loadToken !== loadToken) return;
    if (unsupported) setFlagManagerStatus(t('flagManager.unsupportedWorld'));
    else if (failures) setFlagManagerStatus(t('flagManager.errorLoad'));
}

async function openFlagManagerPopup() {
    const shortcutSetting = settings_cookies.general.show__widget_popup_shortcuts;
    if (shortcutSetting?.flagManager === false) return;
    if (flagManagerState.opening) return;
    if (flagManagerState.popup) { closeFlagManagerPopup(); return; }
    flagManagerState.opening = true;
    try {
        const backdrop = document.createElement('div');
        backdrop.className = 'flag-manager-overlay-backdrop';
        backdrop.style.cssText = 'position:fixed; top:0; left:0; width:100%; height:100%; background:rgba(0,0,0,0.5); z-index:20001; display:block;';

        const popup = document.createElement('div');
        popup.className = 'popup_style';
        popup.style.cssText = 'position:fixed; top:50%; left:50%; transform:translate(-50%,-50%); width:420px; max-width:95vw; max-height:85vh; overflow-y:auto; z-index:20002; display:block;';

        const header = document.createElement('div');
        header.className = 'popup_menu';
        header.style.cssText = 'font-size:15px; font-weight:bold;';
        header.appendChild(document.createTextNode(t('flagManager.title')));
        const loading = document.createElement('span');
        loading.className = 'flag-manager-loading';
        loading.style.cssText = 'display:none; align-items:center; margin-left:5px; flex-shrink:0;';
        loading.setAttribute('aria-label', t('common.loading'));
        loading.appendChild(createFlagManagerLoadingImage());
        const refresh = document.createElement('a');
        refresh.href = '#';
        refresh.className = 'flag-manager-refresh';
        refresh.textContent = t('flagManager.refresh');
        const close = document.createElement('a');
        close.href = '#';
        close.textContent = t('button.close');
        close.style.cssText = 'cursor:pointer; font-weight:bold; text-decoration:none; margin-left:auto; padding-left:10px; flex-shrink:0;';
        close.onclick = event => { event.preventDefault(); closeFlagManagerPopup(); };
        const settingsLink = document.createElement('a');
        settingsLink.href = '#';
        const settingsIcon = document.createElement('img');
        settingsIcon.src = '/graphic/icons/settings.png';
        settingsIcon.alt = '';
        settingsIcon.style.cssText = 'width:14px; height:14px; vertical-align:middle;';
        settingsLink.appendChild(settingsIcon);
        settingsLink.style.cssText = 'margin-left:auto; padding-left:10px; flex-shrink:0; display:inline-flex; align-items:center;';
        settingsLink.onclick = event => { event.preventDefault(); openFlagManagerSettingsPopup(settingsLink); };
        close.style.marginLeft = '8px';
        header.append(refresh, loading, settingsLink, close);

        const content = document.createElement('div');
        content.className = 'popup_content';
        content.style.cssText = 'padding:10px;';
        const table = document.createElement('table');
        table.className = 'vis overview_table';
        const status = document.createElement('p');
        status.className = 'flag-manager-status';
        content.append(table, status);
        popup.append(header, content);
        backdrop.appendChild(popup);
        document.body.appendChild(backdrop);

        flagManagerState.popup = backdrop;
        flagManagerState.loadingElement = loading;
        flagManagerState.statusElement = status;
        flagManagerState.cache = loadFlagManagerCache();
        const loadToken = ++flagManagerState.loadToken;
        flagManagerState.unregisterEscape = registerPopupEscapeHandler(closeFlagManagerPopup);
        if (typeof makeOverlayDraggable === 'function') makeOverlayDraggable(popup, header);
        backdrop.addEventListener('mousedown', event => {
            if (event.target === backdrop) closeFlagManagerPopup();
        });
        flagManagerState.timerInterval = setInterval(tickFlagManagerTimers, 1000);

        setFlagManagerLoading(true);
        flagManagerState.villages = await fetchFlagManagerVillages();
        if (flagManagerState.loadToken !== loadToken) return;
        setFlagManagerLoading(false);
        if (!flagManagerState.villages.length) {
            setFlagManagerStatus(t('flagManager.errorLoad'));
            return;
        }

        renderFlagManagerTable(table);

        let syncing = false;
        const sync = async forceAll => {
            if (syncing) return;
            syncing = true;
            setFlagManagerStatus('');
            try {
                await syncFlagManagerVillages(loadToken, forceAll);
            } finally {
                syncing = false;
            }
        };
        refresh.onclick = event => { event.preventDefault(); sync(true).catch(error => setFlagManagerStatus(error.message || t('flagManager.errorLoad'))); };
        // Not awaited so the sidebar toggle can close the popup while pages are still loading.
        sync(false).catch(error => setFlagManagerStatus(error.message || t('flagManager.errorLoad')));
    } catch (error) {
        if (flagManagerState.popup) {
            setFlagManagerLoading(false);
            setFlagManagerStatus(error.message || t('flagManager.errorLoad'));
        } else {
            showAutoHideBox(error.message || t('flagManager.errorLoad'), true);
        }
    } finally {
        flagManagerState.opening = false;
    }
}

/**
 * Writes the live `screen=flags` page state for the current village into the cache.
 * Uses the widget's in-memory cache while the popup is open so it is not overwritten.
 */
function syncFlagManagerFromFlagsScreen(counts, flagsScreen) {
    if (!document.querySelector('#flags_container')) return;
    const villageId = String(game_data?.village?.id || '');
    if (!villageId) return;

    const popupOpen = Boolean(flagManagerState.popup && flagManagerState.cache);
    const cache = popupOpen ? flagManagerState.cache : loadFlagManagerCache();
    const previousFlag = cache.villages[villageId]?.flag || null;

    if (counts) {
        cache.inventory = normalizeFlagManagerInventory(counts);
    } else {
        const scripts = Array.from(document.querySelectorAll('script')).map(script => script.textContent).join('\n');
        const inventory = parseFlagManagerInventoryFromScript(scripts);
        if (inventory) cache.inventory = inventory;
    }

    const flagMeta = parseFlagManagerFlagMeta(document);
    if (Object.keys(flagMeta).length) cache.flagMeta = flagMeta;
    const cooldownHours = Number(flagsScreen?.cooldown_hours) || null;
    if (cooldownHours) cache.cooldownHours = cooldownHours;

    const flag = parseFlagManagerCurrentFlag(document);
    let cooldownUntil = parseFlagManagerCooldownUntil(document.querySelector('#cooldown_container'));
    const flagChanged = counts && flag && (previousFlag?.type !== flag.type || previousFlag?.level !== flag.level);
    if (!cooldownUntil && flagChanged && cache.cooldownHours) {
        cooldownUntil = Date.now() + cache.cooldownHours * 3600000;
    }
    cache.villages[villageId] = { flag, cooldownUntil, fetchedAt: Date.now() };

    saveFlagManagerCache(cache);
    if (popupOpen) renderFlagManagerRow(villageId);
}

/**
 * Keeps the flag cache in sync with actions made directly on the game's flags page.
 * Every FlagsScreen action (assign, unassign, upgrade, buy) ends in setFlagCounts().
 */
function initFlagManagerFlagsScreenSync() {
    const pageWindow = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    const flagsScreen = pageWindow.FlagsScreen;
    if (!flagsScreen || typeof flagsScreen.setFlagCounts !== 'function') return;
    if (!flagsScreen.__premiumFlagManagerHooked) {
        const originalSetFlagCounts = flagsScreen.setFlagCounts;
        flagsScreen.setFlagCounts = function (counts) {
            const result = originalSetFlagCounts.apply(this, arguments);
            // assign/unassign update #current_flag and #cooldown_container right after this call.
            setTimeout(() => {
                try { syncFlagManagerFromFlagsScreen(counts, flagsScreen); } catch (error) {
                    console.warn('[FlagManager] Could not sync flags page', error);
                }
            }, 0);
            return result;
        };
        flagsScreen.__premiumFlagManagerHooked = true;
    }
    try { syncFlagManagerFromFlagsScreen(null, flagsScreen); } catch (error) {
        console.warn('[FlagManager] Could not sync flags page', error);
    }
}
