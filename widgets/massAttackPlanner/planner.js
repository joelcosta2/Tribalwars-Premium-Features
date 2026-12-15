// Mass Attack Planner model: builds attack rows, noble trains, troop compositions and the BBCode export.

function getMassAttackPlannerOrderedUnitKeys(units) {
    const keys = Object.keys(units || {}).filter(unit => unit !== 'militia');
    return MASS_ATTACK_PLANNER_UNIT_ORDER.filter(unit => keys.includes(unit))
        .concat(keys.filter(unit => !MASS_ATTACK_PLANNER_UNIT_ORDER.includes(unit)).sort());
}

function getMassAttackPlannerRowKey(row) {
    if (row.importId) return JSON.stringify(['import', row.importId]);
    const key = [row.type, row.origin, row.target];
    if (Number(row.slot) > 0) key.push(Number(row.slot));
    return JSON.stringify(key);
}

function getMassAttackPlannerNobleTrainKey(row) {
    return JSON.stringify(['noble-train', row.origin, row.target]);
}

function getMassAttackPlannerBatchKey(row) {
    if (row.importId) return JSON.stringify(['import', row.origin, row.importId]);
    return JSON.stringify([row.type, row.origin, row.target]);
}

function getMassAttackPlannerNobleTrainTotals(rows, compositions) {
    const savedTotals = compositions[getMassAttackPlannerNobleTrainKey(rows[0])];
    const totals = { snob: String(rows.length) };
    MASS_ATTACK_PLANNER_UNIT_ORDER.filter(unit => unit !== 'snob').forEach(function (unit) {
        if (savedTotals && Object.prototype.hasOwnProperty.call(savedTotals, unit)) {
            totals[unit] = savedTotals[unit];
            return;
        }
        let total = 0;
        let all = false;
        rows.forEach(function (row) {
            const value = compositions[getMassAttackPlannerRowKey(row)]?.[unit];
            if (value === MASS_ATTACK_PLANNER_ALL_TROOPS) all = true;
            else if (Number.isInteger(Number(value)) && Number(value) > 0) total += Number(value);
        });
        if (all) totals[unit] = MASS_ATTACK_PLANNER_ALL_TROOPS;
        else if (total) totals[unit] = String(total);
    });
    return totals;
}

function distributeMassAttackPlannerNobleTrainTotals(totals, attackCount, slot) {
    const troops = { snob: '1' };
    MASS_ATTACK_PLANNER_UNIT_ORDER.filter(unit => unit !== 'snob').forEach(function (unit) {
        const value = totals[unit];
        if (value === MASS_ATTACK_PLANNER_ALL_TROOPS) {
            if (slot === 0) troops[unit] = MASS_ATTACK_PLANNER_ALL_TROOPS;
            return;
        }
        const total = Number(value);
        if (!Number.isInteger(total) || total <= 0) return;
        const baseCount = Math.floor(total / attackCount);
        const remainder = total % attackCount;
        const count = baseCount + (slot < remainder ? 1 : 0);
        if (count) troops[unit] = String(count);
    });
    return troops;
}

function applyMassAttackPlannerTroopCompositions(rows, compositions) {
    const saved = normalizeMassAttackPlannerTroopCompositions(compositions);
    const normalized = {};
    const nobleGroups = new Map();
    rows.forEach(function (row) {
        if (row.type !== 'noble') {
            row.troops = saved[getMassAttackPlannerRowKey(row)] || {};
            if (Object.keys(row.troops).length) normalized[getMassAttackPlannerRowKey(row)] = row.troops;
            return;
        }
        const key = getMassAttackPlannerNobleTrainKey(row);
        if (!nobleGroups.has(key)) nobleGroups.set(key, []);
        nobleGroups.get(key).push(row);
    });
    nobleGroups.forEach(function (groupRows, trainKey) {
        const totals = getMassAttackPlannerNobleTrainTotals(groupRows, saved);
        normalized[trainKey] = totals;
        groupRows.forEach(function (row, slot) {
            row.troops = distributeMassAttackPlannerNobleTrainTotals(totals, groupRows.length, slot);
            normalized[getMassAttackPlannerRowKey(row)] = row.troops;
        });
    });
    return normalized;
}

