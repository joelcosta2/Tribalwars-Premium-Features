// Mass Attack Planner constants: storage keys, timing limits, unit lists and plan sections.

const MASS_ATTACK_PLANNER_STORAGE_PREFIX = 'mass_attack_planner';
const MASS_ATTACK_PLANNER_PLANS_STORAGE_PREFIX = 'mass_attack_plans_v1';
const MASS_ATTACK_PLANNER_SCHEDULE_HANDLER = 'massAttackPlannerScheduledAttack';
const MASS_ATTACK_PLANNER_SCHEDULE_TIMEOUT_PREFIX = 'mass_attack_planner_attack';
const MASS_ATTACK_PLANNER_LATE_GRACE_MS = 2000;
const MASS_ATTACK_PLANNER_MAX_TIMEOUT_DELAY_MS = 2147000000;
const MASS_ATTACK_PLANNER_COMMAND_PREPARATION_LEAD_MS = 10000;
const MASS_ATTACK_PLANNER_REVALIDATE_LEAD_MS = 2000;
const MASS_ATTACK_PLANNER_PREPARE_RETRY_DELAY_MS = 250;
const MASS_ATTACK_PLANNER_MAX_PREPARE_ATTEMPTS = 5;
const MASS_ATTACK_PLANNER_MIN_PREPARE_ESTIMATE_MS = 400;
const MASS_ATTACK_PLANNER_MAX_PREPARED_AGE_MS = 15000;
const MASS_ATTACK_PLANNER_MAX_IMPORTED_PREPARED_AGE_MS = 2500;
const MASS_ATTACK_PLANNER_STATE_LOCK = 'mass-attack-planner-state';
// Planned spacing between ordered arrival slots, not between Fulls sharing a slot.
const MASS_ATTACK_PLANNER_MIN_ARRIVAL_GAP_MS = 100;
// The POST is fired this much before the launch time to cover the trip to the server; replaced by the
// calibrated value once a send has been observed, or by half the measured confirm round trip.
const MASS_ATTACK_PLANNER_DEFAULT_SEND_LEAD_MS = 75;
const MASS_ATTACK_PLANNER_MAX_SEND_LEAD_MS = 500;
// Max launch-time error used to calibrate the send lead; larger errors are treated as timer outliers.
const MASS_ATTACK_PLANNER_MAX_CALIBRATION_ERROR_MS = 400;
const MASS_ATTACK_PLANNER_SEND_LEAD_STORAGE_PREFIX = 'mass_attack_planner_send_lead';
// The 'send' phase wakes up this long before the fire time and then waits precisely, since timers in
// background tabs can fire up to ~1 s late.
const MASS_ATTACK_PLANNER_SEND_WAKE_LEAD_MS = 1500;
const MASS_ATTACK_PLANNER_ALL_TROOPS = 'ALL';
const MASS_ATTACK_PLANNER_FAKE_RAM = 'FAKE_RAM';
const MASS_ATTACK_PLANNER_FAKE_SCOUTS = 'FAKE_SCOUTS';
const MASS_ATTACK_PLANNER_FIVE_SCOUTS = 'FIVE_IF_AVAILABLE';
const MASS_ATTACK_PLANNER_UNIT_ORDER = ['spear', 'sword', 'axe', 'archer', 'spy', 'light', 'marcher', 'heavy', 'ram', 'catapult', 'knight', 'snob'];
const MASS_ATTACK_PLANNER_COLORS = { noble: '#2eb92e', nuke: '#ff0e0e', support: '#0eaeae' };
const MASS_ATTACK_PLANNER_NUKE_OPTIONS = [
    { unit: 'axe', labelKey: 'massAttackPlanner.unitAxe' },
    { unit: 'light', labelKey: 'massAttackPlanner.unitLight' },
    { unit: 'heavy', labelKey: 'massAttackPlanner.unitHeavy' },
    { unit: 'ram', labelKey: 'massAttackPlanner.unitRam' }
];
const MASS_ATTACK_PLANNER_SUPPORT_OPTIONS = [
    { unit: 'spear', labelKey: 'massAttackPlanner.unitSpear' },
    { unit: 'sword', labelKey: 'massAttackPlanner.unitSword' },
    { unit: 'spy', labelKey: 'massAttackPlanner.unitSpy' },
    { unit: 'knight', labelKey: 'massAttackPlanner.unitKnight' },
    { unit: 'heavy', labelKey: 'massAttackPlanner.unitHeavy' },
    { unit: 'catapult', labelKey: 'massAttackPlanner.unitCatapult' }
];
const MASS_ATTACK_PLANNER_SECTIONS = [
    { type: 'noble', labelKey: 'massAttackPlanner.nobles', countKey: 'massAttackPlanner.noblesPerTarget' },
    { type: 'nuke', labelKey: 'massAttackPlanner.nukes', countKey: 'massAttackPlanner.nukesPerTarget' },
    { type: 'support', labelKey: 'massAttackPlanner.support', countKey: 'massAttackPlanner.supportPerTarget' }
];
