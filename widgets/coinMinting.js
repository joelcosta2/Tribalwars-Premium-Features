// Coin minting widget

var coinMintingState = {
    popup: null,
    unregisterEscape: null,
    opening: false,
    loading: false,
    academyByVillage: {},
    academyRequests: {},
    academyDataByVillage: {},
    renderedVillages: [],
    loadingElement: null,
    refreshRows: null,
    academyLoading: false,
    initialLoadFailed: false,
    markVillagesForRetry: null
};

function beginCoinMintingSidebarActivity() {
    return typeof SidebarIcons !== 'undefined'
        ? SidebarIcons.beginActivity('widget-coin-minting-popup')
        : () => {};
}

function getCoinMintingWorldKey() {
    return 'coin_minting_academies_' + (game_data?.world || window.location.hostname);
}

function getCoinMintingAcademies() {
    try {
        const stored = JSON.parse(localStorage.getItem(getCoinMintingWorldKey()) || '[]');
        return new Set(Array.isArray(stored) ? stored.map(String) : []);
    } catch {
        return new Set();
    }
}

function saveCoinMintingAcademy(villageId) {
    const academies = getCoinMintingAcademies();
    academies.add(String(villageId));
    localStorage.setItem(getCoinMintingWorldKey(), JSON.stringify(Array.from(academies)));
}

async function fetchCoinMintingVillages() {
    await refreshOverviewVillagesResources();
    let cached;
    try {
        cached = JSON.parse(localStorage.getItem('villages_info') || '[]');
    } catch {
        cached = [];
    }
    return (Array.isArray(cached) ? cached : []).map(village => {
        const url = new URL(village.url, window.location.origin);
        const id = url.searchParams.get('village');
        return id ? {
            id: String(id),
            name: village.name || id,
            url: url.toString(),
            resources: getVillageResources(id)
        } : null;
    }).filter(Boolean);
}

function coinMintingAcademyStateFromDocument(doc) {
    const heading = Array.from(doc.querySelectorAll('h2, h3, .caption'))
        .map(element => element.textContent.replace(/\s+/g, ' ').trim())
        .find(text => /academia|academy|akademie/i.test(text));
    if (!heading) return 'unknown';
    if (/não\s+constru|not\s+built|nicht\s+gebaut/i.test(heading)) return 'absent';
    if (/(nível|level|stufe)\s*\d+/i.test(heading)) return 'built';
    return 'unknown';
}

function coinMintingNumber(element) {
    const value = (element?.textContent || '').replace(/\D/g, '');
    return value ? Number(value) : null;
}

function coinMintingAcademyDataFromDocument(doc) {
    const state = coinMintingAcademyStateFromDocument(doc);
    if (state !== 'built') return { state };
    const cost = {
        wood: coinMintingNumber(doc.querySelector('#coin_cost_wood .value')),
        stone: coinMintingNumber(doc.querySelector('#coin_cost_stone .value')),
        iron: coinMintingNumber(doc.querySelector('#coin_cost_iron .value'))
    };
    const maxCoins = coinMintingNumber(doc.querySelector('#coin_mint_fill_max'));
    const resources = {
        wood: coinMintingNumber(doc.querySelector('#wood')),
        stone: coinMintingNumber(doc.querySelector('#stone')),
        iron: coinMintingNumber(doc.querySelector('#iron'))
    };
    const storage = coinMintingNumber(doc.querySelector('#storage'));
    return { state, cost, maxCoins, resources, storage };
}

async function fetchCoinMintingAcademyPage(url) {
    const maxRetries = 2;
    for (let retryCount = 0; retryCount <= maxRetries; retryCount++) {
        const response = await fetch(url, { credentials: 'include' });
        if (response.status !== 429 || retryCount === maxRetries) return response;
        const fallbackMs = 1000 * Math.pow(2, retryCount);
        const retryAfterMs = parseRetryAfterMs(response.headers.get('Retry-After'), fallbackMs);
        await wait(retryAfterMs / 1000);
    }
}

