/**
 * 
 * Two-part feature:
 *   1. On screen=report (attack reports): injects links to the simulator.
 *      Clicking it saves attacker/defender troop counts, wall level, luck and morale
 *      to localStorage and redirects to the simulator with ?from_report=1.
 *
 *   2. On screen=place&mode=sim: if ?from_report=1 is present in the URL,
 *      reads the stored data and pre-fills the simulator form fields.
 */

var SIMULATOR_STORAGE_KEY = 'tw_report_to_simulator';
var SIMULATOR_FROM_REPORT_PARAM = 'from_report';
var SIMULATOR_LINK_LABEL = t('simulator.viewInSimulator');
var SIMULATOR_HOME_LINK_LABEL = t('simulator.viewInSimulatorHome');
var SIMULATOR_SURVIVORS_LINK_LABEL = t('simulator.viewSurvivors');

/**
 * Parses unit quantities from a report unit table.
 * @param {string} tableSelector - CSS selector for the units table (e.g. '#attack_info_att_units')
 * @param {number} rowIndex      - 0-based row index within tbody: 0=header icons, 1=Quantidade, 2=Baixas
 * @returns {Object} map of unit name → count  e.g. { axe: 1500, light: 800, ... }
 */
function parseReportUnits(tableSelector, rowIndex) {
    var table = document.querySelector(tableSelector);
    if (!table) return {};
    var rows = table.querySelectorAll('tbody tr');
    if (!rows[rowIndex]) return {};
    var units = {};
    rows[rowIndex].querySelectorAll('[data-unit-count]').forEach(function (cell) {
        var match = cell.className.match(/unit-item-(\w+)/);
        if (match) {
            units[match[1]] = parseInt(cell.getAttribute('data-unit-count'), 10) || 0;
        }
    });
    return units;
}

/**
 * Parses defender troops that were away from the village at the time of the attack
 * (shown in the "Unidades fora da aldeia" / #attack_spy_away table, only visible
 * when a scout report reveals them). These are not part of the battle but should
 * still count toward the defender's total troops in the simulator.
 * @returns {Object} map of unit name → count
 */
function parseAwayUnits() {
    return parseReportUnits('#attack_spy_away table.vis', 1);
}

/**
 * Adds the counts from `source` into `target`, mutating and returning `target`.
 */
function mergeUnitCounts(target, source) {
    Object.keys(source).forEach(function (unit) {
        target[unit] = (target[unit] || 0) + source[unit];
    });
    return target;
}

/**
 * Subtracts losses from reported unit quantities, keeping each result at zero or above.
 */
function calculateSurvivingUnits(units, losses) {
    var survivors = {};
    Object.keys(units).forEach(function (unit) {
        survivors[unit] = Math.max(0, units[unit] - (losses[unit] || 0));
    });
    return survivors;
}

/**
 * Parses the defender's wall level from the spy building tables
 * (#attack_spy_buildings_left / #attack_spy_buildings_right), which only
 * appear when a scout report reveals building levels.
 * @returns {number|null}
 */
function parseSpyWallLevel() {
    var tables = document.querySelectorAll('#attack_spy_buildings_left, #attack_spy_buildings_right');
    for (var t = 0; t < tables.length; t++) {
        var rows = tables[t].querySelectorAll('tr');
        for (var r = 0; r < rows.length; r++) {
            if (!rows[r].querySelector('img[src*="wall.webp"], img[src*="wall.png"]')) continue;
            var cells = rows[r].querySelectorAll('td');
            if (cells.length < 2) continue;
            var level = parseInt(cells[1].textContent.trim(), 10);
            if (!isNaN(level)) return level;
        }
    }
    return null;
}

/**
 * Returns true if the troops in the given table section were religious.
 * @param {string} tableSelector - '#attack_info_att' or '#attack_info_def'
 */
function parseReportReligion(tableSelector) {
    var table = document.querySelector(tableSelector);
    if (!table) return false;
    // The religion row has colspan=2. If it mentions "religi" the troops were religious
    // (TW only shows this row with a positive statement when troops are religious).
    var tds = table.querySelectorAll('td[colspan="2"]');
    for (var i = 0; i < tds.length; i++) {
        if (/religi/i.test(tds[i].textContent)) {
            return true;
        }
    }
    return false;
}

/**
 * Builds a map of { lowercaseLocalizedUnitName → internalUnitKey } from a report units table.
 * Uses the data-title attribute on the unit icon images and data-unit on the links.
 * e.g. { "lanceiro": "spear", "cavalaria leve": "light", "viking": "axe", ... }
 * @param {string} unitsTableId - e.g. 'attack_info_att_units' or 'attack_info_def_units'
 * @returns {Object}
 */
