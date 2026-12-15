// Mass Attack Planner runner: prepares and sends scheduled attack trains and re-arms the queue.

function getMassAttackPlannerPreparedAttackKey(planId, target, batchKey, runToken) {
    return JSON.stringify([planId, target, batchKey, runToken].map(value => String(value)));
}

function prepareMassAttackPlannerAttack(planId, target, batchKey, attackKeys, launchMs) {
    const plan = loadMassAttackPlannerPlans().find(savedPlan => savedPlan.id === planId);
    const planInvalid = { success: false, retryable: false, errorCode: 'planInvalid' };
    if (!plan || typeof prepareAttackTrain !== 'function') return Promise.resolve(planInvalid);
    const rows = getMassAttackPlannerInputRows(plan.input, getMassAttackPlannerUnitSpeeds());
    if (!rows.length) return Promise.resolve(planInvalid);
    const rowByKey = new Map(rows.map(row => [getMassAttackPlannerRowKey(row), row]));
    const attacks = attackKeys.map(function (attackKey) {
        const row = rowByKey.get(attackKey);
        if (!row) return null;
        const scheduled = plan.schedule.attacks[attackKey];
        if (!scheduled) return null;
        row.launchMs = scheduled.launchMs;
        row.batchLaunchMs = scheduled.batchLaunchMs;
        row.arrivalMs = scheduled.arrivalMs;
        row.travelMs = scheduled.travelMs;
        return row;
    });
    if (attacks.some(attack => !attack)) return Promise.resolve(planInvalid);

    const villages = getMassAttackPlannerOwnVillages();
    const sourceVillage = villages.find(village => normalizeMassAttackPlannerCoords(village.coords) === attacks[0].origin);
    if (!sourceVillage) return Promise.resolve({ success: false, retryable: false, errorCode: 'originNotFound', detail: attacks[0].origin });
    if (attacks.some(attack => attack.origin !== attacks[0].origin || attack.target !== attacks[0].target || attack.type !== attacks[0].type || attack.batchLaunchMs !== launchMs)) {
        return Promise.resolve(planInvalid);
    }

    return resolveMassAttackPlannerTargetId(attacks[0].target).then(function (targetId) {
        if (!targetId) return { success: false, errorCode: 'targetUnresolved', detail: attacks[0].target };
        return prepareAttackTrain(
            attacks.map(attack => ({ troops: attack.troops })),
            sourceVillage.id,
            targetId,
            attacks[0].target,
            attacks[0].type === 'support' ? 'support' : 'attack',
            attacks[0].importId ? { building: attacks[0].building } : {}
        ).then(function (prepared) {
            if (prepared?.success && attacks[0].importId) prepared.requiresFreshTroops = true;
            return prepared;
        });
    });
}

function executeMassAttackPlannerAttack(preparedAttack) {
    if (!preparedAttack?.success) return Promise.resolve(preparedAttack || { success: false });
    return sendPreparedAttackTrain(preparedAttack);
}