async function fetchCoinMintingAcademy(villageId, forceFetch = false) {
    const id = String(villageId);
    const known = getCoinMintingAcademies();
    if (known.has(id) && !forceFetch) return { state: 'built' };
    if (coinMintingState.academyRequests[id]) return coinMintingState.academyRequests[id];

    coinMintingState.academyRequests[id] = fetchCoinMintingAcademyPage(getVillageLinkBase(id) + 'snob&mode=train')
        .then(response => {
            if (!response.ok) throw new Error('HTTP ' + response.status);
            return response.text();
        })
        .then(html => coinMintingAcademyDataFromDocument(new DOMParser().parseFromString(html, 'text/html')))
        .then(data => {
            coinMintingState.academyByVillage[id] = data.state;
            if (data.state === 'built') {
                saveCoinMintingAcademy(id);
                coinMintingState.academyDataByVillage[id] = data;
            }
            return data;
        })
        .catch(error => {
            coinMintingState.academyByVillage[id] = 'error';
            return { state: 'error', error };
        })
        .finally(() => {
            delete coinMintingState.academyRequests[id];
        });
    return coinMintingState.academyRequests[id];
}

function coinMintingCanUse(settings) {
    return settings?.coin_enabled === true &&
        [settings.coin_wood, settings.coin_stone, settings.coin_iron].every(value => Number.isFinite(value) && value > 0);
}

function coinMintingText(key, fallback) {
    try { return t(key); } catch { return fallback; }
}

function closeCoinMintingPopup() {
    if (coinMintingState.unregisterEscape) {
        coinMintingState.unregisterEscape();
        coinMintingState.unregisterEscape = null;
    }
    coinMintingState.popup?.remove();
    if (coinMintingState.initialLoadFailed) {
        coinMintingState.popup = null;
        coinMintingState.loadingElement = null;
        coinMintingState.refreshRows = null;
        coinMintingState.markVillagesForRetry = null;
    }
}

function setCoinMintingAcademyLoading(isLoading) {
    coinMintingState.academyLoading = isLoading;
    const loading = coinMintingState.loadingElement;
    if (!loading) return;
    loading.style.display = isLoading ? 'inline-flex' : 'none';
    loading.setAttribute('aria-busy', String(isLoading));
}

function createCoinMintingActionCell(position, onMint, onSelect) {
    const cell = document.createElement('td');
    cell.colSpan = 3;
    const mintButton = document.createElement('input');
    mintButton.type = 'button';
    mintButton.className = 'mint_multi_button btn';
    mintButton.value = coinMintingText('coinMinting.mintGold', 'Mint gold coins');
    mintButton.addEventListener('click', onMint);
    cell.appendChild(mintButton);

    const selected = document.createElement('span');
    selected.id = 'selectedBunches_' + position;
    selected.textContent = '0';
    cell.append(' (', selected, ' x ');
    const gold = document.createElement('img');
    gold.src = '/graphic/gold.webp';
    gold.alt = '';
    gold.className = '';
    gold.setAttribute('data-title', '');
    cell.append(gold, ')');

    const controls = document.createElement('td');
    const amount = document.createElement('select');
    amount.name = 'coin_amount';
    amount.className = 'coin_amount';
    [2, 1, 0, -1, -2].forEach(value => {
        const option = document.createElement('option');
        option.value = String(value);
        option.textContent = value === -1 ? coinMintingText('coinMinting.max', 'Maximum') + ' -1x' :
            value === -2 ? coinMintingText('coinMinting.sixtyPercent', '60%') : value + 'x';
        amount.appendChild(option);
    });
    const selectButton = document.createElement('input');
    selectButton.type = 'button';
    selectButton.className = 'btn';
    selectButton.value = coinMintingText('coinMinting.select', 'Select');
    selectButton.addEventListener('click', () => onSelect(amount.value));
    controls.append(amount, selectButton);
    return [cell, controls];
}

function createCoinMintingResourceValue(value) {
    const container = document.createElement('span');
    const formatted = String(value ?? '?').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    formatted.split('.').forEach((part, index) => {
        if (index > 0) container.appendChild(Object.assign(document.createElement('span'), { className: 'grey', textContent: '.' }));
        container.appendChild(document.createTextNode(part));
    });
    return container;
}

