const OVERVIEW_DYNAMIC_GROUPS_STORAGE_PREFIX = 'twpf_overview_dynamic_groups_v1';
const OVERVIEW_DYNAMIC_GROUPS_RULES_STORAGE_PREFIX = 'twpf_overview_dynamic_groups_v2';

const OVERVIEW_DYNAMIC_GROUP_DEVELOPED_POINTS = 9000;
const OVERVIEW_DYNAMIC_GROUP_BUILDINGS = [
    'main', 'barracks', 'stable', 'garage', 'snob', 'smith', 'market',
    'wood', 'stone', 'iron', 'storage', 'farm', 'wall', 'hide'
];
const OVERVIEW_DYNAMIC_GROUP_UNITS = [
    'spear', 'sword', 'axe', 'archer', 'spy', 'light', 'marcher', 'heavy', 'ram', 'catapult', 'knight', 'snob'
];
const OVERVIEW_DYNAMIC_GROUP_RESOURCES = ['wood', 'stone', 'iron'];
const OVERVIEW_DYNAMIC_GROUP_NUMBER_OPERATORS = ['>', '>=', '<', '<=', '=', '!='];

/** Presets reproduce the former hardcoded groups; their ids are kept so saved filters keep working. */
const OVERVIEW_DYNAMIC_GROUP_PRESETS = [
    { id: 'dynamic-academy', nameKey: 'overviewVillages.dynamicGroupsAcademy', match: 'all', conditions: [{ field: 'has_academy', op: '=', value: 1 }] },
    { id: 'dynamic-no-academy', nameKey: 'overviewVillages.dynamicGroupsNoAcademy', match: 'all', conditions: [{ field: 'has_academy', op: '=', value: 0 }] },
    { id: 'dynamic-developed', nameKey: 'overviewVillages.dynamicGroupsDeveloped', match: 'all', conditions: [{ field: 'points', op: '>', value: OVERVIEW_DYNAMIC_GROUP_DEVELOPED_POINTS }] },
    { id: 'dynamic-not-developed', nameKey: 'overviewVillages.dynamicGroupsNotDeveloped', match: 'all', conditions: [{ field: 'points', op: '<=', value: OVERVIEW_DYNAMIC_GROUP_DEVELOPED_POINTS }] },
    { id: 'dynamic-noble', nameKey: 'overviewVillages.dynamicGroupsNoble', match: 'all', conditions: [{ field: 'troops_own', param: 'snob', op: '>', value: 0 }] },
    { id: 'dynamic-no-noble', nameKey: 'overviewVillages.dynamicGroupsNoNoble', match: 'all', conditions: [{ field: 'troops_own', param: 'snob', op: '=', value: 0 }] }
];

let overviewDynamicGroupRules = null;
let overviewDynamicGroupEditor = null;

function getOverviewDynamicGroupsScope() {
    const world = game_data?.world || window.location.hostname || 'unknown_world';
    const player = game_data?.player?.id || 'unknown_player';
    return `${world}_${player}`;
}

function getOverviewDynamicGroupsStorageKey() {
    return `${OVERVIEW_DYNAMIC_GROUPS_STORAGE_PREFIX}_${getOverviewDynamicGroupsScope()}`;
}

function getOverviewDynamicGroupsRulesStorageKey() {
    return `${OVERVIEW_DYNAMIC_GROUPS_RULES_STORAGE_PREFIX}_${getOverviewDynamicGroupsScope()}`;
}

