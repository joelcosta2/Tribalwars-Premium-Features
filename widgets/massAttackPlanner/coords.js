// Mass Attack Planner coordinate helpers: parsing, normalising and distance.

function parseMassAttackPlannerCoords(text) {
    return Array.from(new Set(String(text || '').match(/\b\d{1,3}\|\d{1,3}/g) || []));
}

function getMassAttackPlannerSuggestedName(targetsText) {
    const firstTarget = parseMassAttackPlannerCoords(targetsText)[0];
    if (firstTarget && typeof getCachedVillageByCoords === 'function') {
        const [x, y] = firstTarget.split('|');
        try {
            const village = getCachedVillageByCoords(x, y);
            if (village?.name) return String(village.name).trim();
        } catch (error) {
            // Cached map data is optional; fall back to the player name.
        }
    }
    return String(game_data?.player?.name || '').trim();
}

function normalizeMassAttackPlannerCoords(coords) {
    const match = String(coords || '').match(/^(\d{1,3})\|(\d{1,3})$/);
    return match ? `${Number(match[1])}|${Number(match[2])}` : '';
}

function massAttackPlannerDistance(origin, target) {
    const [x1, y1] = origin.split('|').map(Number);
    const [x2, y2] = target.split('|').map(Number);
    return Math.hypot(x1 - x2, y1 - y2);
}