function createCoinMintingSelect(village, maxCoins) {
    const select = document.createElement('select');
    select.id = 'id_' + village.id;
    select.name = 'id_' + village.id;
    select.className = 'select_coins';
    select.dataset.villageId = village.id;
    for (let amount = 0; amount <= maxCoins; amount++) {
        const option = document.createElement('option');
        option.value = String(amount);
        if (amount === 0) {
            option.textContent = '- ' + coinMintingText('coinMinting.none', 'none') + ' -';
        } else {
            const cost = village.coinMintingData?.cost || {
                wood: coinMintingState.settings?.coin_wood || 0,
                stone: coinMintingState.settings?.coin_stone || 0,
                iron: coinMintingState.settings?.coin_iron || 0
            };
            const wood = amount * cost.wood;
            const stone = amount * cost.stone;
            const iron = amount * cost.iron;
            option.textContent = amount + 'x (' + wood + ', ' + stone + ', ' + iron + ')';
        }
        select.appendChild(option);
    }
    return select;
}

function updateCoinMintingSelectionCount() {
    const selected = Array.from(coinMintingState.popup.querySelectorAll('select.select_coins'))
        .reduce((total, select) => total + (parseInt(select.value, 10) || 0), 0);
    coinMintingState.popup.querySelectorAll('[id^="selectedBunches_"]').forEach(element => {
        element.textContent = String(selected);
    });
}

async function mintCoinsFromVillages(villages, settings, button, status) {
    if (coinMintingState.loading) return;
    const inputs = Array.from(coinMintingState.popup.querySelectorAll('select[data-village-id]'));
    const selected = inputs.filter(input => !input.disabled)
        .map(input => ({ id: input.dataset.villageId, amount: parseInt(input.value, 10) || 0 }))
        .filter(item => item.amount > 0);
    if (!selected.length) {
        status.textContent = coinMintingText('coinMinting.selectVillage', 'Select at least one coin.');
        return;
    }

    const villagesById = new Map(villages.map(village => [village.id, village]));
    const selectedWithCurrentResources = selected.map(item => ({
        ...item,
        resources: villagesById.get(item.id)?.coinMintingData?.resources,
        cost: villagesById.get(item.id)?.coinMintingData?.cost
    }));
    if (selectedWithCurrentResources.some(item => !item.resources ||
        item.amount > Math.floor(Math.min(
            item.resources.wood / item.cost.wood,
            item.resources.stone / item.cost.stone,
            item.resources.iron / item.cost.iron
        )))) {
        status.textContent = coinMintingText('coinMinting.insufficientResources', 'There are not enough resources.');
        return;
    }

    coinMintingState.loading = true;
    const finishLoading = beginGameLoading();
    const finishSidebarActivity = beginCoinMintingSidebarActivity();
    let failed = false;
    button.disabled = true;
    status.textContent = coinMintingText('common.loading', 'Loading\u2026');
    try {
        const body = new URLSearchParams();
        selected.forEach(item => body.append('villages[' + item.id + ']', String(item.amount)));
        const response = await fetch(getVillageLinkBase(selected[0].id) + 'snob&ajaxaction=coin_multi&h=' + encodeURIComponent(game_data.csrf), {
            method: 'POST', credentials: 'include', body,
            headers: { 'TribalWars-Ajax': '1', 'X-Requested-With': 'XMLHttpRequest' }
        });
        if (!response.ok) throw new Error('HTTP ' + response.status);
        const result = await response.json();
        if (result.error) throw new Error(Array.isArray(result.error) ? result.error[0] : result.error);
        status.textContent = result.message || coinMintingText('coinMinting.success', 'Coins minted successfully.');
        invalidateVillageResources(selected.map(item => item.id));
        const incompleteVillageIds = [];
        selected.forEach(item => {
            const village = villagesById.get(item.id);
            const data = village?.coinMintingData;
            const minted = result.minted_coins?.[item.id];
            const input = inputs.find(element => element.dataset.villageId === item.id);
            if (!data || !Number.isSafeInteger(minted) || minted < 0 || minted > item.amount ||
                !Number.isSafeInteger(data.maxCoins) ||
                !['wood', 'stone', 'iron'].every(resource =>
                    Number.isFinite(data.resources?.[resource]) && Number.isFinite(data.cost?.[resource]))) {
                incompleteVillageIds.push(item.id);
                if (input) {
                    input.value = '0';
                    input.disabled = true;
                }
                return;
            }
            ['wood', 'stone', 'iron'].forEach(resource => {
                data.resources[resource] = Math.max(0, data.resources[resource] - minted * data.cost[resource]);
            });
            data.maxCoins = Math.max(0, data.maxCoins - minted);
            if (input) input.value = '0';
        });
        if (typeof coinMintingState.refreshRows === 'function') coinMintingState.refreshRows();
        status.textContent += ' ' + coinMintingText('coinMinting.estimatedAfterMint', 'Resource values are estimates.');
        if (incompleteVillageIds.length) {
            failed = true;
            coinMintingState.markVillagesForRetry(incompleteVillageIds);
            status.textContent += ' ' + coinMintingText('coinMinting.reloadAfterMint', 'Retry failed villages to refresh unavailable village data.');
        }
        if (!coinMintingState.popup?.isConnected) {
            if (incompleteVillageIds.length) {
                UI.ErrorMessage(coinMintingText('coinMinting.loadIncomplete', 'Some villages could not be loaded. Open the coin minting widget to retry.'));
            } else {
                UI.SuccessMessage(coinMintingText('coinMinting.success', 'Coins minted successfully.'));
            }
        }
    } catch (error) {
        failed = true;
        selected.forEach(item => {
            const input = inputs.find(element => element.dataset.villageId === item.id);
            if (input) {
                input.value = '0';
                input.disabled = true;
            }
        });
        coinMintingState.markVillagesForRetry(selected.map(item => item.id));
        status.textContent = (error.message || coinMintingText('coinMinting.errorMinting', 'Could not mint coins.')) +
            ' ' + coinMintingText('coinMinting.reloadAfterMint', 'Retry failed villages to refresh unavailable village data.');
        updateCoinMintingSelectionCount();
        if (!coinMintingState.popup?.isConnected) UI.ErrorMessage(coinMintingText('coinMinting.errorMinting', 'Could not mint coins.'));
    } finally {
        finishSidebarActivity(failed, !!coinMintingState.popup?.isConnected);
        finishLoading();
        coinMintingState.loading = false;
        button.disabled = false;
    }
}

