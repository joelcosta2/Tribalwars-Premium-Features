const SUPPORT_PLANNER_UNITS = ['spear', 'sword', 'heavy'];
let supportPlannerPopup = null;

function parseSupportPlannerTargets(text) {
    const targets = [];
    const seen = new Set();
    const duplicates = [];
    const ambiguous = [];
    const invalidTroops = [];
    String(text || '').split(/\r?\n/).forEach(function (line, lineIndex) {
        const matches = Array.from(line.matchAll(/\b(\d{1,3})\|(\d{1,3})\b/g));
        const prefix = matches.length ? line.slice(0, matches[0].index) : '';
        const position = prefix.match(/^\s*(\d+)\s+/)?.[1] || prefix.match(/^\s*(\d+)\s*[\|\-]/)?.[1] || null;
        let expected;
        if (matches.length === 1) {
            const cells = line.includes('\t') ? line.split('\t') : line.split(/\s+\|\s*/);
            const villageIndex = cells.findIndex(cell => cell.includes(matches[0][0]));
            const tableValues = cells.slice(villageIndex + 1);
            const isTable = villageIndex >= 0 && /^\d+(?:[.,]\d+)?$/.test(tableValues[0]?.trim() || '')
                && /^\*{0,2}\d+(?:[.,]\d+)?%\*{0,2}$/.test(tableValues[1]?.trim() || '');
            const suffix = line.slice(matches[0].index + matches[0][0].length);
            const isFormatted = /^\s*\//.test(suffix);
            if (isTable || isFormatted) {
                const values = isTable ? tableValues.slice(2) : suffix.replace(/^\s*\//, '').split('/');
                if (values.slice(SUPPORT_PLANNER_UNITS.length).some(value => value.trim()) || values.some(value =>
                    value.trim() && (!/^\d+$/.test(value.trim()) || !Number.isSafeInteger(Number(value.trim()))))) {
                    invalidTroops.push(lineIndex + 1);
                } else {
                    expected = Object.fromEntries(SUPPORT_PLANNER_UNITS.map((unit, index) =>
                        [unit, Number(values[index]?.trim() || 0)]));
                }
            }
        }
        if (position && matches.length > 1) ambiguous.push(position);
        matches.forEach(function (match) {
            const coords = `${Number(match[1])}|${Number(match[2])}`;
            if (seen.has(coords)) {
                duplicates.push(coords);
                return;
            }
            seen.add(coords);
            targets.push({ coords, position: matches.length === 1 ? position : null, ...(expected && { expected }) });
        });
    });
    const positions = new Map();
    targets.forEach(function (target) {
        if (!target.position) return;
        if (!positions.has(target.position)) positions.set(target.position, []);
        positions.get(target.position).push(target);
    });
    positions.forEach(function (entries, position) {
        if (entries.length < 2) return;
        ambiguous.push(position);
        entries.forEach(entry => { entry.position = null; });
    });
    return { targets, duplicates, ambiguous, invalidTroops };
}

function formatSupportPlannerTargets(targets) {
    return targets.map(function (target) {
        const label = target.position ? `${target.position} - ${target.coords}` : target.coords;
        return target.expected ? `${label} / ${SUPPORT_PLANNER_UNITS.map(unit => target.expected[unit]).join(' / ')}` : label;
    }).join('\n');
}

function getSupportPlannerStorageKey() {
    const world = game_data?.world || window.location.hostname || 'unknown_world';
    const player = game_data?.player?.id || 'unknown_player';
    return `twpf_support_planner_input_v1_${world}_${player}`;
}

function loadSupportPlannerInput() {
    try {
        const raw = localStorage.getItem(getSupportPlannerStorageKey());
        if (raw === null) return { input: {}, error: false };
        const input = JSON.parse(raw);
        if (!input || typeof input !== 'object' || Array.isArray(input)
            || ['targets', 'group', 'reserve'].some(key => key in input && typeof input[key] !== 'string')
            || (input.troops !== undefined && (!input.troops || typeof input.troops !== 'object'
                || Array.isArray(input.troops) || SUPPORT_PLANNER_UNITS.some(unit =>
                    unit in input.troops && typeof input.troops[unit] !== 'string')))) {
            throw new Error('Invalid support planner input');
        }
        return { input, error: false };
    } catch (error) {
        console.error('[Support Planner] Failed to load input', error);
        return { input: {}, error: true };
    }
}

function calculateSupportPlanner(targets, origins, amounts, reservePercent) {
    const available = origins.map(function (origin) {
        const reserve = {};
        const remaining = {};
        SUPPORT_PLANNER_UNITS.forEach(function (unit) {
            reserve[unit] = origin.totalTroops[unit] === null ? 0 : Math.ceil(origin.totalTroops[unit] * reservePercent / 100);
            remaining[unit] = origin.totalTroops[unit] === null ? 0 : Math.max(0, origin.troops[unit] - reserve[unit]);
        });
        return { origin, reserve, remaining };
    });
    let blocked = false;
    return targets.map(function (target) {
        if (target.tribeStatus && target.tribeStatus !== 'allowed') {
            return { target, allocations: [], status: target.tribeStatus };
        }
        if (blocked) return { target, allocations: [], status: 'blocked' };
        const remainingNeed = Object.fromEntries(SUPPORT_PLANNER_UNITS.map(unit =>
            [unit, target.expected ? Math.min(amounts[unit], target.expected[unit]) : amounts[unit]]));
        if (!SUPPORT_PLANNER_UNITS.some(unit => remainingNeed[unit] > 0)) {
            return { target, allocations: [], status: 'noTroops' };
        }
        if (!target.id) {
            blocked = true;
            return { target, allocations: [], status: 'unresolved' };
        }
        const candidates = available.filter(item => item.origin.coords !== target.coords);
        const allocations = [];
        while (candidates.length && SUPPORT_PLANNER_UNITS.some(unit => remainingNeed[unit] > 0)) {
            const usefulTotal = item => SUPPORT_PLANNER_UNITS.reduce((sum, unit) =>
                sum + (remainingNeed[unit] > 0 ? item.remaining[unit] : 0), 0);
            candidates.sort((a, b) => massAttackPlannerDistance(a.origin.coords, target.coords)
                - massAttackPlannerDistance(b.origin.coords, target.coords) || usefulTotal(b) - usefulTotal(a));
            const candidate = candidates.shift();
            if (!usefulTotal(candidate)) continue;
            const troops = {};
            SUPPORT_PLANNER_UNITS.forEach(function (unit) {
                troops[unit] = Math.min(remainingNeed[unit], candidate.remaining[unit]);
                remainingNeed[unit] -= troops[unit];
            });
            if (SUPPORT_PLANNER_UNITS.some(unit => troops[unit] > 0)) {
                allocations.push({ origin: candidate.origin, troops, reserve: candidate.reserve, candidate });
            }
        }
        if (SUPPORT_PLANNER_UNITS.some(unit => remainingNeed[unit] > 0)) {
            blocked = true;
            return { target, allocations: [], status: 'insufficient' };
        }
        allocations.forEach(function (allocation) {
            SUPPORT_PLANNER_UNITS.forEach(unit => { allocation.candidate.remaining[unit] -= allocation.troops[unit]; });
            delete allocation.candidate;
        });
        return { target, allocations, status: 'ready' };
    });
}

function checkSupportPlannerTribe(target) {
    const isFresh = (key, ttl) => {
        const timestamp = Number(localStorage.getItem(key + '_last_update'));
        const age = Date.now() - timestamp;
        return timestamp > 0 && age >= 0 && age < ttl;
    };
    if (!isFresh('map_villages', 61 * 60 * 1000)) return 'tribeUnknown';
    const [x, y] = target.coords.split('|');
    const village = getCachedVillageByCoords(x, y);
    if (!village || String(village.id) !== String(target.id) || !/^\d+$/.test(String(village.ownerId ?? ''))) return 'tribeUnknown';
    const ownerId = String(village.ownerId);
    if (ownerId === '0') return 'foreignTribe';
    const playerId = String(game_data.player?.id || '');
    if (!/^\d+$/.test(playerId)) return 'tribeUnknown';
    if (ownerId === playerId) return 'allowed';
    const ownAlly = String(game_data.player?.ally ?? '');
    if (!/^\d+$/.test(ownAlly) || !isFresh('map_players', 60 * 60 * 1000)) return 'tribeUnknown';
    const player = getCachedPlayerById(ownerId);
    const allyId = String(player?.allyId ?? '');
    if (!/^\d+$/.test(allyId)) return 'tribeUnknown';
    return ownAlly !== '0' && allyId === ownAlly ? 'allowed' : 'foreignTribe';
}

function getSupportPlannerTravelMs(origin, target, troops, speeds) {
    const units = SUPPORT_PLANNER_UNITS.filter(unit => troops[unit] > 0);
    if (!units.length || units.some(unit => !Number.isFinite(Number(speeds[unit])) || Number(speeds[unit]) <= 0)) return null;
    return getMassAttackPlannerTravelMs(origin.coords, target.coords, Math.max(...units.map(unit => Number(speeds[unit]))));
}

function resolveSupportPlannerVillage(coords) {
    const [x, y] = coords.split('|');
    const cached = getCachedVillageByCoords(x, y);
    if (cached?.id) return Promise.resolve(cached);
    return new Promise(function (resolve) {
        if (typeof TribalWars === 'undefined' || typeof TribalWars.get !== 'function') {
            resolve(null);
            return;
        }
        const timer = setTimeout(() => resolve(null), 10000);
        try {
            TribalWars.get('api', {
                ajax: 'target_selection', input: coords, type: 'coord',
                request_id: Date.now(), limit: 5, offset: 0
            }, function (response) {
                clearTimeout(timer);
                const villages = response?.villages || response?.response?.villages;
                if (!Array.isArray(villages)) {
                    console.error('[Support Planner] Invalid target lookup response', response);
                    resolve(null);
                    return;
                }
                const village = villages.find(item => normalizeMassAttackPlannerCoords(`${item.x}|${item.y}`) === coords);
                resolve(village?.id ? village : null);
            });
        } catch (error) {
            clearTimeout(timer);
            console.error('[Support Planner] Target lookup failed', error);
            resolve(null);
        }
    });
}

function getSupportPlannerGroupVillages(groupId) {
    const villages = getMassAttackPlannerOwnVillages();
    const ids = groupId === 'all' ? null : new Set(getOverviewGroupVillageIds(groupId, villages).map(String));
    return villages.filter(village => !ids || ids.has(String(village.id)));
}

function getSupportPlannerCacheData(villageId) {
    const snapshot = bqGet(TRAIN_TROOP_COUNTS_KEY, villageId);
    const troops = {};
    const totalTroops = {};
    let placeFetchedAt = 0;
    const valid = SUPPORT_PLANNER_UNITS.every(function (unit) {
        if (Array.isArray(game_data?.units) && !game_data.units.includes(unit)) {
            troops[unit] = 0;
            totalTroops[unit] = 0;
            return true;
        }
        const value = snapshot?.counts?.[unit];
        if (value === undefined && snapshot?.counts && Object.keys(snapshot.counts).length) {
            const place = getOverviewVillagesTroopCounts(villageId);
            const timestamp = Number(bqGet(TROOP_PLACE_FETCHED_AT_KEY, villageId) || 0);
            const home = place?.own?.[unit];
            const total = place?.ownTotal?.[unit];
            if (!Number.isSafeInteger(home) || home < 0 || !Number.isFinite(timestamp) || timestamp <= 0) return false;
            if (Number.isSafeInteger(total) && total >= home) {
                troops[unit] = home;
                totalTroops[unit] = total;
            } else if (home === 0 && place.ownTotal === undefined) {
                troops[unit] = 0;
                totalTroops[unit] = null;
            } else return false;
            placeFetchedAt = timestamp;
            return true;
        }
        if (typeof value !== 'string') return false;
        const match = value.match(/^\s*(\d+)\s*\/\s*(\d+)\s*$/);
        if (!match) return false;
        const home = Number(match[1]);
        const total = Number(match[2]);
        if (!Number.isSafeInteger(home) || !Number.isSafeInteger(total) || home > total) return false;
        troops[unit] = home;
        totalTroops[unit] = total;
        return true;
    });
    const trainFetchedAt = Number(snapshot?.fetchedAt || 0);
    const fetchedAt = placeFetchedAt ? Math.min(trainFetchedAt, placeFetchedAt) : trainFetchedAt;
    return { troops: valid ? troops : null, totalTroops: valid ? totalTroops : null, fetchedAt };
}

function getSupportPlannerCacheStatus(groupId) {
    const now = Date.now();
    const stale = [];
    let nextExpiry = null;
    getSupportPlannerGroupVillages(groupId).forEach(function (village) {
        const { troops, fetchedAt } = getSupportPlannerCacheData(village.id);
        const expiry = fetchedAt + TROOP_CACHE_TTL_MS;
        if (!troops || !fetchedAt || now >= expiry) stale.push(village);
        else nextExpiry = nextExpiry === null ? expiry : Math.min(nextExpiry, expiry);
    });
    return { stale, nextExpiry };
}

function getSupportPlannerOrigins(groupId) {
    return getSupportPlannerGroupVillages(groupId).map(function (village) {
        const coords = normalizeMassAttackPlannerCoords(village.coords);
        const [x, y] = coords.split('|');
        const cached = getCachedVillageByCoords(x, y);
        return {
            id: String(village.id), coords, name: cached?.name || village.name || '',
            ...getSupportPlannerCacheData(village.id)
        };
    });
}

function openSupportPlannerPopup() {
    if (supportPlannerPopup) {
        supportPlannerPopup.__reopen();
        return;
    }
    if (typeof SidebarIcons !== 'undefined') SidebarIcons.clearActivity('widget-support-planner-popup');
    injectMassAttackPlannerStyles();
    const saved = loadSupportPlannerInput();
    const backdrop = document.createElement('div');
    backdrop.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:14000';
    const popup = document.createElement('div');
    popup.className = 'popup_style mass-attack-planner-popup support-planner-popup';
    popup.setAttribute('role', 'dialog');
    popup.setAttribute('aria-label', t('supportPlanner.title'));
    const header = document.createElement('div');
    header.className = 'popup_menu';
    header.appendChild(document.createTextNode(t('supportPlanner.title')));
    const close = document.createElement('a');
    close.href = '#';
    close.textContent = t('button.close');
    close.style.marginLeft = '8px';
    header.appendChild(close);
    const content = document.createElement('div');
    content.className = 'popup_content';
    const fields = document.createElement('div');
    fields.className = 'mass-attack-planner-grid';
    const createField = function (label, element) {
        const wrapper = document.createElement('label');
        wrapper.className = 'mass-attack-planner-field';
        const title = document.createElement('span');
        title.textContent = label;
        wrapper.append(title, element);
        return wrapper;
    };
    const targetsInput = document.createElement('textarea');
    targetsInput.rows = 5;
    targetsInput.value = saved.input.targets ?? '';
    fields.appendChild(createField(t('supportPlanner.targets'), targetsInput));
    const group = document.createElement('select');
    const groups = getMassAttackPlannerFillGroups();
    groups.forEach(function (item) {
        const option = document.createElement('option');
        option.value = item.id;
        option.textContent = item.name;
        group.appendChild(option);
    });
    const missingGroup = saved.input.group && !groups.some(item => String(item.id) === saved.input.group);
    if (missingGroup) {
        const option = document.createElement('option');
        option.value = saved.input.group;
        option.textContent = t('supportPlanner.groupUnavailable');
        option.disabled = true;
        group.appendChild(option);
    }
    if (saved.input.group) group.value = saved.input.group;
    const reserveInput = document.createElement('input');
    reserveInput.type = 'number';
    reserveInput.min = '0';
    reserveInput.max = '100';
    reserveInput.step = '1';
    reserveInput.value = saved.input.reserve ?? '0';
    reserveInput.style.width = '65px';
    reserveInput.setAttribute('aria-label', t('supportPlanner.reserve'));
    const settingsRow = document.createElement('div');
    settingsRow.style.cssText = 'display:flex;flex-wrap:wrap;align-items:center;gap:8px 18px';
    const inlineField = function (label, element) {
        const wrapper = document.createElement('label');
        wrapper.style.cssText = 'display:flex;align-items:center;gap:6px;flex-wrap:wrap';
        const title = document.createElement('strong');
        title.textContent = label;
        wrapper.append(title, element);
        return wrapper;
    };
    settingsRow.append(inlineField(t('supportPlanner.group'), group), inlineField(t('supportPlanner.reserve'), reserveInput));
    fields.appendChild(settingsRow);
    const troopLabel = document.createElement('strong');
    troopLabel.textContent = t('supportPlanner.troopsPerDestination');
    fields.appendChild(troopLabel);
    const unitGrid = document.createElement('div');
    unitGrid.className = 'mass-attack-planner-troops-grid';
    const unitInputs = {};
    SUPPORT_PLANNER_UNITS.forEach(function (unit) {
        const control = document.createElement('label');
        control.className = 'mass-attack-planner-troop-control';
        const image = document.createElement('img');
        image.src = `/graphic/unit/unit_${unit}.webp`;
        image.alt = t('supportPlanner.unit.' + unit);
        image.title = image.alt;
        const input = document.createElement('input');
        input.type = 'number';
        input.min = '0';
        input.step = '1';
        input.value = saved.input.troops?.[unit] ?? '0';
        input.setAttribute('aria-label', image.alt);
        unitInputs[unit] = input;
        control.append(image, input);
        unitGrid.appendChild(control);
    });
    fields.appendChild(unitGrid);
    const cacheRow = document.createElement('div');
    cacheRow.className = 'support-planner-cache-row';
    const cacheNotice = document.createElement('div');
    cacheNotice.className = 'support-planner-status support-planner-status-warning';
    cacheNotice.setAttribute('role', 'status');
    cacheRow.appendChild(cacheNotice);
    const actions = document.createElement('div');
    actions.className = 'mass-attack-planner-actions';
    const button = function (key, container = actions) {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'btn';
        item.textContent = t(key);
        container.appendChild(item);
        return item;
    };
    const refresh = button('supportPlanner.refresh', cacheRow);
    refresh.hidden = true;
    const calculate = button('supportPlanner.calculate');
    const send = button('supportPlanner.send');
    send.disabled = true;
    const status = document.createElement('div');
    status.className = 'support-planner-status';
    status.setAttribute('role', 'status');
    const tableWrap = document.createElement('div');
    tableWrap.className = 'support-planner-table-wrap';
    const table = document.createElement('table');
    table.className = 'vis bordered-table';
    table.style.width = '100%';
    const heading = table.createTHead().insertRow();
    const selectHeading = document.createElement('th');
    const selectAll = document.createElement('input');
    selectAll.type = 'checkbox';
    selectAll.setAttribute('aria-label', t('supportPlanner.selectAll'));
    selectHeading.appendChild(selectAll);
    heading.appendChild(selectHeading);
    ['destination', 'origin', 'quantities', 'travelTime', 'status'].forEach(function (key) {
        const th = document.createElement('th');
        th.textContent = t('supportPlanner.' + key);
        heading.appendChild(th);
    });
    const body = table.createTBody();
    tableWrap.appendChild(table);
    const output = document.createElement('textarea');
    output.readOnly = true;
    output.rows = 5;
    const outputField = createField(t('supportPlanner.output'), output);
    const storageNotice = document.createElement('div');
    storageNotice.setAttribute('role', 'status');
    if (saved.error) storageNotice.textContent = t('supportPlanner.storageError');
    if (missingGroup) status.textContent = t('supportPlanner.groupUnavailable');
    content.append(fields, cacheRow, storageNotice, actions, status, tableWrap, outputField);
    popup.append(header, content);
    backdrop.appendChild(popup);
    document.body.appendChild(backdrop);
    supportPlannerPopup = backdrop;
    makeOverlayDraggable(popup, header);
    let unregisterEscape;
    let busy = false;
    let refreshing = false;
    let popupOpen = true;
    let finished = false;
    let plan = [];
    let warning = '';
    let calculatedAt = 0;
    let cacheTimer = null;
    const editable = [targetsInput, group, reserveInput, ...Object.values(unitInputs), refresh, calculate];

    function beginSidebarActivity() {
        if (typeof SidebarIcons === 'undefined') return () => {};
        const finish = SidebarIcons.beginActivity('widget-support-planner-popup');
        return (failed, cancelled = false) => finish(failed, popupOpen, cancelled);
    }

    function setBusy(value, isRefresh = false) {
        busy = value;
        refreshing = value && isRefresh;
        editable.forEach(element => { element.disabled = value || finished; });
        close.style.pointerEvents = value && !refreshing ? 'none' : '';
        render();
    }
    function closePopup() {
        if (busy && !refreshing) return;
        clearTimeout(cacheTimer);
        unregisterEscape?.();
        unregisterEscape = null;
        backdrop.remove();
        popupOpen = false;
        if (!refreshing) supportPlannerPopup = null;
    }
    backdrop.__reopen = function () {
        if (popupOpen) return;
        if (typeof SidebarIcons !== 'undefined') SidebarIcons.clearActivity('widget-support-planner-popup');
        document.body.appendChild(backdrop);
        popupOpen = true;
        unregisterEscape = registerPopupEscapeHandler(closePopup);
        updateCacheNotice();
    };
    close.addEventListener('click', event => { event.preventDefault(); closePopup(); });
    backdrop.addEventListener('mousedown', event => {
        if (event.target === backdrop) closePopup();
    });
    unregisterEscape = registerPopupEscapeHandler(closePopup);
    function invalidate() {
        plan = [];
        body.replaceChildren();
        output.value = '';
        status.textContent = '';
        render();
    }
    function persistInput() {
        const input = {
            targets: targetsInput.value,
            group: group.value,
            reserve: reserveInput.value,
            troops: Object.fromEntries(SUPPORT_PLANNER_UNITS.map(unit => [unit, unitInputs[unit].value]))
        };
        storageNotice.textContent = safeLocalStorageSet(getSupportPlannerStorageKey(), JSON.stringify(input))
            ? '' : t('supportPlanner.storageError');
    }
    [targetsInput, reserveInput, ...Object.values(unitInputs)].forEach(element => {
        const onChange = function () { invalidate(); persistInput(); };
        element.addEventListener('input', onChange);
        element.addEventListener('change', onChange);
    });
    group.addEventListener('change', function () {
        invalidate();
        persistInput();
        updateCacheNotice();
    });
    targetsInput.addEventListener('paste', function (event) {
        const pasted = event.clipboardData?.getData('text/plain');
        if (!pasted || !parseSupportPlannerTargets(pasted).targets.length) return;
        const start = targetsInput.selectionStart;
        const end = targetsInput.selectionEnd;
        const text = targetsInput.value.slice(0, start) + pasted + targetsInput.value.slice(end);
        const parsed = parseSupportPlannerTargets(text);
        event.preventDefault();
        targetsInput.value = parsed.invalidTroops.length ? text : formatSupportPlannerTargets(parsed.targets);
        invalidate();
        persistInput();
        const messages = [];
        if (parsed.duplicates.length) messages.push(t('supportPlanner.duplicates', { villages: parsed.duplicates.join(', ') }));
        if (parsed.ambiguous.length) messages.push(t('supportPlanner.ambiguous', { positions: parsed.ambiguous.join(', ') }));
        if (parsed.invalidTroops.length) messages.push(t('supportPlanner.invalidTroops', { lines: parsed.invalidTroops.join(', ') }));
        status.textContent = messages.join('\n');
    });
    function villageLink(village, isOrigin) {
        const link = document.createElement('a');
        link.textContent = village.name
            ? (village.name.includes(`(${village.coords})`) ? village.name : `${village.name} (${village.coords})`)
            : village.coords;
        link.href = isOrigin
            ? getMassAttackPlannerPlaceUrl(village.id)
            : getVillageLinkBase(game_data.village.id) + 'info_village&id=' + encodeURIComponent(village.id);
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        return link;
    }
    function render() {
        body.replaceChildren();
        if (!plan.length) {
            ['row_a', 'row_b'].forEach(function (className) {
                const row = body.insertRow();
                row.className = className;
                row.setAttribute('aria-hidden', 'true');
                const cell = row.insertCell();
                cell.colSpan = heading.children.length;
                cell.style.height = '20px';
            });
        }
        const eligible = plan.filter(entry => entry.status === 'ready');
        const selected = eligible.filter(entry => entry.selected);
        selectAll.checked = eligible.length > 0 && selected.length === eligible.length;
        selectAll.indeterminate = selected.length > 0 && selected.length < eligible.length;
        selectAll.disabled = busy || finished || !eligible.length;
        send.disabled = busy || finished || !selected.length;
        plan.forEach(function (entry) {
            const allocations = entry.allocations.length ? entry.allocations : [null];
            allocations.forEach(function (allocation, index) {
                const row = body.insertRow();
                if (index === 0) {
                    const selectCell = row.insertCell();
                    selectCell.rowSpan = allocations.length;
                    if (entry.status === 'ready' || entry.status === 'foreignTribe' || entry.status === 'tribeUnknown') {
                        const checkbox = document.createElement('input');
                        checkbox.type = 'checkbox';
                        checkbox.checked = Boolean(entry.selected);
                        checkbox.disabled = busy || finished || entry.status !== 'ready';
                        checkbox.setAttribute('aria-label', t('supportPlanner.selectTarget', { target: entry.target.coords }));
                        checkbox.addEventListener('change', function () {
                            entry.selected = checkbox.checked;
                            render();
                        });
                        selectCell.appendChild(checkbox);
                    }
                    if (entry.target.position) selectCell.append(document.createTextNode(' ' + entry.target.position));
                    const targetCell = row.insertCell();
                    targetCell.rowSpan = allocations.length;
                    if (entry.target.id) targetCell.appendChild(villageLink(entry.target));
                    else targetCell.append(document.createTextNode(entry.target.coords));
                }
                const originCell = row.insertCell();
                if (allocation) originCell.appendChild(villageLink(allocation.origin, true));
                const quantitiesCell = row.insertCell();
                quantitiesCell.textContent = allocation ? SUPPORT_PLANNER_UNITS.map(unit => allocation.troops[unit]).join(' / ') : '-';
                const travelCell = row.insertCell();
                let color = '';
                if (allocation?.travelMs != null) {
                    travelCell.textContent = formatMinutesToTime(allocation.travelMs / 60000);
                    if (allocation.travelMs > 96 * 3600000) color = '#a40000';
                    else if (allocation.travelMs > 48 * 3600000) color = 'rgb(197 85 7)';
                } else travelCell.textContent = '-';
                const statusCell = row.insertCell();
                statusCell.textContent = t('supportPlanner.state.' + (allocation?.status || entry.status));
                if (entry.status === 'foreignTribe' || entry.status === 'tribeUnknown') {
                    row.setAttribute('aria-disabled', 'true');
                    Array.from(row.children).forEach(cell => { cell.style.opacity = '0.5'; });
                } else if (color) {
                    [quantitiesCell, travelCell, statusCell].forEach(function (cell) {
                        cell.style.setProperty('background', color, 'important');
                        cell.style.setProperty('color', '#fff', 'important');
                    });
                }
            });
        });
    }
    selectAll.addEventListener('change', function () {
        plan.filter(entry => entry.status === 'ready').forEach(entry => { entry.selected = selectAll.checked; });
        render();
    });
    function updateOutput() {
        output.value = plan.filter(entry => entry.sent && SUPPORT_PLANNER_UNITS.some(unit => entry.sent[unit]))
            .map(entry => [entry.target.position || entry.target.coords, ...SUPPORT_PLANNER_UNITS.map(unit => entry.sent[unit])].join('/'))
            .join('\n');
    }
    function isBlocked() {
        return Boolean(window.PremiumFeaturesBotProtection?.isActive());
    }
    function updateCacheNotice() {
        clearTimeout(cacheTimer);
        const { stale, nextExpiry } = getSupportPlannerCacheStatus(group.value);
        refresh.hidden = finished || !stale.length;
        cacheRow.hidden = refresh.hidden;
        cacheNotice.textContent = !finished && stale.length ? t('supportPlanner.cacheWarning') : '';
        if (popupOpen && !finished && nextExpiry !== null) {
            cacheTimer = setTimeout(updateCacheNotice, Math.min(2147483647, Math.max(1, nextExpiry - Date.now())));
        }
    }
    updateCacheNotice();
    render();
    refresh.addEventListener('click', async function () {
        invalidate();
        setBusy(true, true);
        const failed = [];
        let finishSidebarActivity = () => {};
        let refreshError = false;
        try {
            const origins = getSupportPlannerCacheStatus(group.value).stale;
            if (!origins.length) {
                status.textContent = t('supportPlanner.refreshDone', { count: 0 });
                return;
            }
            finishSidebarActivity = beginSidebarActivity();
            let completed = 0;
            const updateProgress = () => {
                status.textContent = t('supportPlanner.refreshing', { done: completed, total: origins.length });
            };
            updateProgress();
            await runWithConcurrencyLimit(origins, async function (origin) {
                try {
                    if (isBlocked()) { failed.push(origin.coords); return; }
                    await fetchTrainPage(origin.id);
                    const snapshot = bqGet(TRAIN_TROOP_COUNTS_KEY, origin.id);
                    const missingUnits = snapshot?.counts && Object.keys(snapshot.counts).length
                        && SUPPORT_PLANNER_UNITS.some(unit => (!Array.isArray(game_data?.units) || game_data.units.includes(unit))
                            && snapshot.counts[unit] === undefined);
                    if (missingUnits) {
                        if (isBlocked() || !await fetchAndStoreVillageTroopCounts(origin.id, { mode: 'place' })) {
                            failed.push(origin.coords);
                            return;
                        }
                    }
                    const refreshed = getSupportPlannerCacheData(origin.id);
                    if (!refreshed.troops || !refreshed.fetchedAt) failed.push(origin.coords);
                } catch (error) {
                    console.error('[Support Planner] Troop refresh failed', origin.id, error);
                    failed.push(origin.coords);
                } finally {
                    completed++;
                    updateProgress();
                }
            });
            status.textContent = failed.length
                ? t('supportPlanner.refreshFailed', { villages: failed.join(', ') })
                : t('supportPlanner.refreshDone', { count: origins.length });
        } catch (error) {
            refreshError = true;
            console.error('[Support Planner] Group refresh failed', error);
            status.textContent = t('supportPlanner.error', { detail: error.message });
        } finally {
            finishSidebarActivity(refreshError || failed.length > 0);
            setBusy(false);
            updateCacheNotice();
        }
    });
    calculate.addEventListener('click', async function () {
        invalidate();
        const parsed = parseSupportPlannerTargets(targetsInput.value);
        if (parsed.invalidTroops.length) {
            status.textContent = t('supportPlanner.invalidTroops', { lines: parsed.invalidTroops.join(', ') });
            return;
        }
        if (parsed.targets.length) {
            targetsInput.value = formatSupportPlannerTargets(parsed.targets);
            persistInput();
        }
        const amounts = Object.fromEntries(SUPPORT_PLANNER_UNITS.map(unit => [unit, Number(unitInputs[unit].value)]));
        const reserve = Number(reserveInput.value);
        if (!parsed.targets.length || !SUPPORT_PLANNER_UNITS.some(unit => amounts[unit] > 0)
            || SUPPORT_PLANNER_UNITS.some(unit => !unitInputs[unit].value.trim() || !Number.isSafeInteger(amounts[unit]) || amounts[unit] < 0)
            || !reserveInput.value.trim() || !Number.isInteger(reserve) || reserve < 0 || reserve > 100) {
            status.textContent = t('supportPlanner.invalidInput');
            return;
        }
        setBusy(true);
        const finishSidebarActivity = beginSidebarActivity();
        let calculationFailed = false;
        let calculationCancelled = false;
        status.textContent = t('supportPlanner.calculating');
        try {
            await mapDataHydrationPromise;
            const origins = getSupportPlannerOrigins(group.value);
            if (!origins.length) {
                calculationCancelled = true;
                status.textContent = t('supportPlanner.noOrigins');
                return;
            }
            calculatedAt = Date.now();
            const messages = [];
            if (parsed.duplicates.length) messages.push(t('supportPlanner.duplicates', { villages: parsed.duplicates.join(', ') }));
            if (parsed.ambiguous.length) messages.push(t('supportPlanner.ambiguous', { positions: parsed.ambiguous.join(', ') }));
            const targets = [];
            for (const target of parsed.targets) {
                if (isBlocked()) throw new Error(t('supportPlanner.botBlocked'));
                const village = await resolveSupportPlannerVillage(target.coords);
                if (!village?.id) calculationFailed = true;
                const resolved = { ...target, id: village?.id ? String(village.id) : null, name: village?.name || '' };
                if (resolved.id) resolved.tribeStatus = checkSupportPlannerTribe(resolved);
                targets.push(resolved);
            }
            plan = calculateSupportPlanner(targets, origins.filter(origin => origin.troops && origin.fetchedAt), amounts, reserve);
            const speeds = getMassAttackPlannerUnitSpeeds();
            let missingTravelTime = false;
            plan.forEach(entry => entry.allocations.forEach(allocation => {
                allocation.travelMs = getSupportPlannerTravelMs(allocation.origin, entry.target, allocation.troops, speeds);
                if (allocation.travelMs === null) missingTravelTime = true;
            }));
            if (missingTravelTime) messages.push(t('supportPlanner.travelTimeUnavailable'));
            plan.forEach(entry => { entry.selected = entry.status === 'ready'; });
            warning = messages.join('\n');
            status.textContent = [warning, t('supportPlanner.calculated')].filter(Boolean).join('\n');
            render();
        } catch (error) {
            calculationFailed = true;
            console.error('[Support Planner] Calculation failed', error);
            status.textContent = t('supportPlanner.error', { detail: error.message });
        } finally {
            finishSidebarActivity(calculationFailed, calculationCancelled);
            setBusy(false);
        }
    });
    send.addEventListener('click', async function () {
        const selectedPlan = plan.filter(entry => entry.status === 'ready' && entry.selected);
        if (busy || finished || !selectedPlan.length) return;
        finished = true;
        setBusy(true);
        const finishSidebarActivity = beginSidebarActivity();
        let sendFailed = false;
        const staleOrigins = Array.from(new Map(selectedPlan.flatMap(entry => entry.allocations)
            .map(allocation => [allocation.origin.id, allocation.origin])).values())
            .filter(origin => calculatedAt - origin.fetchedAt < TROOP_CACHE_TTL_MS && Date.now() - origin.fetchedAt >= TROOP_CACHE_TTL_MS);
        if (staleOrigins.length) {
            warning = [warning, t('supportPlanner.cacheWarning')].filter(Boolean).join('\n');
        }
        status.textContent = [warning, t('supportPlanner.sending')].filter(Boolean).join('\n');
        let currentAllocation = null;
        let submissionStarted = false;
        try {
            await mapDataHydrationPromise;
            let sentOrAttempted = false;
            for (const entry of selectedPlan) {
                entry.sent = { spear: 0, sword: 0, heavy: 0 };
                for (const allocation of entry.allocations) {
                    currentAllocation = allocation;
                    submissionStarted = false;
                    if (sentOrAttempted) await wait(0.25);
                    if (isBlocked()) {
                        allocation.status = 'failed';
                        throw new Error(t('supportPlanner.botBlocked'));
                    }
                    const tribeStatus = checkSupportPlannerTribe(entry.target);
                    if (tribeStatus !== 'allowed') {
                        entry.status = tribeStatus;
                        entry.selected = false;
                        throw new Error(t('supportPlanner.tribeCheckStopped', { target: entry.target.coords }));
                    }
                    if (isBlocked()) throw new Error(t('supportPlanner.botBlocked'));
                    allocation.status = 'sending';
                    render();
                    const prepared = await prepareAttackTrain(
                        [{ troops: allocation.troops }], allocation.origin.id, entry.target.id,
                        entry.target.coords, 'support', { minimumRemaining: allocation.reserve }
                    );
                    if (!prepared.success) {
                        allocation.status = 'failed';
                        throw new Error(prepared.detail || prepared.error);
                    }
                    if (isBlocked()) {
                        allocation.status = 'failed';
                        throw new Error(t('supportPlanner.botBlocked'));
                    }
                    bqSet(TROOP_PLACE_FETCHED_AT_KEY, allocation.origin.id, 0);
                    bqSet(TRAIN_TROOP_COUNTS_KEY, allocation.origin.id, null);
                    sentOrAttempted = true;
                    submissionStarted = true;
                    const result = await sendPreparedAttackTrain(prepared);
                    if (!result.success) {
                        allocation.status = 'uncertain';
                        throw new Error(t('supportPlanner.uncertain', { detail: result.detail || result.error }));
                    }
                    allocation.status = 'sent';
                    SUPPORT_PLANNER_UNITS.forEach(unit => { entry.sent[unit] += allocation.troops[unit]; });
                    updateOutput();
                    render();
                }
            }
            status.textContent = [warning, t('supportPlanner.sent')].filter(Boolean).join('\n');
        } catch (error) {
            sendFailed = true;
            console.error('[Support Planner] Sending stopped', error);
            let detail = error.message;
            if (currentAllocation?.status === 'sending') {
                currentAllocation.status = submissionStarted ? 'uncertain' : 'failed';
                if (submissionStarted) detail = t('supportPlanner.uncertain', { detail });
            }
            status.textContent = t('supportPlanner.stopped', { detail });
            render();
        } finally {
            finishSidebarActivity(sendFailed);
            updateOutput();
            setBusy(false);
        }
    });
}