function createOverviewDynamicGroupId() {
    return `dynamic-custom-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/* ---------- Field catalog ---------- */

function getOverviewDynamicGroupOperators(field) {
    return field.operators || OVERVIEW_DYNAMIC_GROUP_NUMBER_OPERATORS;
}

function getOverviewDynamicGroupNumber(value) {
    if (value === null || value === undefined || value === '') return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
}

function getOverviewDynamicGroupBuildingLevels(village) {
    const levels = typeof getVillageBuildingLevels === 'function' ? getVillageBuildingLevels(village.id) : null;
    const fetchedAt = typeof bqGet === 'function'
        ? Number(bqGet('village_buildings_fetched_at', village.id) || 0)
        : 0;
    return levels && fetchedAt ? levels : null;
}

function getOverviewDynamicGroupBuildingLevel(village, building) {
    const levels = getOverviewDynamicGroupBuildingLevels(village);
    if (!levels) return null;
    return levels[building] === undefined ? 0 : getOverviewDynamicGroupNumber(levels[building]);
}

function getOverviewDynamicGroupHasAcademy(village) {
    const knownAcademies = typeof getCoinMintingAcademies === 'function' ? getCoinMintingAcademies() : null;
    if (knownAcademies?.has(String(village.id))) return 1;
    const level = getOverviewDynamicGroupBuildingLevel(village, 'snob');
    return level === null ? null : Number(level > 0);
}

function getOverviewDynamicGroupPopulation(village) {
    let used = getOverviewDynamicGroupNumber(village.farmSpaceUsed);
    let total = getOverviewDynamicGroupNumber(village.farmSpaceTotal);
    if ((used === null || total === null) && typeof village.farmText === 'string' && village.farmText.includes('/')) {
        const parts = village.farmText.split('/').map(part => getOverviewDynamicGroupNumber(part.replace(/\D/g, '')));
        used = parts[0];
        total = parts[1];
    }
    return used !== null && total ? { used, total } : null;
}

function getOverviewDynamicGroupStorageCapacity(village) {
    const stored = getOverviewDynamicGroupNumber(village.storageMax);
    if (stored > 0) return stored;
    const level = getOverviewDynamicGroupBuildingLevel(village, 'storage');
    if (!level) return null;
    return Math.min(400000, Math.floor(1000 * Math.pow(1.2296, level - 1)));
}

/** Fill ratio (0-100) of the warehouse for a resource, or the max/min across resources. */
function getOverviewDynamicGroupStoragePercent(village, resource) {
    const snapshot = typeof getVillageResources === 'function' ? getVillageResources(village.id) : null;
    const capacity = getOverviewDynamicGroupStorageCapacity(village);
    if (!snapshot || !capacity) return null;
    const percentages = (resource === 'max' || resource === 'min' ? OVERVIEW_DYNAMIC_GROUP_RESOURCES : [resource])
        .map(name => getOverviewDynamicGroupNumber(snapshot[name]))
        .map(amount => amount === null ? null : amount / capacity * 100);
    if (percentages.some(value => value === null)) return null;
    return resource === 'min' ? Math.min(...percentages) : Math.max(...percentages);
}

function getOverviewDynamicGroupMerchants(village) {
    const merchants = typeof bqGet === 'function' ? bqGet('market_transports', village.id)?.status?.merchants : null;
    const available = getOverviewDynamicGroupNumber(merchants?.available);
    return available === null ? null : { available, total: getOverviewDynamicGroupNumber(merchants.total) };
}

function getOverviewDynamicGroupTroops(village, row, unit) {
    const counts = typeof getOverviewVillagesTroopCounts === 'function'
        ? getOverviewVillagesTroopCounts(village.id)
        : null;
    return getOverviewDynamicGroupNumber(counts?.[row]?.[unit]);
}

/** Continent (K) number from the village coordinates: K = floor(y/100) * 10 + floor(x/100). */
function getOverviewDynamicGroupContinent(village) {
    const match = String(village.coords ?? village.name ?? '').match(/(\d{1,3})\|(\d{1,3})(?!.*\d{1,3}\|\d{1,3})/);
    return match ? Math.floor(Number(match[2]) / 100) * 10 + Math.floor(Number(match[1]) / 100) : null;
}

/**
 * Each field: type ('number' | 'percent' | 'boolean'), optional `params` (select options) and
 * getValue(village, param) returning null when the underlying data is not cached yet.
 */
const OVERVIEW_DYNAMIC_GROUP_FIELDS = {
    points: {
        type: 'number',
        getValue: function (village) {
            const digits = String(village.pointsText ?? village.points ?? '').replace(/\D/g, '');
            return digits ? Number(digits) : null;
        }
    },
    continent: { type: 'number', operators: ['='], getValue: getOverviewDynamicGroupContinent },
    population_percent: {
        type: 'percent',
        getValue: function (village) {
            const population = getOverviewDynamicGroupPopulation(village);
            return population ? population.used / population.total * 100 : null;
        }
    },
    population_free: {
        type: 'number',
        getValue: function (village) {
            const population = getOverviewDynamicGroupPopulation(village);
            return population ? population.total - population.used : null;
        }
    },
    has_academy: { type: 'boolean', getValue: getOverviewDynamicGroupHasAcademy },
    building: {
        type: 'number',
        params: OVERVIEW_DYNAMIC_GROUP_BUILDINGS,
        getValue: getOverviewDynamicGroupBuildingLevel
    },
    storage_percent: {
        type: 'percent',
        params: ['max', 'min'].concat(OVERVIEW_DYNAMIC_GROUP_RESOURCES),
        getValue: getOverviewDynamicGroupStoragePercent
    },
    merchants_available: {
        type: 'number',
        getValue: function (village) { return getOverviewDynamicGroupMerchants(village)?.available ?? null; }
    },
    merchants_percent: {
        type: 'percent',
        getValue: function (village) {
            const merchants = getOverviewDynamicGroupMerchants(village);
            return merchants?.total > 0 ? merchants.available / merchants.total * 100 : null;
        }
    },
    troops_own: {
        type: 'number',
        params: OVERVIEW_DYNAMIC_GROUP_UNITS,
        getValue: function (village, unit) { return getOverviewDynamicGroupTroops(village, 'own', unit); }
    },
    troops_home: {
        type: 'number',
        params: OVERVIEW_DYNAMIC_GROUP_UNITS,
        getValue: function (village, unit) { return getOverviewDynamicGroupTroops(village, 'home', unit); }
    },
    troops_total: {
        type: 'number',
        params: OVERVIEW_DYNAMIC_GROUP_UNITS,
        getValue: function (village, unit) { return getOverviewDynamicGroupTroops(village, 'total', unit); }
    }
};

/* ---------- Evaluation ---------- */

function compareOverviewDynamicGroupValues(actual, op, expected) {
    switch (op) {
        case '>': return actual > expected;
        case '>=': return actual >= expected;
        case '<': return actual < expected;
        case '<=': return actual <= expected;
        case '!=': return actual !== expected;
        default: return actual === expected;
    }
}

/** true/false, or null when the data needed by the condition is not available. */
function evaluateOverviewDynamicCondition(condition, village) {
    const field = OVERVIEW_DYNAMIC_GROUP_FIELDS[condition?.field];
    if (!field) return null;
    const actual = field.getValue(village, condition.param);
    const expected = getOverviewDynamicGroupNumber(condition.value);
    if (actual === null || actual === undefined || expected === null) return null;
    return compareOverviewDynamicGroupValues(actual, condition.op, expected);
}

function evaluateOverviewDynamicGroup(group, village) {
    if (!village || !Array.isArray(group?.conditions) || !group.conditions.length) return null;
    const results = group.conditions.map(condition => evaluateOverviewDynamicCondition(condition, village));
    const decisive = group.match === 'any';
    if (results.includes(decisive)) return decisive;
    return results.includes(null) ? null : !decisive;
}

function getOverviewDynamicGroupMatch(groupId, village) {
    const group = loadOverviewDynamicGroupRules().find(item => item.id === groupId);
    return group ? evaluateOverviewDynamicGroup(group, village) : null;
}

/* ---------- Storage ---------- */

function normalizeOverviewDynamicGroup(raw) {
    if (!raw || typeof raw.id !== 'string') return null;
    const conditions = (Array.isArray(raw.conditions) ? raw.conditions : []).filter(function (condition) {
        const field = OVERVIEW_DYNAMIC_GROUP_FIELDS[condition?.field];
        return field && (field.type === 'boolean' || getOverviewDynamicGroupOperators(field).includes(condition.op));
    }).map(function (condition) {
        const field = OVERVIEW_DYNAMIC_GROUP_FIELDS[condition.field];
        const normalized = {
            field: condition.field,
            op: field.type === 'boolean' ? '=' : condition.op,
            value: getOverviewDynamicGroupNumber(condition.value) ?? 0
        };
        if (field.params) {
            normalized.param = field.params.includes(condition.param) ? condition.param : field.params[0];
        }
        return normalized;
    });
    const group = {
        id: raw.id,
        match: raw.match === 'any' ? 'any' : 'all',
        conditions,
        enabled: raw.enabled === true
    };
    if (typeof raw.name === 'string' && raw.name.trim()) group.name = raw.name.trim();
    else if (typeof raw.nameKey === 'string') group.nameKey = raw.nameKey;
    return group;
}

function migrateOverviewDynamicGroupSettings() {
    let enabledIds = new Set();
    try {
        const stored = JSON.parse(localStorage.getItem(getOverviewDynamicGroupsStorageKey()) || '[]');
        enabledIds = new Set(Array.isArray(stored) ? stored : []);
    } catch (error) { /* no legacy settings */ }
    return OVERVIEW_DYNAMIC_GROUP_PRESETS.map(preset => ({
        ...preset,
        conditions: preset.conditions.map(condition => ({ ...condition })),
        enabled: enabledIds.has(preset.id)
    }));
}

function loadOverviewDynamicGroupRules() {
    if (overviewDynamicGroupRules) return overviewDynamicGroupRules;
    let groups = null;
    try {
        const stored = JSON.parse(localStorage.getItem(getOverviewDynamicGroupsRulesStorageKey()) || 'null');
        if (Array.isArray(stored?.groups)) groups = stored.groups.map(normalizeOverviewDynamicGroup).filter(Boolean);
    } catch (error) { /* fall back to migration */ }
    overviewDynamicGroupRules = groups || migrateOverviewDynamicGroupSettings();
    if (!groups) saveOverviewDynamicGroupRules();
    return overviewDynamicGroupRules;
}

function saveOverviewDynamicGroupRules() {
    localStorage.setItem(
        getOverviewDynamicGroupsRulesStorageKey(),
        JSON.stringify({ groups: loadOverviewDynamicGroupRules() })
    );
}

function getOverviewDynamicGroupName(group) {
    return group.name || (group.nameKey ? t(group.nameKey) : group.id);
}

function getOverviewDynamicGroups() {
    return loadOverviewDynamicGroupRules().map(group => ({ ...group, name: getOverviewDynamicGroupName(group) }));
}

function isOverviewDynamicGroupEnabled(groupId) {
    return loadOverviewDynamicGroupRules().some(group => group.id === String(groupId) && group.enabled);
}

function getOverviewDynamicGroupVillageId(village) {
    if (village?.id) return String(village.id);
    if (!village?.url) return '';
    try {
        return new URL(village.url, window.location.origin).searchParams.get('village') || '';
    } catch (error) {
        return '';
    }
}

function getOverviewDynamicGroupVillageIds(groupId, villages, previousVillageIds) {
    if (!isOverviewDynamicGroupEnabled(groupId)) return [];
    const previousIds = new Set((previousVillageIds || []).map(String));
    return (Array.isArray(villages) ? villages : []).filter(function (village) {
        const id = getOverviewDynamicGroupVillageId(village);
        if (!id) return false;
        const match = getOverviewDynamicGroupMatch(groupId, {
            ...village,
            id,
            pointsText: village.pointsText ?? village.points
        });
        return match === true || (match === null && previousIds.has(id));
    }).map(getOverviewDynamicGroupVillageId);
}

function getOverviewDynamicGroupNavigationVillageIds(groupId, currentVillages, previousVillageIds) {
    try {
        const stored = JSON.parse(localStorage.getItem('villages_info') || '[]');
        const cachedVillages = Array.isArray(stored) ? stored : Object.values(stored || {});
        const villagesById = new Map();
        cachedVillages.concat(Array.isArray(currentVillages) ? currentVillages : []).forEach(function (village) {
            const id = getOverviewDynamicGroupVillageId(village);
            if (!id) return;
            villagesById.set(id, { ...villagesById.get(id), ...village, id });
        });
        (previousVillageIds || []).map(String).forEach(function (id) {
            if (!villagesById.has(id)) villagesById.set(id, { id });
        });
        return getOverviewDynamicGroupVillageIds(groupId, Array.from(villagesById.values()), previousVillageIds);
    } catch (error) {
        return [];
    }
}

/* ---------- UI ---------- */

function getOverviewDynamicGroupParamLabel(fieldId, param) {
    if (fieldId === 'building' || fieldId === 'storage_percent') {
        return t('overviewVillages.dynamicParam.' + param);
    }
    const unitName = typeof getOverviewVillagesTroopMetadata === 'function'
        ? getOverviewVillagesTroopMetadata()?.[param]?.name
        : null;
    return unitName || param;
}

function describeOverviewDynamicCondition(condition) {
    const field = OVERVIEW_DYNAMIC_GROUP_FIELDS[condition.field];
    const label = t('overviewVillages.dynamicField.' + condition.field);
    const param = field?.params ? ` (${getOverviewDynamicGroupParamLabel(condition.field, condition.param)})` : '';
    if (field?.type === 'boolean') {
        return `${label}: ${t(condition.value ? 'overviewVillages.dynamicYes' : 'overviewVillages.dynamicNo')}`;
    }
    return `${label}${param} ${condition.op} ${condition.value}${field?.type === 'percent' ? '%' : ''}`;
}

function createOverviewDynamicGroupSelect(options, selected, onChange) {
    const select = document.createElement('select');
    options.forEach(function (option) {
        const element = document.createElement('option');
        element.value = String(option.value);
        element.textContent = option.label;
        element.selected = String(option.value) === String(selected);
        select.appendChild(element);
    });
    select.addEventListener('change', function () { onChange(select.value); });
    return select;
}

function createOverviewDynamicGroupButton(label, onClick) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn';
    button.textContent = label;
    button.addEventListener('click', onClick);
    return button;
}

function createOverviewDynamicConditionRow(draft, index, rerender) {
    const condition = draft.conditions[index];
    const field = OVERVIEW_DYNAMIC_GROUP_FIELDS[condition.field];
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:6px;align-items:center;margin:4px 0;flex-wrap:wrap;';

    row.appendChild(createOverviewDynamicGroupSelect(
        Object.keys(OVERVIEW_DYNAMIC_GROUP_FIELDS).map(id => ({ value: id, label: t('overviewVillages.dynamicField.' + id) })),
        condition.field,
        function (value) {
            const next = OVERVIEW_DYNAMIC_GROUP_FIELDS[value];
            draft.conditions[index] = {
                field: value,
                op: next.type === 'boolean' ? '=' : getOverviewDynamicGroupOperators(next)[0],
                value: next.type === 'boolean' ? 1 : 0
            };
            if (next.params) draft.conditions[index].param = next.params[0];
            rerender();
        }
    ));

    if (field.params) {
        row.appendChild(createOverviewDynamicGroupSelect(
            field.params.map(param => ({ value: param, label: getOverviewDynamicGroupParamLabel(condition.field, param) })),
            condition.param,
            function (value) { condition.param = value; rerender(); }
        ));
    }

    if (field.type === 'boolean') {
        row.appendChild(createOverviewDynamicGroupSelect(
            [{ value: 1, label: t('overviewVillages.dynamicYes') }, { value: 0, label: t('overviewVillages.dynamicNo') }],
            condition.value,
            function (value) { condition.value = Number(value); rerender(); }
        ));
    } else {
        row.appendChild(createOverviewDynamicGroupSelect(
            getOverviewDynamicGroupOperators(field).map(op => ({ value: op, label: op })),
            condition.op,
            function (value) { condition.op = value; rerender(); }
        ));
        const input = document.createElement('input');
        input.type = 'number';
        input.step = 'any';
        input.style.width = '80px';
        input.value = condition.value;
        input.addEventListener('change', function () {
            condition.value = getOverviewDynamicGroupNumber(input.value) ?? 0;
            rerender();
        });
        row.appendChild(input);
        if (field.type === 'percent') row.appendChild(document.createTextNode('%'));
    }

    row.appendChild(createOverviewDynamicGroupButton('\u2715', function () {
        draft.conditions.splice(index, 1);
        rerender();
    }));
    return row;
}

function renderOverviewDynamicGroupEditor(panel, villages) {
    const draft = overviewDynamicGroupEditor.draft;
    const rerender = function () { renderOverviewManualGroupsPanel(panel, villages); };

    const box = document.createElement('div');
    box.style.cssText = 'margin-top:10px;padding:8px;border:1px solid #c1a264;';

    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.placeholder = t('overviewVillages.dynamicGroupsNamePlaceholder');
    nameInput.value = draft.name || '';
    nameInput.style.width = '240px';
    nameInput.addEventListener('input', function () { draft.name = nameInput.value; });
    box.appendChild(nameInput);

    box.appendChild(document.createTextNode(' '));
    box.appendChild(createOverviewDynamicGroupSelect(
        [
            { value: 'all', label: t('overviewVillages.dynamicMatchAll') },
            { value: 'any', label: t('overviewVillages.dynamicMatchAny') }
        ],
        draft.match,
        function (value) { draft.match = value; rerender(); }
    ));

    draft.conditions.forEach(function (_, index) {
        box.appendChild(createOverviewDynamicConditionRow(draft, index, rerender));
    });

    const preview = document.createElement('p');
    const results = (Array.isArray(villages) ? villages : []).map(function (village) {
        return evaluateOverviewDynamicGroup(draft, {
            ...village,
            id: getOverviewDynamicGroupVillageId(village),
            pointsText: village.pointsText ?? village.points
        });
    });
    preview.textContent = t('overviewVillages.dynamicGroupsPreview', {
        matching: results.filter(value => value === true).length,
        unknown: results.filter(value => value === null).length,
        total: results.length
    });
    box.appendChild(preview);

    const actions = document.createElement('div');
    actions.appendChild(createOverviewDynamicGroupButton(t('overviewVillages.dynamicGroupsAddCondition'), function () {
        draft.conditions.push({ field: 'points', op: '>=', value: 0 });
        rerender();
    }));
    actions.appendChild(document.createTextNode(' '));
    actions.appendChild(createOverviewDynamicGroupButton(t('overviewVillages.dynamicGroupsSave'), function () {
        const normalized = normalizeOverviewDynamicGroup(draft);
        if (!normalized?.name || !normalized.conditions.length) {
            if (typeof UI !== 'undefined' && UI.ErrorMessage) UI.ErrorMessage(t('overviewVillages.dynamicGroupsInvalid'));
            return;
        }
        const groups = loadOverviewDynamicGroupRules();
        const existingIndex = groups.findIndex(group => group.id === normalized.id);
        if (existingIndex >= 0) groups[existingIndex] = normalized;
        else groups.push(normalized);
        saveOverviewDynamicGroupRules();
        overviewDynamicGroupEditor = null;
        if (typeof renderOverviewVillagesGroupMenu === 'function') renderOverviewVillagesGroupMenu();
        rerender();
    }));
    actions.appendChild(document.createTextNode(' '));
    actions.appendChild(createOverviewDynamicGroupButton(t('overviewVillages.dynamicGroupsCancel'), function () {
        overviewDynamicGroupEditor = null;
        rerender();
    }));
    box.appendChild(actions);
    panel.appendChild(box);
}

function startOverviewDynamicGroupEdit(group) {
    overviewDynamicGroupEditor = {
        draft: group
            ? { ...group, name: getOverviewDynamicGroupName(group), conditions: group.conditions.map(condition => ({ ...condition })) }
            : { id: createOverviewDynamicGroupId(), name: '', match: 'all', enabled: true, conditions: [{ field: 'points', op: '>=', value: 0 }] }
    };
}

function deleteOverviewDynamicGroup(group, panel, villages) {
    const groups = loadOverviewDynamicGroupRules();
    groups.splice(groups.findIndex(item => item.id === group.id), 1);
    saveOverviewDynamicGroupRules();
    if (overviewManualGroupsState.groupFilter === group.id) {
        setOverviewManualGroupFilter(panel, villages, '', refreshOverviewVillagesGroupFilter);
        return;
    }
    if (typeof renderOverviewVillagesGroupMenu === 'function') renderOverviewVillagesGroupMenu();
    renderOverviewManualGroupsPanel(panel, villages);
}

function renderOverviewDynamicGroupsPanel(panel, villages) {
    const table = document.createElement('table');
    table.className = 'vis overview_table';
    table.style.width = '100%';

    const header = table.insertRow();
    [
        ['overviewVillages.dynamicGroupsTitle', ''],
        ['overviewVillages.dynamicGroupsRules', ''],
        ['overviewVillages.dynamicGroupsEnabled', '90px'],
        ['overviewVillages.dynamicGroupsActions', '150px']
    ].forEach(function (column) {
        const heading = document.createElement('th');
        heading.textContent = t(column[0]);
        if (column[1]) heading.style.width = column[1];
        header.appendChild(heading);
    });

    const rerender = function () { renderOverviewManualGroupsPanel(panel, villages); };
    getOverviewDynamicGroups().forEach(function (group, index) {
        const row = table.insertRow();
        row.className = 'row_' + (index % 2 ? 'b' : 'a');
        row.insertCell().textContent = group.name;
        row.insertCell().textContent = group.conditions.map(describeOverviewDynamicCondition)
            .join(` ${t(group.match === 'any' ? 'overviewVillages.dynamicOr' : 'overviewVillages.dynamicAnd')} `);

        const enabledCell = row.insertCell();
        enabledCell.style.textAlign = 'center';
        const toggle = document.createElement('input');
        toggle.type = 'checkbox';
        toggle.checked = group.enabled;
        toggle.setAttribute('aria-label', t('overviewVillages.dynamicGroupsToggle', { name: group.name }));
        toggle.addEventListener('change', function () {
            loadOverviewDynamicGroupRules().find(item => item.id === group.id).enabled = toggle.checked;
            saveOverviewDynamicGroupRules();

            if (!toggle.checked && overviewManualGroupsState.groupFilter === group.id) {
                setOverviewManualGroupFilter(panel, villages, '', refreshOverviewVillagesGroupFilter);
                return;
            }

            if (typeof renderOverviewVillagesGroupMenu === 'function') renderOverviewVillagesGroupMenu();
            rerender();
        });
        enabledCell.appendChild(toggle);

        const actionsCell = row.insertCell();
        actionsCell.style.textAlign = 'center';
        actionsCell.appendChild(createOverviewDynamicGroupButton(t('overviewVillages.dynamicGroupsEdit'), function () {
            startOverviewDynamicGroupEdit(loadOverviewDynamicGroupRules().find(item => item.id === group.id));
            rerender();
        }));
        actionsCell.appendChild(document.createTextNode(' '));
        actionsCell.appendChild(createOverviewDynamicGroupButton(t('overviewVillages.dynamicGroupsDuplicate'), function () {
            startOverviewDynamicGroupEdit({ ...group, id: createOverviewDynamicGroupId(), name: group.name + ' (2)', enabled: true });
            rerender();
        }));
        actionsCell.appendChild(document.createTextNode(' '));
        actionsCell.appendChild(createOverviewDynamicGroupButton('\u2715', function () {
            deleteOverviewDynamicGroup(group, panel, villages);
        }));
    });

    panel.appendChild(table);

    if (overviewDynamicGroupEditor) {
        renderOverviewDynamicGroupEditor(panel, villages);
        return;
    }
    const addWrapper = document.createElement('p');
    addWrapper.appendChild(createOverviewDynamicGroupButton(t('overviewVillages.dynamicGroupsNew'), function () {
        startOverviewDynamicGroupEdit(null);
        rerender();
    }));
    panel.appendChild(addWrapper);
}
