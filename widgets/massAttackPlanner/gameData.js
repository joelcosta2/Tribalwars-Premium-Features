// Mass Attack Planner game data access: unit speeds, own villages, village groups, place URLs and target id lookup.

function getMassAttackPlannerUnitSpeeds() {
    try {
        return JSON.parse(localStorage.getItem('units_speed') || '{}') || {};
    } catch (error) {
        return {};
    }
}

function getMassAttackPlannerOwnVillages() {
    let villages = [];
    try {
        villages = JSON.parse(localStorage.getItem('villages_info') || '[]');
    } catch (error) {
        villages = [];
    }
    return villages.map(function (village) {
        let id = null;
        try {
            id = new URL(village.url, window.location.origin).searchParams.get('village');
        } catch (error) {
            id = null;
        }
        const coords = village.coords || (String(village.name || '').match(/\((\d{1,3}\|\d{1,3})\)/) || [])[1] || null;
        return id && coords ? { id, coords, name: String(village.name || '') } : null;
    }).filter(Boolean);
}

function getMassAttackPlannerFillGroups() {
    const groups = typeof getOverviewAllGroups === 'function' ? getOverviewAllGroups() : [];
    return [{ id: 'all', name: t('massAttackPlanner.allVillages') }].concat(groups);
}

function getMassAttackPlannerGroupCoords(groupId) {
    const villages = getMassAttackPlannerOwnVillages();
    if (groupId === 'all') return villages.map(village => village.coords);
    const ids = new Set(getOverviewGroupVillageIds(groupId, villages));
    return villages.filter(village => ids.has(village.id)).map(village => village.coords);
}

function getMassAttackPlannerPlaceUrl(originId, targetId) {
    const linkBase = typeof getVillageLinkBase === 'function'
        ? getVillageLinkBase(originId)
        : game_data.link_base_pure.replace(/village=\d+/, 'village=' + originId);
    return linkBase + 'place' + (targetId ? '&target=' + encodeURIComponent(targetId) : '');
}

function resolveMassAttackPlannerTargetId(coords) {
    const normalized = normalizeMassAttackPlannerCoords(coords);
    if (!normalized) return Promise.resolve(null);
    const [x, y] = normalized.split('|');
    if (typeof getCachedVillageByCoords === 'function') {
        try {
            const village = getCachedVillageByCoords(x, y);
            if (village?.id) return Promise.resolve(String(village.id));
        } catch (error) {
            // Fall through to the game's target-selection API.
        }
    }
    if (typeof TribalWars === 'undefined' || typeof TribalWars.get !== 'function') return Promise.resolve(null);
    return new Promise(function (resolve) {
        try {
            TribalWars.get('api', { ajax: 'target_selection', input: normalized, type: 'coord', request_id: Date.now(), limit: 5, offset: 0 }, function (response) {
                const villages = response?.villages || response?.response?.villages || [];
                const village = villages.find(item => normalizeMassAttackPlannerCoords(`${item.x}|${item.y}`) === normalized);
                resolve(village?.id ? String(village.id) : null);
            });
        } catch (error) {
            resolve(null);
        }
    });
}
