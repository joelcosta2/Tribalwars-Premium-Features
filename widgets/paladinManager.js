// Paladin manager widget: overview of every paladin (level, xp, home village, status, skills) from screen=statue&mode=overview.

var paladinManagerState = {
    popup: null,
    unregisterEscape: null,
    opening: false,
    syncing: false,
    loadToken: 0,
    cache: null,
    expandedIds: new Set(),
    tableBody: null,
    loadingElement: null,
    statusElement: null,
    inventoryShowing: false,
    inventory: null,
    inventoryStarted: false,
    inventoryError: false,
    inventoryContainer: null,
    inventoryToggle: null
};

function getPaladinManagerStorageKey() {
    return 'paladin_manager_' + (game_data?.world || window.location.hostname);
}

function loadPaladinManagerCache() {
    try {
        const stored = JSON.parse(localStorage.getItem(getPaladinManagerStorageKey()) || 'null');
        if (stored && Array.isArray(stored.knights)) {
            return {
                knights: stored.knights,
                skillDefs: stored.skillDefs && typeof stored.skillDefs === 'object' ? stored.skillDefs : {},
                branches: Array.isArray(stored.branches) ? stored.branches : [],
                portraits: stored.portraits && typeof stored.portraits === 'object' ? stored.portraits : {},
                bookCounts: stored.bookCounts && typeof stored.bookCounts === 'object' ? stored.bookCounts : null,
                graphicBase: typeof stored.graphicBase === 'string' ? stored.graphicBase : '',
                fetchedAt: Number(stored.fetchedAt) || 0
            };
        }
    } catch { }
    return { knights: [], skillDefs: {}, branches: [], portraits: {}, bookCounts: null, graphicBase: '', fetchedAt: 0 };
}

function savePaladinManagerCache(cache) {
    try {
        localStorage.setItem(getPaladinManagerStorageKey(), JSON.stringify(cache));
    } catch (error) {
        console.warn('[PaladinManager] Could not save cache', error);
    }
}

async function fetchPaladinManagerInventory() {
    if (!game_data?.village?.id) throw new Error('No village ID');
    return fetchWithRetry429({
        url: TribalWars.buildURL('GET', 'inventory', { ajax: 'get_inventory' }),
        type: 'GET',
        dataType: 'json',
        headers: { 'TribalWars-Ajax': 1 },
        cache: false
    });
}


function escapePaladinManagerHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function extractPaladinManagerJsonCollection(text, start) {
    const open = text[start];
    if (open !== '{' && open !== '[') return null;
    const close = open === '{' ? '}' : ']';
    let depth = 0;
    let inString = false;
    for (let pos = start; pos < text.length; pos++) {
        const ch = text[pos];
        if (inString) {
            if (ch === '\\') pos++;
            else if (ch === '"') inString = false;
        } else if (ch === '"') {
            inString = true;
        } else if (ch === open) {
            depth++;
        } else if (ch === close && --depth === 0) {
            return { json: text.slice(start, pos + 1), end: pos + 1 };
        }
    }
    return null;
}

function extractPaladinManagerJsonObject(text, from) {
    return extractPaladinManagerJsonCollection(text, text.indexOf('{', from));
}

