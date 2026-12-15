// Mass Attack Planner schedule state: validation, persisted timers and starting/stopping a target run.

function getMassAttackPlannerScheduleTimerId(planId, target, attackKey) {
    const world = game_data?.world || window.location.hostname || 'unknown_world';
    const player = game_data?.player?.id || 'unknown_player';
    return [MASS_ATTACK_PLANNER_SCHEDULE_TIMEOUT_PREFIX, world, player, planId, target, attackKey]
        .map(value => encodeURIComponent(String(value)))
        .join('_');
}

function getMassAttackPlannerScheduleDelay(launchMs, now) {
    return Math.max(0, Math.min(MASS_ATTACK_PLANNER_MAX_TIMEOUT_DELAY_MS, launchMs - now));
}

// Home troops are only known through the overview-villages cache, so it is used when present and recent.
function getMassAttackPlannerCachedHomeTroops(villageId) {
    if (typeof getOverviewVillagesTroopCounts !== 'function' || typeof TROOP_PLACE_FETCHED_AT_KEY === 'undefined'
        || typeof TROOP_CACHE_TTL_MS === 'undefined' || typeof bqGet !== 'function') return null;
    const fetchedAt = Number(bqGet(TROOP_PLACE_FETCHED_AT_KEY, villageId) || 0);
    if (!fetchedAt || Date.now() - fetchedAt > TROOP_CACHE_TTL_MS) return null;
    return getOverviewVillagesTroopCounts(villageId)?.home || null;
}

/**
 * Detects another running plan that competes for the same troops of an origin. Both sides taking 'ALL' of a
 * unit is blocking; one side taking 'ALL', or explicit counts exceeding the (cached) home troops, is a warning.
 * @returns {{blocking: boolean, reason: string, origin: string, unit: string}|null}
 */
function getMassAttackPlannerOriginConflict(rows, planId) {
    const speeds = getMassAttackPlannerUnitSpeeds();
    const villageIdByOrigin = new Map(getMassAttackPlannerOwnVillages()
        .map(village => [normalizeMassAttackPlannerCoords(village.coords), village.id]));
    const activeOtherRows = [];
    loadMassAttackPlannerPlans().forEach(function (otherPlan) {
        if (otherPlan.id === planId || !isMassAttackPlannerPlanActive(otherPlan)) return;
        getMassAttackPlannerInputRows(otherPlan.input, speeds).forEach(function (row) {
            const status = otherPlan.schedule.attacks[getMassAttackPlannerRowKey(row)]?.status;
            if (['waiting', 'sending'].includes(status)) activeOtherRows.push(row);
        });
    });
    if (!activeOtherRows.length) return null;

    const usedUnits = row => Object.keys(row.troops || {}).filter(unit => isMassAttackPlannerTroopValueSet(row.troops[unit]));
    const isAll = (row, unit) => row.troops[unit] === MASS_ATTACK_PLANNER_ALL_TROOPS;
    let warning = null;
    for (const row of rows) {
        const origin = normalizeMassAttackPlannerCoords(row.origin);
        const others = activeOtherRows.filter(other => normalizeMassAttackPlannerCoords(other.origin) === origin);
        if (!others.length) continue;
        const sharedUnits = usedUnits(row).filter(unit => others.some(other => usedUnits(other).includes(unit)));
        const bothAllUnit = sharedUnits.find(unit => isAll(row, unit) && others.some(other => isAll(other, unit)));
        if (bothAllUnit) return { blocking: true, reason: 'bothAll', origin, unit: bothAllUnit };
        if (warning) continue;

        const dynamic = (item, unit) => isAll(item, unit) || item.troops[unit] === MASS_ATTACK_PLANNER_FAKE_RAM
            || item.troops[unit] === MASS_ATTACK_PLANNER_FAKE_SCOUTS || item.troops[unit] === MASS_ATTACK_PLANNER_FIVE_SCOUTS;
        const allUnit = sharedUnits.find(unit => dynamic(row, unit) || others.some(other => dynamic(other, unit)));
        if (allUnit) {
            warning = { blocking: false, reason: 'sharedAll', origin, unit: allUnit };
            continue;
        }
        const homeTroops = getMassAttackPlannerCachedHomeTroops(villageIdByOrigin.get(origin));
        if (!homeTroops) continue;
        const overbookedUnit = sharedUnits.find(unit =>
            Number(row.troops[unit]) + others.reduce((sum, other) => sum + (usedUnits(other).includes(unit) ? Number(other.troops[unit]) : 0), 0)
                > Number(homeTroops[unit] || 0));
        if (overbookedUnit) warning = { blocking: false, reason: 'overbooked', origin, unit: overbookedUnit };
    }
    return warning;
}

