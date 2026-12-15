// Shared helpers and page-level state for the overview villages feature.

function formatQueueRemaining(ms) {
	if (!ms || ms <= 0) return null;
	const s = Math.floor((ms / 1000) % 60);
	const m = Math.floor((ms / 1000 / 60) % 60);
	const h = Math.floor((ms / 1000 / 60 / 60) % 24);
	const d = Math.floor(ms / 1000 / 60 / 60 / 24);
	return (d > 0 ? d + 'd ' : '') + (h > 0 ? h + 'h ' : '') + (m > 0 ? m + 'm ' : '') + s + 's';
}

function createOverviewVillagesLoadingImage() {
	const image = document.createElement('img');
	image.alt = '';
	image.src = 'https://dsbr.innogamescdn.com/asset/d624386d/graphic/loading2.gif';
	image.style.cssText = 'vertical-align: middle;';
	return image;
}

function createOverviewVillagesTableLoadingElement(minHeight) {
	const loading = document.createElement('div');
	loading.style.cssText = 'display:flex;align-items:center;justify-content:center;' +
		(minHeight ? 'min-height:' + minHeight + ';' : '') + 'width:100%;';
	loading.appendChild(createOverviewVillagesLoadingImage());
	return loading;
}

function createOverviewVillagesFetchProgressElement(completed, total) {
	const loading = createOverviewVillagesTableLoadingElement();
	loading.style.gap = '6px';
	loading.style.color = '#999';
	const message = document.createElement('span');
	message.textContent = t('overviewVillages.fetchProgress', { completed: completed, total: total });
	loading.appendChild(message);
	return loading;
}

function attachLiveQueueTooltip(anchor, hoverTarget, headerHtml, getBodyHtml) {
	anchor.setAttribute('data-title', headerHtml);
	anchor.setAttribute('data-tooltip-tpl', getBodyHtml());

	attachLiveTooltip(hoverTarget, function () {
		anchor.setAttribute('data-tooltip-tpl', getBodyHtml());
	});
}

function getOverviewVillagesColumnIndex(table, orderParam) {
	const headerCells = Array.from(table.querySelectorAll('thead th'));
	return headerCells.findIndex(th => !!th.querySelector(`a[href*="order=${orderParam}"]`));
}

function appendOverviewVillagesRefreshIcon(cell, title, onClick) {
	const refreshIcon = document.createElement('a');
	refreshIcon.href = '#';
	refreshIcon.setAttribute('data-title', title);
	refreshIcon.addEventListener('mouseenter', function () { toggleTooltip(refreshIcon, true); });
	refreshIcon.addEventListener('mouseleave', function () { toggleTooltip(refreshIcon, false); });
	refreshIcon.setAttribute('aria-label', title);
	refreshIcon.style.cssText = 'float:right;text-decoration:none;cursor:pointer;font-size:12px;';
	refreshIcon.textContent = '\u21bb';
	refreshIcon.addEventListener('click', function (event) {
		event.preventDefault();
		onClick(refreshIcon);
	});
	cell.appendChild(refreshIcon);
	return refreshIcon;
}

function appendVillageIdentityCell(row, village, existingCell) {
	const nativeRow = overviewVillagesTabsState.table?.querySelector(
		'.quickedit-vn[data-id="' + village.id + '"]'
	)?.closest('tr') || overviewVillagesTabsState.villages.find(item =>
		String(item.id) === String(village.id)
	)?.row;
	const nativeCell = nativeRow?.querySelector('.quickedit-vn[data-id]')?.closest('td');
	const cell = existingCell || row.insertCell();

	if (nativeCell) {
		const identity = nativeCell.cloneNode(true);
		if (existingCell) cell.append(...identity.childNodes);
		else cell.replaceChildren(...identity.childNodes);
		cell.className = nativeCell.className;
		cell.style.cssText = nativeCell.style.cssText;
		if (typeof appendOverviewVillageQuickLinksIcons === 'function') {
			appendOverviewVillageQuickLinksIcons(cell, village.id);
		}
		return cell;
	}

	if (existingCell) cell.appendChild(document.createTextNode(village.name));
	else cell.textContent = village.name;
	if (typeof appendOverviewVillageQuickLinksIcons === 'function') {
		appendOverviewVillageQuickLinksIcons(cell, village.id);
	}
	return cell;
}