function buildMassAttackPlannerRequests(input, speeds) {
    const unitByType = { noble: 'snob', nuke: input.nukeUnit, support: input.supportUnit };
    const parsed = {};
    MASS_ATTACK_PLANNER_SECTIONS.forEach(function (section) {
        parsed[section.type] = parseMassAttackPlannerCoords((input[section.type] || {}).coords);
    });
    // Nobles and nukes may share origins; support only gets villages they left unused.
    const claimed = new Set([...parsed.noble, ...parsed.nuke]);
    return MASS_ATTACK_PLANNER_SECTIONS.map(function (section) {
        const sectionInput = input[section.type] || {};
        const isSupport = section.type === 'support';
        const origins = isSupport ? parsed.support.filter(coords => !claimed.has(coords)) : parsed[section.type];
        const otherType = section.type === 'noble' ? 'nuke' : 'noble';
        const unit = unitByType[section.type];
        return {
            type: section.type,
            unit,
            speed: Number(speeds[unit]),
            perTarget: Math.max(1, parseInt(sectionInput.count, 10) || 1),
            origins,
            sharedOrigins: isSupport ? [] : origins.filter(coords => parsed[otherType].includes(coords)),
            droppedOrigins: isSupport ? parsed.support.filter(coords => claimed.has(coords)) : []
        };
    });
}

function getMassAttackPlannerOriginWarnings(requests) {
    const find = type => requests.find(request => request.type === type);
    return {
        shared: find('noble')?.sharedOrigins || [],
        dropped: find('support')?.droppedOrigins || []
    };
}

// The server keeps travel durations in whole seconds, so the launch milliseconds equal the arrival milliseconds.
function getMassAttackPlannerTravelMs(origin, target, speed) {
    return Math.round(massAttackPlannerDistance(origin, target) * speed * 60) * 1000;
}

/**
 * Greedy plan per request: each origin takes the not-yet-full target with the earliest launch time.
 * @param {{type:string, unit:string, speed:number, perTarget:number, origins:string[]}[]} requests
 * @param {string[]} targets
 * @param {number} arrivalMs
 */
function buildMassAttackPlan(requests, targets, arrivalMs) {
    const rows = [];
    let unassigned = 0;
    requests.forEach(function (request) {
        if (request.type === 'noble') {
            request.origins.forEach(function (origin) {
                let best = null;
                targets.forEach(function (target) {
                    if (target === origin) return;
                    const travelMs = getMassAttackPlannerTravelMs(origin, target, request.speed);
                    if (!best || travelMs > best.travelMs) best = { target, travelMs };
                });
                if (!best) {
                    unassigned += request.perTarget;
                    return;
                }
                for (let slot = 0; slot < request.perTarget; slot++) {
                    rows.push({ type: request.type, unit: request.unit, origin, target: best.target, travelMs: best.travelMs, slot });
                }
            });
            return;
        }
        const used = new Map();
        request.origins.forEach(function (origin) {
            let best = null;
            targets.forEach(function (target) {
                if (target === origin || (used.get(target) || 0) >= request.perTarget) return;
                const travelMs = getMassAttackPlannerTravelMs(origin, target, request.speed);
                if (!best || travelMs > best.travelMs) best = { target, travelMs };
            });
            if (!best) {
                unassigned++;
                return;
            }
            used.set(best.target, (used.get(best.target) || 0) + 1);
            rows.push({ type: request.type, unit: request.unit, origin, target: best.target, travelMs: best.travelMs });
        });
    });

    targets.forEach(function (target) {
        let nextArrivalMs = arrivalMs;
        ['nuke', 'noble', 'support'].forEach(function (type) {
            const typeRows = rows.filter(row => row.target === target && row.type === type);
            const arrivalGroups = new Map();
            typeRows.forEach(function (row) {
                // Fulls share one slot, nobles share by train, and supports stay separate.
                const key = type === 'nuke' ? target : type === 'noble' ? row.origin : row;
                if (!arrivalGroups.has(key)) arrivalGroups.set(key, []);
                arrivalGroups.get(key).push(row);
            });
            arrivalGroups.forEach(function (groupRows) {
                if (type === 'noble') groupRows.sort((a, b) => a.slot - b.slot);
                groupRows.forEach(function (row) {
                    row.arrivalMs = nextArrivalMs;
                    row.launchMs = row.arrivalMs - row.travelMs;
                    row.batchLaunchMs = row.launchMs;
                });
                nextArrivalMs += MASS_ATTACK_PLANNER_MIN_ARRIVAL_GAP_MS;
            });
        });
    });
    rows.sort((a, b) => a.arrivalMs - b.arrivalMs);
    return { rows, unassigned };
}