async function renderCoinMintingTable(villages, settings) {
    const table = coinMintingState.popup.querySelector('.coin-minting-table');
    const topActionsTable = coinMintingState.popup.querySelector('.coin-minting-top-actions-table');
    const tableScroll = coinMintingState.popup.querySelector('.coin-minting-table-scroll');
    const content = coinMintingState.popup.querySelector('.popup_content');
    const status = coinMintingState.popup.querySelector('.coin-minting-status');
    const progressContainer = coinMintingState.popup.querySelector('.coin-minting-load-progress');
    const progress = coinMintingState.popup.querySelector('.coin-minting-progress');
    const progressLabel = coinMintingState.popup.querySelector('.coin-minting-progress-label');
    coinMintingState.settings = settings;
    coinMintingState.renderedVillages = [];
    coinMintingState.academyDataByVillage = {};
    const failedVillages = [];
    table.id = 'coin_overview_table';
    table.className = 'vis overview_table';
    table.width = '100%';
    const getEligibleVillages = () => coinMintingState.renderedVillages;
    const mint = button => mintCoinsFromVillages(getEligibleVillages(), settings, button, status);
    const selectAll = value => {
        coinMintingState.popup.querySelectorAll('select.select_coins').forEach(select => {
            if (select.disabled) return;
            const max = select.options.length - 1;
            const selectedValue = value === '-1' ? max :
                value === '-2' ? Math.floor(max * 0.6) : Math.min(Number(value), max);
            select.value = String(selectedValue);
        });
        updateCoinMintingSelectionCount();
    };
    const topActions = topActionsTable.insertRow();
    createCoinMintingActionCell('top', () => mint(topActions.cells[0].querySelector('.mint_multi_button')), selectAll)
        .forEach(cell => topActions.appendChild(cell));
    const header = table.insertRow();
    const villageHeader = document.createElement('th');
    villageHeader.textContent = t('common.village') + ' (0)';
    header.appendChild(villageHeader);
    [t('common.resources'), coinMintingText('coinMinting.storage', 'Storage'), coinMintingText('coinMinting.quantity', 'Select quantity')].forEach(label => {
        const cell = document.createElement('th'); cell.textContent = label; header.appendChild(cell);
    });
    const bottomActions = table.insertRow();
    createCoinMintingActionCell('bottom', () => mint(bottomActions.cells[0].querySelector('.mint_multi_button')), selectAll)
        .forEach(cell => bottomActions.appendChild(cell));

    function updateActionButtons() {
        coinMintingState.popup.querySelectorAll('.mint_multi_button').forEach(button => {
            button.disabled = !getEligibleVillages().length;
        });
    }

    function updateVillageCount() {
        villageHeader.textContent = t('common.village') + ' (' + coinMintingState.renderedVillages.length + ')';
    }

    function appendVillageRow(village, academy) {
        const existing = coinMintingState.popup.querySelector('select[data-village-id="' + village.id + '"]');
        if (existing) {
            existing.disabled = false;
            refreshRows();
            return;
        }
        const row = table.insertRow(table.rows.length - 1);
        const villageCell = row.insertCell();
        const villageLink = document.createElement('a');
        villageLink.href = village.url;
        villageLink.textContent = village.name;
        villageCell.appendChild(villageLink);
        const resourcesCell = row.insertCell();
        resourcesCell.className = 'nowrap resources';
        ['wood', 'stone', 'iron'].forEach(resource => {
            const value = document.createElement('span');
            value.className = 'res ' + resource;
            value.appendChild(createCoinMintingResourceValue(academy.resources?.[resource]));
            resourcesCell.appendChild(value);
            resourcesCell.appendChild(document.createTextNode(' '));
        });
        const storageCell = row.insertCell();
        storageCell.textContent = academy.storage == null ? '?' : String(academy.storage);
        const inputCell = row.insertCell();
        const select = createCoinMintingSelect(village, academy.maxCoins || 0);
        select.addEventListener('change', updateCoinMintingSelectionCount);
        inputCell.appendChild(select);
        coinMintingState.renderedVillages.push(village);
        updateVillageCount();
        updateActionButtons();
        updateCoinMintingSelectionCount();
    }

    function refreshRows() {
        coinMintingState.renderedVillages.forEach(village => {
            const select = coinMintingState.popup?.querySelector('select[data-village-id="' + village.id + '"]');
            const row = select?.closest('tr');
            const academy = coinMintingState.academyDataByVillage[village.id];
            if (!row || !academy) return;

            ['wood', 'stone', 'iron'].forEach(resource => {
                row.querySelector('.res.' + resource)?.replaceChildren(createCoinMintingResourceValue(academy.resources?.[resource]));
            });
            row.cells[2].textContent = academy.storage == null ? '?' : String(academy.storage);

            const maxCoins = academy.maxCoins || 0;
            const currentValue = Math.min(parseInt(select.value, 10) || 0, maxCoins);
            const replacement = createCoinMintingSelect(village, maxCoins);
            select.replaceChildren(...Array.from(replacement.options));
            select.value = String(currentValue);
        });
        updateCoinMintingSelectionCount();
    }

    coinMintingState.refreshRows = refreshRows;
    const knownVillages = villages.filter(village => getCoinMintingAcademies().has(village.id));
    const unknownVillages = villages.filter(village => !getCoinMintingAcademies().has(village.id));
    let progressHideTimer;

    function showLoadingProgress() {
        if (progressHideTimer) clearTimeout(progressHideTimer);
        if (!progressContainer.parentNode) content.insertBefore(progressContainer, topActionsTable);
        progressContainer.style.maxHeight = '80px';
        progressContainer.style.opacity = '1';
        progressContainer.style.marginTop = '';
        progressContainer.style.marginBottom = '';
        progressContainer.style.paddingTop = '';
        progressContainer.style.paddingBottom = '';
    }

    function hideLoadingProgress() {
        progressContainer.style.maxHeight = '0';
        progressContainer.style.opacity = '0';
        progressContainer.style.marginTop = '0';
        progressContainer.style.marginBottom = '0';
        progressContainer.style.paddingTop = '0';
        progressContainer.style.paddingBottom = '0';
        progressHideTimer = setTimeout(() => progressContainer.remove(), 400);
    }

    function updateProgress(completed, total, retrying = false) {
        progress.max = Math.max(total, 1);
        progress.value = completed;
        const label = coinMintingText(
            retrying ? 'coinMinting.retryProgress' : 'coinMinting.loadingProgress',
            retrying ? 'Retrying failed villages' : 'Checking Academy data'
        );
        progressLabel.textContent = label + ' ' + completed + '/' + total;
    }

    function renderFailures() {
        const failurePanel = coinMintingState.popup?.querySelector('.coin-minting-load-errors');
        if (!failurePanel) return;
        failurePanel.replaceChildren();
        if (!failedVillages.length) return;

        const message = document.createElement('p');
        message.textContent = coinMintingText(
            'coinMinting.academyCheckFailures',
            'Could not verify the Academy in these villages:'
        );
        failurePanel.appendChild(message);

        const list = document.createElement('ul');
        failedVillages.forEach(({ village, message: errorMessage }) => {
            const item = document.createElement('li');
            item.textContent = village.name + ': ' + errorMessage;
            list.appendChild(item);
        });
        failurePanel.appendChild(list);

        const retryButton = document.createElement('button');
        retryButton.type = 'button';
        retryButton.className = 'btn';
        retryButton.textContent = coinMintingText('coinMinting.retryFailed', 'Retry failed villages');
        retryButton.disabled = coinMintingState.academyLoading;
        retryButton.addEventListener('click', async () => {
            const retryList = failedVillages.splice(0);
            const finishLoading = beginGameLoading();
            const finishSidebarActivity = beginCoinMintingSidebarActivity();
            let failed = false;
            setCoinMintingAcademyLoading(true);
            try {
                await loadVillages(retryList.map(item => item.village), true);
                failed = failedVillages.length > 0;
                notifyCoinMintingLoadComplete();
            } catch (error) {
                failed = true;
                console.error('[TW Coin Minting] Could not retry villages:', error);
                retryList.forEach(item => {
                    if (!failedVillages.some(failed => failed.village.id === item.village.id)) failedVillages.push(item);
                });
                showAutoHideBox(coinMintingText('coinMinting.errorVillages', 'Could not load villages.'), true);
            } finally {
                finishSidebarActivity(failed, !!coinMintingState.popup?.isConnected);
                finishLoading();
                setCoinMintingAcademyLoading(false);
                renderFailures();
                updateNoAcademyMessage();
            }
        });
        failurePanel.appendChild(retryButton);
    }

    function updateNoAcademyMessage() {
        const popup = coinMintingState.popup;
        if (!popup) return;
        popup.querySelector('.coin-minting-no-academy')?.remove();
        if (coinMintingState.renderedVillages.length || failedVillages.length) return;
        const info = document.createElement('div');
        info.className = 'info_box coin-minting-no-academy';
        info.textContent = coinMintingText('coinMinting.noAcademy', 'No village has an Academy built.');
        tableScroll.parentNode.insertBefore(info, tableScroll);
    }

    coinMintingState.markVillagesForRetry = function (villageIds) {
        villageIds.forEach(id => {
            const village = villages.find(item => item.id === id);
            if (village && !failedVillages.some(item => item.village.id === id)) {
                failedVillages.push({ village, message: coinMintingText('coinMinting.academyCheckFailed', 'Could not verify this Academy page.') });
            }
        });
        renderFailures();
    };

    function notifyCoinMintingLoadComplete() {
        if (coinMintingState.popup?.isConnected) return;
        if (failedVillages.length) {
            UI.ErrorMessage(coinMintingText('coinMinting.loadIncomplete', 'Some villages could not be loaded. Open the coin minting widget to retry.'));
        } else {
            UI.SuccessMessage(coinMintingText('coinMinting.loadComplete', 'Village loading finished. You can open the coin minting widget.'));
        }
    }

    async function loadVillages(list, retrying = false) {
        let completed = 0;
        coinMintingState.academyLoading = true;
        renderFailures();
        showLoadingProgress();
        updateProgress(completed, list.length, retrying);
        try {
            await runWithConcurrencyLimit(list, async village => {
                try {
                    const data = await fetchCoinMintingAcademy(village.id, true);
                    if (data.state === 'built') {
                        village.coinMintingData = data;
                        coinMintingState.academyDataByVillage[village.id] = data;
                        appendVillageRow(village, data);
                    } else if (data.state === 'absent') {
                        const existing = coinMintingState.popup.querySelector('select[data-village-id="' + village.id + '"]');
                        if (existing) {
                            existing.closest('tr').remove();
                            coinMintingState.renderedVillages = coinMintingState.renderedVillages.filter(item => item.id !== village.id);
                            delete coinMintingState.academyDataByVillage[village.id];
                            updateVillageCount();
                            updateActionButtons();
                            updateCoinMintingSelectionCount();
                        }
                    } else {
                        failedVillages.push({
                            village,
                            message: data.error?.message || coinMintingText(
                                'coinMinting.academyCheckFailed',
                                'Could not verify this Academy page.'
                            )
                        });
                    }
                } catch (error) {
                    failedVillages.push({
                        village,
                        message: error.message || coinMintingText(
                            'coinMinting.academyCheckFailed',
                            'Could not verify this Academy page.'
                        )
                    });
                } finally {
                    completed++;
                    updateProgress(completed, list.length, retrying);
                }
            }, { concurrency: 1 });
        } finally {
            coinMintingState.academyLoading = false;
            hideLoadingProgress();
            renderFailures();
        }
    }

    await loadVillages([...knownVillages, ...unknownVillages]);
    renderFailures();
    updateNoAcademyMessage();
    notifyCoinMintingLoadComplete();
    return failedVillages.length === 0;
}