function getMassAttackPlannerScheduleValidationError(rows, now, planId) {
    const speeds = getMassAttackPlannerUnitSpeeds();
    if (!rows.length || rows.some(row => !(Number(speeds[row.unit]) > 0) || !(row.travelMs > 0)
        || !Number.isFinite(row.launchMs) || !Number.isFinite(row.batchLaunchMs) || !Number.isFinite(row.arrivalMs))) {
        return 'massAttackPlanner.scheduleErrorInvalidTiming';
    }
    if (rows.some(row => row.launchMs <= now)) return 'massAttackPlanner.scheduleErrorPastLaunch';
    const knownOrigins = new Set(getMassAttackPlannerOwnVillages().map(village => normalizeMassAttackPlannerCoords(village.coords)));
    if (rows.some(row => !knownOrigins.has(normalizeMassAttackPlannerCoords(row.origin)))) return 'massAttackPlanner.scheduleErrorUnknownOrigin';
    if (rows.some(row => row.type === 'noble' && Number(row.troops?.snob) !== 1)) return 'massAttackPlanner.scheduleErrorMissingNoble';
    if (rows.some(row => !hasMassAttackPlannerTroopConfiguration(row))) return 'massAttackPlanner.scheduleErrorMissingTroops';
    if (getMassAttackPlannerSlowerTroopConflict(rows, speeds)) return 'massAttackPlanner.scheduleErrorSlowerTroops';
    if (getMassAttackPlannerOriginConflict(rows, planId)?.blocking) return 'massAttackPlanner.scheduleErrorOriginConflict';
    return null;
}

function clearMassAttackPlannerScheduleTimer(timerId) {
    if (!timerId) return;
    if (typeof activeTimeouts !== 'undefined' && activeTimeouts[timerId]) {
        clearTimeout(activeTimeouts[timerId]);
        delete activeTimeouts[timerId];
    }
    localStorage.removeItem('endTime_' + timerId);
    localStorage.removeItem('handler_' + timerId);
    localStorage.removeItem('function_' + timerId);
}

function cancelMassAttackPlannerPendingTimers(plan, targetFilter) {
    plan.schedule = normalizeMassAttackPlannerSchedule(plan.schedule);
    Object.keys(plan.schedule.attacks).forEach(function (attackKey) {
        const attack = plan.schedule.attacks[attackKey];
        if (attack.status !== 'waiting' || (targetFilter && attack.target !== targetFilter)) return;
        clearMassAttackPlannerScheduleTimer(attack.timerId);
        delete plan.schedule.attacks[attackKey];
    });
    massAttackPlannerState.preparedAttacks.forEach(function (_, key) {
        const [planId, target] = JSON.parse(key);
        if (planId === plan.id && (!targetFilter || target === targetFilter)) {
            massAttackPlannerState.preparedAttacks.delete(key);
        }
    });
    Object.keys(plan.schedule.targets).forEach(function (target) {
        if (targetFilter && target !== targetFilter) return;
        const targetRun = plan.schedule.targets[target];
        targetRun.active = Object.values(plan.schedule.attacks).some(attack =>
            attack.target === target && ['waiting', 'sending'].includes(attack.status) && attack.runToken === targetRun.runToken
        );
    });
}

function isMassAttackPlannerPlanActive(plan) {
    const schedule = normalizeMassAttackPlannerSchedule(plan?.schedule);
    return Object.values(schedule.attacks).some(attack => ['waiting', 'sending'].includes(attack.status));
}