function buildMassAttackPlanBBCode(rows, arrivalText) {
    const lines = rows.map(function (row) {
        const troops = Object.keys(row.troops || {}).filter(function (unit) {
            const value = row.troops[unit];
            return value === MASS_ATTACK_PLANNER_ALL_TROOPS || (Number.isInteger(Number(value)) && Number(value) > 0);
        }).map(function (unit) {
            return `[unit]${unit}[/unit] ${row.troops[unit]}`;
        });
        const composition = troops.length ? ` - ${troops.join(' ')}` : '';
        return `[unit]${row.unit}[/unit] - ${row.origin} - ${row.target} - [b][color=${MASS_ATTACK_PLANNER_COLORS[row.type]}]${formatMassAttackPlannerTime(row.launchMs, undefined, true)}[/color][/b]${composition}`;
    });
    return `[size=12][b]Landing time: ${arrivalText}[/b][/size]\n\n${lines.join('\n')}`;
}

function isMassAttackPlannerTroopValueSet(value) {
    return value === MASS_ATTACK_PLANNER_ALL_TROOPS || value === MASS_ATTACK_PLANNER_FAKE_RAM
        || value === MASS_ATTACK_PLANNER_FAKE_SCOUTS || value === MASS_ATTACK_PLANNER_FIVE_SCOUTS
        || (Number.isInteger(Number(value)) && Number(value) > 0);
}

function hasMassAttackPlannerTroopConfiguration(row) {
    return Object.values(row.troops || {}).some(isMassAttackPlannerTroopValueSet);
}

/**
 * Finds the first attack carrying a unit slower than the unit the attack was timed for.
 * @returns {{row: object, unit: string}|null}
 */
function getMassAttackPlannerSlowerTroopConflict(rows, speeds) {
    for (const row of rows) {
        const limit = Number(speeds[row.unit]);
        if (!(limit > 0)) continue;
        const unit = Object.keys(row.troops || {}).find(troopUnit =>
            isMassAttackPlannerTroopValueSet(row.troops[troopUnit]) && Number(speeds[troopUnit]) > limit
        );
        if (unit) return { row, unit };
    }
    return null;
}

function getMassAttackPlannerInputRows(input, speeds) {
    if (Array.isArray(input.importedRows)) return input.importedRows.map(row => ({ ...row, troops: { ...row.troops } }));
    const arrivalMs = parseMassAttackPlannerArrival(input.arrival);
    const targets = parseMassAttackPlannerCoords(input.targets);
    if (arrivalMs === null || !targets.length) return [];
    const rows = buildMassAttackPlan(buildMassAttackPlannerRequests(input, speeds), targets, arrivalMs).rows;
    applyMassAttackPlannerTroopCompositions(rows, input.troopCompositions);
    return rows;
}

function parseMassAttackPlannerBBCodeTime(text) {
    const match = String(text).trim().match(/^(\d{2}):(\d{2}):(\d{2}):(\d{3})\s+(\d{2})\.(\d{2})\.(\d{4})$/);
    if (!match) return null;
    return parseMassAttackPlannerArrival(`${match[7]}-${match[6]}-${match[5]}T${match[1]}:${match[2]}:${match[3]}.${match[4]}`);
}