function updateMassAttackPlannerQueueAfterSend(plan, target, runToken, sentAttackKeys, result) {
    const schedule = plan.schedule;
    const sentRows = sentAttackKeys.map(attackKey => ({ key: attackKey, attack: schedule.attacks[attackKey] }))
        .filter(item => item.attack)
        .sort((first, second) => first.attack.arrivalMs - second.attack.arrivalMs);
    if (!sentRows.length) return [];

    const exactCommands = Array.isArray(result.sentCommands) && result.sentCommands.length === sentRows.length
        ? result.sentCommands.slice().sort((first, second) => first.endTimeMs - second.endTimeMs)
        : null;
    const serverTimeMs = Number(result.serverTimeMs) || Timing.getCurrentServerTime();
    const requestDurationMs = Math.min(1000, Math.max(0, Number(result.requestDurationMs) || 0));
    // The whole train is one POST, so every command of it leaves at the same server time.
    const estimatedLaunchMs = serverTimeMs - requestDurationMs / 2;

    sentRows.forEach(function (item, index) {
        const actualArrivalMs = exactCommands
            ? Number(exactCommands[index].endTimeMs)
            : estimatedLaunchMs + item.attack.travelMs;
        item.attack.actualArrivalMs = actualArrivalMs;
        item.attack.arrivalSource = exactCommands ? 'command-list' : 'response-estimate';
        item.attack.commandId = exactCommands ? String(exactCommands[index].id) : '';
    });

    const completedArrivals = [];
    const pendingBatches = new Map();
    Object.entries(schedule.attacks).forEach(function ([attackKey, attack]) {
        if (attack.target !== target || attack.runToken !== runToken) return;
        if (['sent', 'done'].includes(attack.status) && attack.actualArrivalMs > 0) completedArrivals.push(attack);
        if (!['waiting', 'sending'].includes(attack.status)) return;
        if (!pendingBatches.has(attack.batchKey)) pendingBatches.set(attack.batchKey, []);
        pendingBatches.get(attack.batchKey).push(attackKey);
    });

    const pendingSlots = new Map();
    pendingBatches.forEach(function (attackKeys, batchKey) {
        const attacks = attackKeys.map(attackKey => schedule.attacks[attackKey]);
        // Full batches keep their original slot after a timing adjustment.
        const slotKey = attacks[0].fullArrivalSlotMs ?? batchKey;
        if (!pendingSlots.has(slotKey)) pendingSlots.set(slotKey, []);
        const batchLaunchMs = Math.min(...attacks.map(attack => attack.batchLaunchMs));
        pendingSlots.get(slotKey).push({ batchKey, attackKeys, attacks, batchLaunchMs });
    });
    const slots = Array.from(pendingSlots.values(), function (batches) {
        const attacks = batches.flatMap(batch => batch.attacks);
        return {
            batches,
            attacks,
            fullArrivalSlotMs: attacks[0].fullArrivalSlotMs,
            firstArrivalMs: Math.min(...attacks.map(attack => attack.arrivalMs)),
            lastArrivalMs: Math.max(...attacks.map(attack => attack.arrivalMs)),
            firstLaunchMs: Math.min(...batches.map(batch => batch.batchLaunchMs))
        };
    }).sort((first, second) => first.firstArrivalMs - second.firstArrivalMs);

    const minimumLaunchMs = (Number(result.refreshCompletedServerMs) || serverTimeMs) + MASS_ATTACK_PLANNER_MIN_ARRIVAL_GAP_MS;
    let nextArrivalFloorMs = -Infinity;
    const adjustedBatches = [];
    slots.forEach(function (slot) {
        const isFullPeer = attack => slot.fullArrivalSlotMs != null && attack.fullArrivalSlotMs === slot.fullArrivalSlotMs;
        const priorSentArrivalMs = completedArrivals
            .filter(attack => !isFullPeer(attack) && attack.arrivalMs <= slot.firstArrivalMs)
            .reduce((latest, arrival) => Math.max(latest, arrival.actualArrivalMs), -Infinity);
        const arrivalFloorMs = Math.max(
            nextArrivalFloorMs,
            priorSentArrivalMs + MASS_ATTACK_PLANNER_MIN_ARRIVAL_GAP_MS
        );
        // Later slots that are already travelling bound how late this slot may land.
        const laterSentArrivalMs = completedArrivals
            .filter(attack => !isFullPeer(attack) && attack.arrivalMs > slot.lastArrivalMs)
            .reduce((earliest, arrival) => Math.min(earliest, arrival.actualArrivalMs), Infinity);
        const arrivalCeilingMs = laterSentArrivalMs - MASS_ATTACK_PLANNER_MIN_ARRIVAL_GAP_MS;
        // A Full peer can already be firing while this send is refreshing its command list.
        const launchShiftMs = isFullPeer(sentRows[0].attack) ? 0 : minimumLaunchMs - slot.firstLaunchMs;
        let shiftMs = Math.max(0, arrivalFloorMs - slot.firstArrivalMs, launchShiftMs);
        if (!shiftMs && slot.lastArrivalMs > arrivalCeilingMs) {
            // Pull the slot earlier only if every batch can still be prepared and it stays after the floor.
            const earliestLaunchMs = minimumLaunchMs + MASS_ATTACK_PLANNER_COMMAND_PREPARATION_LEAD_MS;
            const pullMs = Math.min(
                slot.lastArrivalMs - arrivalCeilingMs,
                slot.firstLaunchMs - earliestLaunchMs,
                slot.firstArrivalMs - arrivalFloorMs
            );
            if (pullMs > 0) shiftMs = -pullMs;
        }
        if (shiftMs !== 0) {
            slot.attacks.forEach(function (attack) {
                attack.launchMs += shiftMs;
                attack.batchLaunchMs += shiftMs;
                attack.arrivalMs += shiftMs;
            });
            slot.batches.forEach(function (batch) {
                batch.batchLaunchMs += shiftMs;
                adjustedBatches.push(batch);
            });
        }
        nextArrivalFloorMs = slot.lastArrivalMs + shiftMs + MASS_ATTACK_PLANNER_MIN_ARRIVAL_GAP_MS;
    });

    if (adjustedBatches.length && saveMassAttackPlannerSchedulePlan(plan)) {
        adjustedBatches.filter(batch => batch.attacks.every(attack => attack.status === 'waiting')).forEach(function (batch) {
            const timerId = batch.attacks[0].timerId;
            clearMassAttackPlannerScheduleTimer(timerId);
            try {
                setHandlerOnTimeOut(
                    timerId,
                    MASS_ATTACK_PLANNER_SCHEDULE_HANDLER,
                    [plan.id, target, batch.batchKey, runToken, 'prepare'],
                    getMassAttackPlannerScheduleDelay(
                        batch.batchLaunchMs - MASS_ATTACK_PLANNER_COMMAND_PREPARATION_LEAD_MS,
                        Timing.getCurrentServerTime()
                    ),
                    0,
                    0
                );
            } catch (error) {
                batch.attackKeys.forEach(attackKey => updateMassAttackPlannerScheduleStatus(plan, target, attackKey, 'failed',
                    createMassAttackPlannerFailure('schedulerUnavailable', 'schedule', error.message)));
                console.error('[Mass Attack Planner] Could not rearm adjusted attack train', plan.id, batch.batchKey, error);
            }
        });
    }
    return adjustedBatches;
}