const overviewVillagesTabsState = {
	activeTabId: 'production',
	troopsFilter: 'all',
	marketFilter: 'all',
	buildingsSort: { key: null, direction: 'asc', values: new Map() },
	techSort: { key: null, direction: 'asc', values: new Map() },
	filterRevision: 0,
	currentPage: 1,
	pageSize: 25,
	allVillagesLoaded: false,
	paginationControl: null,
	host: null,
	table: null,
	tabs: [],
	villages: [],
	visibleVillageIds: new Set(),
	refreshState: {
		main: { completed: new Set(), inFlight: new Map(), snapshots: new Map(), errors: new Set() },
		tech: { completed: new Set(), inFlight: new Map(), errors: new Set(), actions: new Map(), expiredOrders: new Set() },
		recruitQueue: { inFlight: new Map() },
		commands: { completed: new Set(), inFlight: new Map() },
		market: { completed: new Set(), inFlight: new Map() },
		troops: { completed: new Set(), inFlight: new Map() }
	}
};

function getOverviewVillagesGroupVillages() {
	if (overviewVillagesTabsState.activeTabId === 'manual-groups') {
		return overviewVillagesTabsState.villages.slice();
	}
	const villages = typeof getOverviewManualGroupVillages === 'function'
		? getOverviewManualGroupVillages(overviewVillagesTabsState.villages)
		: overviewVillagesTabsState.villages.slice();
	if (overviewVillagesTabsState.activeTabId === 'buildings') return sortOverviewVillagesBuildings(villages);
	if (overviewVillagesTabsState.activeTabId === 'tech') {
		return sortOverviewVillagesTable(villages, 'tech', getOverviewVillagesTechSortValue);
	}
	return villages;
}

function getOverviewVillagesPageCount(villages) {
	const pageSize = overviewVillagesTabsState.pageSize;
	return Math.max(1, Math.ceil((villages || getOverviewVillagesGroupVillages()).length / pageSize));
}

function getOverviewVillagesVisibleVillages() {
	const villages = getOverviewVillagesGroupVillages();
	const pageCount = getOverviewVillagesPageCount(villages);
	overviewVillagesTabsState.currentPage = Math.min(Math.max(overviewVillagesTabsState.currentPage, 1), pageCount);
	const start = (overviewVillagesTabsState.currentPage - 1) * overviewVillagesTabsState.pageSize;
	return villages.slice(start, start + overviewVillagesTabsState.pageSize);
}

function readOverviewVillagesPageSize() {
	const value = Number(document.querySelector('#pagination_form input[name="page_size"]')?.value);
	return Number.isInteger(value) && value > 0 ? Math.min(value, 100) : 25;
}

function updateOverviewVillagesVisibleState() {
	overviewVillagesTabsState.visibleVillageIds = new Set(
		getOverviewVillagesVisibleVillages().map(village => String(village.id))
	);
	overviewVillagesTabsState.filterRevision += 1;
	return overviewVillagesTabsState.visibleVillageIds;
}

function isOverviewVillageVisible(villageId) {
	return overviewVillagesTabsState.visibleVillageIds.has(String(villageId));
}

function getOverviewVillagesRefreshCandidates(domain, villages, force) {
	const state = overviewVillagesTabsState.refreshState[domain];
	if (!state) return villages;
	return villages.filter(function (village) {
		const id = String(village.id);
		return isOverviewVillageVisible(id) && (force || !state.completed.has(id)) && !state.inFlight.has(id);
	});
}

function runOverviewVillagesRefresh(domain, villages, fetchVillage, options) {
	const state = overviewVillagesTabsState.refreshState[domain];
	if (!state || typeof fetchVillage !== 'function') return Promise.resolve();
	const force = options?.force === true;
	const candidates = getOverviewVillagesRefreshCandidates(domain, villages, force);
	const requests = candidates.map(function (village) {
		const id = String(village.id);
		const request = Promise.resolve().then(() => fetchVillage(village)).then(function (result) {
			state.completed.add(id);
			return result;
		}).finally(function () {
			state.inFlight.delete(id);
		});
		state.inFlight.set(id, request);
		return request;
	});
	return Promise.all(requests);
}