function massAttackPlannerImportError(key, row) {
    const error = new Error(key);
    error.row = row;
    return error;
}

function parseMassAttackPlannerImport(text) {
    const source = String(text || '');
    const tables = source.match(/\[table\][\s\S]*?\[\/table\]/gi) || [];
    const tableTags = source.match(/\[\/?table\]/gi) || [];
    if (!tables.length) throw massAttackPlannerImportError('massAttackPlanner.importNoTable');
    if (tableTags.length !== tables.length * 2) throw massAttackPlannerImportError('massAttackPlanner.importIncompleteTable');
    const groups = new Map();
    let rowNumber = 0;
    tables.forEach(function (table) {
        const rows = table.split(/\[\*\]/i).slice(1);
        if (!rows.length) throw massAttackPlannerImportError('massAttackPlanner.importNoRows');
        rows.forEach(function (line) {
            rowNumber++;
            const cells = line.replace(/\[\/table\][\s\S]*$/i, '').split(/\[\|\]/);
            const first = (cells[0] || '').trim().match(/^\d+\.\s*(.*?)\s*---\s*(FULL|FAKE)\s*$/i);
            const coords = (cells[2] || '').trim().match(/^(\d{1,3}\|\d{1,3})\s*-->\s*(\d{1,3}\|\d{1,3})$/);
            const targetPlayer = (cells[3] || '').replace(/\[\/?player\]/gi, '').trim();
            const building = (cells[4] || '').trim().toLowerCase();
            const launchMs = first && parseMassAttackPlannerBBCodeTime(first[1]);
            const arrivalMs = parseMassAttackPlannerBBCodeTime(cells[1] || '');
            if (cells.length < 5 || !first || !coords || !targetPlayer || !/^[a-z_]+$/.test(building)
                || launchMs === null || arrivalMs === null || arrivalMs <= launchMs) {
                throw massAttackPlannerImportError('massAttackPlanner.importInvalidRow', rowNumber);
            }
            const origin = normalizeMassAttackPlannerCoords(coords[1]);
            const target = normalizeMassAttackPlannerCoords(coords[2]);
            if (!origin || !target || origin === target) throw massAttackPlannerImportError('massAttackPlanner.importInvalidCoords', rowNumber);
            const kind = first[2].toLowerCase() === 'full' ? 'Full' : 'Fake';
            const groupKey = JSON.stringify([targetPlayer.toLowerCase(), kind]);
            if (!groups.has(groupKey)) groups.set(groupKey, { name: `OP - ${targetPlayer} - ${kind}`, rows: [] });
            const rowsInGroup = groups.get(groupKey).rows;
            rowsInGroup.push({
                importId: `row-${rowsInGroup.length + 1}`,
                type: 'nuke',
                importType: kind,
                unit: 'ram',
                origin,
                target,
                building,
                launchMs,
                batchLaunchMs: launchMs,
                arrivalMs,
                travelMs: arrivalMs - launchMs,
                troops: kind === 'Fake'
                    ? { ram: '1', spy: MASS_ATTACK_PLANNER_FAKE_SCOUTS }
                    : { axe: MASS_ATTACK_PLANNER_ALL_TROOPS, light: MASS_ATTACK_PLANNER_ALL_TROOPS,
                        ram: MASS_ATTACK_PLANNER_ALL_TROOPS, catapult: MASS_ATTACK_PLANNER_ALL_TROOPS,
                        knight: MASS_ATTACK_PLANNER_ALL_TROOPS, spy: MASS_ATTACK_PLANNER_FIVE_SCOUTS }
            });
        });
    });
    return Array.from(groups.values());
}

function getMassAttackPlannerInputSlowerTroopConflict(input, speeds) {
    return getMassAttackPlannerSlowerTroopConflict(getMassAttackPlannerInputRows(input, speeds), speeds);
}
