const VILLAGE_RESEARCH_FIELD = 'village_research';

function getVillageResearch(villageId) {
    return bqGet(VILLAGE_RESEARCH_FIELD, villageId);
}

function parseVillageResearch(doc) {
    if (doc.querySelector('td.bot-protection-row, #botprotection_quest, .captcha')) {
        blockOnBotProtection();
        throw new Error('Bot protection on smith page');
    }
    if (!doc.querySelector('#tech_list')) throw new Error('Unexpected smith page');
    const source = Array.from(doc.querySelectorAll('script'), script => script.textContent).join('\n');
    const assignment = /BuildingSmith\.techs\s*=\s*(\{)/.exec(source);
    if (!assignment) throw new Error('Missing BuildingSmith.techs');
    const start = assignment.index + assignment[0].length - 1;
    const end = findMatchingDelimiter(source, start, '{', '}');
    if (end < 0) throw new Error('Incomplete BuildingSmith.techs');
    const data = JSON.parse(source.slice(start, end + 1));
    if (!data.available || typeof data.available !== 'object') throw new Error('Invalid smith research data');
    const units = {};
    [data.available, data.unavailable || []].forEach(function (group, groupIndex) {
        Object.entries(group).forEach(function ([key, tech]) {
            if (!tech || typeof tech !== 'object') throw new Error('Invalid smith unit entry');
            const id = tech.id || key;
            if (!/^[a-z_]+$/.test(id)) throw new Error('Invalid research unit id');
            const level = tech.level == null ? null : Number(tech.level);
            if (groupIndex === 0 && level === null) throw new Error('Missing research level for ' + id);
            if (level !== null && (!Number.isInteger(level) || level < 0)) throw new Error('Invalid research level for ' + id);
            const levelAfter = tech.level_after == null ? level : Number(tech.level_after);
            if (levelAfter !== null && (!Number.isInteger(levelAfter) || levelAfter < 0)) throw new Error('Invalid queued research level for ' + id);
            const researching = level !== null && levelAfter > level;
            units[id] = {
                name: tech.name || id,
                level,
                levelAfter,
                status: researching ? 'researching' : (tech.error_level ? 'researched'
                    : (groupIndex === 1 || tech.error_buildings ? 'blocked' : 'available')),
                resourcesMissing: !!tech.error_resources
            };
        });
    });
    if (!Object.keys(units).length) throw new Error('Empty smith research data');
    const fetchedAtMs = Date.now();
    const queue = Object.entries(units).filter(([, tech]) => tech.status === 'researching')
        .map(([unit, tech]) => ({ unit, level: tech.levelAfter }));
    doc.querySelectorAll('#current_research tr').forEach(function (row) {
        const cancel = row.querySelector('.btn-cancel');
        if (!cancel) return;
        const sprite = row.querySelector('.unit_sprite');
        const unit = Object.keys(units).find(id => sprite?.classList.contains(id));
        if (!unit) throw new Error('Unknown smith research queue unit');
        const remaining = row.cells[1]?.textContent.trim() || '';
        if (!/^\d+:[0-5]\d:[0-5]\d$/.test(remaining)) throw new Error('Invalid smith research duration');
        const orderId = cancel.getAttribute('onclick')?.match(/BuildingSmith\.cancel\(\s*(\d+)\s*\)/)?.[1] || null;
        let item = queue.find(entry => entry.unit === unit);
        if (!item) {
            item = { unit, level: null };
            queue.push(item);
        }
        units[unit].status = 'researching';
        item.orderId = orderId;
        item.endTimeMs = fetchedAtMs + timeToMilliseconds(remaining);
    });
    return {
        units,
        multiLevel: Object.values(data.available).some(tech => Number(tech.level_highest) > 1 || Number(tech.level) > 1),
        queue,
        fetchedAtMs
    };
}

async function fetchAndStoreVillageResearch(villageId) {
    const snapshot = parseVillageResearch(await fetchSmithPage(villageId));
    bqSet(VILLAGE_RESEARCH_FIELD, villageId, snapshot);
    return snapshot;
}

function storeVillageResearchActionResponse(villageId, result) {
    const response = result?.response;
    if (typeof response?.current_research !== 'string' || typeof response?.tech_list !== 'string') {
        throw new Error('Missing smith research response fragments');
    }
    if (result.game_data?.village?.id != null && String(result.game_data.village.id) !== String(villageId)) {
        throw new Error('Research response village does not match the requested village');
    }
    const doc = new DOMParser().parseFromString(response.current_research + response.tech_list, 'text/html');
    const snapshot = parseVillageResearch(doc);
    bqSet(VILLAGE_RESEARCH_FIELD, villageId, snapshot);
    return snapshot;
}

function getVillageResearchActionRequest(villageId, action, unit) {
    if (action === 'research') {
        return {
            url: getVillageLinkBase(villageId) + 'smith&ajaxaction=research',
            data: { tech_id: unit, source: String(villageId), h: game_data.csrf }
        };
    }
    if (action === 'cancel') {
        const order = getVillageResearch(villageId)?.queue.find(item => item.unit === unit);
        if (!order?.orderId) return null;
        return {
            url: getVillageLinkBase(villageId) + 'smith&ajaxaction=cancel',
            data: { order_id: order.orderId, source: String(villageId), h: game_data.csrf }
        };
    }
    throw new Error('Unsupported research action: ' + action);
}