function withMassAttackPlannerStateLock(task) {
    if (typeof navigator !== 'undefined' && navigator.locks?.request) {
        return navigator.locks.request(MASS_ATTACK_PLANNER_STATE_LOCK, { mode: 'exclusive' }, task);
    }
    const run = massAttackPlannerState.sendQueue.then(task);
    massAttackPlannerState.sendQueue = run.catch(() => {});
    return run;
}

// The lock only covers this synchronous read-modify-write of the stored plan; network requests must stay outside it.
function updateMassAttackPlannerPlan(planId, mutator) {
    return withMassAttackPlannerStateLock(function () {
        const plan = loadMassAttackPlannerPlans().find(savedPlan => savedPlan.id === planId);
        if (!plan) return { save: false };
        plan.schedule = normalizeMassAttackPlannerSchedule(plan.schedule);
        const outcome = mutator(plan) || { save: false };
        if (outcome.save) outcome.saved = saveMassAttackPlannerSchedulePlan(plan);
        return outcome;
    });
}

function getMassAttackPlannerBatch(plan, target, batchKey, runToken, statuses) {
    const targetRun = plan.schedule.targets[target];
    if (!targetRun?.active || targetRun.runToken !== runToken) return null;
    const attackKeys = Object.keys(plan.schedule.attacks).filter(function (attackKey) {
        const attack = plan.schedule.attacks[attackKey];
        return attack.batchKey === batchKey && attack.target === target && statuses.includes(attack.status) && attack.runToken === runToken;
    });
    if (!attackKeys.length) return null;
    const firstAttack = plan.schedule.attacks[attackKeys[0]];
    return {
        planId: plan.id,
        target,
        batchKey,
        runToken,
        attackKeys,
        firstAttack,
        batchLaunchMs: firstAttack.batchLaunchMs || firstAttack.launchMs
    };
}

function getMassAttackPlannerWaitingBatch(plan, target, batchKey, runToken) {
    return getMassAttackPlannerBatch(plan, target, batchKey, runToken, ['waiting']);
}

function loadMassAttackPlannerWaitingBatch(planId, target, batchKey, runToken) {
    const plan = loadMassAttackPlannerPlans().find(savedPlan => savedPlan.id === planId);
    if (!plan) return null;
    plan.schedule = normalizeMassAttackPlannerSchedule(plan.schedule);
    return getMassAttackPlannerWaitingBatch(plan, target, batchKey, runToken);
}

