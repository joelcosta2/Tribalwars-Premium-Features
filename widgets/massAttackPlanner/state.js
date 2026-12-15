// Mass Attack Planner runtime state shared by the popup and the scheduler.

const massAttackPlannerState = {
    backdrop: null,
    unregisterEscape: null,
    closeDialog: null,
    scheduleUpdateCleanups: [],
    sendQueue: Promise.resolve(),
    preparedAttacks: new Map()
};