// Drops every command status so the edited plan can be started again from scratch.
function resetMassAttackPlannerSchedule(plan) {
    cancelMassAttackPlannerPendingTimers(plan);
    plan.schedule = { targets: {}, attacks: {} };
}

// phase: 'schedule' | 'prepare' | 'send' | 'cancelled'; detail is shown verbatim, so it must not need translation.
function createMassAttackPlannerFailure(code, phase, detail, sourceBatchKey) {
    return normalizeMassAttackPlannerFailure({
        code,
        phase,
        detail,
        atMs: Timing.getCurrentServerTime(),
        sourceBatchKey
    });
}

// Marks every still-waiting attack of the target that lands after afterArrivalMs as failed, so a broken sequence is not continued.
function failMassAttackPlannerFollowingAttacks(plan, target, runToken, afterArrivalMs, sourceBatchKey) {
    let cancelledCount = 0;
    const failure = createMassAttackPlannerFailure('cancelledByPrevious', 'cancelled', '', sourceBatchKey);
    Object.keys(plan.schedule.attacks).forEach(function (attackKey) {
        const attack = plan.schedule.attacks[attackKey];
        if (attack.target !== target || attack.runToken !== runToken || attack.status !== 'waiting' || attack.arrivalMs <= afterArrivalMs) return;
        clearMassAttackPlannerScheduleTimer(attack.timerId);
        massAttackPlannerState.preparedAttacks.delete(getMassAttackPlannerPreparedAttackKey(plan.id, target, attack.batchKey, runToken));
        updateMassAttackPlannerScheduleStatus(plan, target, attackKey, 'failed', failure);
        cancelledCount++;
    });
    return cancelledCount;
}

function saveMassAttackPlannerSchedulePlan(plan) {
    const plans = loadMassAttackPlannerPlans();
    const index = plans.findIndex(savedPlan => savedPlan.id === plan.id);
    if (index === -1) return false;
    plans[index] = plan;
    return saveMassAttackPlannerPlans(plans);
}

function notifyMassAttackPlannerScheduleUpdate(planId, target) {
    if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
        window.dispatchEvent(new CustomEvent('mass-attack-planner-schedule-update', { detail: { planId, target } }));
    }
}

function updateMassAttackPlannerScheduleStatus(plan, target, attackKey, status, failure) {
    const attack = plan.schedule.attacks[attackKey];
    if (!attack) return;
    attack.status = status;
    if (status === 'failed' && failure) attack.failure = failure;
    else delete attack.failure;
    const targetRun = plan.schedule.targets[target];
    if (targetRun) {
        targetRun.active = Object.values(plan.schedule.attacks).some(item =>
            item.target === target && ['waiting', 'sending'].includes(item.status) && item.runToken === targetRun.runToken
        );
    }
}

function stopMassAttackPlannerTargetSchedule(planId, target) {
    const plan = loadMassAttackPlannerPlans().find(savedPlan => savedPlan.id === planId);
    if (!plan) return false;
    plan.schedule = normalizeMassAttackPlannerSchedule(plan.schedule);
    cancelMassAttackPlannerPendingTimers(plan, target);
    const targetRun = plan.schedule.targets[target];
    if (targetRun) {
        targetRun.active = false;
        targetRun.runToken = '';
    }
    if (!saveMassAttackPlannerSchedulePlan(plan)) return false;
    notifyMassAttackPlannerScheduleUpdate(planId, target);
    return true;
}