function loadMassAttackPlannerSendingBatch(planId, target, batchKey, runToken) {
    const plan = loadMassAttackPlannerPlans().find(savedPlan => savedPlan.id === planId);
    if (!plan) return null;
    plan.schedule = normalizeMassAttackPlannerSchedule(plan.schedule);
    return getMassAttackPlannerBatch(plan, target, batchKey, runToken, ['sending']);
}

function scheduleMassAttackPlannerBatchPhase(batch, phase, atMs) {
    setHandlerOnTimeOut(
        batch.firstAttack.timerId,
        MASS_ATTACK_PLANNER_SCHEDULE_HANDLER,
        [batch.planId, batch.target, batch.batchKey, batch.runToken, phase],
        getMassAttackPlannerScheduleDelay(atMs, Timing.getCurrentServerTime()),
        0,
        0
    );
}

function waitMassAttackPlannerMs(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function getMassAttackPlannerSendLeadStorageKey() {
    const world = game_data?.world || window.location.hostname || 'unknown_world';
    return `${MASS_ATTACK_PLANNER_SEND_LEAD_STORAGE_PREFIX}_${world}`;
}

function clampMassAttackPlannerSendLead(ms) {
    return Math.round(Math.min(MASS_ATTACK_PLANNER_MAX_SEND_LEAD_MS, Math.max(0, ms)));
}

/**
 * How long before the launch time the POST must be fired so the server registers it on time: the value
 * calibrated from previous sends, otherwise half the confirm round trip measured while preparing.
 */
function getMassAttackPlannerSendLeadMs(prepared) {
    const stored = localStorage.getItem(getMassAttackPlannerSendLeadStorageKey());
    if (stored !== null && Number.isFinite(Number(stored))) return clampMassAttackPlannerSendLead(Number(stored));
    const roundTripMs = Number(prepared?.confirmRoundTripMs);
    return clampMassAttackPlannerSendLead(roundTripMs > 0 ? roundTripMs / 2 : MASS_ATTACK_PLANNER_DEFAULT_SEND_LEAD_MS);
}

// launchErrorMs = observed arrival - planned arrival; a positive error means the POST reached the server late.
function calibrateMassAttackPlannerSendLead(usedLeadMs, launchErrorMs) {
    if (!Number.isFinite(launchErrorMs) || Math.abs(launchErrorMs) > MASS_ATTACK_PLANNER_MAX_CALIBRATION_ERROR_MS) return;
    localStorage.setItem(getMassAttackPlannerSendLeadStorageKey(), String(clampMassAttackPlannerSendLead(usedLeadMs + launchErrorMs / 2)));
}

// setTimeout is too coarse (and throttled to ~1 s in background tabs), so the last stretch yields through a
// MessageChannel, which is not throttled, until the exact server time.
function waitUntilMassAttackPlannerServerMs(targetMs) {
    return new Promise(function (resolve) {
        const channel = new MessageChannel();
        const tick = function () {
            const remainingMs = targetMs - Timing.getCurrentServerTime();
            if (remainingMs <= 0) {
                channel.port1.close();
                resolve();
            } else if (remainingMs > 30 && !document.hidden) {
                setTimeout(tick, remainingMs - 30);
            } else {
                channel.port2.postMessage(null);
            }
        };
        channel.port1.onmessage = tick;
        tick();
    });
}

// Local revalidation of a prepared train: same session token and recent enough to still be trusted.
function isMassAttackPlannerPreparedAttackValid(prepared) {
    if (!prepared?.success) return false;
    const gameData = typeof unsafeWindow !== 'undefined' ? unsafeWindow.game_data : window.game_data;
    if (prepared.csrfToken && gameData?.csrf && prepared.csrfToken !== gameData.csrf) return false;
    const maxAge = prepared.requiresFreshTroops
        ? MASS_ATTACK_PLANNER_MAX_IMPORTED_PREPARED_AGE_MS
        : MASS_ATTACK_PLANNER_MAX_PREPARED_AGE_MS;
    return Timing.getCurrentServerTime() - Number(prepared.preparedAtServerMs) <= maxAge;
}

/**
 * Returns a valid prepared train, preparing it again when needed. Retries only while a new attempt is still
 * expected to finish before the launch time, so a retry can never make the attack land late.
 * @returns {Promise<{prepared?: object, failure?: object}>} a failure when no valid train could be prepared in time
 */
async function ensureMassAttackPlannerPreparedAttack(batch) {
    const preparedKey = getMassAttackPlannerPreparedAttackKey(batch.planId, batch.target, batch.batchKey, batch.runToken);
    const existing = massAttackPlannerState.preparedAttacks.get(preparedKey);
    if (existing && isMassAttackPlannerPreparedAttackValid(existing)) return { prepared: existing };
    massAttackPlannerState.preparedAttacks.delete(preparedKey);

    let estimateMs = MASS_ATTACK_PLANNER_MIN_PREPARE_ESTIMATE_MS;
    let lastFailure = null;
    for (let attempt = 1; attempt <= MASS_ATTACK_PLANNER_MAX_PREPARE_ATTEMPTS; attempt++) {
        if (Timing.getCurrentServerTime() + estimateMs > batch.batchLaunchMs) break;
        const startedAt = performance.now();
        let prepared;
        try {
            prepared = await prepareMassAttackPlannerAttack(batch.planId, batch.target, batch.batchKey, batch.attackKeys, batch.batchLaunchMs);
        } catch (error) {
            console.error('[Mass Attack Planner] Attack train preparation threw', batch.planId, batch.batchKey, error);
            prepared = { success: false, errorCode: 'exception', detail: error.message };
        }
        if (prepared?.success) {
            prepared.preparedAtServerMs = Timing.getCurrentServerTime();
            return { prepared };
        }
        lastFailure = createMassAttackPlannerFailure(prepared?.errorCode || 'prepareFailed', 'prepare', prepared?.detail || prepared?.error);
        if (prepared?.retryable === false) return { failure: lastFailure };
        estimateMs = Math.max(MASS_ATTACK_PLANNER_MIN_PREPARE_ESTIMATE_MS, performance.now() - startedAt);
        if (attempt < MASS_ATTACK_PLANNER_MAX_PREPARE_ATTEMPTS) await waitMassAttackPlannerMs(MASS_ATTACK_PLANNER_PREPARE_RETRY_DELAY_MS);
    }
    return { failure: lastFailure || createMassAttackPlannerFailure('prepareTimeout', 'prepare') };
}

function notifyMassAttackPlannerBatchFailure(batchKey, target, cancelledCount) {
    let origin = '';
    try {
        origin = JSON.parse(batchKey)[1] || '';
    } catch (error) {
        origin = '';
    }
    if (typeof showAutoHideBox === 'function') {
        showAutoHideBox(t('massAttackPlanner.scheduleAttackFailed', { origin, target, count: cancelledCount }), true);
    }
}

// Fails the batch and every later-landing attack of the same target run.
async function failMassAttackPlannerBatch(planId, target, batchKey, runToken, failure) {
    massAttackPlannerState.preparedAttacks.delete(getMassAttackPlannerPreparedAttackKey(planId, target, batchKey, runToken));
    const outcome = await updateMassAttackPlannerPlan(planId, function (plan) {
        const batchEntries = Object.entries(plan.schedule.attacks).filter(([, attack]) =>
            attack.batchKey === batchKey && attack.target === target && attack.runToken === runToken && ['waiting', 'sending'].includes(attack.status)
        );
        if (!batchEntries.length) return { save: false };
        const firstArrivalMs = Math.min(...batchEntries.map(([, attack]) => attack.arrivalMs));
        clearMassAttackPlannerScheduleTimer(batchEntries[0][1].timerId);
        batchEntries.forEach(([attackKey]) => updateMassAttackPlannerScheduleStatus(plan, target, attackKey, 'failed', failure));
        return { save: true, cancelledCount: failMassAttackPlannerFollowingAttacks(plan, target, runToken, firstArrivalMs, batchKey) };
    });
    if (!outcome?.save) return;
    notifyMassAttackPlannerBatchFailure(batchKey, target, outcome.cancelledCount);
    notifyMassAttackPlannerScheduleUpdate(planId, target);
}

async function prepareMassAttackPlannerBatchStep(batch, phase) {
    const { prepared, failure } = await ensureMassAttackPlannerPreparedAttack(batch);
    if (!prepared) return failMassAttackPlannerBatch(batch.planId, batch.target, batch.batchKey, batch.runToken, failure);

    const preparedKey = getMassAttackPlannerPreparedAttackKey(batch.planId, batch.target, batch.batchKey, batch.runToken);
    // The run may have been stopped or its launch time shifted while preparing.
    const current = loadMassAttackPlannerWaitingBatch(batch.planId, batch.target, batch.batchKey, batch.runToken);
    if (!current) {
        massAttackPlannerState.preparedAttacks.delete(preparedKey);
        return;
    }
    massAttackPlannerState.preparedAttacks.set(preparedKey, prepared);
    const revalidateAtMs = current.batchLaunchMs - MASS_ATTACK_PLANNER_REVALIDATE_LEAD_MS;
    if (phase === 'prepare' && Timing.getCurrentServerTime() < revalidateAtMs) {
        scheduleMassAttackPlannerBatchPhase(current, 'revalidate', revalidateAtMs);
    } else {
        scheduleMassAttackPlannerBatchPhase(current, 'send', current.batchLaunchMs - MASS_ATTACK_PLANNER_SEND_WAKE_LEAD_MS);
    }
    notifyMassAttackPlannerScheduleUpdate(batch.planId, batch.target);
}

async function sendMassAttackPlannerBatchStep(batch) {
    const { planId, target, batchKey, runToken, attackKeys } = batch;
    const preparedKey = getMassAttackPlannerPreparedAttackKey(planId, target, batchKey, runToken);
    const prepared = massAttackPlannerState.preparedAttacks.get(preparedKey);
    massAttackPlannerState.preparedAttacks.delete(preparedKey);
    const sendLeadMs = getMassAttackPlannerSendLeadMs(prepared);
    if (!isMassAttackPlannerPreparedAttackValid(prepared)) {
        return failMassAttackPlannerBatch(planId, target, batchKey, runToken,
            createMassAttackPlannerFailure('preparedExpired', 'send'));
    }

    // Lock and persistence happen before the fire time so they never delay the POST itself.
    const claim = await updateMassAttackPlannerPlan(planId, function (plan) {
        const waitingBatch = getMassAttackPlannerWaitingBatch(plan, target, batchKey, runToken);
        if (!waitingBatch) return { save: false };
        waitingBatch.attackKeys.forEach(attackKey => updateMassAttackPlannerScheduleStatus(plan, target, attackKey, 'sending'));
        return { save: true, batchLaunchMs: waitingBatch.batchLaunchMs };
    });
    if (!claim?.save) return;
    if (!claim.saved) {
        console.error('[Mass Attack Planner] Could not persist scheduled attack train status', planId, batchKey);
        return failMassAttackPlannerBatch(planId, target, batchKey, runToken,
            createMassAttackPlannerFailure('persistFailed', 'send'));
    }
    const releaseRefreshProtection = window.PreventRefresh.begin();
    const finishSidebarActivity = window.SidebarIcons?.beginActivity('widget-mass-attack-planner-popup');
    let sendSucceeded = false;
    try {
        notifyMassAttackPlannerScheduleUpdate(planId, target);

        let result;
        try {
            let fireAtMs = claim.batchLaunchMs - sendLeadMs;
            while (true) {
                await waitUntilMassAttackPlannerServerMs(fireAtMs);
                const currentBatch = loadMassAttackPlannerSendingBatch(planId, target, batchKey, runToken);
                if (!currentBatch) {
                    await failMassAttackPlannerBatch(planId, target, batchKey, runToken,
                        createMassAttackPlannerFailure('runChanged', 'send'));
                    return;
                }
                fireAtMs = currentBatch.batchLaunchMs - sendLeadMs;
                const nowMs = Timing.getCurrentServerTime();
                if (nowMs > fireAtMs + MASS_ATTACK_PLANNER_LATE_GRACE_MS) {
                    await failMassAttackPlannerBatch(planId, target, batchKey, runToken,
                        createMassAttackPlannerFailure('launchMissed', 'send', `${Math.round(nowMs - fireAtMs)} ms`));
                    return;
                }
                if (!isMassAttackPlannerPreparedAttackValid(prepared)) {
                    await failMassAttackPlannerBatch(planId, target, batchKey, runToken,
                        createMassAttackPlannerFailure('preparedExpired', 'send'));
                    return;
                }
                if (nowMs < fireAtMs) continue;
                result = await executeMassAttackPlannerAttack(prepared);
                break;
            }
        } catch (error) {
            console.error('[Mass Attack Planner] Scheduled attack train failed', planId, batchKey, error);
            result = { success: false, errorCode: 'exception', detail: error.message };
        }

        const sendFailure = result?.success ? null
            : createMassAttackPlannerFailure(result?.errorCode || 'sendRejected', 'send', result?.detail || result?.error);

        const outcome = await updateMassAttackPlannerPlan(planId, function (plan) {
            const sentKeys = attackKeys.filter(function (attackKey) {
                const attack = plan.schedule.attacks[attackKey];
                return attack && attack.status === 'sending' && attack.batchKey === batchKey;
            });
            if (!sentKeys.length) return { save: false };
            const firstArrivalMs = Math.min(...sentKeys.map(attackKey => plan.schedule.attacks[attackKey].arrivalMs));
            sentKeys.forEach(attackKey => updateMassAttackPlannerScheduleStatus(plan, target, attackKey, result?.success ? 'sent' : 'failed', sendFailure));
            if (result?.success) {
                updateMassAttackPlannerQueueAfterSend(plan, target, runToken, sentKeys, result);
                const firstSent = plan.schedule.attacks[sentKeys.reduce((first, attackKey) =>
                    plan.schedule.attacks[attackKey].arrivalMs < plan.schedule.attacks[first].arrivalMs ? attackKey : first)];
                const launchErrorMs = firstSent.arrivalSource === 'command-list'
                    ? firstSent.actualArrivalMs - firstSent.arrivalMs
                    : NaN;
                return { save: true, cancelledCount: 0, launchErrorMs };
            }
            return { save: true, cancelledCount: failMassAttackPlannerFollowingAttacks(plan, target, runToken, firstArrivalMs, batchKey) };
        });
        if (outcome?.save && !outcome.saved) {
            console.error('[Mass Attack Planner] Could not persist scheduled attack train result', planId, batchKey);
            return;
        }
        if (result?.success) {
            calibrateMassAttackPlannerSendLead(sendLeadMs, outcome?.launchErrorMs);
            if (result.message && typeof showAutoHideBox === 'function') showAutoHideBox(result.message, false);
            sendSucceeded = Boolean(outcome?.saved);
        } else if (outcome?.save) {
            notifyMassAttackPlannerBatchFailure(batchKey, target, outcome.cancelledCount);
        }
        notifyMassAttackPlannerScheduleUpdate(planId, target);
    } finally {
        releaseRefreshProtection();
        finishSidebarActivity?.(!sendSucceeded, !!massAttackPlannerState.backdrop);
    }
}

async function processMassAttackPlannerBatch(planId, target, batchKey, runToken, phase) {
    const batch = loadMassAttackPlannerWaitingBatch(planId, target, batchKey, runToken);
    if (!batch) return;
    const phaseStartMs = phase === 'send'
        ? batch.batchLaunchMs - MASS_ATTACK_PLANNER_SEND_WAKE_LEAD_MS
        : batch.batchLaunchMs - (phase === 'revalidate' ? MASS_ATTACK_PLANNER_REVALIDATE_LEAD_MS : MASS_ATTACK_PLANNER_COMMAND_PREPARATION_LEAD_MS);
    if (Timing.getCurrentServerTime() < phaseStartMs) {
        scheduleMassAttackPlannerBatchPhase(batch, phase, phaseStartMs);
        return;
    }
    if (phase === 'send') return sendMassAttackPlannerBatchStep(batch);
    return prepareMassAttackPlannerBatchStep(batch, phase);
}

// Phases: 'prepare' (10 s before launch), 'revalidate' (2 s before) and 'send' (wakes 1.5 s before, then fires
// the POST exactly at launch minus the send lead).
function handleMassAttackPlannerScheduledAttack(planId, target, batchKey, runToken, phase) {
    return processMassAttackPlannerBatch(planId, target, batchKey, runToken, phase || 'prepare').catch(function (error) {
        console.error('[Mass Attack Planner] Scheduled attack train step failed', planId, batchKey, error);
        return failMassAttackPlannerBatch(planId, target, batchKey, runToken,
            createMassAttackPlannerFailure('exception', 'schedule', error.message))
            .catch(innerError => console.error('[Mass Attack Planner] Could not fail attack train', planId, batchKey, innerError));
    });
}

if (typeof registerTimeoutHandler === 'function') {
    registerTimeoutHandler(MASS_ATTACK_PLANNER_SCHEDULE_HANDLER, handleMassAttackPlannerScheduledAttack);
}