async function openCoinMintingPopup() {
    const shortcutSetting = settings_cookies.general.show__widget_popup_shortcuts;
    if (shortcutSetting?.coinMinting === false) return;
    if (coinMintingState.popup?.isConnected) { closeCoinMintingPopup(); return; }
    if (coinMintingState.opening) return;
    if (typeof SidebarIcons !== 'undefined') SidebarIcons.clearActivity('widget-coin-minting-popup');
    if (coinMintingState.popup && !coinMintingState.initialLoadFailed) {
        document.body.appendChild(coinMintingState.popup);
        coinMintingState.unregisterEscape = registerPopupEscapeHandler(closeCoinMintingPopup);
        return;
    }
    coinMintingState.popup = null;
    coinMintingState.initialLoadFailed = false;
    coinMintingState.opening = true;
    const finishLoading = beginGameLoading();
    const finishSidebarActivity = beginCoinMintingSidebarActivity();
    let failed = false;
    let cancelled = false;
    try {
        const settings = await fetchAndCacheWorldSettings();
        if (!coinMintingCanUse(settings)) {
            showAutoHideBox(coinMintingText('coinMinting.unsupportedWorld', 'This world does not support coin minting.'), true);
            cancelled = true;
            return;
        }

        const backdrop = document.createElement('div');
        backdrop.className = 'coin-minting-overlay-backdrop';
        backdrop.style.cssText = 'position:fixed; top:0; left:0; width:100%; height:100%; background:rgba(0,0,0,0.5); z-index:20001; display:block;';

        const popup = document.createElement('div');
        popup.className = 'popup_style';
        popup.style.cssText = 'position:fixed; top:50%; left:50%; transform:translate(-50%,-50%); width:760px; max-width:95vw; height:85vh; max-height:85vh; min-height:0; box-sizing:border-box; overflow:hidden; z-index:20002; display:flex; flex-direction:column;';

        const header = document.createElement('div');
        header.className = 'popup_menu';
        header.style.cssText = 'font-size:15px; font-weight:bold; flex:0 0 auto;';
        header.appendChild(document.createTextNode(coinMintingText('coinMinting.title', 'Mint coins')));
        const refresh = document.createElement('a');
        refresh.href = '#';
        refresh.className = 'coin-minting-refresh';
        refresh.textContent = coinMintingText('coinMinting.refresh', 'Refresh');
        refresh.onclick = event => {
            event.preventDefault();
            if (coinMintingState.opening || coinMintingState.loading || coinMintingState.academyLoading) return;
            closeCoinMintingPopup();
            coinMintingState.popup = null;
            openCoinMintingPopup();
        };
        const close = document.createElement('a');
        close.href = '#';
        close.textContent = t('button.close');
        close.style.cssText = 'cursor:pointer; font-weight:bold; text-decoration:none; margin-left:auto; padding-left:10px; flex-shrink:0;';
        close.onclick = event => { event.preventDefault(); closeCoinMintingPopup(); };
        const loading = document.createElement('span');
        loading.className = 'coin-minting-loading';
        loading.style.cssText = 'display:none; align-items:center; margin-right:auto; margin-left:5px; flex-shrink:0;';
        loading.setAttribute('aria-label', coinMintingText('common.loading', 'Loading'));
        const loadingImage = document.createElement('img');
        loadingImage.src = 'https://dsbr.innogamescdn.com/asset/d624386d/graphic/loading2.gif';
        loadingImage.alt = '';
        loadingImage.style.cssText = 'vertical-align: middle;';
        loading.appendChild(loadingImage);
        header.append(refresh, loading, close);

        const content = document.createElement('div');
        content.className = 'popup_content';
        content.style.cssText = 'padding:10px; display:flex; flex:1 1 0; flex-direction:column; min-height:0; overflow:hidden;';
        const status = document.createElement('p');
        status.className = 'coin-minting-status';
        status.style.flex = '0 0 auto';
        const progressLabel = document.createElement('p');
        progressLabel.className = 'coin-minting-progress-label';
        progressLabel.textContent = coinMintingText('coinMinting.loadingProgress', 'Checking Academy data');
        const progress = document.createElement('progress');
        progress.className = 'coin-minting-progress';
        progress.max = 1;
        progress.value = 0;
        progress.style.cssText = 'display:block; width:100%;';
        progress.setAttribute('aria-label', progressLabel.textContent);
        const progressContainer = document.createElement('div');
        progressContainer.className = 'coin-minting-load-progress';
        progressContainer.style.cssText = 'flex:0 0 auto; overflow:hidden; max-height:80px; opacity:1; transition:opacity 350ms ease, max-height 350ms ease, margin 350ms ease, padding 350ms ease;';
        progressContainer.append(progressLabel, progress);
        const failures = document.createElement('div');
        failures.className = 'coin-minting-load-errors';
        failures.style.flex = '0 0 auto';
        const topActionsTable = document.createElement('table');
        topActionsTable.className = 'vis overview_table coin-minting-top-actions-table';
        topActionsTable.style.cssText = 'width:100%; flex:0 0 auto; margin:0;';
        const tableScroll = document.createElement('div');
        tableScroll.className = 'coin-minting-table-scroll';
        tableScroll.style.cssText = 'flex:1 1 0; height:0; min-height:0; overflow:auto;';
        const table = document.createElement('table');
        table.className = 'coin-minting-table';
        tableScroll.appendChild(table);
        content.append(progressContainer, topActionsTable, tableScroll, status, failures);
        popup.append(header, content);
        backdrop.appendChild(popup);
        document.body.appendChild(backdrop);
        coinMintingState.popup = backdrop;
        coinMintingState.loadingElement = loading;
        setCoinMintingAcademyLoading(true);
        coinMintingState.unregisterEscape = registerPopupEscapeHandler(closeCoinMintingPopup);
        if (typeof makeOverlayDraggable === 'function') makeOverlayDraggable(popup, header);
        backdrop.addEventListener('mousedown', event => {
            if (event.target === backdrop) closeCoinMintingPopup();
        });
        coinMintingState.opening = false;
        const villages = await fetchCoinMintingVillages();
        failed = !(await renderCoinMintingTable(villages, settings));
    } catch (error) {
        failed = true;
        console.error('[TW Coin Minting] Could not load villages:', error);
        coinMintingState.initialLoadFailed = true;
        if (coinMintingState.popup) {
            coinMintingState.popup.querySelector('.coin-minting-status').textContent = error.message || coinMintingText('coinMinting.errorVillages', 'Could not load villages.');
        }
        if (!coinMintingState.popup?.isConnected) showAutoHideBox(coinMintingText('coinMinting.errorVillages', 'Could not load villages.'), true);
    } finally {
        finishSidebarActivity(failed, !!coinMintingState.popup?.isConnected, cancelled);
        finishLoading();
        setCoinMintingAcademyLoading(false);
        coinMintingState.opening = false;
    }
}

