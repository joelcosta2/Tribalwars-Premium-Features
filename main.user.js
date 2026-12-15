// ==UserScript==
// @name         Tribalwars: Premium Features
// @version      5.0.8
// @description  Feature-rich enhancement suite for TribalWars. Widgets: Village List, Notepad, Extra Build Queue, Recruit Troops. Map: hover details, outgoing command overlay, attack heat-map, custom CTX attack template buttons, large map view. Automation: Auto Daily Bonus collection. UI: Custom Navigation Bar, Navigation Arrows, Visual Building Overview. Settings: full import/export support.
// @author       killwilll
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/i18n/i18n_utils.js
// @resource     i18n_en      https://github.com/joelcosta2/Tribalwars_Script/raw/master/i18n/en.json
// @resource     i18n_pt      https://github.com/joelcosta2/Tribalwars_Script/raw/master/i18n/pt.json
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/utils/core/core_twstats.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/utils/text/emojiMap.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/utils/core/core_storage.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/utils/core/core_state.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/utils/core/core_utils.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/utils/ui/core_widgets.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/utils/core/core_time.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/utils/core/core_async.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/utils/core/core_scheduler.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/utils/core/preventRefresh.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/utils/map/mapDataCache.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/utils/text/bbcode.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/utils/game/worldGameData.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/utils/game/buildingsData.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/utils/game/attackLauncher.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/utils/game/nativeMemo.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/utils/core/core_indexeddb.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/utils/managers/pageFetchManager.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/utils/managers/resourcesManager.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/utils/managers/buildingsManager.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/utils/managers/researchManager.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/utils/managers/marketTransportsManager.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/utils/managers/commandsManager.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/utils/core/core_bot_protection.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/utils/ui/core_css.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/utils/ui/core_darkmode.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/utils/ui/core_sidebar.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/utils/core/core_settings.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/utils/map/mapSdk.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/utils/map/ctxCustom.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/widgets/villageArrows.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/widgets/navigationBar.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/utils/managers/reportsManager.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/features/map/mapHeatOverlay.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/features/map/mapOutgoingIcons.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/features/map/mapHoverInfo.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/features/map/mapContextButtons.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/features/map/map.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/features/allyReservations.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/features/marketActions.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/features/map/mapGroups.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/features/map/savedPositions.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/features/map/mapGroupQuickLinks.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/features/overview.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/features/overviewVillages/init.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/features/overviewVillages/productionTable.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/features/overviewVillages/buildingsTable.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/features/overviewVillages/troopsTable.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/features/overviewVillages/techTable.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/features/overviewVillages/commandsTable.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/features/overviewVillages/marketTable.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/features/overviewVillages/dynamicGroups.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/features/overviewVillages/manualGroups.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/features/overviewVillages/navigationMenu.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/features/overviewVillages/quickLinks.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/features/troopTemplates.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/features/farmAssistant.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/features/benefitPossibilities.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/features/simulator.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/features/playerProfile.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/features/villageProfile.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/features/extraNotepad.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/bots/trainerPaladin.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/bots/scavenging.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/bots/dailyBonus.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/bots/buildInstantFree.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/widgets/villageList.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/widgets/notepad.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/widgets/extraBuildQueue.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/widgets/recruitTroops.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/widgets/villageGroups.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/widgets/coinMinting.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/widgets/flagManager.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/widgets/paladinManager.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/widgets/resourceRedistribution.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/widgets/massAttackPlanner/constants.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/widgets/massAttackPlanner/state.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/widgets/massAttackPlanner/coords.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/widgets/massAttackPlanner/time.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/widgets/massAttackPlanner/storage.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/widgets/massAttackPlanner/gameData.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/widgets/massAttackPlanner/planner.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/widgets/massAttackPlanner/schedule.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/widgets/massAttackPlanner/scheduleRunner.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/widgets/massAttackPlanner/ui/scheduleStatus.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/widgets/massAttackPlanner/ui/links.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/widgets/massAttackPlanner/ui/styles.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/widgets/massAttackPlanner/ui/controls.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/widgets/massAttackPlanner/ui/popup.js
// @require      https://github.com/joelcosta2/Tribalwars_Script/raw/master/widgets/supportPlanner.js
// @updateURL    https://github.com/joelcosta2/Tribalwars_Script/raw/master/main.user.js
// @downloadURL  https://github.com/joelcosta2/Tribalwars_Script/raw/master/main.user.js
// @include      https://*.tribalwars.*/*
// @include      https://*.twstats.com/*
// @grant        GM_addStyle
// @grant        GM_xmlhttpRequest
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_addValueChangeListener
// @grant        GM_removeValueChangeListener
// @grant        GM_openInTab
// @grant        GM_getResourceText
// @grant        GM_setClipboard
// @connect      twstats.com
// ==/UserScript==
(function () {
    'use strict';

    if (isTWStatsPage()) {
        extractTWStatsHistoryPage();
        return;
    }

    function isBotProtectionActive() {
        return Boolean(window.PremiumFeaturesBotProtection && window.PremiumFeaturesBotProtection.isActive());
    }

    if (isBotProtectionActive()) {
        return;
    }

    $(document)
        .off('partial_reload_end.premium_features')
        .on('partial_reload_end.premium_features', function () {
            if (!isBotProtectionActive() && !document.getElementById('mobileContent')) {
                start();
            }
        });

    var villageList;
    async function init() {
        if (isBotProtectionActive()) return;
        await hydrateBuildQueueCache();
        cleanupLegacyStorageFillTimesLocalStorage();
        cleanupLegacyMapCommandsLocalStorage();
        cleanupLegacyRecruitQueueLocalStorage();
        cleanupLegacyReportsLocalStorage();
        await cleanupLegacyNotepadStorage();
        await hydrateNotepadCache();
        await hydrateVillageProfileNotesCache();
        await hydrateReservationsCache();
        cleanupLegacyMapDataLocalStorage();
        await hydrateMapDataCache();
        restoreTimeouts();
        prepareLocalStorageItems();
        if (!document.getElementById('mobileContent')) {
            start();
        }
    }

    setTimeout(() => {
        if (!isBotProtectionActive()) {
            init();
        }
    }, 500);
})();
