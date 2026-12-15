function getOverviewVillagesTechSortValue(village, unit) {
    return getVillageResearch(village.id)?.units[unit]?.level;
}

function getOverviewVillagesTechUnitOrder() {
    const units = new Set(getOverviewVillagesTroopUnitOrder().filter(unit => unit !== 'knight' && unit !== 'snob'));
    overviewVillagesTabsState.villages.forEach(function (village) {
        Object.keys(getVillageResearch(village.id)?.units || {}).forEach(unit => units.add(unit));
    });
    return Array.from(units);
}

function refreshOverviewVillagesTech(villages) {
    return refreshOverviewVillagesDomainBatch('tech', villages, fetchAndStoreVillageResearch, refreshOverviewVillagesTechRow);
}

function createOverviewVillagesResearchAction(villageId, action, unit, content) {
    const state = overviewVillagesTabsState.refreshState.tech;
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.researchAction = action;
    button.dataset.unit = unit;
    button.style.cssText = 'background:none;border:0;padding:2px;vertical-align:middle;';
    const configured = !!getVillageResearchActionRequest(villageId, action, unit);
    const researchBusy = action === 'research' && getVillageResearch(villageId)?.queue.length > 0;
    button.disabled = !configured || researchBusy || state.errors.has(String(villageId))
        || state.inFlight.has(String(villageId)) || state.actions.has(String(villageId));
    const label = researchBusy ? t('overviewVillages.techResearchBusy')
        : (configured ? t('overviewVillages.techAction.' + action) : t('overviewVillages.techActionsUnavailable'));
    const unitName = getVillageResearch(villageId)?.units[unit]?.name || getUnitDisplayName(unit);
    button.style.cursor = button.disabled ? 'default' : 'pointer';
    button.setAttribute('aria-label', unitName + ': ' + label);
    button.setAttribute('data-title', escapeHtml(unitName));
    button.setAttribute('data-tooltip-tpl', escapeHtml(
        action === 'research' && !button.disabled ? t('overviewVillages.techClickToResearch') : label
    ));
    content.removeAttribute('title');
    button.appendChild(content);
    button.addEventListener('mouseenter', function () { toggleTooltip(button, true); });
    button.addEventListener('mouseleave', function () { toggleTooltip(button, false); });
    button.addEventListener('click', function () {
        toggleTooltip(button, false);
        const submit = function () {
            submitOverviewVillagesResearchAction(villageId, action, unit).catch(function (error) {
                console.warn('[TW Overview Villages] Research action failed for village ' + villageId, error);
                showAutoHideBox(t('overviewVillages.techActionError'), true);
            });
        };
        if (action === 'cancel') {
            UI.ConfirmationBox(
                t('overviewVillages.techCancelConfirm'),
                [{ text: t('button.ok'), callback: submit, confirm: true }],
                'tw_cancel_research_' + villageId,
                false,
                true
            );
        } else submit();
    });
    return button;
}

async function submitOverviewVillagesResearchAction(villageId, action, unit) {
    const id = String(villageId);
    const state = overviewVillagesTabsState.refreshState.tech;
    if (state.actions.has(id)) return state.actions.get(id);
    if (state.inFlight.has(id)) throw new Error('Research data is being refreshed');
    if (action === 'research' && getVillageResearch(id)?.queue.length > 0) {
        throw new Error(t('overviewVillages.techResearchBusy'));
    }
    const request = getVillageResearchActionRequest(id, action, unit);
    if (!request) throw new Error(t('overviewVillages.techActionsUnavailable'));
    const pending = Promise.resolve().then(async function () {
        const result = await fetchWithRetry429({
            url: request.url, type: 'POST', data: request.data, dataType: 'json',
            headers: { 'TribalWars-Ajax': '1' }
        });
        const error = result?.error ?? result?.response?.error;
        if (error) throw new Error(flagManagerPlainText(Array.isArray(error) ? error[0] : error));
        storeVillageResearchActionResponse(id, result);
        state.errors.delete(id);
        state.completed.add(id);
    }).catch(function (error) {
        state.completed.delete(id);
        state.errors.add(id);
        throw error;
    }).finally(function () {
        state.actions.delete(id);
        refreshOverviewVillagesTechRow(id);
    });
    state.actions.set(id, pending);
    refreshOverviewVillagesTechRow(id);
    return pending;
}