function buildUnitNameMap(unitsTableId) {
    var map = {};
    var table = document.getElementById(unitsTableId);
    if (!table) return map;
    var headerRow = table.querySelector('tbody tr.center');
    if (!headerRow) return map;
    headerRow.querySelectorAll('a.unit_link[data-unit]').forEach(function (link) {
        var img = link.querySelector('img');
        // Older report markup uses title, newer uses data-title
        var name = img && (img.dataset.title || img.getAttribute('title'));
        if (name) {
            map[name.toLowerCase()] = link.dataset.unit;
        }
    });
    return map;
}

// Report text follows the game's language, not the script's, so these match several locales.
var REPORT_FLAG_LABEL_PATTERN = /bandeira|flag/i;
var REPORT_SIEGE_PATTERN = /cerco|siege/i;
var REPORT_PERCENT_PATTERN = /([+-]?\d+(?:[.,]\d+)?)\s*%/;

/**
 * Converts one report bonus line (e.g. "Lanceiro: +5% poder de defesa") into a simulator benefit,
 * or null when the line has no recognised effect.
 * @param {string} line
 * @param {'attacker'|'defender'} side
 * @param {Object} unitNameMap - localized unit name → unit key
 * @param {string[]} sortedNames - unitNameMap keys, longest first
 * @returns {{type:string, inputs:Array, label:string, unit:string|null}|null}
 */
function reportLineToBenefit(line, side, unitNameMap, sortedNames) {
    var percentMatch = line.match(REPORT_PERCENT_PATTERN);
    if (!percentMatch) return null;
    var value = Math.round(parseFloat(percentMatch[1].replace(',', '.')));
    var lower = line.toLowerCase();

    // Longest-first so "arqueiro" can't shadow "arqueiro a cavalo"
    var unit = null;
    for (var i = 0; i < sortedNames.length; i++) {
        if (lower.indexOf(sortedNames[i]) !== -1) {
            unit = unitNameMap[sortedNames[i]];
            break;
        }
    }

    if (unit) {
        return {
            type: 'b_unitstat',
            inputs: [value, unit, side === 'attacker' ? 'attack' : 'defense_all'],
            label: line,
            unit: unit
        };
    }
    // Unconfirmed mapping: could also be b_resistdemolition
    if (side === 'defender' && REPORT_SIEGE_PATTERN.test(line)) {
        return { type: 'b_walleffectiveness', inputs: [value], label: line, unit: null };
    }
    return null;
}

/**
 * Parses the flag and event-bonus rows of a report's attacker/defender section.
 * @param {string} tableSelector - '#attack_info_att' or '#attack_info_def'
 * @returns {{flagPercent:number, benefits:Array}}
 */
function parseReportBonuses(tableSelector) {
    var result = { flagPercent: 0, benefits: [] };
    var table = document.querySelector(tableSelector);
    if (!table) return result;

    var side = tableSelector === '#attack_info_att' ? 'attacker' : 'defender';
    var unitNameMap = buildUnitNameMap(tableSelector.replace('#', '') + '_units');
    var sortedNames = Object.keys(unitNameMap).sort(function (a, b) { return b.length - a.length; });

    table.querySelectorAll('tr').forEach(function (row) {
        // Skip rows of the nested units table
        if (row.closest('table') !== table) return;
        var cells = row.children;
        if (cells.length !== 2 || cells[0].tagName !== 'TD') return;
        if (!REPORT_PERCENT_PATTERN.test(cells[1].textContent)) return;

        if (REPORT_FLAG_LABEL_PATTERN.test(cells[0].textContent)) {
            result.flagPercent = Math.round(parseFloat(cells[1].textContent.match(REPORT_PERCENT_PATTERN)[1].replace(',', '.')));
            return;
        }

        cells[1].innerHTML.split(/<br\s*\/?>/i).forEach(function (rawLine) {
            var line = rawLine.replace(/<[^>]+>/g, '').trim();
            if (!line) return;
            var benefit = reportLineToBenefit(line, side, unitNameMap, sortedNames);
            if (benefit) {
                result.benefits.push(benefit);
            } else {
                console.warn('[Premium Features] Unrecognised report bonus line:', line);
            }
        });
    });
    return result;
}

/**
 * True when the simulator's own benefit definitions (BenefitCreator.possibilities) accept this benefit.
 */
function isSupportedSimulatorBenefit(possibilities, benefit) {
    return possibilities.some(function (possibility) {
        if (possibility.type !== benefit.type || possibility.inputs.length !== benefit.inputs.length) return false;
        return possibility.inputs.every(function (input, index) {
            var value = benefit.inputs[index];
            if (input.type === 'int') return value >= input.min && value <= input.max;
            if (input.type === 'enum') {
                return input.options.some(function (option) { return String(option.value) === String(value); });
            }
            return String(input.value) === String(value);
        });
    });
}

