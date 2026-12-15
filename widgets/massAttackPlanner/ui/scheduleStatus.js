// Mass Attack Planner UI: schedule status icons and view cleanup.

function clearMassAttackPlannerScheduleViews() {
    massAttackPlannerState.scheduleUpdateCleanups.splice(0).forEach(cleanup => cleanup());
}

const MASS_ATTACK_PLANNER_FAILURE_LABELS = {
    planInvalid: 'massAttackPlanner.failurePlanInvalid',
    originNotFound: 'massAttackPlanner.failureOriginNotFound',
    targetUnresolved: 'massAttackPlanner.failureTargetUnresolved',
    gameDataMissing: 'massAttackPlanner.failureGameDataMissing',
    securityTokensMissing: 'massAttackPlanner.failureSecurityTokensMissing',
    serverRejected: 'massAttackPlanner.failureServerRejected',
    invalidTroops: 'massAttackPlanner.failureInvalidTroops',
    insufficientTroops: 'massAttackPlanner.failureInsufficientTroops',
    confirmRejected: 'massAttackPlanner.failureConfirmRejected',
    sendRejected: 'massAttackPlanner.failureSendRejected',
    exception: 'massAttackPlanner.failureException',
    prepareFailed: 'massAttackPlanner.failurePrepareFailed',
    prepareTimeout: 'massAttackPlanner.failurePrepareTimeout',
    preparedExpired: 'massAttackPlanner.failurePreparedExpired',
    launchMissed: 'massAttackPlanner.failureLaunchMissed',
    runChanged: 'massAttackPlanner.failureRunChanged',
    persistFailed: 'massAttackPlanner.failurePersistFailed',
    schedulerUnavailable: 'massAttackPlanner.failureSchedulerUnavailable',
    cancelledByPrevious: 'massAttackPlanner.failureCancelledByPrevious'
};

// The tooltip renders data-tooltip-tpl as HTML, and failure details contain server text.
function escapeMassAttackPlannerHtml(text) {
    return String(text).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

function getMassAttackPlannerFailureTooltip(failure) {
    let origin = '?';
    try {
        origin = JSON.parse(failure.sourceBatchKey)[1] || origin;
    } catch (error) {
        // sourceBatchKey is empty unless the failure was a cascade.
    }
    const labelKey = MASS_ATTACK_PLANNER_FAILURE_LABELS[failure.code];
    const lines = [labelKey ? t(labelKey, { origin }) : t('massAttackPlanner.failureUnknown')];
    if (failure.detail) lines.push(t('massAttackPlanner.failureDetail', { detail: failure.detail }));
    if (failure.atMs) lines.push(t('massAttackPlanner.failureAt', { time: formatMassAttackPlannerTime(failure.atMs, undefined, true) }));
    return lines.map(escapeMassAttackPlannerHtml).join('<br>');
}

function renderMassAttackPlannerScheduleStatus(cell, attackState, onRetry) {
    cell.textContent = '';
    const status = attackState?.status;
    if (!status) return;
    const statusIcons = {
        waiting: { icon: '\u25f7', label: 'massAttackPlanner.statusWaiting' },
        sending: { icon: '\u2026', label: 'massAttackPlanner.statusSending' },
        sent: { icon: '\u2197', label: 'massAttackPlanner.statusSent' },
        done: { icon: '\u2713', label: 'massAttackPlanner.statusDone' },
        failed: { icon: '\u2715', label: 'massAttackPlanner.statusFailed' }
    };
    const statusInfo = statusIcons[status];
    if (!statusInfo) return;
    const canRetry = status === 'failed' && attackState.failure?.code === 'cancelledByPrevious' && typeof onRetry === 'function';
    const icon = document.createElement(canRetry ? 'button' : 'span');
    if (canRetry) {
        icon.type = 'button';
        icon.className = `mass-attack-planner-schedule-status mass-attack-planner-schedule-status-${status} mass-attack-planner-retry`;
    } else {
        icon.className = `mass-attack-planner-schedule-status mass-attack-planner-schedule-status-${status}`;
    }
    icon.textContent = statusInfo.icon;
    icon.setAttribute('data-title', t(statusInfo.label));
    if (status === 'failed' && attackState.failure) {
        const failureTooltip = getMassAttackPlannerFailureTooltip(attackState.failure);
        icon.setAttribute('data-tooltip-tpl', canRetry
            ? `${failureTooltip}<hr>${escapeMassAttackPlannerHtml(t('massAttackPlanner.retryCancelledAttack'))}`
            : failureTooltip);
    }
    icon.addEventListener('mouseenter', function () { toggleTooltip(icon, true); });
    icon.addEventListener('mouseleave', function () { toggleTooltip(icon, false); });
    icon.setAttribute('aria-label', icon.getAttribute('data-title'));
    if (canRetry) {
        icon.setAttribute('aria-label', `${icon.getAttribute('data-title')}: ${t('massAttackPlanner.retryCancelledAttack')}`);
        icon.addEventListener('click', function (event) {
            event.preventDefault();
            event.stopPropagation();
            onRetry();
        });
    } else {
        icon.setAttribute('role', 'img');
    }
    cell.appendChild(icon);
}
