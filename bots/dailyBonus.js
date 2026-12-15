/**
 * Checks if the daily bonus has been collected today (by server date) and attempts
 * collection if not. Schedules the next run at server midnight plus a random delay.
 */
async function checkAndScheduleDailyBonus() {
    if (!settings_cookies.general['show__auto_daily_bonus']) return;

    try {
        // Use server-local date to correctly identify "today" — toISOString() gives UTC,
        // so we shift by serverTimezoneOffsetMs first to get the server's wall-clock date.
        const serverLocalMs = Timing.getCurrentServerTime() + serverTimezoneOffsetMs;
        const todayKey = new Date(serverLocalMs).toISOString().split('T')[0];
        const lastDate = localStorage.getItem('daily_bonus_last_date');

        if (lastDate !== todayKey) {
            // New day (or never run) — only mark the date after a terminal result.
            const result = await autoDailyBonusCollect();
            if (result === 'collected' || result === 'already_collected') {
                localStorage.setItem('daily_bonus_last_date', todayKey);
            }
        }

        scheduleDailyBonusCheck();

    } catch (err) {
        console.error('[DailyBonus] Schedule error:', err);
        scheduleDailyBonusCheck();
    }
}

function scheduleDailyBonusCheck() {
    const persistedEndTime = Number(localStorage.getItem('endTime_daily_bonus_check'));
    if (persistedEndTime > Date.now()) return;

    const isBotProtectionActive = window.PremiumFeaturesBotProtection?.isActive?.();
    const nextServerMidnightMs = twWallClockToEpochMs(0, 0, 0, 1);
    const msUntilMidnight = nextServerMidnightMs - Timing.getCurrentServerTime();
    const retryDelay = 15 * 60 * 1000;
    const delay = isBotProtectionActive ? msUntilMidnight : Math.max(msUntilMidnight, retryDelay);

    setFunctionOnTimeOut(
        'daily_bonus_check',
        () => checkAndScheduleDailyBonus(),
        delay,
        0,
        isBotProtectionActive ? 120000 : Math.min(120000, Math.max(0, msUntilMidnight - retryDelay))
    );
}

/**
 * Two-step HTTP fetch to collect the available daily bonus chest.
 * Step 1: loads the bonus page to find the unlocked chest and its day number.
 * Step 2: POSTs to the collect endpoint with the day number and CSRF token.
 */
async function autoDailyBonusCollect() {
    if (!game_data) return 'failed';

    try {
        const dailyBonusPageUrl = game_data.link_base_pure + "info_player&mode=daily_bonus";

        // Step 1: Load the daily bonus page to find today's collectible chest
        const pageRes = await fetch(dailyBonusPageUrl, {
            credentials: "include"
        });
        const html = await pageRes.text();

        // Step 2: Parse HTML — chest state classes (unlocked/opened) are applied by JS at runtime
        // and don't exist in the server-rendered HTML. Extract data from the DailyBonus.init({...})
        // script block instead, which carries is_locked and is_collected for every chest.
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const scripts = Array.from(doc.querySelectorAll('script'));
        const initScriptText = scripts.map(s => s.textContent).find(t => t.includes('DailyBonus.init('));

        let bonusData;
        if (initScriptText) {
            const initStart = initScriptText.indexOf('DailyBonus.init(') + 'DailyBonus.init('.length;
            let depth = 0, pos = initStart;
            while (pos < initScriptText.length) {
                if (initScriptText[pos] === '{') depth++;
                else if (initScriptText[pos] === '}') { depth--; if (depth === 0) break; }
                pos++;
            }
            try { bonusData = JSON.parse(initScriptText.slice(initStart, pos + 1)); } catch (e) {
                console.error('[DailyBonus] Failed to parse DailyBonus.init data:', e);
            }
        }

        if (!bonusData?.chests) {
            console.warn('[DailyBonus] No chest data found in page script.');
            return 'failed';
        }
        console.log('[DailyBonus] Chests parsed:', Object.values(bonusData.chests).map(c => `day${c.day}:locked=${c.is_locked},collected=${c.is_collected}`));

        // Find first chest that is unlocked and not yet collected
        const targetChest = Object.values(bonusData.chests).find(c => !c.is_locked && !c.is_collected);

        if (!targetChest) {
            console.log('[DailyBonus] No chest available to collect today (already collected or all locked).');
            return 'already_collected';
        }

        const day = targetChest.day;
        console.log(`[DailyBonus] Collecting day ${day}...`);

        // Step 3: POST to collect the chest
        const collectRes = await fetch(game_data.link_base_pure + "daily_bonus&ajaxaction=open", {
            method: "POST",
            headers: {
                "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
                "tribalwars-ajax": "1",
                "x-requested-with": "XMLHttpRequest"
            },
            referrer: dailyBonusPageUrl,
            body: `day=${day}&from_screen=profile&h=${game_data.csrf}`,
            credentials: "include"
        });

        const result = await collectRes.json();

        if (result?.error) {
            showAutoHideBox(t('dailyBonus.apiError', { error: result.error }), true);
            return 'failed';
        } else {
            showAutoHideBox(t('dailyBonus.collectedDay', { day }), false);
            DailyBonus?.reportViewed();
            console.log('[DailyBonus] Success:', result);
            return 'collected';
        }

    } catch (err) {
        console.error('[DailyBonus] Failed:', err);
        showAutoHideBox(t('dailyBonus.collectFailed'), true);
        return 'failed';
    }
}
