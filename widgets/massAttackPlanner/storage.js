// Mass Attack Planner persistence: localStorage keys plus normalisation of saved input, plans and schedules.

function getMassAttackPlannerStorageKey() {
    const world = game_data?.world || window.location.hostname || 'unknown_world';
    const player = game_data?.player?.id || 'unknown_player';
    return `${MASS_ATTACK_PLANNER_STORAGE_PREFIX}_${world}_${player}`;
}

function getMassAttackPlannerPlansStorageKey() {
    const world = game_data?.world || window.location.hostname || 'unknown_world';
    const player = game_data?.player?.id || 'unknown_player';
    return `${MASS_ATTACK_PLANNER_PLANS_STORAGE_PREFIX}_${world}_${player}`;
}

function loadMassAttackPlannerInput() {
    try {
        const value = JSON.parse(localStorage.getItem(getMassAttackPlannerStorageKey()) || '{}');
        return value && typeof value === 'object' ? value : {};
    } catch (error) {
        return {};
    }
}

function normalizeMassAttackPlannerTroopCompositions(compositions) {
    if (!compositions || typeof compositions !== 'object' || Array.isArray(compositions)) return {};
    const normalized = {};
    Object.keys(compositions).forEach(function (rowKey) {
        const troops = compositions[rowKey];
        if (!troops || typeof troops !== 'object' || Array.isArray(troops)) return;
        const normalizedTroops = {};
        const units = MASS_ATTACK_PLANNER_UNIT_ORDER.filter(unit => Object.prototype.hasOwnProperty.call(troops, unit))
            .concat(Object.keys(troops).filter(unit => unit !== 'militia' && !MASS_ATTACK_PLANNER_UNIT_ORDER.includes(unit)).sort());
        units.forEach(function (unit) {
            const value = troops[unit];
            if (value === MASS_ATTACK_PLANNER_ALL_TROOPS || value === MASS_ATTACK_PLANNER_FAKE_RAM
                || value === MASS_ATTACK_PLANNER_FAKE_SCOUTS || value === MASS_ATTACK_PLANNER_FIVE_SCOUTS || value === '') {
                normalizedTroops[unit] = value;
                return;
            }
            const count = Number(value);
            if (Number.isInteger(count) && count >= 0) normalizedTroops[unit] = String(count);
        });
        if (Object.keys(normalizedTroops).length) normalized[rowKey] = normalizedTroops;
    });
    return normalized;
}

function normalizeMassAttackPlannerFailure(failure) {
    if (!failure || typeof failure !== 'object' || !failure.code) return null;
    return {
        code: String(failure.code),
        phase: String(failure.phase || ''),
        detail: String(failure.detail || '').slice(0, 300),
        atMs: Number(failure.atMs) || 0,
        sourceBatchKey: String(failure.sourceBatchKey || '')
    };
}

function normalizeMassAttackPlannerSchedule(schedule) {
    const normalized = { targets: {}, attacks: {} };
    if (!schedule || typeof schedule !== 'object' || Array.isArray(schedule)) return normalized;

    const targets = schedule.targets && typeof schedule.targets === 'object' ? schedule.targets : {};
    Object.keys(targets).forEach(function (target) {
        const targetRun = targets[target];
        if (!targetRun || typeof targetRun !== 'object') return;
        normalized.targets[target] = {
            runToken: String(targetRun.runToken || ''),
            active: Boolean(targetRun.active)
        };
    });

    const attacks = schedule.attacks && typeof schedule.attacks === 'object' ? schedule.attacks : {};
    Object.keys(attacks).forEach(function (attackKey) {
        const attack = attacks[attackKey];
        if (!attack || typeof attack !== 'object' || !['waiting', 'sending', 'sent', 'done', 'failed'].includes(attack.status)) return;
        normalized.attacks[attackKey] = {
            target: String(attack.target || ''),
            status: attack.status,
            runToken: String(attack.runToken || ''),
            launchMs: Number(attack.launchMs) || 0,
            batchLaunchMs: Number(attack.batchLaunchMs) || Number(attack.launchMs) || 0,
            arrivalMs: Number(attack.arrivalMs) || 0,
            fullArrivalSlotMs: Number(attack.fullArrivalSlotMs) || null,
            travelMs: Number(attack.travelMs) || 0,
            actualArrivalMs: Number(attack.actualArrivalMs) || 0,
            arrivalSource: String(attack.arrivalSource || ''),
            commandId: String(attack.commandId || ''),
            timerId: String(attack.timerId || ''),
            batchKey: String(attack.batchKey || attackKey)
        };
        const failure = attack.status === 'failed' ? normalizeMassAttackPlannerFailure(attack.failure) : null;
        if (failure) normalized.attacks[attackKey].failure = failure;
    });
    return normalized;
}