function renderOverviewVillagesTechFlag(cell, villageId) {
    const cache = flagManagerState.cache || loadFlagManagerCache();
    const entry = cache.villages[String(villageId)];
    const link = document.createElement('a');
    link.href = getVillageLinkBase(villageId) + 'flags';
    link.title = t('flagManager.title');
    if (entry?.flag?.icon) {
        const description = entry.flag.description || entry.flag.name || '';
        const text = document.createElement('span');
        text.textContent = ' ' + (description.length > 22 ? description.slice(0, 22) + '...' : description);
        text.setAttribute('data-title', escapeHtml(description));
        text.addEventListener('mouseenter', function () { toggleTooltip(text, true); });
        text.addEventListener('mouseleave', function () { toggleTooltip(text, false); });
        link.removeAttribute('title');
        link.appendChild(createFlagManagerFlagIcon(entry.flag, 18));
        link.appendChild(text);
    } else if (entry) link.appendChild(createFlagManagerFlagIcon(null, 18));
    else link.textContent = t('common.unknown');
    link.addEventListener('click', function (event) {
        if (settings_cookies.general.show__widget_popup_shortcuts?.flagManager === false) return;
        event.preventDefault();
        openFlagManagerPopup().then(function () {
            const table = document.getElementById('techs_table');
            table?.querySelectorAll('td[data-tech-flag]').forEach(function (flagCell) {
                renderOverviewVillagesTechFlag(flagCell, flagCell.dataset.techFlag);
            });
        }).catch(function (error) {
            console.warn('[TW Overview Villages] Could not open flag manager', error);
            showAutoHideBox(t('flagManager.errorLoad'), true);
        });
    });
    cell.replaceChildren(link);
}

function renderOverviewVillagesTechTable(panel, context) {
    const order = getOverviewVillagesTechUnitOrder();
    const table = document.createElement('table');
    table.id = 'techs_table';
    table.className = 'vis bordered-table overview_table';
    table.style.width = '100%';
    const header = table.createTHead().insertRow();
    [['name', t('overviewVillages.manualGroupsVillage')], ['points', t('overviewVillages.manualGroupsPoints')]].forEach(function ([key, text]) {
        const cell = document.createElement('th');
        cell.textContent = text;
        attachOverviewVillagesSortHeader(cell, key, 'tech', getOverviewVillagesTechSortValue);
        header.appendChild(cell);
    });
    order.forEach(function (unit) {
        const cell = document.createElement('th');
        cell.dataset.techUnit = unit;
        replaceOverviewVillagesTroopHeader(cell, unit);
        const image = cell.querySelector('img');
        image.alt = getUnitDisplayName(unit);
        image.setAttribute('data-title', escapeHtml(image.alt));
        attachOverviewVillagesSortHeader(cell, unit, 'tech', getOverviewVillagesTechSortValue);
        header.appendChild(cell);
    });
    [t('overviewVillages.tabTech'), t('flagManager.flag')].forEach(function (text) {
        const cell = document.createElement('th');
        cell.textContent = text;
        header.appendChild(cell);
    });
    const body = table.createTBody();
    context.villages.forEach(function (village, index) {
        const row = body.insertRow();
        row.dataset.villageId = String(village.id);
        row.className = 'nowrap ' + (index % 2 ? 'row_b' : 'row_a');
        const identity = appendVillageIdentityCell(row, village);
        const villageLink = identity.querySelector('.quickedit-content a[href]');
        if (villageLink) villageLink.href = getVillageLinkBase(village.id) + 'smith';
        row.insertCell().innerHTML = village.pointsHtml || escapeHtml(village.pointsText);
        order.forEach(function (unit) {
            const cell = row.insertCell();
            cell.dataset.techUnit = unit;
            cell.className = 'center research-unit-cell';
            cell.style.textAlign = 'center';
        });
        row.insertCell().className = 'research-overview-queue';
        const flag = row.insertCell();
        flag.dataset.techFlag = String(village.id);
        renderOverviewVillagesTechFlag(flag, village.id);
        renderOverviewVillagesTechRow(row, village.id);
    });
    panel.appendChild(table);
    startOverviewVillagesTechCountdown(table);
}

function updateOverviewVillagesTechCountdown(table) {
    if (overviewVillagesTabsState.activeTabId !== 'tech') return;
    const state = overviewVillagesTabsState.refreshState.tech;
    const expiredVillageIds = new Set();
    table.querySelectorAll('[data-research-end-time-ms]').forEach(function (timer) {
        const remainingMs = Number(timer.dataset.researchEndTimeMs) - Date.now();
        timer.textContent = formatMinutesToTime(Math.ceil(Math.max(0, remainingMs) / 1000) / 60);
        const id = timer.closest('tr[data-village-id]').dataset.villageId;
        const orderKey = id + ':' + (timer.dataset.researchOrderId || timer.dataset.researchEndTimeMs);
        // Let the server settle after its whole-second countdown reaches zero.
        if (remainingMs <= -2000 && isOverviewVillageVisible(id) && !state.inFlight.has(id) && !state.actions.has(id)
            && !state.expiredOrders.has(orderKey)) {
            state.expiredOrders.add(orderKey);
            state.completed.delete(id);
            expiredVillageIds.add(id);
        }
    });
    if (expiredVillageIds.size) {
        refreshOverviewVillagesTech(getOverviewVillagesVisibleVillages().filter(village => expiredVillageIds.has(String(village.id))));
    }
}