function refreshOverviewVillagesActiveTab() {
	const villages = getOverviewVillagesVisibleVillages();
	if (overviewVillagesTabsState.activeTabId === 'buildings') {
		return refreshOverviewVillagesMainPages(villages);
	}
	if (overviewVillagesTabsState.activeTabId === 'tech') return refreshOverviewVillagesTech(villages);
	if (overviewVillagesTabsState.activeTabId === 'production' && typeof refreshOverviewVillagesBuildQueue === 'function') {
		const buildQueueRefresh = refreshOverviewVillagesBuildQueue(villages);
		if (typeof refreshOverviewVillagesRecruitQueue === 'function') {
			return Promise.resolve(buildQueueRefresh).then(() => refreshOverviewVillagesRecruitQueue(villages));
		}
		return buildQueueRefresh;
	}
	if (overviewVillagesTabsState.activeTabId === 'troops' && typeof refreshOverviewVillagesTroops === 'function') {
		return refreshOverviewVillagesTroops(villages);
	}
	if (overviewVillagesTabsState.activeTabId === 'commands' && typeof refreshOverviewVillagesCommands === 'function') {
		return refreshOverviewVillagesCommands(villages);
	}
	if (overviewVillagesTabsState.activeTabId === 'market' && typeof refreshOverviewVillagesMarket === 'function') {
		return refreshOverviewVillagesMarket(villages);
	}
	return Promise.resolve();
}

function renderOverviewVillagesMainPageRow(villageId) {
	refreshOverviewVillagesBuildQueueRow(villageId);
	refreshOverviewVillagesBuildingsRow(villageId);
}

function refreshOverviewVillagesMainPages(villages) {
	return refreshOverviewVillagesDomainBatch('main', villages, async function (id) {
		const { doc } = await fetchVillageMainPage(id);
		if (!parseVillageBuildingLevels(doc)) throw new Error('Missing village building levels');
		parseAndStoreQueueState(doc, id);
		const { allBuildingsImgs } = getAllBuildingsImages(doc);
		overviewVillagesTabsState.refreshState.main.snapshots.set(id, { doc, allBuildingsImgs });
		if (typeof scheduleCompletionNotification === 'function') scheduleCompletionNotification(id);
	}, renderOverviewVillagesMainPageRow);
}

function refreshOverviewVillagesDomainBatch(domain, villages, fetchVillage, renderRow) {
	const state = overviewVillagesTabsState.refreshState[domain];
	const candidates = getOverviewVillagesRefreshCandidates(domain, villages, false);
	// Reserve the entire batch before starting workers, including villages waiting for a lane.
	const jobs = candidates.map(function (village) {
		const id = String(village.id);
		let resolve;
		state.inFlight.set(id, new Promise(done => { resolve = done; }));
		state.errors.delete(id);
		return { id, resolve };
	});
	jobs.forEach(job => renderRow(job.id));
	runWithConcurrencyLimit(jobs, async function ({ id, resolve }) {
		try {
			await fetchVillage(id);
			state.completed.add(id);
		} catch (error) {
			state.errors.add(id);
			console.warn('[TW Overview Villages] Failed to refresh ' + domain + ' for village ' + id, error);
		} finally {
			state.inFlight.delete(id);
			resolve();
			renderRow(id);
		}
	}, { concurrency: 2, minDelay: 100, maxDelay: 250 });
	return Promise.all(villages.map(village => state.inFlight.get(String(village.id))).filter(Boolean));
}

/**
 * Initializes the overview villages feature after all context modules have loaded.
 */
function initOverviewVillages() {
	if (typeof game_data === 'undefined' || game_data.screen !== 'overview_villages') return;

	if (typeof injectOverviewVillagesNavigationMenu === 'function') injectOverviewVillagesNavigationMenu();
	if (typeof injectOverviewVillagesBuildQueueColumn === 'function') injectOverviewVillagesBuildQueueColumn();
	if (typeof injectOverviewVillagesRecruitQueueColumn === 'function') injectOverviewVillagesRecruitQueueColumn();
	if (typeof injectOverviewVillagesStorageHover === 'function') injectOverviewVillagesStorageHover();
	if (typeof injectOverviewVillagesQuickLinksIcon === 'function') injectOverviewVillagesQuickLinksIcon();
	if (overviewVillagesTabsState.activeTabId === 'production' && typeof refreshOverviewVillagesActiveTab === 'function') {
		refreshOverviewVillagesActiveTab();
	}
}