/**
 * Adds parsed report benefits to the simulator form. No server call is needed: the simulator
 * submits only { type, inputs } per benefit, so the `instance` is just for display.
 * @param {'attacker'|'defender'} sideKey
 * @param {Array} benefits - { type, inputs, label, unit }
 */
function applySimulatorBenefits(sideKey, benefits) {
    var _win = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    var _Simulator = _win.Simulator;
    if (!_Simulator || typeof _Simulator.addBenefit !== 'function') return;

    var possibilities = (_Simulator.BenefitCreator && _Simulator.BenefitCreator.possibilities[sideKey]) || [];

    benefits.forEach(function (benefit) {
        if (!isSupportedSimulatorBenefit(possibilities, benefit)) {
            console.warn('[Premium Features] Benefit not supported by this simulator:', benefit);
            return;
        }

        var iconPath = benefit.unit ? 'unit/unit_' + benefit.unit + '.webp' : 'buildings/wall.webp';
        var iconSrc = (_win.Format && typeof _win.Format.image_src === 'function')
            ? _win.Format.image_src(iconPath)
            : (_win.image_base || '') + iconPath;

        _Simulator.addBenefit({
            type: benefit.type,
            inputs: benefit.inputs,
            instance: { description: benefit.label, icon_src: iconSrc }
        }, sideKey);
    });
}

/**
 * Selects the att_flag/def_flag option whose label is "+N%".
 * @param {HTMLFormElement} form
 * @param {'att'|'def'} prefix
 * @param {number} percent
 */
function applySimulatorFlag(form, prefix, percent) {
    var select = form.querySelector('select[name="' + prefix + '_flag"]');
    if (!select || !percent) return;
    Array.prototype.forEach.call(select.options, function (option) {
        var match = option.textContent.match(/\+(\d+)\s*%/);
        if (match && parseInt(match[1], 10) === percent) select.value = option.value;
    });
}

/**
 * Injects simulator links into an attack report page.
 * Saves parsed report data to localStorage, then navigates to the simulator.
 */
function injectReportToSimulatorButton() {
    // Only inject on single attack report views (need the attacker unit table present)
    if (!document.getElementById('attack_info_att_units')) return;

    // --- Parse troop quantities (row index 1 = "Quantidade") ---
    var attUnits = parseReportUnits('#attack_info_att_units', 1);
    var defUnitsHome = parseReportUnits('#attack_info_def_units', 1);
    var attSurvivors = calculateSurvivingUnits(attUnits, parseReportUnits('#attack_info_att_units', 2));
    var defSurvivors = calculateSurvivingUnits(defUnitsHome, parseReportUnits('#attack_info_def_units', 2));

    // Away troops were not in the battle but count as defenders for the "all troops" button
    var defUnitsAll = mergeUnitCounts(Object.assign({}, defUnitsHome), parseAwayUnits());

    // --- Parse luck from #attack_luck ---
    var luck = '0';
    var luckBold = document.querySelector('#attack_luck b');
    if (luckBold) {
        luck = luckBold.textContent.replace('%', '').trim();
    }

    // --- Parse morale from the overlay <h4> ---
    var morale = '100';
    var overlay = document.querySelector('.report_transparent_overlay');
    if (overlay) {
        var h4s = overlay.querySelectorAll('h4');
        h4s.forEach(function (h4) {
            if (/moral/i.test(h4.textContent)) {
                var moraleMatch = h4.textContent.match(/(\d+)/);
                if (moraleMatch) morale = moraleMatch[1];
            }
        });
    }

    // --- Parse religion: check if each side's troops were religious ---
    var attReligious = parseReportReligion('#attack_info_att');
    var defReligious = parseReportReligion('#attack_info_def');

    // --- Parse flag and event-bonus lines for each side ---
    var attBonuses = parseReportBonuses('#attack_info_att');
    var defBonuses = parseReportBonuses('#attack_info_def');

    // --- Parse defender wall level from the spy report ---
    var wallLevel = parseSpyWallLevel();

    // --- Build the redirect URL ---
    var villageId = (typeof game_data !== 'undefined' && game_data.village) ? game_data.village.id : '';
    var simUrl = '/game.php?village=' + villageId + '&screen=place&mode=sim&' + SIMULATOR_FROM_REPORT_PARAM + '=1';

    var reportData = {
        attUnits: attUnits,
        defUnits: defUnitsAll,
        luck: luck,
        morale: morale,
        attReligious: attReligious,
        defReligious: defReligious,
        attBenefits: attBonuses.benefits,
        defBenefits: defBonuses.benefits,
        attFlagPercent: attBonuses.flagPercent,
        defFlagPercent: defBonuses.flagPercent,
        wallLevel: wallLevel
    };

    // --- Create the simulator links (same line) ---
    function createSimulatorLink(label, attackerUnits, defenderUnits) {
        var link = document.createElement('a');
        link.href = '#';
        link.textContent = '\u00bb ' + label;
        link.style.cssText = 'margin: 4px 8px 4px 0; display: block;';

        link.addEventListener('click', function (e) {
            e.preventDefault();
            localStorage.setItem(SIMULATOR_STORAGE_KEY, JSON.stringify(Object.assign({}, reportData, {
                attUnits: attackerUnits,
                defUnits: defenderUnits
            })));
            window.location.href = simUrl;
        });
        return link;
    }

    var links = [
        createSimulatorLink(SIMULATOR_LINK_LABEL, attUnits, defUnitsAll),
        createSimulatorLink(SIMULATOR_HOME_LINK_LABEL, attUnits, defUnitsHome),
        createSimulatorLink(SIMULATOR_SURVIVORS_LINK_LABEL, attSurvivors, defSurvivors)
    ];

    // --- Inject the buttons ---
    // Try to place them right before .no-preview (which holds the "Publicar" link)
    var noPreview = document.querySelector('.no-preview');
    if (noPreview && noPreview.parentNode) {
        var wrapper = document.createElement('p');
        wrapper.style.cssText = 'margin: 4px 0; padding: 0 4px;';
        links.forEach(function (link) { wrapper.appendChild(link); });
        noPreview.parentNode.insertBefore(wrapper, noPreview);
        return;
    }

    // Fallback: append after #attack_info table
    var attackInfo = document.getElementById('attack_info');
    if (attackInfo && attackInfo.parentNode) {
        var wrapper2 = document.createElement('p');
        wrapper2.style.cssText = 'margin: 4px 0; padding: 0 4px;';
        links.forEach(function (link) { wrapper2.appendChild(link); });
        attackInfo.insertAdjacentElement('afterend', wrapper2);
    }
}

