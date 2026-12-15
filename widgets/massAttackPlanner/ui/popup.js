// Mass Attack Planner popup: assigns each origin to the target it must leave for first so every attack lands at the same time.

function closeMassAttackPlannerPopup() {
    massAttackPlannerState.closeDialog?.();
    massAttackPlannerState.unregisterEscape?.();
    clearMassAttackPlannerScheduleViews();
    massAttackPlannerState.backdrop?.remove();
    massAttackPlannerState.unregisterEscape = null;
    massAttackPlannerState.backdrop = null;
}

function openMassAttackPlannerPopup() {
    if (massAttackPlannerState.backdrop) {
        closeMassAttackPlannerPopup();
        return;
    }
    const speeds = getMassAttackPlannerUnitSpeeds();
    if (!Object.values(speeds).some(speed => speed > 0)) {
        if (typeof storeUnitsInfo === 'function') storeUnitsInfo();
        showAutoHideBox(t('massAttackPlanner.errorUnitData'));
        return;
    }
    injectMassAttackPlannerStyles();
    const saved = loadMassAttackPlannerInput();
    let savedPlans = loadMassAttackPlannerPlans();
    const openEditPlanIds = Array.from(new Set(Array.isArray(saved.openEditPlanIds)
        ? saved.openEditPlanIds.map(String)
        : (saved.activePlanId ? [String(saved.activePlanId)] : [])))
        .filter(id => savedPlans.some(plan => plan.id === id && !isMassAttackPlannerPlanActive(plan)));
    const editorSessions = new Map();
    let activePlanId = null;
    // Troops are only defined while editing a saved plan; the create tab never carries them.
    let troopCompositions = {};
    let draftTroopCompositions = {};

    const backdrop = document.createElement('div');
    backdrop.className = 'mass-attack-planner-overlay-backdrop';
    backdrop.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;background:rgba(0,0,0,0.5);z-index:14000;display:block;';
    const popup = document.createElement('div');
    popup.className = 'popup_style mass-attack-planner-popup';
    popup.setAttribute('role', 'dialog');

    const header = document.createElement('div');
    header.className = 'popup_menu';
    header.style.cssText = 'font-size:15px;font-weight:bold;';
    header.appendChild(document.createTextNode(t('massAttackPlanner.title')));
    const closeLink = document.createElement('a');
    closeLink.href = '#';
    closeLink.textContent = t('button.close');
    closeLink.style.cssText = 'cursor:pointer;font-weight:bold;text-decoration:none;margin-left:3px;flex-shrink:0;';
    closeLink.onclick = event => { event.preventDefault(); closeMassAttackPlannerPopup(); };
    header.appendChild(closeLink);

    const content = document.createElement('div');
    content.className = 'popup_content';
    const tabs = document.createElement('div');
    tabs.className = 'mass-attack-planner-tabs';
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', t('massAttackPlanner.title'));
    const plannerTab = document.createElement('button');
    plannerTab.type = 'button';
    plannerTab.className = 'mass-attack-planner-tab';
    plannerTab.id = 'mass-attack-planner-tab-planner';
    plannerTab.setAttribute('role', 'tab');
    plannerTab.setAttribute('aria-selected', 'true');
    plannerTab.setAttribute('aria-controls', 'mass-attack-planner-panel-planner');
    plannerTab.tabIndex = 0;
    plannerTab.textContent = t('massAttackPlanner.tabPlanner');
    const plansTab = document.createElement('button');
    plansTab.type = 'button';
    plansTab.className = 'mass-attack-planner-tab';
    plansTab.id = 'mass-attack-planner-tab-plans';
    plansTab.setAttribute('role', 'tab');
    plansTab.setAttribute('aria-selected', 'false');
    plansTab.setAttribute('aria-controls', 'mass-attack-planner-panel-plans');
    plansTab.tabIndex = -1;
    plansTab.textContent = t('massAttackPlanner.tabTargets');
    const editTab = document.createElement('button');
    editTab.type = 'button';
    editTab.className = 'mass-attack-planner-tab';
    editTab.id = 'mass-attack-planner-tab-edit';
    editTab.setAttribute('role', 'tab');
    editTab.setAttribute('aria-selected', 'false');
    editTab.setAttribute('aria-controls', 'mass-attack-planner-panel-edit');
    editTab.tabIndex = -1;
    editTab.hidden = true;
    const editTabName = document.createElement('span');
    editTabName.className = 'mass-attack-planner-edit-name';
    const editTabClose = document.createElement('span');
    editTabClose.className = 'mass-attack-planner-edit-close';
    editTabClose.textContent = '×';
    editTabClose.setAttribute('data-title', t('massAttackPlanner.closeEdit'));
    editTabClose.addEventListener('mouseenter', function () { toggleTooltip(editTabClose, true); });
    editTabClose.addEventListener('mouseleave', function () { toggleTooltip(editTabClose, false); });
    editTabClose.setAttribute('role', 'button');
    editTabClose.tabIndex = -1;
    editTab.append(editTabName, editTabClose);
    const editTabs = document.createElement('span');
    editTabs.className = 'mass-attack-planner-edit-tabs';
    editTabs.appendChild(editTab);
    tabs.append(plannerTab, plansTab, editTabs);
    const plannerPanel = document.createElement('div');
    plannerPanel.className = 'mass-attack-planner-panel';
    plannerPanel.id = 'mass-attack-planner-panel-planner';
    plannerPanel.setAttribute('role', 'tabpanel');
    plannerPanel.setAttribute('aria-labelledby', plannerTab.id);
    const plansPanel = document.createElement('div');
    plansPanel.className = 'mass-attack-planner-panel';
    plansPanel.id = 'mass-attack-planner-panel-plans';
    plansPanel.setAttribute('role', 'tabpanel');
    plansPanel.setAttribute('aria-labelledby', plansTab.id);
    plansPanel.hidden = true;
    const plansList = document.createElement('div');
    plansList.className = 'mass-attack-planner-plans-wrap';
    const importButton = document.createElement('button');
    importButton.type = 'button';
    importButton.className = 'btn';
    importButton.textContent = t('massAttackPlanner.importPlans');
    importButton.setAttribute('data-title', t('massAttackPlanner.importTooltip'));
    importButton.addEventListener('mouseenter', function () { toggleTooltip(importButton, true); });
    importButton.addEventListener('mouseleave', function () { toggleTooltip(importButton, false); });
    plansPanel.append(importButton, plansList);

    function openImportDialog(title) {
        const overlay = document.createElement('div');
        overlay.className = 'mass-attack-planner-dialog-backdrop';
        const dialog = document.createElement('div');
        dialog.className = 'popup_style mass-attack-planner-import-dialog';
        dialog.setAttribute('role', 'dialog');
        dialog.setAttribute('aria-modal', 'true');
        dialog.setAttribute('aria-label', title);
        const heading = document.createElement('h3');
        heading.textContent = title;
        const dialogHeader = document.createElement('div');
        dialogHeader.className = 'mass-attack-planner-import-header';
        const close = document.createElement('button');
        close.type = 'button';
        close.className = 'btn';
        close.textContent = t('button.close');
        const closeDialog = function () {
            unregisterEscape();
            overlay.remove();
            massAttackPlannerState.closeDialog = null;
            importButton.focus();
        };
        const unregisterEscape = registerPopupEscapeHandler(closeDialog);
        massAttackPlannerState.closeDialog = closeDialog;
        close.addEventListener('click', closeDialog);
        dialogHeader.append(heading, close);
        dialog.appendChild(dialogHeader);
        overlay.appendChild(dialog);
        backdrop.appendChild(overlay);
        return { closeDialog, dialog };
    }

    importButton.addEventListener('click', function () {
        const { closeDialog, dialog } = openImportDialog(t('massAttackPlanner.importPlans'));
        const area = document.createElement('textarea');
        area.className = 'mass-attack-planner-import-text';
        area.setAttribute('aria-label', t('massAttackPlanner.importText'));
        area.placeholder = [
            '[table][**]#. Time send-->Attack type[||]Time arrival[||]Your coords-->Target coords[||]Target[||]Attack building[/**]',
            '[*]1. 10:30:00:000 12.12.2030 --- Fake[|]14:00:00:000 13.12.2030[|] 500|500 --> 520|530 [|]Player1[|]farm',
            '[*]2. 11:15:00:000 12.12.2030 --- Full[|]14:00:00:000 13.12.2030[|] 501|500 --> 521|530 [|]Player2[|]wall',
            '[/table]'
        ].join('\n');
        const previewImport = document.createElement('button');
        previewImport.type = 'button';
        previewImport.className = 'btn';
        previewImport.textContent = t('massAttackPlanner.importPreview');
        const confirm = document.createElement('button');
        confirm.type = 'button';
        confirm.className = 'btn';
        confirm.textContent = t('massAttackPlanner.importPlans');
        confirm.disabled = true;
        const result = document.createElement('div');
        result.className = 'mass-attack-planner-import-result';
        let groups = null;
        area.addEventListener('input', function () { groups = null; confirm.disabled = true; result.textContent = ''; });
        previewImport.addEventListener('click', function () {
            try {
                groups = parseMassAttackPlannerImport(area.value);
                const now = Timing.getCurrentServerTime();
                const knownOrigins = new Set(getMassAttackPlannerOwnVillages().map(village => normalizeMassAttackPlannerCoords(village.coords)));
                const rows = groups.flatMap(group => group.rows);
                const past = rows.filter(row => row.launchMs <= now).length;
                const unknown = rows.filter(row => !knownOrigins.has(row.origin)).length;
                const timing = rows.filter(row => !(speeds.ram > 0)
                    || Math.abs(getMassAttackPlannerTravelMs(row.origin, row.target, speeds.ram) - row.travelMs) > 1).length;
                result.textContent = groups.map(group => `${group.name}: ${group.rows.length}`).join('\n')
                    + '\n' + t('massAttackPlanner.importWarnings', { past, unknown, timing });
                confirm.disabled = false;
            } catch (error) {
                groups = null;
                confirm.disabled = true;
                const detail = error.message.startsWith('massAttackPlanner.import')
                    ? t(error.message, { row: error.row })
                    : error.message;
                if (!error.message.startsWith('massAttackPlanner.import')) console.error('[Mass Attack Planner] Import failed', error);
                result.textContent = t('massAttackPlanner.importInvalid', { detail });
            }
        });
        confirm.addEventListener('click', function () {
            if (!groups) return;
            const now = Date.now();
            const plans = loadMassAttackPlannerPlans();
            groups.forEach(function (group, index) {
                plans.push({
                    id: `import-${now}-${index}-${Math.random().toString(36).slice(2, 10)}`,
                    name: group.name,
                    createdAt: now,
                    updatedAt: now,
                    input: {
                        importedRows: group.rows,
                        targets: Array.from(new Set(group.rows.map(row => row.target))).join('\n')
                    },
                    schedule: { targets: {}, attacks: {} }
                });
            });
            if (!saveMassAttackPlannerPlans(plans)) {
                result.textContent = t('massAttackPlanner.errorSave');
                return;
            }
            savedPlans = loadMassAttackPlannerPlans();
            renderSavedPlans();
            closeDialog();
            showAutoHideBox(t('massAttackPlanner.importSuccess', { count: groups.length }), false);
        });
        dialog.append(area, previewImport, confirm, result);
        dialog.querySelector('.mass-attack-planner-import-header button').focus();
    });

    function createImportedEditorPanel(plan) {
        const panel = document.createElement('div');
        panel.className = 'mass-attack-planner-panel mass-attack-planner-editor-panel mass-attack-planner-import-editor';
        panel.setAttribute('role', 'tabpanel');
        const name = document.createElement('input');
        name.type = 'text';
        name.value = plan.name;
        name.setAttribute('aria-label', t('massAttackPlanner.planName'));
        panel.appendChild(createMassAttackPlannerField(t('massAttackPlanner.planName'), name));
        const rowControls = plan.input.importedRows.map(function (row, index) {
            const fieldset = document.createElement('fieldset');
            const legend = document.createElement('legend');
            legend.textContent = `${index + 1}. ${row.importType}`;
            fieldset.appendChild(legend);
            const controls = {};
            function field(label, key, value, type) {
                const input = document.createElement('input');
                input.type = type || 'text';
                if (type === 'datetime-local') input.step = '0.001';
                input.value = value;
                const unit = key.startsWith('troop_') ? key.slice(6) : '';
                const unitName = unit && typeof getUnitDisplayName === 'function' ? getUnitDisplayName(unit) : label;
                const wrapper = createMassAttackPlannerField(unitName, input);
                if (unit) {
                    const image = document.createElement('img');
                    image.src = `/graphic/unit/unit_${unit}.webp`;
                    image.alt = unitName;
                    image.setAttribute('data-title', unitName);
                    image.addEventListener('mouseenter', function () { toggleTooltip(image, true); });
                    image.addEventListener('mouseleave', function () { toggleTooltip(image, false); });
                    wrapper.firstChild.replaceChildren(image);
                    wrapper.classList.add('mass-attack-planner-import-troop');
                }
                fieldset.appendChild(wrapper);
                controls[key] = input;
            }
            field(t('massAttackPlanner.columnOrigin'), 'origin', row.origin);
            field(t('massAttackPlanner.columnTarget'), 'target', row.target);
            field(t('massAttackPlanner.columnLaunch'), 'launch', formatMassAttackPlannerTime(row.launchMs, 'input', true).replace(' ', 'T'), 'datetime-local');
            field(t('massAttackPlanner.columnArrival'), 'arrival', formatMassAttackPlannerTime(row.arrivalMs, 'input', true).replace(' ', 'T'), 'datetime-local');
            field(t('massAttackPlanner.importBuilding'), 'building', row.building);
            MASS_ATTACK_PLANNER_UNIT_ORDER.filter(unit => unit !== 'militia').forEach(function (unit) {
                field(unit, `troop_${unit}`, row.troops[unit] || '');
            });
            panel.appendChild(fieldset);
            return { row, controls };
        });
        const help = document.createElement('p');
        help.textContent = t('massAttackPlanner.importTroopHelp');
        const status = document.createElement('div');
        status.className = 'mass-attack-planner-status';
        const save = document.createElement('button');
        save.type = 'button';
        save.className = 'btn';
        save.textContent = t('massAttackPlanner.save');
        function saveImportedPlan() {
            const plans = loadMassAttackPlannerPlans();
            const current = plans.find(item => item.id === plan.id);
            if (!current || isMassAttackPlannerPlanActive(current)) {
                status.textContent = t('massAttackPlanner.editDisabledActive');
                return;
            }
            const nextRows = [];
            for (const { row, controls } of rowControls) {
                const origin = normalizeMassAttackPlannerCoords(controls.origin.value.trim());
                const target = normalizeMassAttackPlannerCoords(controls.target.value.trim());
                const launchMs = parseMassAttackPlannerArrival(controls.launch.value);
                const arrivalMs = parseMassAttackPlannerArrival(controls.arrival.value);
                const building = controls.building.value.trim().toLowerCase();
                const troops = {};
                let invalid = !origin || !target || origin === target || launchMs === null || arrivalMs === null
                    || arrivalMs <= launchMs || !/^[a-z_]+$/.test(building);
                MASS_ATTACK_PLANNER_UNIT_ORDER.forEach(function (unit) {
                    const value = controls[`troop_${unit}`].value.trim().toUpperCase();
                    if (!value) return;
                    if (!(value === 'ALL' || (unit === 'spy' && (value === 'FAKE_SCOUTS'
                        || value === 'FIVE_IF_AVAILABLE')) || /^\d+$/.test(value))) invalid = true;
                    troops[unit] = value;
                });
                if (invalid || !Object.values(troops).some(isMassAttackPlannerTroopValueSet)) {
                    status.textContent = t('massAttackPlanner.importEditInvalid', { row: row.importId });
                    return;
                }
                nextRows.push({ ...row, origin, target, launchMs, batchLaunchMs: launchMs,
                    arrivalMs, travelMs: arrivalMs - launchMs, building, troops });
            }
            if (!name.value.trim()) {
                status.textContent = t('massAttackPlanner.errorPlanName');
                return;
            }
            resetMassAttackPlannerSchedule(current);
            current.name = name.value.trim();
            current.updatedAt = Date.now();
            current.input.importedRows = nextRows;
            current.input.targets = Array.from(new Set(nextRows.map(row => row.target))).join('\n');
            if (!saveMassAttackPlannerPlans(plans)) {
                status.textContent = t('massAttackPlanner.errorSave');
                return;
            }
            savedPlans = loadMassAttackPlannerPlans();
            renderSavedPlans();
            cancelEditing();
            activateTab(1, false);
            showAutoHideBox(t('massAttackPlanner.planSaved'), false);
            return true;
        }
        save.addEventListener('click', saveImportedPlan);
        panel.append(help, save, status);
        return { panel, save: saveImportedPlan };
    }

    function getEditTabs() {
        return Array.from(editTabs.querySelectorAll('.mass-attack-planner-tab[data-plan-id]'));
    }

    function getEditorPanels() {
        return Array.from(content.querySelectorAll('.mass-attack-planner-editor-panel'));
    }

    function activateTab(index, focusTab) {
        const allTabs = [plannerTab, plansTab].concat(getEditTabs());
        allTabs.forEach(function (tab, tabIndex) {
            const selected = tabIndex === index;
            tab.setAttribute('aria-selected', String(selected));
            tab.tabIndex = selected ? 0 : -1;
        });
        plannerPanel.hidden = index !== 0;
        plansPanel.hidden = index !== 1;
        getEditorPanels().forEach(panel => { panel.hidden = true; });
        if (index >= 2 && index < allTabs.length) {
            const selectedPlanId = allTabs[index].dataset.planId;
            const selectedPanel = editorSessions.get(selectedPlanId)?.panel;
            if (selectedPanel) selectedPanel.hidden = false;
        }
        if (focusTab) allTabs[index].focus();
    }

    tabs.addEventListener('click', function (event) {
        if (event.target.closest('.mass-attack-planner-edit-close')) {
            closeEditTab(event.target.closest('.mass-attack-planner-tab')?.dataset.planId);
            return;
        }
        const tab = event.target.closest('.mass-attack-planner-tab');
        if (tab) {
            if (tab.dataset.planId) selectEditor(tab.dataset.planId);
            else activateTab(tab === plannerTab ? 0 : 1, false);
        }
    });
    tabs.addEventListener('keydown', function (event) {
        const allTabs = [plannerTab, plansTab].concat(getEditTabs());
        const currentIndex = Math.max(0, allTabs.indexOf(event.target));
        let nextIndex = null;
        if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % allTabs.length;
        if (event.key === 'ArrowLeft') nextIndex = (currentIndex + allTabs.length - 1) % allTabs.length;
        if (event.key === 'Home') nextIndex = 0;
        if (event.key === 'End') nextIndex = allTabs.length - 1;
        if (nextIndex === null) return;
        event.preventDefault();
        if (nextIndex >= 2) {
            selectEditor(allTabs[nextIndex].dataset.planId);
            allTabs[nextIndex].focus();
        } else {
            activateTab(nextIndex, true);
        }
    });
    content.appendChild(tabs);

    const arrivalInput = document.createElement('input');
    arrivalInput.type = 'datetime-local';
    arrivalInput.step = '0.001';
    arrivalInput.value = String(saved.arrival || '').trim().replace(' ', 'T');
    if (!arrivalInput.value) arrivalInput.value = formatMassAttackPlannerTime(Timing.getCurrentServerTime(), 'input').replace(' ', 'T');
    const nukeControl = createMassAttackPlannerSelect(MASS_ATTACK_PLANNER_NUKE_OPTIONS, saved.nukeUnit || 'ram', speeds);
    const supportControl = createMassAttackPlannerSelect(MASS_ATTACK_PLANNER_SUPPORT_OPTIONS, saved.supportUnit || 'sword', speeds);
    const nukeSelect = nukeControl.querySelector('select');
    const supportSelect = supportControl.querySelector('select');
    const settingsGrid = document.createElement('div');
    settingsGrid.className = 'mass-attack-planner-grid mass-attack-planner-grid-3';
    settingsGrid.append(
        createMassAttackPlannerField(t('massAttackPlanner.arrivalTime'), arrivalInput),
        createMassAttackPlannerField(t('massAttackPlanner.slowestNuke'), nukeControl),
        createMassAttackPlannerField(t('massAttackPlanner.slowestSupport'), supportControl)
    );

    const targetsArea = document.createElement('textarea');
    targetsArea.value = saved.targets || '';
    const targetsGrid = document.createElement('div');
    targetsGrid.className = 'mass-attack-planner-grid';
    targetsGrid.appendChild(createMassAttackPlannerField(t('massAttackPlanner.targets'), targetsArea));

    const fillGroups = getMassAttackPlannerFillGroups();
    const sectionRefs = {};
    const originsGrid = document.createElement('div');
    originsGrid.className = 'mass-attack-planner-grid mass-attack-planner-grid-3';
    MASS_ATTACK_PLANNER_SECTIONS.forEach(function (section) {
        const area = document.createElement('textarea');
        area.value = saved[section.type]?.coords || '';
        const count = document.createElement('input');
        count.type = 'number';
        count.min = '1';
        count.value = saved[section.type]?.count || '1';

        const groupSelect = document.createElement('select');
        groupSelect.setAttribute('aria-label', t('massAttackPlanner.fillGroup'));
        fillGroups.forEach(function (group) {
            const option = document.createElement('option');
            option.value = group.id;
            option.textContent = group.name;
            groupSelect.appendChild(option);
        });
        const fillButton = document.createElement('button');
        fillButton.type = 'button';
        fillButton.className = 'btn';
        fillButton.textContent = t('massAttackPlanner.fill');
        fillButton.dataset.plannerAction = 'fill';
        fillButton.dataset.plannerSection = section.type;
        area.dataset.plannerSection = section.type;
        groupSelect.dataset.plannerGroup = section.type;
        fillButton.addEventListener('click', function () {
            area.value = getMassAttackPlannerGroupCoords(groupSelect.value).join('\n');
            persist();
        });
        const fillRow = document.createElement('div');
        fillRow.className = 'mass-attack-planner-fill';
        fillRow.append(groupSelect, fillButton);

        const field = createMassAttackPlannerField(t(section.labelKey), area);
        field.insertBefore(fillRow, area);
        field.appendChild(createMassAttackPlannerField(t(section.countKey), count));
        originsGrid.appendChild(field);
        sectionRefs[section.type] = { area, count };
    });

    const calculateButton = document.createElement('input');
    calculateButton.type = 'button';
    calculateButton.className = 'btn';
    calculateButton.value = t('massAttackPlanner.calculate');
    const copyButton = document.createElement('input');
    copyButton.type = 'button';
    copyButton.className = 'btn';
    copyButton.value = t('massAttackPlanner.copy');
    const status = document.createElement('div');
    status.className = 'mass-attack-planner-status';
    const actions = document.createElement('div');
    actions.className = 'mass-attack-planner-actions';
    const saveButton = document.createElement('input');
    saveButton.type = 'button';
    saveButton.className = 'btn';
    saveButton.value = t('massAttackPlanner.save');
    const cancelEditButton = document.createElement('input');
    cancelEditButton.type = 'button';
    cancelEditButton.className = 'btn';
    cancelEditButton.value = t('massAttackPlanner.cancel');
    cancelEditButton.hidden = true;
    actions.append(calculateButton, copyButton, saveButton, cancelEditButton, status);

    const saveEditor = document.createElement('div');
    saveEditor.className = 'mass-attack-planner-save-editor';
    saveEditor.hidden = true;
    const planNameInput = document.createElement('input');
    planNameInput.type = 'text';
    planNameInput.maxLength = 80;
    planNameInput.placeholder = t('massAttackPlanner.planName');
    planNameInput.setAttribute('aria-label', t('massAttackPlanner.planName'));
    const confirmSaveButton = document.createElement('input');
    confirmSaveButton.type = 'button';
    confirmSaveButton.className = 'btn';
    confirmSaveButton.value = t('massAttackPlanner.savePlan');
    saveEditor.append(planNameInput, confirmSaveButton);

    const outputArea = document.createElement('textarea');
    outputArea.readOnly = true;
    const outputGrid = document.createElement('details');
    outputGrid.className = 'mass-attack-planner-output';
    outputGrid.hidden = true;
    const outputSummary = document.createElement('summary');
    outputSummary.textContent = t('massAttackPlanner.results');
    outputArea.setAttribute('aria-label', t('massAttackPlanner.results'));
    outputGrid.append(outputSummary, outputArea);
    const preview = document.createElement('div');
    preview.className = 'mass-attack-planner-preview';

    calculateButton.dataset.plannerAction = 'calculate';
    copyButton.dataset.plannerAction = 'copy';
    saveButton.dataset.plannerAction = 'save';
    cancelEditButton.dataset.plannerAction = 'cancel';
    confirmSaveButton.dataset.plannerAction = 'confirm-save';
    plannerPanel.append(settingsGrid, targetsGrid, originsGrid, actions, saveEditor, preview, outputGrid);
    let editPanel = null;
    content.append(plannerPanel, plansPanel);
    popup.append(header, content);
    backdrop.appendChild(popup);
    document.body.appendChild(backdrop);
    massAttackPlannerState.backdrop = backdrop;

    function persist() {
        const values = {
            arrival: arrivalInput.value,
            nukeUnit: nukeSelect.value,
            supportUnit: supportSelect.value,
            targets: targetsArea.value,
            troopCompositions: normalizeMassAttackPlannerTroopCompositions(draftTroopCompositions),
            openEditPlanIds: Array.from(editorSessions.keys())
        };
        MASS_ATTACK_PLANNER_SECTIONS.forEach(function (section) {
            values[section.type] = { coords: sectionRefs[section.type].area.value, count: sectionRefs[section.type].count.value };
        });
        safeLocalStorageSet(getMassAttackPlannerStorageKey(), JSON.stringify(values));
    }

    function getCurrentPlanInput() {
        const input = {
            arrival: arrivalInput.value,
            nukeUnit: nukeSelect.value,
            supportUnit: supportSelect.value,
            targets: targetsArea.value,
            troopCompositions: normalizeMassAttackPlannerTroopCompositions(activePlanId ? draftTroopCompositions : troopCompositions)
        };
        MASS_ATTACK_PLANNER_SECTIONS.forEach(function (section) {
            input[section.type] = {
                coords: sectionRefs[section.type].area.value,
                count: sectionRefs[section.type].count.value
            };
        });
        return input;
    }

    function restorePlanInput(input) {
        arrivalInput.value = input.arrival;
        nukeSelect.value = input.nukeUnit;
        supportSelect.value = input.supportUnit;
        updateMassAttackPlannerUnitSelect(nukeControl);
        updateMassAttackPlannerUnitSelect(supportControl);
        targetsArea.value = input.targets;
        troopCompositions = normalizeMassAttackPlannerTroopCompositions(input.troopCompositions);
        MASS_ATTACK_PLANNER_SECTIONS.forEach(function (section) {
            sectionRefs[section.type].area.value = input[section.type].coords;
            sectionRefs[section.type].count.value = input[section.type].count;
        });
    }

    function getPlannerInputControls(panel) {
        return Array.from(panel.querySelectorAll('.mass-attack-planner-grid')).slice(0, 3)
            .flatMap(grid => Array.from(grid.querySelectorAll('input:not([type="button"]):not([type="submit"]), textarea, select')));
    }

    function getPlannerSectionControls(panel, type) {
        const area = panel.querySelector(`textarea[data-planner-section="${type}"]`);
        return { area, count: area?.parentElement?.querySelector('input[type=number]') };
    }

    function getEditorInput() {
        const controls = getPlannerInputControls(editPanel);
        const input = {
            arrival: controls[0]?.value || '',
            nukeUnit: controls[1]?.value || '',
            supportUnit: controls[2]?.value || '',
            targets: controls[3]?.value || '',
            troopCompositions: normalizeMassAttackPlannerTroopCompositions(troopCompositions)
        };
        MASS_ATTACK_PLANNER_SECTIONS.forEach(function (section) {
            const { area, count } = getPlannerSectionControls(editPanel, section.type);
            input[section.type] = { coords: area?.value || '', count: count?.value || '1' };
        });
        return input;
    }

    function restoreEditorInput(input) {
        syncPlannerPanels(plannerPanel, editPanel, false);
        const controls = getPlannerInputControls(editPanel);
        [input.arrival, input.nukeUnit, input.supportUnit, input.targets].forEach((value, index) => {
            if (controls[index]) controls[index].value = value || '';
        });
        editPanel.querySelectorAll('.mass-attack-planner-unit-select').forEach(updateMassAttackPlannerUnitSelect);
        MASS_ATTACK_PLANNER_SECTIONS.forEach(function (section) {
            const { area, count } = getPlannerSectionControls(editPanel, section.type);
            if (area) area.value = input[section.type]?.coords || '';
            if (count) count.value = input[section.type]?.count || '1';
        });
        troopCompositions = normalizeMassAttackPlannerTroopCompositions(input.troopCompositions);
    }

    function createEditTab(plan) {
        const tab = editTab.cloneNode(true);
        tab.id = `mass-attack-planner-tab-edit-${plan.id}`;
        tab.dataset.planId = plan.id;
        tab.setAttribute('aria-controls', `mass-attack-planner-panel-edit-${plan.id}`);
        tab.hidden = false;
        tab.querySelector('.mass-attack-planner-edit-name').textContent = plan.name || t('massAttackPlanner.edit');
        const closeTab = tab.querySelector('.mass-attack-planner-edit-close');
        closeTab.setAttribute('data-title', t('massAttackPlanner.closeEdit'));
        closeTab.addEventListener('mouseenter', function () { toggleTooltip(closeTab, true); });
        closeTab.addEventListener('mouseleave', function () { toggleTooltip(closeTab, false); });
        editTabs.appendChild(tab);
        if (Array.isArray(plan.input.importedRows)) {
            const imported = createImportedEditorPanel(plan);
            imported.panel.id = `mass-attack-planner-panel-edit-${plan.id}`;
            imported.panel.hidden = true;
            imported.panel.setAttribute('aria-labelledby', tab.id);
            content.insertBefore(imported.panel, plansPanel);
            const session = editorSessions.get(plan.id) || { input: plan.input, name: plan.name };
            Object.assign(session, imported, { imported: true });
            editorSessions.set(plan.id, session);
            return tab;
        }
        const panel = plannerPanel.cloneNode(true);
        panel.id = `mass-attack-planner-panel-edit-${plan.id}`;
        panel.className += ' mass-attack-planner-editor-panel';
        panel.hidden = true;
        panel.setAttribute('aria-labelledby', tab.id);
        content.insertBefore(panel, plansPanel);
        const panelActions = panel.querySelector('.mass-attack-planner-actions');
        const panelPreview = panel.querySelector('.mass-attack-planner-preview');
        const panelOutputArea = panel.querySelector('textarea[readonly]');
        const panelOutput = panelOutputArea?.closest('.mass-attack-planner-output');
        if (panelOutput) {
            panelOutput.hidden = true;
            panelOutput.open = false;
        }
        const panelCopyButton = panel.querySelector('[data-planner-action="copy"]');
        if (panelActions && panelPreview) panel.insertBefore(panelPreview, panelActions);
        if (panelOutput && panelCopyButton) panel.appendChild(panelCopyButton);
        const panelSaveEditor = panel.querySelector('.mass-attack-planner-save-editor');
        const panelSaveButton = panel.querySelector('[data-planner-action="save"]');
        if (panelActions && panelSaveEditor) {
            panelActions.insertBefore(panelSaveEditor, panelActions.querySelector('.mass-attack-planner-status'));
            panelSaveEditor.hidden = false;
            panelSaveEditor.querySelector('input[type=text]').value = plan.name || '';
        }
        if (panelSaveButton) panelSaveButton.hidden = true;
        bindEditorPanel(panel);
        const panelStatus = panel.querySelector('.mass-attack-planner-status');
        panelStatus.textContent = '';
        panelStatus.className = 'mass-attack-planner-status';
        const session = editorSessions.get(plan.id) || { input: plan.input, name: plan.name };
        session.panel = panel;
        editorSessions.set(plan.id, session);
        renderEditorPlanPreview(plan, panel);
        return tab;
    }

    function renderEditorPlanPreview(plan, panel) {
        const previousInput = getCurrentPlanInput();
        const previousTroops = troopCompositions;
        const previousOutput = outputArea.value;
        const previousPreview = preview.cloneNode(true);
        const previousStatus = { nodes: Array.from(status.childNodes).map(node => node.cloneNode(true)), className: status.className };
        restorePlanInput(plan.input);
        troopCompositions = normalizeMassAttackPlannerTroopCompositions(plan.input.troopCompositions);
        const arrivalMs = parseMassAttackPlannerArrival(plan.input.arrival);
        const targets = parseMassAttackPlannerCoords(plan.input.targets);
        if (arrivalMs !== null && targets.length) {
            const requests = buildMassAttackPlannerRequests(plan.input, speeds);
            if (requests.some(request => request.origins.length)
                && !requests.some(request => request.origins.length && !(request.speed > 0))) {
                const result = buildMassAttackPlan(requests, targets, arrivalMs);
                applyMassAttackPlannerTroopCompositions(result.rows, troopCompositions);
                renderPreview(result.rows, Timing.getCurrentServerTime(), plan.input.arrival, true);
                panel.querySelector('textarea[readonly]').value = buildMassAttackPlanBBCode(result.rows, plan.input.arrival);
                panel.querySelector('.mass-attack-planner-output').hidden = false;
                panel.querySelector('.mass-attack-planner-preview')
                    .replaceChildren(...Array.from(preview.childNodes).map(node => node.cloneNode(true)));
            }
        }
        restorePlanInput(previousInput);
        troopCompositions = previousTroops;
        outputArea.value = previousOutput;
        preview.replaceChildren(...Array.from(previousPreview.childNodes));
        status.replaceChildren(...previousStatus.nodes);
        status.className = previousStatus.className;
    }

    function selectEditor(planId) {
        const plan = savedPlans.find(item => item.id === planId);
        if (!plan) return;
        if (activePlanId) {
            const previous = editorSessions.get(activePlanId);
            if (previous && !previous.imported) editorSessions.set(activePlanId, { ...previous, input: getEditorInput() });
        }
        activePlanId = planId;
        const session = editorSessions.get(planId) || { input: plan.input, name: plan.name };
        editorSessions.set(planId, session);
        editPanel = session.panel;
        getEditorPanels().forEach(panel => { panel.hidden = panel !== editPanel; });
        if (!session.imported) {
            troopCompositions = normalizeMassAttackPlannerTroopCompositions(session.input.troopCompositions);
            restoreEditorInput(session.input);
        }
        const editorStatus = editPanel.querySelector('.mass-attack-planner-status');
        editorStatus.textContent = '';
        editorStatus.className = 'mass-attack-planner-status';
        updateEditControls();
        setStatus(t('massAttackPlanner.planLoaded'), false);
        activateTab(2 + getEditTabs().findIndex(tab => tab.dataset.planId === planId), false);
        persist();
    }

    function updateEditControls() {
        const isEditing = !!activePlanId;
        saveButton.value = t('massAttackPlanner.save');
        cancelEditButton.hidden = true;
        editTab.hidden = true;
        getEditTabs().forEach(tab => { tab.hidden = false; });
        if (isEditing) {
            const plan = savedPlans.find(savedPlan => savedPlan.id === activePlanId);
            const tab = getEditTabs().find(item => item.dataset.planId === activePlanId);
            if (tab) {
                tab.querySelector('.mass-attack-planner-edit-name').textContent = plan?.name || t('massAttackPlanner.edit');
                tab.setAttribute('aria-label', `${t('massAttackPlanner.edit')}: ${plan?.name || t('massAttackPlanner.edit')}`);
            }
        }
    }

    function renderSavedPlans() {
        clearMassAttackPlannerScheduleViews();
        plansList.textContent = '';
        if (!savedPlans.length) {
            const empty = document.createElement('p');
            empty.textContent = t('massAttackPlanner.noSavedPlans');
            plansList.appendChild(empty);
            return;
        }

        const table = document.createElement('table');
        table.className = 'vis mass-attack-planner-plans';
        const header = table.createTHead().insertRow();
        header.insertCell().textContent = '';
        ['massAttackPlanner.planName', 'massAttackPlanner.savedTargets', 'massAttackPlanner.updated', 'massAttackPlanner.actions'].forEach(function (key) {
            const cell = document.createElement('th');
            cell.textContent = t(key);
            header.appendChild(cell);
        });
        const body = table.createTBody();
        savedPlans.forEach(function (plan, index) {
            const row = body.insertRow();
            row.className = `${index % 2 === 0 ? 'row_a' : 'row_b'} mass-attack-planner-plan-row`;
            const detailsId = `mass-attack-planner-plan-details-${index}`;
            const detailsRow = body.insertRow();
            detailsRow.className = 'mass-attack-planner-saved-details';
            detailsRow.hidden = true;
            detailsRow.id = detailsId;
            const detailsCell = detailsRow.insertCell();
            detailsCell.colSpan = 5;
            const expandButton = document.createElement('button');
            expandButton.type = 'button';
            expandButton.className = 'mass-attack-planner-icon-button mass-attack-planner-plan-toggle';
            expandButton.setAttribute('aria-label', t('massAttackPlanner.expandPlanDetails'));
            expandButton.setAttribute('aria-controls', detailsId);
            expandButton.setAttribute('aria-expanded', 'false');
            expandButton.setAttribute('data-title', t('massAttackPlanner.expandPlanDetails'));
            expandButton.addEventListener('mouseenter', function () { toggleTooltip(expandButton, true); });
            expandButton.addEventListener('mouseleave', function () { toggleTooltip(expandButton, false); });
            const expandImage = document.createElement('img');
            expandImage.src = 'https://dsbr.innogamescdn.com/asset/f778585d/graphic/notes/closed_note.webp';
            expandImage.alt = '';
            expandButton.appendChild(expandImage);
            const toggleDetails = function () {
                const expanded = detailsRow.hidden;
                detailsRow.hidden = !expanded;
                expandButton.setAttribute('aria-expanded', String(expanded));
                const label = t(expanded ? 'massAttackPlanner.collapsePlanDetails' : 'massAttackPlanner.expandPlanDetails');
                expandButton.setAttribute('aria-label', label);
                expandButton.setAttribute('data-title', label);
                if (expanded && !detailsRendered) {
                    renderSavedPlanDetails(plan, detailsCell);
                    detailsRendered = true;
                }
            };
            let detailsRendered = false;
            expandButton.addEventListener('click', toggleDetails);
            row.insertCell().appendChild(expandButton);
            row.insertCell().textContent = plan.name;
            const targetsCell = row.insertCell();
            targetsCell.className = 'mass-attack-planner-plan-targets';
            targetsCell.textContent = parseMassAttackPlannerCoords(plan.input.targets).join(', ') || t('massAttackPlanner.noTargets');
            row.insertCell().textContent = new Date(plan.updatedAt).toLocaleString();
            const actionsCell = row.insertCell();
            actionsCell.className = 'mass-attack-planner-plan-actions';
            const actions = document.createElement('div');
            actions.className = 'mass-attack-planner-plan-actions-wrap';
            const editButton = document.createElement('input');
            editButton.type = 'button';
            editButton.className = 'btn';
            editButton.value = t('massAttackPlanner.edit');
            editButton.addEventListener('click', function () { loadSavedPlan(plan); });
            const refreshEditButton = function () {
                const currentPlan = loadMassAttackPlannerPlans().find(savedPlan => savedPlan.id === plan.id);
                const isActive = isMassAttackPlannerPlanActive(currentPlan);
                editButton.disabled = isActive;
                if (isActive) { editButton.setAttribute('data-title', t('massAttackPlanner.editDisabledActive')); } else { editButton.removeAttribute('data-title'); }
            };
            const editScheduleListener = function (event) {
                if (event.detail?.planId === plan.id) refreshEditButton();
            };
            const editStorageListener = function (event) {
                if (event.key === getMassAttackPlannerPlansStorageKey()) refreshEditButton();
            };
            window.addEventListener('mass-attack-planner-schedule-update', editScheduleListener);
            window.addEventListener('storage', editStorageListener);
            massAttackPlannerState.scheduleUpdateCleanups.push(function () {
                window.removeEventListener('mass-attack-planner-schedule-update', editScheduleListener);
                window.removeEventListener('storage', editStorageListener);
            });
            refreshEditButton();
            const deleteButton = document.createElement('button');
            deleteButton.type = 'button';
            deleteButton.className = 'mass-attack-planner-icon-button mass-attack-planner-delete-action';
            deleteButton.setAttribute('aria-label', t('massAttackPlanner.deletePlan'));
            deleteButton.setAttribute('data-title', t('massAttackPlanner.deletePlan'));
            deleteButton.addEventListener('mouseenter', function () { toggleTooltip(deleteButton, true); });
            deleteButton.addEventListener('mouseleave', function () { toggleTooltip(deleteButton, false); });
            const deleteImage = document.createElement('img');
            deleteImage.src = '/graphic/delete_14.png';
            deleteImage.alt = '';
            deleteButton.appendChild(deleteImage);
            deleteButton.addEventListener('click', function () { deleteSavedPlan(plan); });
            actions.append(editButton, deleteButton);
            actionsCell.appendChild(actions);
            row.addEventListener('click', function (event) {
                if (event.target.closest('button, input, a, select, textarea')) return;
                toggleDetails();
            });
        });
        plansList.appendChild(table);
    }

    function renderSavedPlanDetails(plan, container) {
        container.textContent = '';
        const originIdsByCoords = new Map();
        getMassAttackPlannerOwnVillages().forEach(function (village) {
            const coords = normalizeMassAttackPlannerCoords(village.coords);
            if (coords) originIdsByCoords.set(coords, village.id);
        });
        const targetSelectionRequest = { value: 0 };
        const targets = parseMassAttackPlannerCoords(plan.input.targets);
        const rows = getMassAttackPlannerInputRows(plan.input, speeds);
        if (!targets.length || !rows.length) {
            const empty = document.createElement('p');
            empty.textContent = t('massAttackPlanner.noTargetDetails');
            container.appendChild(empty);
            return;
        }

        const rowsByTarget = new Map();
        rows.forEach(function (attack) {
            if (!rowsByTarget.has(attack.target)) rowsByTarget.set(attack.target, []);
            rowsByTarget.get(attack.target).push(attack);
        });

        targets.forEach(function (target) {
            const section = document.createElement('section');
            section.className = 'mass-attack-planner-saved-target-section';
            const targetRows = rowsByTarget.get(target) || [];
            if (!targetRows.length) {
                const empty = document.createElement('p');
                empty.textContent = t('massAttackPlanner.noTargetAttacks');
                section.appendChild(empty);
                container.appendChild(section);
                return;
            }

            const detailTable = document.createElement('table');
            detailTable.className = 'vis';
            const header = detailTable.createTHead().insertRow();
            const scheduleHeader = document.createElement('th');
            const scheduleButton = document.createElement('button');
            scheduleButton.type = 'button';
            scheduleButton.className = 'btn mass-attack-planner-schedule-toggle';
            scheduleHeader.appendChild(scheduleButton);
            header.appendChild(scheduleHeader);
            ['massAttackPlanner.columnUnit', 'massAttackPlanner.columnOrigin', 'massAttackPlanner.columnTarget', 'massAttackPlanner.columnLaunch', 'massAttackPlanner.columnArrival', 'massAttackPlanner.columnTroops'].forEach(function (key) {
                const cell = document.createElement('th');
                cell.textContent = t(key);
                header.appendChild(cell);
            });
            const detailBody = detailTable.createTBody();
            const statusCells = new Map();
            const launchCells = new Map();
            const arrivalCells = new Map();
            targetRows.forEach(function (attack) {
                const attackRow = detailBody.insertRow();
                const statusCell = attackRow.insertCell();
                statusCell.className = 'mass-attack-planner-schedule-status-cell';
                const attackKey = getMassAttackPlannerRowKey(attack);
                statusCells.set(attackKey, statusCell);
                const unitCell = attackRow.insertCell();
                const unitImage = document.createElement('img');
                unitImage.src = `/graphic/unit/unit_${attack.unit}.webp`;
                unitImage.alt = attack.unit;
                unitCell.appendChild(unitImage);
                const originCell = attackRow.insertCell();
                const originCoords = normalizeMassAttackPlannerCoords(attack.origin);
                const originId = originIdsByCoords.get(originCoords);
                if (originId) {
                    originCell.appendChild(createMassAttackPlannerOriginLink(originId, attack.origin, attack.target, targetSelectionRequest));
                } else {
                    originCell.textContent = attack.origin;
                }
                const targetCell = attackRow.insertCell();
                targetCell.appendChild(createMassAttackPlannerTargetLink(attack.target, originId));
                const launchCell = attackRow.insertCell();
                launchCell.textContent = formatMassAttackPlannerTime(attack.launchMs, undefined, true);
                launchCells.set(attackKey, launchCell);
                const arrivalCell = attackRow.insertCell();
                arrivalCell.className = 'mass-attack-planner-arrival-expected';
                arrivalCell.textContent = formatMassAttackPlannerTime(attack.arrivalMs, undefined, true);
                arrivalCell.setAttribute('data-title', t('massAttackPlanner.expectedArrival'));
                arrivalCell.addEventListener('mouseenter', function () { toggleTooltip(arrivalCell, true); });
                arrivalCell.addEventListener('mouseleave', function () { toggleTooltip(arrivalCell, false); });
                arrivalCells.set(attackKey, arrivalCell);
                const troopsCell = attackRow.insertCell();
                troopsCell.className = 'mass-attack-planner-saved-troops';
                getMassAttackPlannerOrderedUnitKeys(attack.troops).forEach(function (unit) {
                    const value = attack.troops[unit];
                    if (!isMassAttackPlannerTroopValueSet(value)) return;
                    const troop = document.createElement('span');
                    troop.className = 'mass-attack-planner-saved-troop';
                    const image = document.createElement('img');
                    image.src = `/graphic/unit/unit_${unit}.webp`;
                    image.alt = unit;
                    troop.append(image, document.createTextNode(value));
                    troopsCell.appendChild(troop);
                });
            });
            const refreshScheduleUi = function () {
                const currentPlan = loadMassAttackPlannerPlans().find(savedPlan => savedPlan.id === plan.id);
                const schedule = normalizeMassAttackPlannerSchedule(currentPlan?.schedule);
                const targetRun = schedule.targets[target];
                const isActive = Boolean(targetRun?.active);
                scheduleButton.textContent = isActive ? '\u25a0' : '\u25b6';
                scheduleButton.classList.toggle('mass-attack-planner-schedule-toggle-stop', isActive);
                scheduleButton.classList.toggle('mass-attack-planner-schedule-toggle-play', !isActive);
                const hasTroops = targetRows.every(hasMassAttackPlannerTroopConfiguration);
                const buttonLabel = t(isActive
                    ? 'massAttackPlanner.stopTargetSchedule'
                    : (hasTroops ? 'massAttackPlanner.startTargetSchedule' : 'massAttackPlanner.scheduleNeedsTroops'));
                scheduleButton.setAttribute('data-title', buttonLabel);
                scheduleButton.addEventListener('mouseenter', function () { toggleTooltip(scheduleButton, true); });
                scheduleButton.addEventListener('mouseleave', function () { toggleTooltip(scheduleButton, false); });
                scheduleButton.setAttribute('aria-label', buttonLabel);
                scheduleButton.disabled = !isActive && (!hasTroops || targetRows.every(function (attack) {
                    const state = schedule.attacks[getMassAttackPlannerRowKey(attack)];
                    return state && ['sending', 'sent', 'done', 'failed'].includes(state.status);
                }));
                targetRows.forEach(function (attack) {
                    const attackKey = getMassAttackPlannerRowKey(attack);
                    const attackState = schedule.attacks[attackKey];
                    renderMassAttackPlannerScheduleStatus(statusCells.get(attackKey), attackState, function () {
                        const result = retryMassAttackPlannerCancelledAttack(plan.id, target, attack);
                        showAutoHideBox(t(result.success ? 'massAttackPlanner.retryScheduled' : result.errorKey), !result.success);
                        refreshScheduleUi();
                    });
                    const launchCell = launchCells.get(attackKey);
                    if (launchCell && attackState?.launchMs) {
                        launchCell.textContent = formatMassAttackPlannerTime(attackState.launchMs, undefined, true);
                    }
                    const arrivalCell = arrivalCells.get(attackKey);
                    if (arrivalCell) {
                        const observedArrivalMs = Number(attackState?.actualArrivalMs) || 0;
                        arrivalCell.className = observedArrivalMs
                            ? 'mass-attack-planner-arrival-observed'
                            : 'mass-attack-planner-arrival-expected';
                        arrivalCell.textContent = formatMassAttackPlannerTime(
                            observedArrivalMs || attackState?.arrivalMs || attack.arrivalMs,
                            undefined,
                            true
                        );
                        arrivalCell.setAttribute('data-title', t(observedArrivalMs
                            ? 'massAttackPlanner.observedArrival'
                            : 'massAttackPlanner.expectedArrival'));
                    }
                });
            };
            scheduleButton.addEventListener('click', function () {
                const currentPlan = loadMassAttackPlannerPlans().find(savedPlan => savedPlan.id === plan.id);
                const targetRun = normalizeMassAttackPlannerSchedule(currentPlan?.schedule).targets[target];
                let saved = false;
                if (targetRun?.active) {
                    saved = stopMassAttackPlannerTargetSchedule(plan.id, target);
                    showAutoHideBox(t(saved ? 'massAttackPlanner.scheduleStopped' : 'massAttackPlanner.scheduleActionFailed'), !saved);
                } else {
                    const result = startMassAttackPlannerTargetSchedule(plan.id, target, targetRows);
                    showAutoHideBox(t(result.success ? 'massAttackPlanner.scheduleStarted' : result.errorKey), !result.success);
                    if (result.warning) showAutoHideBox(t(result.warning.key, result.warning.params), true);
                }
                refreshScheduleUi();
            });
            const scheduleUpdateListener = function (event) {
                if (event.detail?.planId === plan.id && event.detail?.target === target) refreshScheduleUi();
            };
            const storageUpdateListener = function (event) {
                if (event.key === getMassAttackPlannerPlansStorageKey()) refreshScheduleUi();
            };
            window.addEventListener('mass-attack-planner-schedule-update', scheduleUpdateListener);
            window.addEventListener('storage', storageUpdateListener);
            massAttackPlannerState.scheduleUpdateCleanups.push(function () {
                window.removeEventListener('mass-attack-planner-schedule-update', scheduleUpdateListener);
                window.removeEventListener('storage', storageUpdateListener);
            });
            refreshScheduleUi();
            section.appendChild(detailTable);
            container.appendChild(section);
        });
    }

    function deleteSavedPlan(plan) {
        const currentPlans = loadMassAttackPlannerPlans();
        const currentPlan = currentPlans.find(savedPlan => savedPlan.id === plan.id);
        if (!currentPlan) {
            showAutoHideBox(t('massAttackPlanner.errorDelete'), true);
            return;
        }
        const pendingCommandCount = getMassAttackPlannerPendingCommandCount(currentPlan);
        const confirmationKey = pendingCommandCount
            ? 'massAttackPlanner.deleteConfirmPending'
            : 'massAttackPlanner.deleteConfirm';
        const planName = typeof escapeHtml === 'function' ? escapeHtml(currentPlan.name) : currentPlan.name;
        const confirmation = t(confirmationKey, { name: planName, count: pendingCommandCount });
        const deleteConfirmed = function () {
            cancelMassAttackPlannerPendingTimers(currentPlan);
            const nextPlans = currentPlans.filter(savedPlan => savedPlan.id !== currentPlan.id);
            if (!saveMassAttackPlannerPlans(nextPlans)) {
                showAutoHideBox(t('massAttackPlanner.errorDelete'), true);
                return;
            }
            savedPlans = nextPlans;
            editorSessions.get(currentPlan.id)?.panel?.remove();
            editorSessions.delete(currentPlan.id);
            getEditTabs().find(tab => tab.dataset.planId === currentPlan.id)?.remove();
            if (activePlanId === currentPlan.id) {
                activePlanId = null;
                editBaseline = null;
                saveEditor.hidden = true;
                updateEditControls();
            }
            persist();
            renderSavedPlans();
            showAutoHideBox(t('massAttackPlanner.planDeleted'), false);
        };
        if (typeof UI === 'undefined' || typeof UI.ConfirmationBox !== 'function') {
            console.error('[Mass Attack Planner] Game confirmation dialog is unavailable');
            showAutoHideBox(t('massAttackPlanner.errorDelete'), true);
            return;
        }
        UI.ConfirmationBox(
            confirmation,
            [{ text: t('button.ok'), confirm: true, callback: deleteConfirmed }],
            `mass_attack_planner_delete_${currentPlan.id}`,
            false,
            true
        );
    }

    function loadSavedPlan(plan) {
        if (isMassAttackPlannerPlanActive(loadMassAttackPlannerPlans().find(savedPlan => savedPlan.id === plan.id))) {
            showAutoHideBox(t('massAttackPlanner.editDisabledActive'), true);
            return;
        }
        if (!editorSessions.has(plan.id)) editorSessions.set(plan.id, { input: plan.input, name: plan.name });
        if (!getEditTabs().some(tab => tab.dataset.planId === plan.id)) createEditTab(plan);
        selectEditor(plan.id);
        outputArea.value = '';
        outputGrid.hidden = true;
        preview.textContent = '';
        saveEditor.hidden = true;
    }

    function cancelEditing() {
        if (!activePlanId) return;
        const closingId = activePlanId;
        editorSessions.get(closingId)?.panel?.remove();
        editorSessions.delete(closingId);
        getEditTabs().find(tab => tab.dataset.planId === closingId)?.remove();
        activePlanId = null;
        editBaseline = null;
        outputArea.value = '';
        outputGrid.hidden = true;
        preview.textContent = '';
        saveEditor.hidden = true;
        updateEditControls();
        persist();
        setStatus(t('massAttackPlanner.editCancelled'), false);
    }

    function openSaveEditor() {
        savingDraft = true;
        if (!saveEditor.hidden) {
            saveEditor.hidden = true;
            return;
        }
        planNameInput.value = getMassAttackPlannerSuggestedName(targetsArea.value);
        saveEditor.hidden = false;
        planNameInput.focus();
        planNameInput.select();
    }

    function closeEditTab(planId) {
        planId = planId || activePlanId;
        if (!planId) return;
        if (activePlanId !== planId) selectEditor(planId);
        if (typeof UI === 'undefined' || typeof UI.ConfirmationBox !== 'function') {
            console.error('[Mass Attack Planner] Game confirmation dialog is unavailable');
            setStatus(t('massAttackPlanner.errorSave'), true);
            return;
        }
        const plan = savedPlans.find(item => item.id === planId);
        const tab = getEditTabs().find(item => item.dataset.planId === planId);
        const planName = plan?.name || tab?.querySelector('.mass-attack-planner-edit-name')?.textContent || '';
        UI.ConfirmationBox(
            t('massAttackPlanner.closeEditConfirm', { name: planName }),
            [
                {
                    text: t('massAttackPlanner.save'),
                    confirm: true,
                    callback: function () {
                        const editingId = planId;
                        const session = editorSessions.get(editingId);
                        if (session?.imported) session.save();
                        else saveNamedPlan(true);
                        if (activePlanId !== editingId) activateTab(1, false);
                    }
                },
                {
                    text: t('massAttackPlanner.discard'),
                    confirm: true,
                    callback: function () {
                        cancelEditing();
                        activateTab(1, false);
                    }
                }
            ],
            `mass_attack_planner_close_edit_${planId}`,
            false,
            true
        );
    }

    function saveNamedPlan(skipConfirmation) {
        const name = planNameInput.value.trim();
        if (!name) {
            setStatus(t('massAttackPlanner.errorPlanName'), true);
            planNameInput.focus();
            return;
        }
        const editingPlanId = savingDraft ? null : activePlanId;
        const input = editingPlanId ? getEditorInput() : Object.assign(getCurrentPlanInput(), { troopCompositions: {} });
        const slowerTroopConflict = getMassAttackPlannerInputSlowerTroopConflict(input, speeds);
        if (slowerTroopConflict) {
            const message = t('massAttackPlanner.errorSlowerTroops', {
                unit: slowerTroopConflict.unit,
                slowest: slowerTroopConflict.row.unit,
                origin: slowerTroopConflict.row.origin,
                target: slowerTroopConflict.row.target
            });
            setStatus(message, true);
            showAutoHideBox(message, true);
            return;
        }
        if (editingPlanId && isMassAttackPlannerPlanActive(loadMassAttackPlannerPlans().find(savedPlan => savedPlan.id === editingPlanId))) {
            setStatus(t('massAttackPlanner.editDisabledActive'), true);
            showAutoHideBox(t('massAttackPlanner.editDisabledActive'), true);
            return;
        }
        if (editingPlanId && !skipConfirmation) {
            if (typeof UI === 'undefined' || typeof UI.ConfirmationBox !== 'function') {
                console.error('[Mass Attack Planner] Game confirmation dialog is unavailable');
                setStatus(t('massAttackPlanner.errorSave'), true);
                return;
            }
            UI.ConfirmationBox(
                t('massAttackPlanner.saveEditConfirm', { name }),
                [{ text: t('button.ok'), confirm: true, callback: function () { saveNamedPlan(true); } }],
                `mass_attack_planner_save_edit_${editingPlanId}`,
                false,
                true
            );
            return;
        }

        const nextPlans = loadMassAttackPlannerPlans();
        const planIndex = editingPlanId ? nextPlans.findIndex(plan => plan.id === editingPlanId) : -1;
        const existing = planIndex === -1 ? null : nextPlans[planIndex];
        const wasEditing = Boolean(editingPlanId);
        const now = Date.now();
        if (existing) resetMassAttackPlannerSchedule(existing);
        const plan = {
            id: existing?.id || `plan-${now}-${Math.random().toString(36).slice(2, 8)}`,
            name,
            createdAt: existing?.createdAt || now,
            updatedAt: now,
            input,
            schedule: existing ? existing.schedule : { targets: {}, attacks: {} }
        };
        if (planIndex === -1) nextPlans.push(plan);
        else nextPlans[planIndex] = plan;

        if (!saveMassAttackPlannerPlans(nextPlans)) {
            setStatus(t('massAttackPlanner.errorSave'), true);
            return;
        }
        savedPlans = nextPlans;
        if (wasEditing) {
                editorSessions.get(editingPlanId)?.panel?.remove();
                editorSessions.delete(editingPlanId);
                getEditTabs().find(tab => tab.dataset.planId === editingPlanId)?.remove();
                activePlanId = null;
                editBaseline = null;
        }
        updateEditControls();
        persist();
        renderSavedPlans();
        saveEditor.hidden = true;
        setStatus(t('massAttackPlanner.planSaved'), false);
        if (wasEditing) activateTab(1, false);
    }

    function normalizePastedCoords(event) {
        const pastedText = event.clipboardData?.getData('text/plain') || event.clipboardData?.getData('text') || '';
        const coords = parseMassAttackPlannerCoords(pastedText);
        if (!coords.length) return;
        const area = event.target.closest('textarea');
        if (!area || area.readOnly) return;
        event.preventDefault();
        area.setRangeText(coords.join('\n'), area.selectionStart, area.selectionEnd, 'end');
        if (area.closest('.mass-attack-planner-editor-panel')) area.dispatchEvent(new Event('input', { bubbles: true }));
        else persist();
    }

    targetsArea.addEventListener('paste', normalizePastedCoords);
    MASS_ATTACK_PLANNER_SECTIONS.forEach(function (section) {
        sectionRefs[section.type].area.addEventListener('paste', normalizePastedCoords);
    });

    function setStatus(text, isError, warning) {
        const editorStatus = activePlanId ? editPanel?.querySelector('.mass-attack-planner-status') : null;
        [status, editorStatus].forEach(function (element) {
            if (!element) return;
            element.textContent = text;
            element.classList.toggle('mass-attack-planner-status-error', !!isError);
            if (!warning) return;
            const warningLine = document.createElement('span');
            warningLine.className = 'mass-attack-planner-status-warning';
            warningLine.textContent = warning;
            element.appendChild(warningLine);
        });
    }

    function getOriginWarningText(requests) {
        const warnings = getMassAttackPlannerOriginWarnings(requests);
        const lines = [];
        if (warnings.shared.length) {
            lines.push(t('massAttackPlanner.warningSharedOrigins', { count: warnings.shared.length, coords: warnings.shared.join(', ') }));
        }
        if (warnings.dropped.length) {
            lines.push(t('massAttackPlanner.warningDroppedSupportOrigins', { count: warnings.dropped.length, coords: warnings.dropped.join(', ') }));
        }
        return lines.join(' ');
    }

    function renderPreview(rows, nowMs, arrivalText, editable) {
        preview.textContent = '';
        if (!rows.length) return;
        const originIdsByCoords = new Map();
        getMassAttackPlannerOwnVillages().forEach(function (village) {
            const coords = normalizeMassAttackPlannerCoords(village.coords);
            if (coords) originIdsByCoords.set(coords, village.id);
        });
        const targetSelectionRequest = { value: 0 };
        const table = document.createElement('table');
        table.className = 'vis';
        const headRow = table.createTHead().insertRow();
        ['massAttackPlanner.columnUnit', 'massAttackPlanner.columnOrigin', 'massAttackPlanner.columnTarget', 'massAttackPlanner.columnLaunch'].forEach(function (key) {
            const cell = document.createElement('th');
            cell.textContent = t(key);
            headRow.appendChild(cell);
        });
        const body = table.createTBody();
        const nobleTrainRows = new Map();
        rows.forEach(function (row) {
            if (row.type !== 'noble') return;
            const trainKey = getMassAttackPlannerNobleTrainKey(row);
            if (!nobleTrainRows.has(trainKey)) nobleTrainRows.set(trainKey, []);
            nobleTrainRows.get(trainKey).push(row);
        });
        rows.forEach(function (row) {
            const rowKey = getMassAttackPlannerRowKey(row);
            row.troops = editable ? (troopCompositions[rowKey] || (row.type === 'noble' ? { snob: '1' } : {})) : {};
            const trainKey = row.type === 'noble' ? getMassAttackPlannerNobleTrainKey(row) : null;
            const trainRows = trainKey ? nobleTrainRows.get(trainKey) : null;
            if (editable && trainRows && trainRows[0] !== row) return;
            const tr = body.insertRow();
            const unitCell = tr.insertCell();
            const canEditComposition = editable && (!trainRows || trainRows[0] === row);
            if (canEditComposition) {
                const detailsId = `mass-attack-planner-troops-${body.rows.length}`;
                const detailsRow = body.insertRow();
                detailsRow.className = 'mass-attack-planner-troops-row';
                detailsRow.hidden = true;
                detailsRow.id = detailsId;
                const detailsCell = detailsRow.insertCell();
                detailsCell.colSpan = 4;
                const troopGrid = document.createElement('div');
                troopGrid.className = 'mass-attack-planner-troops-grid';
                const trainTotals = trainRows ? getMassAttackPlannerNobleTrainTotals(trainRows, troopCompositions) : null;
                if (trainRows) {
                    const totalLabel = document.createElement('strong');
                    totalLabel.textContent = t('massAttackPlanner.nobleTrainTotals', { count: trainRows.length });
                    detailsCell.appendChild(totalLabel);
                }
                const units = getMassAttackPlannerOrderedUnitKeys(speeds).filter(unit => Number(speeds[unit]) > 0);
                units.forEach(function (unit) {
                    const control = document.createElement('div');
                    control.className = 'mass-attack-planner-troop-control';
                    const image = document.createElement('img');
                    image.src = `/graphic/unit/unit_${unit}.webp`;
                    image.alt = unit;
                    image.setAttribute('data-title', unit);
                    image.addEventListener('mouseenter', function () { toggleTooltip(image, true); });
                    image.addEventListener('mouseleave', function () { toggleTooltip(image, false); });
                    const input = document.createElement('input');
                    input.type = 'number';
                    input.min = '0';
                    input.step = '1';
                    input.dataset.plannerCompositionKey = trainRows ? trainKey : rowKey;
                    input.dataset.plannerTroopUnit = unit;
                    input.setAttribute('aria-label', t(trainRows ? 'massAttackPlanner.nobleTrainTotalTroopCount' : 'massAttackPlanner.troopCount', { unit }));
                    const savedValue = trainRows ? trainTotals[unit] ?? '' : row.troops[unit] ?? '';
                    const isAll = savedValue === MASS_ATTACK_PLANNER_ALL_TROOPS;
                    input.value = isAll ? '' : savedValue;
                    input.disabled = isAll || (trainRows && unit === 'snob');
                    const allButton = document.createElement('button');
                    allButton.type = 'button';
                    allButton.className = 'btn mass-attack-planner-all-troops';
                    allButton.textContent = MASS_ATTACK_PLANNER_ALL_TROOPS;
                    allButton.dataset.plannerCompositionKey = trainRows ? trainKey : rowKey;
                    allButton.dataset.plannerTroopUnit = unit;
                    allButton.setAttribute('data-title', t('massAttackPlanner.allTroops', { unit }));
                    allButton.addEventListener('mouseenter', function () { toggleTooltip(allButton, true); });
                    allButton.addEventListener('mouseleave', function () { toggleTooltip(allButton, false); });
                    allButton.setAttribute('aria-label', t('massAttackPlanner.allTroops', { unit }));
                    allButton.setAttribute('aria-pressed', String(isAll));
                    allButton.hidden = Boolean(trainRows && unit === 'snob');
                    const updateComposition = function (value) {
                        if (trainRows) {
                            trainTotals[unit] = value;
                            trainTotals.snob = String(trainRows.length);
                            troopCompositions[trainKey] = trainTotals;
                            trainRows.forEach(function (attack, slot) {
                                attack.troops = distributeMassAttackPlannerNobleTrainTotals(trainTotals, trainRows.length, slot);
                                troopCompositions[getMassAttackPlannerRowKey(attack)] = attack.troops;
                            });
                        } else {
                            row.troops[unit] = value;
                            row.troops = normalizeMassAttackPlannerTroopCompositions({ [rowKey]: row.troops })[rowKey] || {};
                            troopCompositions[rowKey] = row.troops;
                        }
                        outputArea.value = buildMassAttackPlanBBCode(rows, arrivalText);
                        persist();
                    };
                    input.addEventListener('input', function () {
                        if (input.value !== '' && !input.validity.valid) return;
                        updateComposition(input.value);
                    });
                    input.addEventListener('change', function () {
                        if (input.value !== '' && !input.validity.valid) {
                            input.value = String(Math.max(0, Math.floor(Number(input.value) || 0)));
                            updateComposition(input.value);
                        }
                    });
                    allButton.addEventListener('click', function () {
                        const currentValue = trainRows ? trainTotals[unit] : row.troops[unit];
                        const nextIsAll = currentValue !== MASS_ATTACK_PLANNER_ALL_TROOPS;
                        allButton.setAttribute('aria-pressed', String(nextIsAll));
                        input.disabled = nextIsAll;
                        input.value = '';
                        updateComposition(nextIsAll ? MASS_ATTACK_PLANNER_ALL_TROOPS : '');
                    });
                    control.append(image, input, allButton);
                    troopGrid.appendChild(control);
                });
                detailsCell.appendChild(troopGrid);
                const expandButton = document.createElement('button');
                expandButton.type = 'button';
                expandButton.className = 'btn mass-attack-planner-expand';
                expandButton.textContent = '+';
                expandButton.setAttribute('data-title', t(trainRows ? 'massAttackPlanner.configureNobleTrainTotals' : 'massAttackPlanner.configureTroops'));
                expandButton.addEventListener('mouseenter', function () { toggleTooltip(expandButton, true); });
                expandButton.addEventListener('mouseleave', function () { toggleTooltip(expandButton, false); });
                expandButton.setAttribute('aria-label', expandButton.getAttribute('data-title'));
                expandButton.setAttribute('aria-expanded', 'false');
                expandButton.setAttribute('aria-controls', detailsRow.id);
                expandButton.addEventListener('click', function () {
                    const expanded = detailsRow.hidden;
                    detailsRow.hidden = !expanded;
                    expandButton.textContent = expanded ? '-' : '+';
                    expandButton.setAttribute('aria-expanded', String(expanded));
                    expandButton.setAttribute('data-title', t(expanded ? 'massAttackPlanner.hideTroops' : (trainRows ? 'massAttackPlanner.configureNobleTrainTotals' : 'massAttackPlanner.configureTroops')));
                    expandButton.setAttribute('aria-label', expandButton.getAttribute('data-title'));
                });
                unitCell.appendChild(expandButton);
            }
            const image = document.createElement('img');
            image.src = `/graphic/unit/unit_${row.unit}.webp`;
            image.alt = row.unit;
            unitCell.appendChild(image);
            if (editable && trainRows && trainRows.length > 1) {
                const trainCount = document.createElement('small');
                trainCount.className = 'mass-attack-planner-train-count';
                trainCount.textContent = `x${trainRows.length}`;
                unitCell.appendChild(trainCount);
            }
            const originCell = tr.insertCell();
            const originCoords = normalizeMassAttackPlannerCoords(row.origin);
            const originId = originIdsByCoords.get(originCoords);
            if (!originId) {
                originCell.textContent = row.origin;
            } else {
                originCell.appendChild(createMassAttackPlannerOriginLink(originId, row.origin, row.target, targetSelectionRequest));
            }
            tr.insertCell().textContent = row.target;
            const launchCell = tr.insertCell();
            launchCell.textContent = formatMassAttackPlannerTime(row.launchMs, undefined, true);
            if (row.launchMs < nowMs) launchCell.className = 'mass-attack-planner-past';
        });
        preview.appendChild(table);
    }

    function calculate(editable) {
        const arrivalMs = parseMassAttackPlannerArrival(arrivalInput.value);
        if (arrivalMs === null) return setStatus(t('massAttackPlanner.errorTime'), true);
        const targets = parseMassAttackPlannerCoords(targetsArea.value);
        if (!targets.length) return setStatus(t('massAttackPlanner.errorTargets'), true);

        const planInput = {
            nukeUnit: nukeSelect.value,
            supportUnit: supportSelect.value
        };
        MASS_ATTACK_PLANNER_SECTIONS.forEach(function (section) {
            planInput[section.type] = {
                coords: sectionRefs[section.type].area.value,
                count: sectionRefs[section.type].count.value
            };
        });
        const requests = buildMassAttackPlannerRequests(planInput, speeds);
        requests.forEach(function (request) {
            sectionRefs[request.type].area.value = request.origins.join('\n');
        });
        if (!requests.some(request => request.origins.length)) return setStatus(t('massAttackPlanner.errorOrigins'), true);
        if (requests.some(request => request.origins.length && !(request.speed > 0))) return setStatus(t('massAttackPlanner.errorUnitData'), true);

        targetsArea.value = targets.join('\n');
        const plan = buildMassAttackPlan(requests, targets, arrivalMs);
        if (editable) troopCompositions = applyMassAttackPlannerTroopCompositions(plan.rows, troopCompositions);
        const nowMs = Timing.getCurrentServerTime();
        outputArea.value = buildMassAttackPlanBBCode(plan.rows, arrivalInput.value.trim().replace('T', ' '));
        outputGrid.hidden = false;
        renderPreview(plan.rows, nowMs, arrivalInput.value.trim().replace('T', ' '), editable);

        const past = plan.rows.filter(row => row.launchMs < nowMs).length;
        let summary = t('massAttackPlanner.planSummary', { assigned: plan.rows.length, unassigned: plan.unassigned });
        if (past) summary += ' ' + t('massAttackPlanner.pastLaunch', { count: past });
        setStatus(summary, past > 0, getOriginWarningText(requests));
        persist();
        return true;
    }

    function copyPlan() {
        if (!outputArea.value) return;
        const copied = typeof GM_setClipboard === 'function'
            ? Promise.resolve(GM_setClipboard(outputArea.value, 'text'))
            : navigator.clipboard.writeText(outputArea.value);
        copied.then(() => showAutoHideBox(t('massAttackPlanner.copied'), false)).catch(() => showAutoHideBox(t('massAttackPlanner.copyFailed')));
    }

    function syncPlannerPanels(source, target, dispatchEvents) {
        const sourceControls = getPlannerInputControls(source);
        const targetControls = getPlannerInputControls(target);
        sourceControls.forEach(function (control, index) {
            const targetControl = targetControls[index];
            if (!targetControl || targetControl.value === control.value) return;
            targetControl.value = control.value;
            const dropdown = targetControl.closest('.mass-attack-planner-unit-select');
            if (dropdown) updateMassAttackPlannerUnitSelect(dropdown);
            if (dispatchEvents) {
                targetControl.dispatchEvent(new Event('input', { bubbles: true }));
                targetControl.dispatchEvent(new Event('change', { bubbles: true }));
            }
        });
    }

    function syncEditPanelView() {
        syncPlannerPanels(plannerPanel, editPanel, false);
        const sourcePreview = plannerPanel.querySelector('.mass-attack-planner-preview');
        const targetPreview = editPanel.querySelector('.mass-attack-planner-preview');
        targetPreview.replaceChildren(...Array.from(sourcePreview.childNodes).map(node => node.cloneNode(true)));
        const sourceStatus = plannerPanel.querySelector('.mass-attack-planner-status');
        const targetStatus = editPanel.querySelector('.mass-attack-planner-status');
        targetStatus.replaceChildren(...Array.from(sourceStatus.childNodes).map(node => node.cloneNode(true)));
        targetStatus.className = sourceStatus.className;
        const sourceSaveEditor = plannerPanel.querySelector('.mass-attack-planner-save-editor');
        const targetSaveEditor = editPanel.querySelector('.mass-attack-planner-save-editor');
        targetSaveEditor.hidden = sourceSaveEditor.hidden;
    }

    function captureEditorTroopCompositions(panel) {
        const compositions = normalizeMassAttackPlannerTroopCompositions(
            editorSessions.get(activePlanId)?.input?.troopCompositions || {}
        );
        panel.querySelectorAll('[data-planner-composition-key][data-planner-troop-unit]').forEach(function (control) {
            if (control.tagName === 'BUTTON') return;
            const compositionKey = control.dataset.plannerCompositionKey;
            const unit = control.dataset.plannerTroopUnit;
            if (!compositions[compositionKey]) compositions[compositionKey] = {};
            const allButton = Array.from(panel.querySelectorAll('.mass-attack-planner-all-troops'))
                .find(button => button.dataset.plannerCompositionKey === compositionKey
                    && button.dataset.plannerTroopUnit === unit);
            compositions[compositionKey][unit] = allButton?.getAttribute('aria-pressed') === 'true'
                ? MASS_ATTACK_PLANNER_ALL_TROOPS
                : control.value;
        });
        return normalizeMassAttackPlannerTroopCompositions(compositions);
    }

    function bindEditorPanel(panel) {
    panel.addEventListener('paste', normalizePastedCoords);
    panel.addEventListener('input', function () {
        editPanel = panel;
        if (activePlanId) {
            troopCompositions = captureEditorTroopCompositions(panel);
            editorSessions.set(activePlanId, { ...editorSessions.get(activePlanId), input: getEditorInput() });
        }
    });
    panel.addEventListener('change', function () {
        editPanel = panel;
        if (activePlanId) {
            troopCompositions = captureEditorTroopCompositions(panel);
            editorSessions.set(activePlanId, { ...editorSessions.get(activePlanId), input: getEditorInput() });
        }
        persist();
    });
    panel.addEventListener('click', function (event) {
        editPanel = panel;
        const allButton = event.target.closest('.mass-attack-planner-all-troops');
        if (allButton) {
            const input = Array.from(panel.querySelectorAll('input[data-planner-composition-key]'))
                .find(control => control.dataset.plannerCompositionKey === allButton.dataset.plannerCompositionKey
                    && control.dataset.plannerTroopUnit === allButton.dataset.plannerTroopUnit);
            const nextIsAll = allButton.getAttribute('aria-pressed') !== 'true';
            allButton.setAttribute('aria-pressed', String(nextIsAll));
            allButton.disabled = false;
            if (input) {
                input.disabled = nextIsAll;
                input.value = '';
            }
            if (activePlanId) {
                troopCompositions = captureEditorTroopCompositions(panel);
                editorSessions.set(activePlanId, { ...editorSessions.get(activePlanId), input: getEditorInput() });
                persist();
            }
            return;
        }
        const action = event.target.closest('[data-planner-action]')?.dataset.plannerAction;
        if (!action) return;
        event.preventDefault();
        if (action === 'calculate') {
            troopCompositions = captureEditorTroopCompositions(editPanel);
            const draftInput = getCurrentPlanInput();
            const draftCompositions = draftTroopCompositions;
            const draftOutput = outputArea.value;
            const draftOutputHidden = outputGrid.hidden;
            const draftPreview = preview.cloneNode(true);
            const draftStatus = { text: status.textContent, className: status.className };
            syncPlannerPanels(editPanel, plannerPanel, true);
            const calculated = calculate(true);
            const editorOutput = outputArea.value;
            const editorPreview = preview.cloneNode(true);
            const editorCompositions = troopCompositions;
            restorePlanInput(draftInput);
            troopCompositions = editorCompositions;
            draftTroopCompositions = draftCompositions;
            outputArea.value = draftOutput;
            outputGrid.hidden = draftOutputHidden;
            preview.replaceChildren(...Array.from(draftPreview.childNodes));
            status.textContent = draftStatus.text;
            status.className = draftStatus.className;
            if (calculated) {
                editPanel.querySelector('textarea[readonly]').value = editorOutput;
                editPanel.querySelector('.mass-attack-planner-output').hidden = false;
                editPanel.querySelector('.mass-attack-planner-preview').replaceChildren(...Array.from(editorPreview.childNodes));
            }
            persist();
        } else if (action === 'copy') {
            const text = editPanel.querySelector('textarea[readonly]')?.value || '';
            if (!text) return;
            const copied = typeof GM_setClipboard === 'function'
                ? Promise.resolve(GM_setClipboard(text, 'text'))
                : navigator.clipboard.writeText(text);
            copied.then(() => showAutoHideBox(t('massAttackPlanner.copied'), false))
                .catch(() => showAutoHideBox(t('massAttackPlanner.copyFailed')));
        } else if (action === 'save') {
            savingDraft = false;
            const editSaveEditor = editPanel.querySelector('.mass-attack-planner-save-editor');
            const editPlanName = editPanel.querySelector('.mass-attack-planner-save-editor input[type=text]');
            const currentPlan = savedPlans.find(plan => plan.id === activePlanId);
            editPlanName.value = currentPlan?.name || getMassAttackPlannerSuggestedName(editPanel.querySelector('textarea')?.value);
            editSaveEditor.hidden = false;
            editPlanName.focus();
            editPlanName.select();
        } else if (action === 'fill') {
            const sectionType = event.target.dataset.plannerSection;
            const groupSelect = editPanel.querySelector(`[data-planner-group="${sectionType}"]`);
            const area = editPanel.querySelector(`textarea[data-planner-section="${sectionType}"]`);
            area.value = getMassAttackPlannerGroupCoords(groupSelect.value).join('\n');
            if (activePlanId) editorSessions.set(activePlanId, { ...editorSessions.get(activePlanId), input: getEditorInput() });
        } else if (action === 'confirm-save') {
            savingDraft = false;
            troopCompositions = captureEditorTroopCompositions(editPanel);
            const editPlanName = editPanel.querySelector('.mass-attack-planner-save-editor input[type=text]');
            planNameInput.value = editPlanName.value;
            saveNamedPlan();
        } else if (action === 'cancel') {
            cancelEditing();
            activateTab(0, false);
        }
    });
    panel.addEventListener('click', function (event) {
        editPanel = panel;
        const expandButton = event.target.closest('.mass-attack-planner-expand');
        if (!expandButton) return;
        const details = editPanel.querySelector(`[id="${expandButton.getAttribute('aria-controls')}"]`);
        if (!details) return;
        const expanded = details.hidden;
        details.hidden = !expanded;
        expandButton.textContent = expanded ? '-' : '+';
        expandButton.setAttribute('aria-expanded', String(expanded));
    });
    panel.addEventListener('keydown', function (event) {
        editPanel = panel;
        if (event.key === 'Enter' && event.target.matches('.mass-attack-planner-save-editor input[type=text]')) {
            event.preventDefault();
            planNameInput.value = event.target.value;
            saveNamedPlan();
        }
    });
    }

    calculateButton.addEventListener('click', function () {
        calculate(false);
    });
    copyButton.addEventListener('click', copyPlan);
    saveButton.addEventListener('click', openSaveEditor);
    cancelEditButton.addEventListener('click', cancelEditing);
    confirmSaveButton.addEventListener('click', saveNamedPlan);
    planNameInput.addEventListener('keydown', function (event) {
        if (event.key === 'Enter') saveNamedPlan();
        if (event.key === 'Escape') saveEditor.hidden = true;
    });
    content.addEventListener('click', function (event) {
        const dropdown = event.target.closest('.mass-attack-planner-unit-select');
        content.querySelectorAll('.mass-attack-planner-unit-select[open]').forEach(function (item) {
            if (item !== dropdown) item.open = false;
        });
        const choice = event.target.closest('.mass-attack-planner-unit-choices button[data-unit]');
        if (!choice || choice.disabled || !dropdown) return;
        const select = dropdown.querySelector('select');
        select.value = choice.dataset.unit;
        updateMassAttackPlannerUnitSelect(dropdown);
        dropdown.open = false;
        select.dispatchEvent(new Event('change', { bubbles: true }));
        dropdown.querySelector('summary').focus();
    });
    content.addEventListener('change', persist);
    let editBaseline = activePlanId ? getCurrentPlanInput() : null;
    let savingDraft = false;
    openEditPlanIds.forEach(function (planId) {
        const plan = savedPlans.find(item => item.id === planId);
        if (plan) {
            editorSessions.set(planId, { input: plan.input, name: plan.name });
            createEditTab(plan);
        }
    });
    updateEditControls();
    renderSavedPlans();
    if (openEditPlanIds.length) selectEditor(openEditPlanIds[0]);

    massAttackPlannerState.unregisterEscape = registerPopupEscapeHandler(closeMassAttackPlannerPopup);
    if (typeof makeOverlayDraggable === 'function') makeOverlayDraggable(popup, header);
    backdrop.addEventListener('mousedown', function (event) {
        if (event.target === backdrop) closeMassAttackPlannerPopup();
    });
}
