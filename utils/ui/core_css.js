

var customCSS = `
.warn_90 {
    color: #c61212;
}

.farm_icon_c:hover {
    cursor: pointer;
}

.village-duration, .village-caries, .village-arrive {
    display: block;
    margin-top: 0px;
    font-size: 87%;
    line-height: 11px;
}

/* Navigation */
.navbar-icon {
    width: 18px;
    height: 18px;
    max-width: 18px;
    max-height: 18px;
    vertical-align: middle;
    margin-right: 4px;
}

.navbar-edit-icon {
    cursor: pointer;
    width: 18px;
    height: 18px;
    float: right;
}

#quickbar_contents.main {
    padding: 2px 5px;
}

.arrowCell {
    white-space: nowrap;
}

.overview-villages-topbar-menu {
    display: none;
}

#menu_row > .menu-item:hover > .overview-villages-topbar-menu,
#menu_row2 > .box-item:hover > .overview-villages-topbar-menu {
    display: table;
}

.village_switch_link {
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    height: 100%;
    padding: 0 5px;
}

.arrowLeft, .arrowRight {
    cursor: pointer;
    display: inline-block;
    width: 14px;
    height: 22px;
}

.village-list-toggle {
    cursor: pointer;
    width: 18px;
    height: 18px;
    max-width: 18px;
    max-height: 18px;
    float: right;
    transition: transform 0.2s ease;
}

.village-list-toggle:hover {
    transform: scale(1.1);
}

.box-item-village-list {
    padding-right: 3px;
}

.popup_helper_village_list {
    position: fixed;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
    z-index: 999;
}

#group_popup {
    width: 320px;
    position: fixed;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    display: block;
    max-height: 90vh;
    overflow: hidden;
    z-index: 1000;
    pointer-events: auto;
}

#group_popup_content {
    max-height: calc(90vh - 80px);
    overflow-y: auto;
}

.village-list-coords {
    font-weight: bold;
    width: 100px;
    text-align: right;
}

.popup_menu {
    display: flex;
    align-items: center;
    justify-content: space-between;
    cursor: unset;
}

.popup_menu a#closelink_group_popup {
    float: right;
    cursor: pointer;
    text-decoration: none;
}



/* Custom Settings Styles */

.sidebar-icon {
    cursor: pointer;
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: opacity 0.2s ease;
}

.sidebar-icon-fixed {
    position: absolute;
    left: -65px;
    top: 39px;
}

.sidebar-icon-status {
    position: absolute;
    right: -3px;
    bottom: -3px;
    z-index: 1;
    width: 15px;
    height: 15px;
    display: flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    border: 1px solid #6b4c29;
    border-radius: 50%;
    background: #fff5dc;
    color: #26712b;
    font: bold 11px/1 sans-serif;
    pointer-events: none;
}
.sidebar-icon-status-error { color: #b02020; }
.sidebar-icon-status-loading::before {
    content: '';
    width: 8px;
    height: 8px;
    border: 2px solid #c8b493;
    border-top-color: #66451f;
    border-radius: 50%;
    animation: sidebar-icon-spin 0.8s linear infinite;
}
@keyframes sidebar-icon-spin { to { transform: rotate(360deg); } }

.script-settings-btn-fixed {
    position: absolute;
    left: -65px;
    top: 39px;
}

.script-settings-icon {
    background-image: url('https://dspt.innogamescdn.com/asset/b56f49d7/graphic/icons/settings.png');
}

.sidebar-farm-assistant-icon {
    background-image: url('/graphic/icons/farm_assistent.png');
}

.sidebar-recruit-icon {
    background-image: url('/graphic/buildings/barracks.webp');
}

.sidebar-coin-minting-icon {
    background-size: auto !important;
    background-color: #E9D0A9 !important;
    background: url('/graphic/gold.webp') center / contain no-repeat;
}

.sidebar-coin-minting-icon:hover {
    background-color: #F9E0B9 !important;
}

.sidebar-resource-redistribution-icon {
    background-size: auto !important;
    background: url('/graphic/buildings/market.webp') center / contain no-repeat;
    background-color: #E9D0A9 !important;
}

.sidebar-resource-redistribution-icon:hover {
    background-color: #F9E0B9 !important;
}

.sidebar-mass-attack-planner-icon {
    background-size: auto !important;
    background: url('/graphic/command/attack.png') center / contain no-repeat;
    background-color: #E9D0A9 !important;
}

.sidebar-mass-attack-planner-icon:hover {
    background-color: #F9E0B9 !important;
}

.sidebar-support-planner-icon {
    background: url('/graphic/command/support.png') center / 17px auto no-repeat;
    background-color: #E9D0A9 !important;
}

.sidebar-support-planner-icon:hover {
    background-color: #F9E0B9 !important;
}

.sidebar-flag-manager-icon {
    background: url('https://dsbr.innogamescdn.com/asset/3e3b154c/graphic/flags/none_8@2x.webp') center / contain no-repeat;
    background-color: #E9D0A9 !important;
}

.sidebar-flag-manager-icon:hover {
    background-color: #F9E0B9 !important;
}

.sidebar-paladin-manager-icon {
    background-size: auto !important;
    background: url('/graphic/unit/unit_knight.webp') center / contain no-repeat;
    background-color: #E9D0A9 !important;
}

.sidebar-paladin-manager-icon:hover {
    background-color: #F9E0B9 !important;
}

.paladin-manager-popup { box-sizing: border-box; }
.paladin-manager-header { position: sticky; top: 0; z-index: 1; }
.paladin-manager-refresh, .flag-manager-refresh, .coin-minting-refresh, .resource-redistribution-refresh { margin-left: 12px; padding: 3px 8px; border: 1px solid #9c783c; border-radius: 3px; background: #f3dfb2; color: #58370d; font-size: 11px; font-weight: normal; text-decoration: none; flex-shrink: 0; }
.paladin-manager-refresh:hover, .flag-manager-refresh:hover, .coin-minting-refresh:hover, .resource-redistribution-refresh:hover { background: #fff0cb; }
.resource-redistribution-refresh[aria-disabled="true"] { opacity: 0.5; cursor: default; }
.paladin-manager-table { border-collapse: separate; border-spacing: 0 3px; }
.paladin-manager-table th { padding: 5px 7px; color: #503410; }
.paladin-manager-row { cursor: pointer; }
.paladin-manager-table .paladin-manager-row td { padding: 6px 7px; vertical-align: middle; background: #dcc995; border-top: 1px solid #d6bd8b; border-bottom: 1px solid #d6bd8b; }
.paladin-manager-table .paladin-manager-row.is-expanded td { background: #e0c475; }
.paladin-manager-table .paladin-manager-row:hover td { background: #fff4d8; }
.paladin-manager-expand { display: inline-flex; align-items: center; padding: 0; border: 0; background: transparent; color: #30200d; font: inherit; text-align: left; cursor: pointer; }
.paladin-manager-expand:focus-visible, .paladin-manager-skill:focus-visible, .paladin-manager-inventory-item img:focus-visible { outline: 2px solid #7d510f; outline-offset: 2px; }
.paladin-manager-detail-row > td { padding: 0; background: #fff9e9; border-bottom: 1px solid #c9ad78; }
.paladin-manager-arrow { display: inline-block; width: 16px; flex-shrink: 0; }
.paladin-manager-status { display: inline-block; min-width: 18px; height: 18px; line-height: 18px; vertical-align: middle; }
.paladin-manager-status img { width: 18px; height: 18px; object-fit: contain; vertical-align: middle; }
.paladin-manager-status-home { width: 18px; background: url('https://dsbr.innogamescdn.com/asset/3cfe225b/graphic/icons/header.webp') -324px 0 no-repeat; }
.paladin-manager-village { overflow-wrap: anywhere; }
.paladin-manager-portrait { display: inline-block; width: 24px; height: 24px; margin-right: 6px; vertical-align: middle; background-repeat: no-repeat; border: 1px solid #7d510f; box-sizing: content-box; }
/* Game's .knight_card .level rules, scoped to the widget since the game only applies them inside knight cards. */
.paladin-manager-table .level { display: inline-block; vertical-align: middle; width: 26px; height: 26px; line-height: 20px; text-align: center; position: relative; }
.paladin-manager-table .level .background { display: inline-block; width: 20px; height: 20px; position: relative; top: 2px; background-color: darkred; }
.paladin-manager-table .level .value { font-size: small; color: white; position: relative; top: -25px; }
.paladin-manager-table .level .frame { width: 100%; height: 100%; position: absolute; top: 0; left: 0; }
.paladin-manager-details { padding: 9px 12px; background: #f4e8cc; text-align: left; }
.paladin-manager-detail-line { display: flex; flex-wrap: wrap; align-items: center; gap: 5px 8px; margin: 0 0 8px; }
.paladin-manager-xp { position: relative; display: inline-block; width: 260px; max-width: 100%; height: 18px; background: #e4d3ad; border: 1px solid #a6844c; vertical-align: middle; }
.paladin-manager-xp-fill { position: absolute; top: 0; left: 0; bottom: 0; background: #8fbf4d; }
.paladin-manager-xp-text { position: relative; display: block; text-align: center; font-size: 11px; line-height: 18px; }
.paladin-manager-branch { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; margin: 5px 0; }
.paladin-manager-branch-label { min-width: 90px; padding: 4px 6px; border-left: 3px solid #a68a59; background: #f4e8cc; color: #503410; font-weight: bold; font-size: 11px; }
.paladin-manager-inventory-section { margin-bottom: 10px; padding: 8px 10px; border: 1px solid #d4bc8b; background: #f1e2be; }
.paladin-manager-inventory-toggle { cursor: pointer; font-weight: bold; }
.paladin-manager-inventory-toggle::before { content: '▸'; display: inline-block; width: 14px; }
.paladin-manager-inventory-toggle[aria-expanded="true"]::before { content: '▾'; }
.paladin-manager-inventory-toggle:focus-visible { outline: 2px solid #7d510f; outline-offset: 2px; }
.paladin-manager-inventory-section > #paladin-manager-inventory { padding-top: 6px; }
.paladin-manager-inventory { display: flex; flex-wrap: wrap; gap: 8px 16px; }
.paladin-manager-inventory-group { flex: 1 1 160px; min-width: 0; border-left: 3px solid transparent; padding-left: 7px; }
.paladin-manager-inventory-label { margin-bottom: 5px; color: #503410; font-size: 11px; font-weight: bold; }
.paladin-manager-inventory-items { display: flex; flex-wrap: wrap; gap: 4px; }
.paladin-manager-inventory-item { position: relative; min-width: 38px; max-width: 100%; font-size: 11px; }
.paladin-manager-inventory-item img { display: block; width: 38px; height: 38px; object-fit: contain; }
.paladin-manager-inventory-count { position: absolute; right: 0; bottom: 0; padding: 0 3px; border-radius: 2px; background: rgba(0,0,0,.75); color: white; font-size: 10px; font-weight: bold; }
.paladin-manager-skill { display: inline-flex; flex-direction: column; align-items: center; font-size: 10px; position: relative; }
.paladin-manager-skill img { width: 32px; height: 32px; }
.paladin-manager-skill-learnable::before { content: ''; position: absolute; top: 0; left: 0; width: 32px; height: 32px; background: white; opacity: 0; pointer-events: none; animation: paladin-manager-twinkle 1s infinite; }
@keyframes paladin-manager-twinkle { 50% { opacity: 0.3; } }
@media (prefers-reduced-motion: reduce) { .paladin-manager-skill-learnable::before { animation: none; opacity: 0.2; } }
.paladin-manager-skill-level { position: absolute; bottom: 0; right: 0; height: 15px; padding: 0 2px; background-color: #f6e5bb; color: #2c1b09; font-size: 9pt; text-align: center; border-top: 1px solid #7d510f; border-left: 1px solid #7d510f; }
.paladin-manager-skill-learnable .paladin-manager-skill-level { z-index: 1; }
.paladin-manager-skill-level-max { background-color: #ffe19b; color: #533000; font-weight: bold; }

@media (max-width: 600px) {
    .paladin-manager-inventory-group { flex-basis: 90px; }
    .paladin-manager-table, .paladin-manager-table tbody { display: block; }
    .paladin-manager-table thead { display: none; }
    .paladin-manager-table .paladin-manager-row { display: grid; grid-template-columns: 1fr auto; margin-top: 6px; border: 1px solid #d6bd8b; background: #dcc995; }
    .paladin-manager-table .paladin-manager-row.is-expanded { background: #e0c475; }
    .paladin-manager-table .paladin-manager-row.is-expanded:hover { background: #fff4d8; }
    .paladin-manager-table .paladin-manager-row td { display: block; min-width: 0; padding: 4px 7px; border: 0; background: transparent; text-align: left; }
    .paladin-manager-table .paladin-manager-row.is-expanded td { background: transparent; }
    .paladin-manager-table .paladin-manager-row td[data-label]::before { content: attr(data-label) ': '; color: #72552b; font-size: 11px; font-weight: bold; }
    .paladin-manager-name, .paladin-manager-village, .paladin-manager-status-cell { grid-column: 1 / -1; }
    .paladin-manager-table .paladin-manager-detail-row { display: block; }
    .paladin-manager-table .paladin-manager-detail-row > td { display: block; }
    .paladin-manager-xp { width: 100%; box-sizing: border-box; }
}

.hammer-icon {
    background-size: 18px;
}

.sidebar-icon-offset {
    margin-top: 5px;
    margin-bottom: 5px;
}

/* Keeps the sidebar visible when the layout has insufficient space */
.questlog-pin-left {
    position: fixed !important;
    top: 55px !important;
    left: 5px !important;
    z-index: 12000 !important;
}

.questlog-pin-left > .sidebar-icon {
    position: relative !important;
    z-index: 12001 !important;
}

.twpf-pinned-sidebar {
    position: fixed !important;
    top: 55px !important;
    left: 5px !important;
    z-index: 30000 !important;
    display: flex;
    flex-direction: column;
    align-items: center;
}

.script-settings-popup {
    width: 880px;
    max-width: 95vw;
    font: inherit;
    opacity: 1;
    position: fixed;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    display: none; /* Hidden by default */
    padding: 10px;
    max-height: 90vh;
    overflow-y: auto;
    z-index: 99999; /* Ensures it stays above other game elements */
}

.script-popup-header {
    font-size: 17px;
    font-weight: bold;
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding-bottom: 5px;
    border-bottom: 1px solid #dec58a; /* Optional: adds a nice separator */
}

.script-popup-close {
    cursor: pointer;
    font-size: 18px;
    font-weight: bold;
    text-decoration: none;
    color: inherit;
}

.script-popup-close:hover {
    color: #804000; /* Changes color slightly on hover */
}

.script-settings-body {
    display: flex;
    align-items: stretch;
    gap: 15px;
    margin-top: 10px;
    height: min(480px, 60vh); /* Fixed so switching tabs never resizes the popup */
}

/* Left sidebar tab list */
.script-tab-sidebar {
    display: flex;
    flex-direction: column;
    flex: 0 0 170px;
    width: 170px;
    background: #f4e4bc;
    border: 1px solid #dec58a;
    border-radius: 4px;
    overflow-y: auto;
}

.script-tab-btn {
    padding: 10px 12px;
    border: none;
    border-left: 3px solid transparent;
    cursor: pointer;
    background: transparent;
    color: #603000;
    text-align: left;
    font-size: 15px;
}

.script-tab-btn:hover {
    background: #ecdcb5;
}

.script-tab-btn.active {
    background: #c1a264;
    border-left: 3px solid #804000;
    color: #3a2205;
    font-weight: bold;
}

.script-tab-content {
    display: none;
    flex: 1;
    min-width: 0;
    overflow-y: auto;
    padding-right: 5px;
}

.script-tab-content.active {
    display: block;
}

.settings-table {
    width: 100%;
    border-collapse: collapse;
}

.settings-table td {
    padding: 8px;
}

.settings-label-cell {
    font-weight: bold;
    width: 30%; /* Balanced width for labels */
}

.twpf-settings-help-link {
    display: inline-flex;
    width: 8px;
    height: 8px;
    align-items: center;
    justify-content: center;
    margin-left: 4px;
    font-size: 7px;
    line-height: 8px;
    font-weight: bold;
    text-decoration: none;
}

.twpf-settings-help-link img {
    width: 10px;
    height: 10px;
}

.settings-table .setting-disabled {
    opacity: 0.55;
}

.settings-input-cell {
    padding: 0 5px;
}

.extra-setting-row td {
    padding: 4px;
    padding-left: 25px;
    font-size: 0.9em;
    color: #555;
}

#saveButtonDiv {
    text-align: center;
    margin-top: 10px;
    padding-top: 10px;
    border-top: 1px solid #dec58a; /* Consistent with tab navigation separator */
}

.btn-save-settings {
    padding: 8px 16px !important; /* Ensure custom padding overrides defaults */
    font-size: 14px;
    cursor: pointer;
}

.custom-quicklinks-settings-grid {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    align-items: center;
}

.village-quicklinks-content {
    padding: 8px;
    display: flex;
    gap: 6px;
    justify-content: center;
    flex-wrap: wrap;
    width: max-content;
    max-width: calc(100vw - 32px);
    border-radius: 8px 8px 0 0;
}

.custom-quicklink-settings-item {
    width: 28px;
    height: 28px;
    padding: 3px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    border: 1px solid #9b7a3d;
    background: #f4e4bc;
    color: #603000;
    font-size: 18px;
    line-height: 1;
}

.custom-quicklink-settings-item:hover {
    background: #ecdcb5;
}

.custom-quicklink-settings-item img {
    width: 20px;
    height: 20px;
    object-fit: contain;
}

.custom-quicklink-editor-backdrop {
    position: fixed;
    inset: 0;
    z-index: 100000;
    background: rgba(0, 0, 0, 0.5);
}

.custom-quicklink-editor-popup {
    position: fixed;
    top: 50%;
    left: 50%;
    width: 360px;
    max-width: calc(100vw - 24px);
    transform: translate(-50%, -50%);
    z-index: 1;
}

.custom-quicklink-editor-close {
    float: right;
    cursor: pointer;
    font-weight: bold;
    text-decoration: none;
}

.custom-quicklink-editor-content {
    padding: 10px;
}

.custom-quicklink-editor-field {
    display: flex;
    flex-direction: column;
    gap: 3px;
    margin-bottom: 8px;
}

.custom-quicklink-editor-field input {
    box-sizing: border-box;
    width: 100%;
}

.custom-quicklink-editor-icon-controls {
    display: flex;
    align-items: center;
    gap: 4px;
}

.custom-quicklink-editor-icon-controls input {
    flex: 1;
}

.custom-quicklink-editor-preview,
.custom-quicklink-editor-picker {
    width: 24px;
    height: 24px;
    object-fit: contain;
}

.custom-quicklink-editor-picker {
    cursor: pointer;
}

.custom-quicklink-editor-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
    margin-top: 10px;
}

.custom-quicklink-editor-delete {
    margin-left: auto;
}


/* Scavenge bot config panel */
#scavenge_bot_config div.vis {
    margin: 0;
}


/* Custom Map Styles */

.custom-map-ctx-button {
    cursor: pointer;
}
.map-coordinate-copy-button {
    display: grid;
    place-items: center;
}
.ctx-button-icon {
    display: block;
    width: 18px;
    height: 18px;
    object-fit: contain;
    pointer-events: none;
}
.ctx-custom {
    width: 24px;
    height: 24px;
    z-index: 11950;
}
.ctx-custom.mp_lock {
    background-position: -48px 0;
}
.ctx-custom.mp_unlock {
    background-position: -216px 0;
}
.ctx-custom.mp_invite {
    background-position: -384px 0;
}
.reservation-ctx-disabled {
    opacity: .45 !important;
    filter: grayscale(1);
    pointer-events: none;
    cursor: not-allowed;
}
.icon_outgoing_unit {
    width: 15px;
    height: 15px;
    position: absolute;
    z-index: 4;
}


/* TWStats history table (feature_playerProfile) */
:root {
    --status-green: #84c47a;
    --status-red: #f47a6a;
    --status-orange: #f0a560;
}

[data-twstats-history] .g {
    color: var(--status-green);
    font-weight: bold;
}
[data-twstats-history] .r {
    color: var(--status-red);
    font-weight: bold;
}
[data-twstats-history] .o {
    color: var(--status-orange);
    font-weight: bold;
}

/* screen=memo tab-bar: native tabs don't show a pointer cursor/hover feedback by default */
#tab-bar .memo-tab {
    cursor: pointer;
}
#tab-bar .memo-tab:hover {
    opacity: 0.8;
}

/* Extra memo note-type tabs on screen=memo */
.extra-memo-type-tabs {
    margin: 8px 0;
}
.extra-memo-type-tabs .modemenu {
    clear: both;
    margin-bottom: 0;
}
.extra-memo-type-tabs .modemenu td {
    cursor: pointer;
}
.extra-memo-type-tabs .modemenu td:hover {
    opacity: 0.8;
}
.extra-memo-type-panel {
    display: none;
}
.extra-memo-type-panel.active {
    display: block;
}
.extra-memo-backup-actions {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 6px;
}

`;
var premiumSettingsCSS = `
.sidebar-icon { cursor: pointer; display: flex; align-items: center; justify-content: center; }
.sidebar-icon-fixed { position: absolute; left: -65px; top: 39px; }
.script-settings-icon { background-image: url('https://dspt.innogamescdn.com/asset/b56f49d7/graphic/icons/settings.png'); }
.sidebar-icon-offset { margin-top: 5px; margin-bottom: 5px; }
.questlog-pin-left { position: fixed !important; top: 55px !important; left: 5px !important; z-index: 12000 !important; }
.questlog-pin-left > .sidebar-icon { position: relative !important; z-index: 12001 !important; }
.twpf-pinned-sidebar { position: fixed !important; top: 55px !important; left: 5px !important; z-index: 30000 !important; display: flex; flex-direction: column; align-items: center; }
.script-settings-popup { width: 880px; max-width: 95vw; font: inherit; opacity: 1; position: fixed; top: 50%; left: 50%; transform: translate(-50%, -50%); display: none; padding: 10px; max-height: 90vh; overflow-y: auto; z-index: 99999; }
.script-popup-header { font-size: 17px; font-weight: bold; display: flex; justify-content: space-between; align-items: center; padding-bottom: 5px; border-bottom: 1px solid #dec58a; }
.script-popup-close { cursor: pointer; font-size: 18px; font-weight: bold; text-decoration: none; color: inherit; }
.script-settings-body { display: flex; align-items: stretch; gap: 15px; margin-top: 10px; height: min(480px, 60vh); }
.script-tab-sidebar { display: flex; flex-direction: column; flex: 0 0 170px; width: 170px; background: #f4e4bc; border: 1px solid #dec58a; border-radius: 4px; overflow-y: auto; }
.script-tab-btn { padding: 10px 12px; border: none; border-left: 3px solid transparent; cursor: pointer; background: transparent; color: #603000; text-align: left; font-size: 15px; }
.script-tab-btn.active { background: #c1a264; border-left: 3px solid #804000; color: #3a2205; font-weight: bold; }
.script-tab-content { display: none; flex: 1; min-width: 0; overflow-y: auto; padding-right: 5px; }
.script-tab-content.active { display: block; }
.settings-table { width: 100%; border-collapse: collapse; }
.settings-table td { padding: 8px; }
.settings-label-cell { font-weight: bold; width: 30%; }
.settings-input-cell { padding: 0 5px; }
#map_groups_popup, #map_group_quick_add_popup { box-sizing: border-box; max-width: calc(100vw - 24px); }
.map-groups-layout { display: grid; grid-template-columns: minmax(0, 0.9fr) minmax(0, 1.1fr); gap: 16px; margin-top: 12px; }
.map-groups-sidebar, .map-groups-editor { min-width: 0; }
.map-groups-heading { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; margin-right: 10px; }
#map_groups_list_container { max-height: 65vh; overflow-y: auto; }
#map_groups_list_container table { table-layout: fixed; }
#map_groups_list_container td { padding: 5px; vertical-align: middle; }
#map_groups_list_container td:first-child { width: 20px; }
#map_groups_list_container td:last-child { width: 20px; }
#map_groups_list_container .map-groups-row-actions { width: 20px; text-align: center; }
.map-groups-row-actions img { vertical-align: middle; }
.map-groups-row { cursor: pointer; }
.map-groups-row:focus-visible { outline: 2px solid #7d510f; outline-offset: -2px; }
.map-groups-name { overflow-wrap: anywhere; }
.map-groups-name small { display: block; margin-top: 3px; }
.map-groups-selected { background: rgba(193, 162, 100, 0.3); box-shadow: inset 3px 0 #7d510f; }
.map-groups-inactive { background: #e2e2e2; color: #777; }
#map_groups_list_container .map-groups-selected > td, #map_groups_list_container .map-groups-inactive > td { background: inherit; color: inherit; }
.map-groups-inactive .map-groups-name > div { filter: grayscale(1); }
.map-group-form { display: grid; gap: 10px; }
.map-group-form [hidden] { display: none !important; }
.map-group-form fieldset { display: grid; gap: 8px; min-width: 0; margin: 0; padding: 10px; border: 1px solid #dec58a; }
.map-group-form legend { padding: 0 4px; font-weight: bold; }
.map-group-form label { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.map-group-form input[type="text"], .map-group-form input[type="number"], .map-group-form select, .map-group-form textarea { width: 100%; min-width: 0; box-sizing: border-box; }
.map-group-form textarea { resize: vertical; }
.map-group-form .map-group-details { grid-template-columns: minmax(0, 1fr) auto; align-items: end; }
.map-group-form .map-group-appearance { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); align-items: end; }
.map-group-shape-value { grid-column: 1 / -1; }
.map-group-details input[type="color"] { width: 56px; height: 28px; box-sizing: border-box; }
.map-group-form .map-group-minimap { flex-direction: row-reverse; justify-content: flex-end; align-items: center; }
.map-group-values { display: grid; gap: 2px; }
.map-group-help { margin: 0; opacity: 0.8; }
.map-group-custom { gap: 8px; }
.map-group-inline-field { flex-direction: row !important; align-items: center; }
.map-group-custom-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.map-group-center-row { display: flex; align-items: end; gap: 6px; min-width: 0; }
.map-group-center-row label { flex: 1; }
.map-group-center-row .btn { flex: 0 0 auto; max-width: 45%; white-space: normal; }
.map-group-found summary { cursor: pointer; font-weight: bold; }
.map-group-found summary img { vertical-align: middle; }
.map-group-results { max-height: 170px; overflow: auto; }
.map-group-results p { margin: 0; }
.map-group-results-note { margin: 6px 0 0; opacity: 0.8; }
.map-group-results-list { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 2px 8px; margin: 5px 0 0; padding-left: 18px; }
.map-group-results-list li { min-width: 0; overflow-wrap: anywhere; }
.map-group-form-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
@media (max-width: 760px) {
    .map-groups-layout { grid-template-columns: minmax(0, 1fr); }
    #map_groups_list_container { max-height: 30vh; }
    .map-group-results-list { grid-template-columns: minmax(0, 1fr); }
}
#saveButtonDiv { text-align: center; margin-top: 10px; padding-top: 10px; border-top: 1px solid #dec58a; }
`;
if (!isTWStatsPage()) {
    GM_addStyle(premiumSettingsCSS);
    if (!isPremiumRestrictionActive()) {
        GM_addStyle(customCSS);
    }
}