function normalizeMassAttackPlannerPlan(plan, index) {
    if (!plan || typeof plan !== 'object') return null;
    const name = String(plan.name || '').trim();
    if (!name) return null;
    const input = plan.input && typeof plan.input === 'object' ? plan.input : {};
    const normalizedInput = {
        arrival: String(input.arrival || ''),
        nukeUnit: MASS_ATTACK_PLANNER_NUKE_OPTIONS.some(option => option.unit === input.nukeUnit) ? input.nukeUnit : 'ram',
        supportUnit: MASS_ATTACK_PLANNER_SUPPORT_OPTIONS.some(option => option.unit === input.supportUnit) ? input.supportUnit : 'sword',
        targets: String(input.targets || ''),
        troopCompositions: normalizeMassAttackPlannerTroopCompositions(input.troopCompositions)
    };
    MASS_ATTACK_PLANNER_SECTIONS.forEach(function (section) {
        const sectionInput = input[section.type] && typeof input[section.type] === 'object' ? input[section.type] : {};
        normalizedInput[section.type] = {
            coords: String(sectionInput.coords || ''),
            count: String(sectionInput.count || '1')
        };
    });
    if (Array.isArray(input.importedRows)) {
        normalizedInput.importedRows = input.importedRows.map(function (row) {
            const troops = normalizeMassAttackPlannerTroopCompositions({ row: row.troops }).row || {};
            if (troops.ram === MASS_ATTACK_PLANNER_FAKE_RAM) {
                troops.ram = '1';
                if (!Object.prototype.hasOwnProperty.call(troops, 'spy')) troops.spy = MASS_ATTACK_PLANNER_FAKE_SCOUTS;
            }
            return {
                importId: String(row.importId || ''),
                type: 'nuke',
                importType: String(row.importType || ''),
                unit: String(row.unit || ''),
                origin: String(row.origin || ''),
                target: String(row.target || ''),
                building: String(row.building || ''),
                launchMs: Number(row.launchMs),
                batchLaunchMs: Number(row.launchMs),
                arrivalMs: Number(row.arrivalMs),
                travelMs: Number(row.arrivalMs) - Number(row.launchMs),
                troops
            };
        });
    }
    const now = Date.now();
    return {
        id: String(plan.id || `plan-${now}-${index}`),
        name,
        createdAt: Number(plan.createdAt) || now,
        updatedAt: Number(plan.updatedAt) || now,
        input: normalizedInput,
        schedule: normalizeMassAttackPlannerSchedule(plan.schedule)
    };
}

function loadMassAttackPlannerPlans() {
    try {
        const stored = JSON.parse(localStorage.getItem(getMassAttackPlannerPlansStorageKey()) || '[]');
        return Array.isArray(stored) ? stored.map(normalizeMassAttackPlannerPlan).filter(Boolean) : [];
    } catch (error) {
        return [];
    }
}

function saveMassAttackPlannerPlans(plans) {
    const normalized = plans.map(normalizeMassAttackPlannerPlan).filter(Boolean);
    return safeLocalStorageSet(getMassAttackPlannerPlansStorageKey(), JSON.stringify(normalized));
}

function getMassAttackPlannerPendingCommandCount(plan) {
    const schedule = normalizeMassAttackPlannerSchedule(plan?.schedule);
    return Object.values(schedule.attacks).filter(attack => attack.status === 'waiting').length;
}