function startMassAttackPlannerTargetSchedule(planId, target, rows) {
    const plan = loadMassAttackPlannerPlans().find(savedPlan => savedPlan.id === planId);
    if (!plan) return { success: false, errorKey: 'massAttackPlanner.scheduleActionFailed' };
    plan.schedule = normalizeMassAttackPlannerSchedule(plan.schedule);
    const now = Timing.getCurrentServerTime();
    const validationError = getMassAttackPlannerScheduleValidationError(rows, now, planId);
    if (validationError) return { success: false, errorKey: validationError };
    const conflict = getMassAttackPlannerOriginConflict(rows, planId);
    const warning = conflict ? {
        key: conflict.reason === 'overbooked' ? 'massAttackPlanner.scheduleWarningOriginOverbooked' : 'massAttackPlanner.scheduleWarningOriginSharedAll',
        params: { origin: conflict.origin, unit: conflict.unit }
    } : null;
    const runToken = `run-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const targetRun = plan.schedule.targets[target] || { runToken: '', active: false };
    targetRun.runToken = runToken;
    targetRun.active = false;
    plan.schedule.targets[target] = targetRun;

    const batches = new Map();
    rows.forEach(function (row) {
        const attackKey = getMassAttackPlannerRowKey(row);
        const current = plan.schedule.attacks[attackKey];
        if (current && ['sent', 'done', 'failed'].includes(current.status)) return;
        if (current?.status === 'sending') return;
        if (current?.status === 'waiting') clearMassAttackPlannerScheduleTimer(current.timerId);
        const batchKey = getMassAttackPlannerBatchKey(row);
        if (!batches.has(batchKey)) batches.set(batchKey, { batchKey, batchLaunchMs: row.batchLaunchMs || row.launchMs, attackKeys: [] });
        batches.get(batchKey).attackKeys.push(attackKey);
    });

    const scheduledBatches = Array.from(batches.values()).filter(batch => batch.batchLaunchMs > now);
    scheduledBatches.forEach(function (batch) {
        const timerId = getMassAttackPlannerScheduleTimerId(planId, target, batch.batchKey);
        batch.attackKeys.forEach(function (attackKey) {
            const row = rows.find(item => getMassAttackPlannerRowKey(item) === attackKey);
            const isFull = row.type === 'nuke' && (!row.importId || row.importType === 'Full');
            plan.schedule.attacks[attackKey] = {
                target,
                runToken,
                launchMs: row.launchMs,
                batchLaunchMs: batch.batchLaunchMs,
                arrivalMs: row.arrivalMs,
                fullArrivalSlotMs: isFull ? row.arrivalMs : null,
                travelMs: row.travelMs,
                actualArrivalMs: 0,
                arrivalSource: '',
                timerId,
                batchKey: batch.batchKey,
                status: 'waiting'
            };
        });
    });
    targetRun.active = scheduledBatches.length > 0;

    if (!saveMassAttackPlannerSchedulePlan(plan)) {
        scheduledBatches.forEach(batch => clearMassAttackPlannerScheduleTimer(getMassAttackPlannerScheduleTimerId(planId, target, batch.batchKey)));
        console.error('[Mass Attack Planner] Could not persist target schedule', planId, target);
        return { success: false, errorKey: 'massAttackPlanner.scheduleActionFailed' };
    }

    let scheduledCount = 0;
    scheduledBatches.forEach(function (batch) {
        const timerId = getMassAttackPlannerScheduleTimerId(planId, target, batch.batchKey);
        try {
            if (typeof setHandlerOnTimeOut !== 'function') throw new Error('Persistent timeout scheduler is unavailable');
            setHandlerOnTimeOut(
                timerId,
                MASS_ATTACK_PLANNER_SCHEDULE_HANDLER,
                [planId, target, batch.batchKey, runToken, 'prepare'],
                getMassAttackPlannerScheduleDelay(batch.batchLaunchMs - MASS_ATTACK_PLANNER_COMMAND_PREPARATION_LEAD_MS, now),
                0,
                0
            );
            scheduledCount++;
        } catch (error) {
            batch.attackKeys.forEach(attackKey => {
                if (!plan.schedule.attacks[attackKey]) return;
                plan.schedule.attacks[attackKey].status = 'failed';
                plan.schedule.attacks[attackKey].failure = createMassAttackPlannerFailure('schedulerUnavailable', 'schedule', error.message);
            });
            console.error('[Mass Attack Planner] Could not schedule attack train', planId, batch.batchKey, error);
        }
    });
    targetRun.active = Object.values(plan.schedule.attacks).some(attack =>
        attack.target === target && attack.status === 'waiting' && attack.runToken === runToken
    );
    if (!saveMassAttackPlannerSchedulePlan(plan)) return { success: false, errorKey: 'massAttackPlanner.scheduleActionFailed' };
    notifyMassAttackPlannerScheduleUpdate(planId, target);
    if (!scheduledCount) return { success: false, errorKey: 'massAttackPlanner.scheduleActionFailed' };
    return { success: true, warning };
}

function retryMassAttackPlannerCancelledAttack(planId, target, row) {
    const plan = loadMassAttackPlannerPlans().find(savedPlan => savedPlan.id === planId);
    if (!plan) return { success: false, errorKey: 'massAttackPlanner.scheduleActionFailed' };
    plan.schedule = normalizeMassAttackPlannerSchedule(plan.schedule);
    const attackKey = getMassAttackPlannerRowKey(row);
    const failedAttack = plan.schedule.attacks[attackKey];
    if (failedAttack?.status !== 'failed' || failedAttack.failure?.code !== 'cancelledByPrevious') {
        return { success: false, errorKey: 'massAttackPlanner.retryNotAvailable' };
    }

    const validationError = getMassAttackPlannerScheduleValidationError([row], Timing.getCurrentServerTime(), planId);
    if (validationError) return { success: false, errorKey: validationError };

    const now = Timing.getCurrentServerTime();
    const existingTargetRun = plan.schedule.targets[target];
    const hasPendingRun = Object.values(plan.schedule.attacks).some(attack =>
        attack.target === target && ['waiting', 'sending'].includes(attack.status)
        && attack.runToken === existingTargetRun?.runToken
    );
    const runToken = hasPendingRun
        ? existingTargetRun.runToken
        : `run-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const targetRun = existingTargetRun || { runToken: '', active: false };
    targetRun.runToken = runToken;
    targetRun.active = true;
    plan.schedule.targets[target] = targetRun;

    const batchKey = JSON.stringify(['retry', attackKey, now]);
    const timerId = getMassAttackPlannerScheduleTimerId(planId, target, batchKey);
    plan.schedule.attacks[attackKey] = {
        ...failedAttack,
        target,
        runToken,
        launchMs: row.launchMs,
        batchLaunchMs: row.batchLaunchMs || row.launchMs,
        arrivalMs: row.arrivalMs,
        travelMs: row.travelMs,
        timerId,
        batchKey,
        status: 'waiting'
    };
    delete plan.schedule.attacks[attackKey].failure;

    if (!saveMassAttackPlannerSchedulePlan(plan)) {
        console.error('[Mass Attack Planner] Could not persist retried attack', planId, attackKey);
        return { success: false, errorKey: 'massAttackPlanner.scheduleActionFailed' };
    }

    try {
        if (typeof setHandlerOnTimeOut !== 'function') throw new Error('Persistent timeout scheduler is unavailable');
        setHandlerOnTimeOut(
            timerId,
            MASS_ATTACK_PLANNER_SCHEDULE_HANDLER,
            [planId, target, batchKey, runToken, 'prepare'],
            getMassAttackPlannerScheduleDelay((row.batchLaunchMs || row.launchMs) - MASS_ATTACK_PLANNER_COMMAND_PREPARATION_LEAD_MS, now),
            0,
            0
        );
    } catch (error) {
        const savedPlan = loadMassAttackPlannerPlans().find(savedPlan => savedPlan.id === planId);
        const attack = savedPlan?.schedule.attacks[attackKey];
        if (attack?.status === 'waiting' && attack.runToken === runToken) {
            updateMassAttackPlannerScheduleStatus(savedPlan, target, attackKey, 'failed',
                createMassAttackPlannerFailure('schedulerUnavailable', 'schedule', error.message));
            const activeRun = savedPlan.schedule.targets[target];
            if (activeRun) {
                activeRun.active = Object.values(savedPlan.schedule.attacks).some(item =>
                    item.target === target && ['waiting', 'sending'].includes(item.status) && item.runToken === runToken
                );
            }
            saveMassAttackPlannerSchedulePlan(savedPlan);
        }
        console.error('[Mass Attack Planner] Could not schedule retried attack', planId, attackKey, error);
        return { success: false, errorKey: 'massAttackPlanner.scheduleActionFailed' };
    }

    notifyMassAttackPlannerScheduleUpdate(planId, target);
    return { success: true };
}