/**
 * On the simulator page, checks for ?from_report=1 in the URL.
 * If present, reads stored report data from localStorage and pre-fills the form.
 */
function injectSimulatorPrefill() {
    var urlParams = new URLSearchParams(window.location.search);
    if (!urlParams.get(SIMULATOR_FROM_REPORT_PARAM)) return;

    var raw = localStorage.getItem(SIMULATOR_STORAGE_KEY);
    if (!raw) return;

    var data;
    try {
        data = JSON.parse(raw);
    } catch (e) {
        return;
    }

    function fillSimulatorForm() {
        var form = document.getElementById('simulator_form');
        if (!form) return;

        // Fill attacker units
        if (data.attUnits) {
            Object.keys(data.attUnits).forEach(function (unit) {
                var count = data.attUnits[unit];
                if (count >= 0) {
                    var input = form.querySelector('input[name="att_' + unit + '"]');
                    if (input) input.value = count;
                }
            });
        }

        // Fill defender units
        if (data.defUnits) {
            Object.keys(data.defUnits).forEach(function (unit) {
                var count = data.defUnits[unit];
                if (count >= 0) {
                    var input = form.querySelector('input[name="def_' + unit + '"]');
                    if (input) input.value = count;
                }
            });
        }

        // Fill luck
        if (data.luck !== undefined) {
            var luckInput = form.querySelector('input[name="luck"]');
            if (luckInput) luckInput.value = data.luck;
        }

        // Fill morale
        if (data.morale !== undefined) {
            var moraleInput = document.getElementById('moral') || form.querySelector('input[name="moral"]');
            if (moraleInput) moraleInput.value = data.morale;
        }

        // Fill defender wall level
        if (data.wallLevel !== null && data.wallLevel !== undefined) {
            var wallInput = form.querySelector('input[name="def_wall"], select[name="def_wall"]');
            if (wallInput) wallInput.value = data.wallLevel;
        }

        // Fill religion checkboxes
        if (data.attReligious) {
            var beliefAtt = form.querySelector('input[name="belief_att"]');
            if (beliefAtt) beliefAtt.checked = true;
        }
        if (data.defReligious) {
            var beliefDef = form.querySelector('input[name="belief_def"]');
            if (beliefDef) beliefDef.checked = true;
        }

        // Fill flags and event benefits
        applySimulatorFlag(form, 'att', data.attFlagPercent);
        applySimulatorFlag(form, 'def', data.defFlagPercent);
        if (data.attBenefits && data.attBenefits.length > 0) {
            applySimulatorBenefits('attacker', data.attBenefits);
        }
        if (data.defBenefits && data.defBenefits.length > 0) {
            applySimulatorBenefits('defender', data.defBenefits);
        }

        // Clean up storage after use
        localStorage.removeItem(SIMULATOR_STORAGE_KEY);
    }

    // The form should already be in the DOM on this page, but wait for DOMContentLoaded just in case
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', fillSimulatorForm);
    } else {
        fillSimulatorForm();
    }
}