function parsePaladinManagerKnights(scriptText) {
    const marker = /receiveKnightsData\(\s*/.exec(scriptText);
    if (!marker) return null;
    const recruiting = extractPaladinManagerJsonCollection(scriptText, marker.index + marker[0].length);
    if (!recruiting) throw new Error('Missing recruiting knights data');
    const separator = /^\s*,\s*/.exec(scriptText.slice(recruiting.end));
    const active = separator && extractPaladinManagerJsonCollection(scriptText, recruiting.end + separator[0].length);
    if (!active) throw new Error('Missing active knights data');
    return [...Object.values(JSON.parse(recruiting.json)), ...Object.values(JSON.parse(active.json))];
}

function parsePaladinManagerBookCounts(scriptText) {
    const marker = scriptText.indexOf('initTutor(');
    if (marker === -1) return null;
    const extracted = extractPaladinManagerJsonObject(scriptText, marker);
    if (!extracted) throw new Error('Missing tutor data');
    const bookCounts = JSON.parse(extracted.json).book_counts;
    if (!bookCounts || typeof bookCounts !== 'object') {
        throw new Error('Missing skill book counts');
    }
    return bookCounts;
}

/** Reads skills, branch layout and portrait sprites from the BuildingStatue.initImmutables() call. */
function parsePaladinManagerImmutables(scriptText) {
    const empty = { skillDefs: {}, branches: [], portraits: {} };
    const marker = scriptText.indexOf('initImmutables(');
    if (marker === -1) return empty;
    const skillsPart = extractPaladinManagerJsonObject(scriptText, marker);
    const treePart = skillsPart && extractPaladinManagerJsonObject(scriptText, skillsPart.end);
    if (!skillsPart || !treePart) return empty;

    const rawSkills = JSON.parse(skillsPart.json);
    const rawTree = JSON.parse(treePart.json);
    const skillDefs = {};
    Object.values(rawSkills).forEach(skill => {
        skillDefs[skill.id] = {
            name: String(skill.name || ''),
            description: String(skill.description || ''),
            levelDescriptions: skill.level_descriptions || {},
            levelMax: Number(skill.level_max) || 4
        };
    });
    const branches = (rawTree.branches || []).map(branch => ({
        name: String(branch.name || ''),
        color: String(branch.color || ''),
        skillIds: Object.values(branch.node_map || {})
            .sort((a, b) => a.depth - b.depth)
            .map(node => node.skill_id),
        nodes: branch.node_map || {},
        tierRequirements: rawTree.tier_requirements || {}
    }));
    return { skillDefs, branches, portraits: parsePaladinManagerPortraits(scriptText, treePart.end) };
}

/** Portraits are the sixth initImmutables argument, after the tier list and two settings objects. */
function parsePaladinManagerPortraits(scriptText, afterTreeIndex) {
    let cursor = afterTreeIndex;
    let portraitsPart = null;
    for (let argument = 0; argument < 3; argument++) {
        portraitsPart = extractPaladinManagerJsonObject(scriptText, cursor);
        if (!portraitsPart) return {};
        cursor = portraitsPart.end;
    }
    const portraits = {};
    try {
        Object.values(JSON.parse(portraitsPart.json)).forEach(portrait => {
            const mini = portrait?.image_mini;
            if (!mini?.atlas_src) return;
            portraits[portrait.id] = {
                atlasSrc: String(mini.atlas_src),
                width: Number(mini.width) || 120,
                atlasWidth: Number(mini.atlas_width) || 120,
                atlasHeight: Number(mini.atlas_height) || 0,
                positionX: Number(mini.position_x) || 0,
                positionY: Number(mini.position_y) || 0
            };
        });
    } catch (error) {
        console.warn('[PaladinManager] Could not parse portraits', error);
    }
    return portraits;
}

function normalizePaladinManagerKnight(raw) {
    const skills = {};
    Object.values(raw.skills || {}).forEach(skill => { skills[skill.id] = Number(skill.level) || 0; });
    const home = raw.home_village;
    return {
        id: String(raw.id),
        name: String(raw.name || ''),
        portraitId: Number(raw.portrait_id) || 0,
        level: Number(raw.level) || 0,
        xp: { progress: Number(raw.xp?.progress) || 0, goal: Number(raw.xp?.goal) || 0 },
        skillPoints: Number(raw.skill_points) || 0,
        home: home ? { id: String(home.id), name: String(home.display_name || home.name || home.id) } : null,
        activity: {
            type: String(raw.activity?.type || ''),
            description: String(raw.activity?.description || ''),
            finishTime: Number(raw.activity?.finish_time) || 0
        },
        skills,
        branchInvestments: (raw.branch_investments || []).map(entry => ({
            name: String(entry.branch_name || ''),
            points: Number(entry.points) || 0
        }))
    };
}

/** Returns parsed data from a statue overview page, or null when the page carries no knight data. */
function parsePaladinManagerPage(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const scripts = Array.from(doc.querySelectorAll('script')).map(script => script.textContent);
    const knightsScript = scripts.find(text => text.includes('receiveKnightsData('));
    if (!knightsScript) return null;

    let rawKnights;
    try {
        rawKnights = parsePaladinManagerKnights(knightsScript);
    } catch (error) {
        console.warn('[PaladinManager] Could not parse knights data', error);
        return null;
    }
    if (!rawKnights) return null;

    let immutables = { skillDefs: {}, branches: [], portraits: {} };
    const immutablesScript = scripts.find(text => text.includes('initImmutables('));
    if (immutablesScript) {
        try {
            immutables = parsePaladinManagerImmutables(immutablesScript);
        } catch (error) {
            console.warn('[PaladinManager] Could not parse skill definitions', error);
        }
    }

    let bookCounts = null;
    const tutorScript = scripts.find(text => text.includes('initTutor('));
    if (tutorScript) {
        try {
            bookCounts = parsePaladinManagerBookCounts(tutorScript);
        } catch (error) {
            console.warn('[PaladinManager] Could not parse skill book counts', error);
        }
    }

    // The knight cards are rendered client-side, so the fetched HTML usually has no img.frame.
    const frameSrc = doc.querySelector('img.frame')?.getAttribute('src') || '';
    const pageGraphicBase = typeof image_base !== 'undefined' ? String(image_base).replace(/\/+$/, '') : '';
    const graphicBase = frameSrc.includes('/knight/') ? frameSrc.replace(/\/+knight\/.*$/, '') : pageGraphicBase;

    return {
        knights: rawKnights.map(normalizePaladinManagerKnight),
        skillDefs: immutables.skillDefs,
        branches: immutables.branches,
        portraits: immutables.portraits,
        bookCounts,
        graphicBase
    };
}

async function fetchPaladinManagerOverview(villageId) {
    const html = await fetchWithRetry429({
        url: getVillageLinkBase(villageId) + 'statue&mode=overview',
        type: 'GET',
        dataType: 'html',
        cache: false
    });
    return parsePaladinManagerPage(html);
}

/** Tries the current village first, then the home village of a cached paladin (it has a statue). */
async function loadPaladinManagerData(cache) {
    const candidates = [String(game_data.village.id)];
    const cachedHomeId = cache.knights.find(knight => knight.home)?.home.id;
    if (cachedHomeId && !candidates.includes(cachedHomeId)) candidates.push(cachedHomeId);

    let networkFailed = false;
    for (const villageId of candidates) {
        try {
            const data = await fetchPaladinManagerOverview(villageId);
            if (data) return data;
        } catch (error) {
            networkFailed = true;
            console.warn('[PaladinManager] Could not load statue overview for village', villageId, error);
        }
    }
    throw new Error(t(networkFailed ? 'paladinManager.errorLoad' : 'paladinManager.noStatue'));
}

function setPaladinManagerLoading(isLoading) {
    const loading = paladinManagerState.loadingElement;
    if (!loading) return;
    loading.style.display = isLoading ? 'inline-flex' : 'none';
    loading.setAttribute('aria-busy', String(isLoading));
}

function setPaladinManagerStatus(text) {
    if (paladinManagerState.statusElement) paladinManagerState.statusElement.textContent = text || '';
}

function formatPaladinManagerRemaining(untilMs) {
    const total = Math.max(0, Math.ceil((untilMs - Date.now()) / 1000));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = total % 60;
    return hours + ':' + String(minutes).padStart(2, '0') + ':' + String(seconds).padStart(2, '0');
}

function createPaladinManagerLevelBadge(level, graphicBase) {
    const badge = document.createElement('span');
    badge.className = 'level';
    const background = document.createElement('span');
    background.className = 'background';
    const value = document.createElement('span');
    value.className = 'value';
    value.textContent = String(level);
    badge.append(background, value);
    if (graphicBase) {
        const frame = document.createElement('img');
        frame.className = 'frame';
        frame.src = graphicBase + '/knight/level_frame.png';
        badge.appendChild(frame);
    }
    return badge;
}

function createPaladinManagerPortrait(knight, cache) {
    const portrait = cache.portraits[knight.portraitId];
    if (!portrait || !cache.graphicBase) return null;
    const size = 24;
    const scale = size / portrait.width;
    const icon = document.createElement('span');
    icon.className = 'paladin-manager-portrait';
    icon.style.backgroundImage = 'url("' + cache.graphicBase + '/' + portrait.atlasSrc + '")';
    icon.style.backgroundSize = (portrait.atlasWidth * scale) + 'px ' + (portrait.atlasHeight * scale) + 'px';
    icon.style.backgroundPosition = (-portrait.positionX * scale) + 'px ' + (-portrait.positionY * scale) + 'px';
    return icon;
}

function createPaladinManagerStatusIcon(activity) {
    const icon = document.createElement('span');
    icon.className = 'paladin-manager-status';
    if (activity.type === 'home') {
        icon.classList.add('paladin-manager-status-home');
    } else if (activity.type === 'training') {
        const image = document.createElement('img');
        image.src = 'https://media.innogamescdn.com/TribalWars/emoji/1f4a4.png';
        image.alt = '';
        icon.appendChild(image);
    } else if (/attack/i.test(activity.type) || /atac/i.test(activity.description)) {
        const image = document.createElement('img');
        image.src = '/graphic/command/attack.webp';
        image.alt = '';
        icon.appendChild(image);
    } else if (/mov|travel|reloc|transfer|march|outgoing/i.test(activity.type)) {
        const image = document.createElement('img');
        image.src = 'https://dsbr.innogamescdn.com/asset/c5dfbf0e/graphic/overview/trader/outgoing.webp';
        image.alt = '';
        icon.appendChild(image);
    } else {
        icon.textContent = '•';
    }
    return icon;
}

function attachPaladinManagerStatusTooltip(icon, knight) {
    attachLiveTooltip(icon, () => {
        const activity = knight.activity;
        icon.setAttribute('data-title', escapePaladinManagerHtml(activity.description || t('common.unknown')));
        const lines = [];
        if (knight.home) lines.push(escapePaladinManagerHtml(knight.home.name));
        if (activity.finishTime) lines.push(formatPaladinManagerRemaining(activity.finishTime * 1000));
        icon.setAttribute('data-tooltip-tpl', lines.join('<br>'));
    }, { live: Boolean(knight.activity.finishTime) });
}

function createPaladinManagerSkill(skillId, level, def, graphicBase, locked = false, learnable = false) {
    const wrapper = document.createElement('span');
    wrapper.className = 'paladin-manager-skill';
    if (learnable) wrapper.classList.add('paladin-manager-skill-learnable');
    if (graphicBase) {
        const icon = document.createElement('img');
        icon.src = graphicBase + '/knight/skills/' + (locked ? 'gray/' : '') + skillId + '.png';
        icon.alt = '';
        wrapper.appendChild(icon);
    }
    if (!locked) {
        const levelLabel = document.createElement('span');
        levelLabel.className = 'paladin-manager-skill-level';
        if (def && level === def.levelMax) {
            levelLabel.classList.add('paladin-manager-skill-level-max');
        }
        levelLabel.textContent = String(level);
        wrapper.appendChild(levelLabel);
    }
    if (def) {
        const currentEffects = def.levelDescriptions?.[level] || [];
        const status = locked ? t('paladinManager.skillLocked') : learnable ? t('paladinManager.skillLearnable') : '';
        wrapper.tabIndex = 0;
        wrapper.setAttribute('aria-label', def.name + (locked ? '' : ' (' + level + ')') + (status ? ' - ' + status : ''));
        wrapper.setAttribute('data-title', escapePaladinManagerHtml(def.name));
        wrapper.setAttribute('data-tooltip-tpl', [def.description].concat(currentEffects, status ? [status] : []).map(escapePaladinManagerHtml).join('<br>'));
        wrapper.addEventListener('mouseenter', () => toggleTooltip(wrapper, true));
        wrapper.addEventListener('mouseleave', () => toggleTooltip(wrapper, false));
        wrapper.addEventListener('focus', () => toggleTooltip(wrapper, true));
        wrapper.addEventListener('blur', () => toggleTooltip(wrapper, false));
    }
    return wrapper;
}

function appendPaladinManagerDetailLine(container, label, content) {
    const line = document.createElement('div');
    line.className = 'paladin-manager-detail-line';
    const strong = document.createElement('strong');
    strong.textContent = label + ' ';
    line.appendChild(strong);
    line.append(content);
    container.appendChild(line);
    return line;
}

function renderPaladinManagerDetails(knight, cache) {
    const container = document.createElement('div');
    container.className = 'paladin-manager-details';

    const xpPercent = knight.xp.goal > 0 ? Math.min(100, Math.floor(knight.xp.progress / knight.xp.goal * 100)) : 0;
    const xpWrap = document.createElement('span');
    xpWrap.className = 'paladin-manager-xp';
    const xpFill = document.createElement('span');
    xpFill.className = 'paladin-manager-xp-fill';
    xpFill.style.width = xpPercent + '%';
    const xpText = document.createElement('span');
    xpText.className = 'paladin-manager-xp-text';
    xpText.textContent = knight.xp.progress.toLocaleString() + ' / ' + knight.xp.goal.toLocaleString() + ' XP (' + xpPercent + '%)';
    xpWrap.append(xpFill, xpText);
    appendPaladinManagerDetailLine(container, t('paladinManager.xp'), xpWrap);

    const skillIds = Object.keys(cache.skillDefs);
    const knownIds = Object.keys(knight.skills).filter(id => knight.skills[id] > 0);
    const branches = cache.branches.length
        ? cache.branches
        : [{ name: '', color: '', skillIds: skillIds.length ? skillIds : knownIds }];
    if (!branches.some(branch => branch.skillIds.length)) {
        const none = document.createElement('div');
        none.className = 'paladin-manager-detail-line';
        none.textContent = t('paladinManager.skillsUnavailable');
        container.appendChild(none);
        return container;
    }

    branches.forEach(branch => {
        if (!branch.skillIds.length) return;
        const row = document.createElement('div');
        row.className = 'paladin-manager-branch';
        const label = document.createElement('span');
        label.className = 'paladin-manager-branch-label';
        if (branch.color) label.style.borderLeftColor = branch.color;
        const invested = knight.branchInvestments.find(entry => entry.name === branch.name)?.points;
        label.textContent = branch.name + (invested !== undefined ? ' (' + invested + ')' : '');
        row.appendChild(label);
        branch.skillIds.forEach(id => {
            const node = branch.nodes?.[id];
            const requiredLevel = node && branch.tierRequirements?.[Number(node.depth) + 1];
            const parent = node?.parent_id != null ? branch.nodes[node.parent_id] : null;
            const locked = Boolean(node && (
                (requiredLevel != null && knight.level < Number(requiredLevel)) ||
                (parent && !knight.skills[parent.skill_id])
            ));
            const level = knight.skills[id] || 0;
            const def = cache.skillDefs[id];
            const learnable = Boolean(node && (node.parent_id == null || parent) && requiredLevel != null && def && !locked &&
                level < def.levelMax && knight.skillPoints > 0 && Number(cache.bookCounts?.[id]) > 0);
            row.appendChild(createPaladinManagerSkill(id, level, def, cache.graphicBase, locked, learnable));
        });
        container.appendChild(row);
    });
    return container;
}

function renderPaladinManagerInventory(inventory) {
    const container = document.createElement('div');
    container.className = 'paladin-manager-inventory';

    if (!inventory.skills || inventory.skills.length === 0) {
        const empty = document.createElement('div');
        empty.textContent = t('paladinManager.noInventorySkills');
        container.appendChild(empty);
        return container;
    }

    const branches = paladinManagerState.cache?.branches || [];
    const remaining = inventory.skills.slice();
    const groups = branches.map(branch => {
        const skills = [];
        branch.skillIds.forEach(id => {
            for (let index = 0; index < remaining.length;) {
                if (String(remaining[index].skillId) === String(id)) {
                    skills.push(remaining.splice(index, 1)[0]);
                } else index++;
            }
        });
        return { name: branch.name, color: branch.color, skills };
    }).filter(group => group.skills.length);
    if (remaining.length) groups.push({ name: t('paladinManager.otherSkills'), skills: remaining });

    groups.forEach(group => {
        const section = document.createElement('div');
        section.className = 'paladin-manager-inventory-group';
        if (group.name) {
            section.setAttribute('role', 'group');
            section.setAttribute('aria-label', group.name);
        }
        if (group.color) section.style.borderColor = group.color;
        const label = document.createElement('div');
        label.className = 'paladin-manager-inventory-label';
        label.textContent = group.name;
        section.appendChild(label);
        const items = document.createElement('div');
        items.className = 'paladin-manager-inventory-items';
        group.skills.forEach(skill => {
            const itemWrapper = document.createElement('div');
            itemWrapper.className = 'paladin-manager-inventory-item';

            const img = document.createElement('img');
            if (skill.src) img.src = skill.src;
            img.alt = skill.title || '';
            img.setAttribute('data-title', escapePaladinManagerHtml(skill.title || ''));
            img.addEventListener('mouseenter', () => toggleTooltip(img, true));
            img.addEventListener('mouseleave', () => toggleTooltip(img, false));
            if (skill.title) {
                img.tabIndex = 0;
                img.addEventListener('focus', () => toggleTooltip(img, true));
                img.addEventListener('blur', () => toggleTooltip(img, false));
            }

            if (skill.src) itemWrapper.appendChild(img);
            else itemWrapper.textContent = skill.title;

            if (skill.count > 1) {
                const countBadge = document.createElement('div');
                countBadge.className = 'paladin-manager-inventory-count';
                countBadge.textContent = skill.count;
                itemWrapper.appendChild(countBadge);
            }

            items.appendChild(itemWrapper);
        });
        section.appendChild(items);
        container.appendChild(section);
    });

    return container;
}

function parsePaladinManagerInventory(data) {
    if (data?.error || data?.redirect || (data?.bot_protect && typeof BotProtect !== 'undefined' && BotProtect.isForced(data.bot_protect))) {
        throw new Error('Inventory request rejected by the game');
    }
    const response = data?.response ?? data;
    if (!response?.inventory || typeof response.inventory !== 'object') {
        throw new Error('Unexpected inventory response');
    }

    const skills = [];

    if (Array.isArray(response.inventory)) {
        response.inventory.forEach(item => {
            if (!item.image || !item.image.includes('knight_skill_')) return;
            skills.push({
                id: String(item.id || ''),
                skillId: item.skill_id ?? item.image.match(/knight_skill_(\d+)\./)?.[1],
                title: String(item.name || ''),
                src: String(item.image || ''),
                count: Number(item.count) || 0
            });
        });
    } else {
        if (!response.data || typeof response.data !== 'object') throw new Error('Missing inventory item data');
        Object.entries(response.inventory).forEach(([itemKey, ownedItem]) => {
            if (!ownedItem || typeof ownedItem !== 'object') throw new Error('Invalid inventory item: ' + itemKey);
            if (String(ownedItem.item_id) !== '201') return;
            const metadata = response.data[itemKey];
            if (!metadata || typeof metadata !== 'object') {
                throw new Error('Missing metadata for inventory item: ' + itemKey);
            }
            let skillId;
            if (ownedItem.instance_data) {
                try {
                    const instance = typeof ownedItem.instance_data === 'string'
                        ? JSON.parse(ownedItem.instance_data) : ownedItem.instance_data;
                    skillId = instance?.skill_id;
                } catch (error) {
                    console.warn('[PaladinManager] Invalid item instance data:', itemKey, error);
                }
            }
            let image = String(metadata.image || '');
            if (skillId == null) skillId = image.match(/knight_skill_(\d+)\./)?.[1];
            if (!image && /^\d+$/.test(String(skillId))) image = 'knight_skill_' + skillId + '.webp';
            const graphicBase = (typeof image_base !== 'undefined' ? String(image_base) : paladinManagerState.cache?.graphicBase || '/graphic').replace(/\/+$/, '');
            if (image && !/^(?:https?:)?\/\//i.test(image) && !image.startsWith('/')) {
                image = graphicBase + '/' + (image.startsWith('items/') ? '' : 'items/') + image;
            }
            skills.push({
                id: itemKey,
                skillId,
                title: String(metadata.name || paladinManagerState.cache?.skillDefs?.[skillId]?.name || itemKey),
                src: image,
                count: Number(ownedItem.amount) || 0
            });
        });
    }
    return { skills, fetchedAt: Date.now() };
}

function updatePaladinManagerInventory() {
    const container = paladinManagerState.inventoryContainer;
    if (!container) return;
    if (paladinManagerState.inventory) {
        container.replaceChildren(renderPaladinManagerInventory(paladinManagerState.inventory));
    } else {
        const message = document.createElement('div');
        message.textContent = t(paladinManagerState.inventoryError ? 'paladinManager.errorInventory' : 'common.loading');
        container.replaceChildren(message);
    }
}

function startPaladinManagerInventory() {
    if (paladinManagerState.inventoryStarted) return;
    paladinManagerState.inventoryStarted = true;
    fetchPaladinManagerInventory().then(parsePaladinManagerInventory).then(inventory => {
        paladinManagerState.inventory = inventory;
        updatePaladinManagerInventory();
    }).catch(error => {
        console.warn('[PaladinManager] Could not load inventory', error);
        paladinManagerState.inventoryError = true;
        updatePaladinManagerInventory();
    });
}

function togglePaladinManagerInventory() {
    if (!paladinManagerState.inventoryContainer) return;
    paladinManagerState.inventoryShowing = !paladinManagerState.inventoryShowing;
    paladinManagerState.inventoryContainer.style.display = paladinManagerState.inventoryShowing ? 'block' : 'none';
    paladinManagerState.inventoryToggle.setAttribute('aria-expanded', String(paladinManagerState.inventoryShowing));
}

function renderPaladinManagerTable() {
    const body = paladinManagerState.tableBody;
    const cache = paladinManagerState.cache;
    if (!body || !cache) return;
    body.replaceChildren();

    if (!cache.knights.length) {
        const row = body.insertRow();
        const cell = row.insertCell();
        cell.colSpan = 5;
        cell.textContent = t('paladinManager.noKnights');
        return;
    }

    const knights = cache.knights.slice().sort((a, b) => b.level - a.level || a.name.localeCompare(b.name));
    knights.forEach((knight, index) => {
        const row = body.insertRow();
        row.className = 'paladin-manager-row ' + (index % 2 === 0 ? 'row_a' : 'row_b');

        const nameCell = row.insertCell();
        nameCell.className = 'paladin-manager-name';
        const expand = document.createElement('button');
        expand.type = 'button';
        expand.className = 'paladin-manager-expand';
        const arrow = document.createElement('span');
        arrow.className = 'paladin-manager-arrow';
        arrow.setAttribute('aria-hidden', 'true');
        expand.appendChild(arrow);
        const portraitIcon = createPaladinManagerPortrait(knight, cache);
        if (portraitIcon) expand.appendChild(portraitIcon);
        expand.append(knight.name);
        nameCell.appendChild(expand);

        const levelCell = row.insertCell();
        levelCell.className = 'center paladin-manager-level-cell';
        levelCell.setAttribute('data-label', t('paladinManager.level'));
        levelCell.appendChild(createPaladinManagerLevelBadge(knight.level, cache.graphicBase));

        const villageCell = row.insertCell();
        villageCell.className = 'paladin-manager-village';
        villageCell.setAttribute('data-label', t('paladinManager.village'));
        if (knight.home) {
            const link = document.createElement('a');
            link.href = getVillageLinkBase(knight.home.id) + 'statue&mode=resident';
            link.textContent = knight.home.name;
            link.addEventListener('click', event => event.stopPropagation());
            villageCell.appendChild(link);
        }

        const pointsCell = row.insertCell();
        pointsCell.className = 'center paladin-manager-points';
        pointsCell.setAttribute('data-label', t('paladinManager.skillPoints'));
        pointsCell.textContent = String(knight.skillPoints);

        const statusCell = row.insertCell();
        statusCell.className = 'center paladin-manager-status-cell';
        statusCell.setAttribute('data-label', t('paladinManager.statusHeader'));
        const statusIcon = createPaladinManagerStatusIcon(knight.activity);
        attachPaladinManagerStatusTooltip(statusIcon, knight);
        statusCell.appendChild(statusIcon);
        const detailRow = body.insertRow();
        detailRow.className = 'paladin-manager-detail-row';
        detailRow.id = 'paladin-manager-details-' + index;
        expand.setAttribute('aria-controls', detailRow.id);
        const detailCell = detailRow.insertCell();
        detailCell.colSpan = 5;
        detailCell.appendChild(renderPaladinManagerDetails(knight, cache));

        const applyExpanded = expanded => {
            detailRow.style.display = expanded ? '' : 'none';
            row.classList.toggle('is-expanded', expanded);
            arrow.textContent = expanded ? '▾' : '▸';
            expand.setAttribute('aria-expanded', String(expanded));
        };
        applyExpanded(paladinManagerState.expandedIds.has(knight.id));
        row.addEventListener('click', () => {
            const expanded = !paladinManagerState.expandedIds.has(knight.id);
            if (expanded) paladinManagerState.expandedIds.add(knight.id);
            else paladinManagerState.expandedIds.delete(knight.id);
            applyExpanded(expanded);
        });
    });
}

async function refreshPaladinManagerData(loadToken) {
    if (paladinManagerState.syncing) return;
    paladinManagerState.syncing = true;
    setPaladinManagerStatus('');
    setPaladinManagerLoading(true);
    try {
        const data = await loadPaladinManagerData(paladinManagerState.cache);
        if (paladinManagerState.loadToken !== loadToken) return;
        paladinManagerState.cache = {
            knights: data.knights,
            skillDefs: Object.keys(data.skillDefs).length ? data.skillDefs : paladinManagerState.cache.skillDefs,
            branches: data.branches.length ? data.branches : paladinManagerState.cache.branches,
            portraits: Object.keys(data.portraits).length ? data.portraits : paladinManagerState.cache.portraits,
            bookCounts: data.bookCounts,
            graphicBase: data.graphicBase || paladinManagerState.cache.graphicBase,
            fetchedAt: Date.now()
        };
        savePaladinManagerCache(paladinManagerState.cache);
        renderPaladinManagerTable();
        updatePaladinManagerInventory();
    } catch (error) {
        if (paladinManagerState.loadToken === loadToken) setPaladinManagerStatus(error.message || t('paladinManager.errorLoad'));
    } finally {
        if (paladinManagerState.loadToken === loadToken) {
            paladinManagerState.syncing = false;
            setPaladinManagerLoading(false);
        }
    }
}

function closePaladinManagerPopup() {
    paladinManagerState.loadToken++;
    paladinManagerState.syncing = false;
    if (paladinManagerState.unregisterEscape) {
        paladinManagerState.unregisterEscape();
        paladinManagerState.unregisterEscape = null;
    }
    paladinManagerState.popup?.remove();
    paladinManagerState.popup = null;
    paladinManagerState.tableBody = null;
    paladinManagerState.loadingElement = null;
    paladinManagerState.statusElement = null;
    paladinManagerState.inventoryShowing = false;
    paladinManagerState.inventoryContainer = null;
    paladinManagerState.inventoryToggle = null;
}

async function openPaladinManagerPopup() {
    const shortcutSetting = settings_cookies.general.show__widget_popup_shortcuts;
    if (shortcutSetting?.paladinManager === false) return;
    if (paladinManagerState.opening) return;
    if (paladinManagerState.popup) { closePaladinManagerPopup(); return; }
    paladinManagerState.opening = true;
    try {
        const backdrop = document.createElement('div');
        backdrop.className = 'paladin-manager-overlay-backdrop';
        backdrop.style.cssText = 'position:fixed; top:0; left:0; width:100%; height:100%; background:rgba(0,0,0,0.5); z-index:20001; display:block;';

        const popup = document.createElement('div');
        popup.className = 'popup_style paladin-manager-popup';
        popup.style.cssText = 'position:fixed; top:50%; left:50%; transform:translate(-50%,-50%); width:760px; max-width:95vw; max-height:85vh; overflow-y:auto; z-index:20002; display:block;';

        const header = document.createElement('div');
        header.className = 'popup_menu paladin-manager-header';
        header.style.cssText = 'font-size:15px; font-weight:bold; display:flex; align-items:center;';
        header.appendChild(document.createTextNode(t('paladinManager.title')));
        const refresh = document.createElement('a');
        refresh.href = '#';
        refresh.className = 'paladin-manager-refresh';
        refresh.textContent = t('paladinManager.refresh');
        const inventoryToggle = document.createElement('div');
        inventoryToggle.className = 'paladin-manager-inventory-toggle';
        inventoryToggle.setAttribute('role', 'button');
        inventoryToggle.tabIndex = 0;
        inventoryToggle.textContent = t('paladinManager.inventory');
        inventoryToggle.setAttribute('aria-expanded', 'false');
        inventoryToggle.setAttribute('aria-controls', 'paladin-manager-inventory');
        inventoryToggle.onclick = togglePaladinManagerInventory;
        inventoryToggle.onkeydown = event => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                togglePaladinManagerInventory();
            }
        };
        const loading = document.createElement('span');
        loading.style.cssText = 'display:none; align-items:center; margin-left:5px; flex-shrink:0;';
        loading.setAttribute('aria-label', t('common.loading'));
        const loadingImage = document.createElement('img');
        loadingImage.src = 'https://dsbr.innogamescdn.com/asset/d624386d/graphic/loading2.gif';
        loadingImage.alt = '';
        loading.appendChild(loadingImage);
        const close = document.createElement('a');
        close.href = '#';
        close.textContent = t('button.close');
        close.style.cssText = 'cursor:pointer; font-weight:bold; text-decoration:none; margin-left:auto; padding-left:10px; flex-shrink:0;';
        close.onclick = event => { event.preventDefault(); closePaladinManagerPopup(); };
        header.append(refresh, loading, close);

        const content = document.createElement('div');
        content.className = 'popup_content';
        content.style.cssText = 'padding:10px;';
        const inventoryContainer = document.createElement('div');
        inventoryContainer.id = 'paladin-manager-inventory';
        inventoryContainer.style.display = 'none';
        const inventorySection = document.createElement('div');
        inventorySection.className = 'paladin-manager-inventory-section';
        inventorySection.append(inventoryToggle, inventoryContainer);
        const table = document.createElement('table');
        table.className = 'vis overview_table paladin-manager-table';
        table.style.width = '100%';
        const headRow = table.createTHead().insertRow();
        [t('paladinManager.name'), t('paladinManager.level'), t('paladinManager.village'), t('paladinManager.skillPoints'), t('paladinManager.statusHeader')].forEach(label => {
            const cell = document.createElement('th');
            cell.textContent = label;
            headRow.appendChild(cell);
        });
        const tableBody = table.createTBody();
        const status = document.createElement('p');
        content.append(inventorySection, table, status);
        popup.append(header, content);
        backdrop.appendChild(popup);
        document.body.appendChild(backdrop);

        paladinManagerState.popup = backdrop;
        paladinManagerState.tableBody = tableBody;
        paladinManagerState.loadingElement = loading;
        paladinManagerState.statusElement = status;
        paladinManagerState.inventoryContainer = inventoryContainer;
        paladinManagerState.inventoryToggle = inventoryToggle;
        paladinManagerState.cache = loadPaladinManagerCache();
        const loadToken = ++paladinManagerState.loadToken;
        paladinManagerState.unregisterEscape = registerPopupEscapeHandler(closePaladinManagerPopup);
        if (typeof makeOverlayDraggable === 'function') makeOverlayDraggable(popup, header);
        backdrop.addEventListener('mousedown', event => {
            if (event.target === backdrop) closePaladinManagerPopup();
        });
        refresh.onclick = event => { event.preventDefault(); refreshPaladinManagerData(loadToken); };

        if (paladinManagerState.cache.knights.length) renderPaladinManagerTable();
        updatePaladinManagerInventory();
        startPaladinManagerInventory();
        // Not awaited so the sidebar toggle can close the popup while the request is in flight.
        refreshPaladinManagerData(loadToken);
    } catch (error) {
        showAutoHideBox(error.message || t('paladinManager.errorLoad'), true);
    } finally {
        paladinManagerState.opening = false;
    }
}