function startOverviewVillagesTechCountdown(table) {
    const intervalId = setInterval(function () {
        if (!table.isConnected || overviewVillagesTabsState.activeTabId !== 'tech') {
            clearInterval(intervalId);
            return;
        }
        updateOverviewVillagesTechCountdown(table);
    }, 1000);
}

function renderOverviewVillagesTechRow(row, villageId) {
    const state = overviewVillagesTabsState.refreshState.tech;
    const snapshot = getVillageResearch(villageId);
    const failed = state.errors.has(String(villageId));
    row.querySelectorAll('td[data-tech-unit], .research-overview-queue').forEach(function (cell) {
        cell.replaceChildren();
        cell.style.color = '';
        cell.removeAttribute('aria-busy');
        cell.removeAttribute('title');
        if (!snapshot) {
            if (failed) cell.textContent = '?';
            else {
                cell.appendChild(createOverviewVillagesLoadingImage());
                cell.setAttribute('aria-busy', 'true');
            }
        } else if (cell.dataset.techUnit) {
            const unit = cell.dataset.techUnit;
            const tech = snapshot.units[unit];
            if (!tech) cell.textContent = '\u2013';
            else {
                const indicator = document.createElement('span');
                const styles = {
                    researched: ['green', '#4b9b32'], blocked: ['grey', '#999'],
                    available: ['yellow', '#d2ad21'], researching: ['blue', '#397cc1']
                };
                const [colorClass, color] = styles[tech.status];
                indicator.className = 'rtt ' + colorClass;
                const status = tech.resourcesMissing && tech.status === 'available' ? 'resourcesMissing' : tech.status;
                indicator.title = tech.name + ': ' + t('overviewVillages.techStatus.' + status);
                indicator.setAttribute('aria-label', indicator.title);
                indicator.style.cssText = 'display:inline-block;width:10px;height:10px;border-radius:50%;background:' + color + ';';
                if (snapshot.multiLevel) {
                    indicator.style.cssText = 'display:inline-block;min-width:18px;color:' + color + ';font-weight:bold;';
                    indicator.textContent = tech.level === null ? '?' : String(tech.level);
                }
                if (tech.status === 'available') {
                    cell.appendChild(createOverviewVillagesResearchAction(villageId, 'research', unit, indicator));
                } else cell.appendChild(indicator);
            }
        } else {
            if (!snapshot.queue.length) cell.textContent = '\u2013';
            snapshot.queue.forEach(function (item) {
                const image = document.createElement('img');
                image.src = getOverviewVillagesTroopMetadata()[item.unit]?.img || ('/graphic/unit/unit_' + item.unit + '.webp');
                image.alt = snapshot.units[item.unit].name + (item.level == null ? '' : ' (' + item.level + ')');
                image.style.cssText = 'width:18px;height:18px;vertical-align:middle;margin-right:4px;';
                image.setAttribute('data-title', escapeHtml(image.alt));
                image.addEventListener('mouseenter', function () { toggleTooltip(image, true); });
                image.addEventListener('mouseleave', function () { toggleTooltip(image, false); });
                cell.appendChild(image);
                if (item.endTimeMs != null) {
                    const timer = document.createElement('span');
                    timer.dataset.researchEndTimeMs = String(item.endTimeMs);
                    if (item.orderId) timer.dataset.researchOrderId = item.orderId;
                    timer.textContent = formatMinutesToTime(Math.ceil(Math.max(0, item.endTimeMs - Date.now()) / 1000) / 60);
                    cell.appendChild(timer);
                } else cell.title = t('overviewVillages.techQueueTimingUnavailable');
                const cancel = document.createElement('img');
                cancel.src = '/graphic/delete_14.png';
                cancel.alt = t('overviewVillages.techAction.cancel');
                cancel.style.cssText = 'width:14px;height:14px;vertical-align:middle;';
                cell.appendChild(createOverviewVillagesResearchAction(villageId, 'cancel', item.unit, cancel));
            });
        }
        if (failed) {
            cell.style.color = '#c33';
            cell.title = t('overviewVillages.techLoadError');
        }
    });
}

function refreshOverviewVillagesTechRow(villageId) {
    const table = document.getElementById('techs_table');
    if (!table || overviewVillagesTabsState.activeTabId !== 'tech') return;
    const order = getOverviewVillagesTechUnitOrder();
    const headers = Array.from(table.querySelectorAll('th[data-tech-unit]'), cell => cell.dataset.techUnit);
    if (order.join(',') !== headers.join(',')) {
        const panel = table.parentNode;
        panel.replaceChildren();
        renderOverviewVillagesTechTable(panel, { villages: getOverviewVillagesVisibleVillages() });
        return;
    }
    const row = table.querySelector('tr[data-village-id="' + villageId + '"]');
    if (row) renderOverviewVillagesTechRow(row, villageId);
}
