/**
 * Parses and stores the market transport snapshot for one source village.
 * Localized arrival/remaining strings are retained for display, with parsed timestamps added
 * for merchant availability projections.
 */

const MARKET_TRANSPORTS_FIELD = 'market_transports';
const MARKET_TRANSPORTS_SCHEMA_VERSION = 2;
const MARKET_OFFERS_WARNING_BACKGROUND = "transparent url('https://dsbr.innogamescdn.com/asset/36ce9b68/graphic/warning.webp') no-repeat center / 16px 16px";

function marketText(element) {
    return element?.textContent?.replace(/\s+/g, ' ').trim() || '';
}

function marketNumber(element) {
    const digits = marketText(element).replace(/[^0-9]/g, '');
    return digits ? parseInt(digits, 10) : null;
}

function marketDurationMs(value) {
    const parts = String(value || '').trim().split(':').map(Number);
    if (parts.length < 2 || parts.length > 4 || parts.some(part => !Number.isInteger(part) || part < 0)) return null;
    if (parts.length === 2) return (parts[0] * 60 + parts[1]) * 1000;
    if (parts.length === 3) return ((parts[0] * 60 + parts[1]) * 60 + parts[2]) * 1000;
    return (((parts[0] * 24 + parts[1]) * 60 + parts[2]) * 60 + parts[3]) * 1000;
}

function marketTimestamp(value) {
    if (typeof extractBuildTimestampFromHTML !== 'function') return null;
    try {
        if (!localStorage.getItem('tw_lang')) return null;
        const timestamp = extractBuildTimestampFromHTML(value);
        return Number.isFinite(timestamp) ? timestamp : null;
    } catch (error) {
        return null;
    }
}

function marketVillageCoords(villageId) {
    if (String(game_data?.village?.id) === String(villageId) &&
        Number.isFinite(Number(game_data.village.x)) && Number.isFinite(Number(game_data.village.y))) {
        return Number(game_data.village.x) + '|' + Number(game_data.village.y);
    }
    try {
        const villages = JSON.parse(localStorage.getItem('villages_info') || '[]');
        const village = villages.find(function (item) {
            try {
                return new URL(item.url, window.location.origin).searchParams.get('village') === String(villageId);
            } catch (error) {
                return false;
            }
        });
        return village?.coords || (String(village?.name || '').match(/\((\d{1,3}\|\d{1,3})\)/) || [])[1] || null;
    } catch (error) {
        return null;
    }
}

function marketTravelDurationMs(firstCoords, secondCoords) {
    const first = String(firstCoords || '').split('|').map(Number);
    const second = String(secondCoords || '').split('|').map(Number);
    if (first.length !== 2 || second.length !== 2 || first.concat(second).some(value => !Number.isFinite(value))) return null;
    let worldSettings = {};
    try {
        const world = game_data?.world || window.location.hostname || 'unknown_world';
        worldSettings = JSON.parse(localStorage.getItem('world_settings_' + world) || '{}');
    } catch (error) {
        return null;
    }
    const gameSpeed = Number(worldSettings.game_speed);
    const unitSpeed = Number(worldSettings.unit_speed);
    if (!Number.isFinite(gameSpeed) || gameSpeed <= 0 || !Number.isFinite(unitSpeed) || unitSpeed <= 0) return null;
    const distance = Math.hypot(first[0] - second[0], first[1] - second[1]);
    return distance * 10 * 60000 / (gameSpeed * unitSpeed);
}

function marketResourceAmount(icon, cell) {
    const container = icon.closest('.nowrap') || cell;
    const resourceIcons = Array.from(container.querySelectorAll('.icon.header.wood, .icon.header.stone, .icon.header.iron'));
    if (resourceIcons.length === 1) return marketNumber(container);

    const nextIcon = resourceIcons[resourceIcons.indexOf(icon) + 1];
    const range = document.createRange();
    range.setStartAfter(icon);
    if (nextIcon) range.setEndBefore(nextIcon);
    else range.setEnd(container, container.childNodes.length);
    const digits = range.toString().replace(/[^0-9]/g, '');
    return digits ? parseInt(digits, 10) : null;
}

function parseMarketResourceCell(cell) {
    const resources = {};
    if (!cell) return resources;

    ['wood', 'stone', 'iron'].forEach(function (resource) {
        const icon = cell.querySelector('.icon.header.' + resource);
        if (!icon) return;
        const amount = marketResourceAmount(icon, cell);
        if (amount !== null) resources[resource] = amount;
    });
    return resources;
}

function parseMarketVillageLink(cell) {
    const link = cell?.querySelector('a[href*="screen=info_village"]');
    if (!link) return { villageId: null, villageName: null, coords: null };

    const href = link.getAttribute('href') || '';
    const villageId = (href.match(/[?&]id=(\d+)/) || [])[1] || null;
    const linkText = marketText(link);
    const coordsMatch = linkText.match(/\((\d+\|\d+)\)/);
    const villageName = coordsMatch ? linkText.slice(0, coordsMatch.index).trim() : linkText || null;

    return {
        villageId: villageId,
        villageName: villageName,
        coords: coordsMatch ? coordsMatch[1] : null
    };
}

function findMarketTransportTable(doc, headingPattern) {
    return Array.from(doc.querySelectorAll('h3')).reduce(function (match, heading) {
        if (match || !headingPattern.test(marketText(heading))) return match;
        return heading.nextElementSibling?.matches('table') ? heading.nextElementSibling : null;
    }, null);
}

function parseMarketTransportRows(table, direction, observedAtMs, sourceVillageId) {
    if (!table) return [];
    const rows = Array.from(table.querySelectorAll('tr')).filter(function (row) {
        return row.querySelectorAll('td').length > 0;
    });
    const headers = Array.from(table.querySelectorAll('tr:first-child th')).map(marketText);
    const resourceIndex = headers.findIndex(header => /mercadorias|goods/i.test(header));
    const merchantIndex = headers.findIndex(header => /comerciantes|merchants/i.test(header));
    const arrivalIndex = headers.findIndex(header => /chegada|arrival/i.test(header));
    const remainingIndex = headers.findIndex(header => /chega em|remaining|arrives/i.test(header));

    return rows.map(function (row) {
        const cells = Array.from(row.querySelectorAll('td'));
        const location = parseMarketVillageLink(cells[0]);
        const firstCellText = marketText(cells[0]);
        const transport = {
            direction: direction,
            villageId: location.villageId,
            villageName: location.villageName,
            coords: location.coords,
            resources: parseMarketResourceCell(cells[resourceIndex >= 0 ? resourceIndex : 1]),
            arrivalText: marketText(cells[arrivalIndex >= 0 ? arrivalIndex : direction === 'outgoing' ? 3 : 2]),
            remainingText: marketText(cells[remainingIndex >= 0 ? remainingIndex : direction === 'outgoing' ? 4 : 3])
        };

        transport.remainingMs = marketDurationMs(transport.remainingText);
        transport.arrivalAtMs = marketTimestamp(transport.arrivalText) ??
            (transport.remainingMs === null ? null : observedAtMs + transport.remainingMs);

        if (merchantIndex >= 0) transport.merchants = marketNumber(cells[merchantIndex]);
        if (direction === 'outgoing') {
            transport.kind = /retorno|return/i.test(firstCellText) ? 'return' : 'delivery';
            if (transport.kind === 'return') {
                transport.returnAtMs = transport.arrivalAtMs;
            } else {
                const oneWayMs = marketTravelDurationMs(marketVillageCoords(sourceVillageId), transport.coords);
                transport.returnAtMs = transport.arrivalAtMs !== null && oneWayMs !== null
                    ? transport.arrivalAtMs + oneWayMs
                    : null;
            }
        }
        return transport;
    });
}

function parseMarketExchangeLimit(cell) {
    const icon = cell?.querySelector('.icon.header.wood, .icon.header.stone, .icon.header.iron');
    if (!icon) return null;
    const resource = ['wood', 'stone', 'iron'].find(type => icon.classList.contains(type));
    return resource ? { resource: resource, amount: marketNumber(cell) } : null;
}

function parseMarketTransportsStatus(doc, villageId) {
    const availableMerchants = marketNumber(doc.querySelector('#market_merchant_available_count'));
    const maxTransport = marketNumber(doc.querySelector('#market_merchant_max_transport'));
    const inferredCarry = availableMerchants > 0 && maxTransport !== null
        ? maxTransport / availableMerchants
        : null;
    const inlineCarry = Array.from(doc.scripts).map(script => script.textContent || '')
        .map(script => script.match(/\bcarry\s*:\s*(\d+)/)?.[1])
        .find(Boolean);
    const cachedCarry = typeof bqGet === 'function'
        ? bqGet(MARKET_TRANSPORTS_FIELD, villageId)?.status?.merchantCarry
        : null;
    const merchantCarry = Number.isSafeInteger(inferredCarry) && inferredCarry > 0
        ? inferredCarry
        : Number.isSafeInteger(Number(inlineCarry)) && Number(inlineCarry) > 0
            ? Number(inlineCarry)
            : Number.isSafeInteger(cachedCarry) && cachedCarry > 0 ? cachedCarry : null;
    const status = {
        merchants: {
            available: availableMerchants,
            total: marketNumber(doc.querySelector('#market_merchant_total_count'))
        },
        maxTransport: maxTransport,
        merchantCarry: Number.isSafeInteger(merchantCarry) && merchantCarry > 0 ? merchantCarry : null,
        exchangeLimits: { incoming: null, outgoing: null }
    };
    const statusTables = Array.from(doc.querySelectorAll('#market_status_bar table'));
    const limitCells = statusTables[1]?.querySelectorAll('th') || [];
    Array.from(limitCells).forEach(function (cell) {
        const limit = parseMarketExchangeLimit(cell);
        if (/entrada|incoming/i.test(marketText(cell))) status.exchangeLimits.incoming = limit;
        if (/saída|saida|outgoing/i.test(marketText(cell))) status.exchangeLimits.outgoing = limit;
    });
    return status;
}

function parseMarketTransportsPage(doc, villageId) {
    const outgoingTable = findMarketTransportTable(doc, /seus transportes|your transports/i);
    const incomingTable = findMarketTransportTable(doc, /transportes em chegada|incoming transports/i);
    const observedAtMs = typeof Timing !== 'undefined' && typeof Timing.getCurrentServerTime === 'function'
        ? Timing.getCurrentServerTime()
        : Date.now();
    const previous = bqGet(MARKET_TRANSPORTS_FIELD, villageId);
    return Object.assign({
        schemaVersion: MARKET_TRANSPORTS_SCHEMA_VERSION,
        villageId: villageId == null ? null : String(villageId),
        fetchedAtMs: Date.now(),
        observedAtMs: observedAtMs,
        status: parseMarketTransportsStatus(doc, villageId),
        outgoing: parseMarketTransportRows(outgoingTable, 'outgoing', observedAtMs, villageId),
        incoming: parseMarketTransportRows(incomingTable, 'incoming', observedAtMs, villageId)
    // The transports page does not list own offers, so the last list read from the offers page is kept.
    }, previous?.offers ? { offers: previous.offers, offersObservedAtMs: previous.offersObservedAtMs } : {});
}

function storeMarketTransports(villageId, snapshot) {
    const id = String(villageId);
    const storedSnapshot = Object.assign({}, snapshot, { villageId: id });
    bqSet(MARKET_TRANSPORTS_FIELD, id, storedSnapshot);
    if (marketReconcilerStarted && !marketReconcileRunning) scheduleMarketTransportsReconcile();
    return storedSnapshot;
}

const MARKET_RECONCILE_MAX_DELAY_MS = 60000;
const MARKET_RECONCILE_SLACK_MS = 250;

var marketReconcileTimer = null;
var marketReconcilerStarted = false;
var marketReconcileRunning = false;

function marketNowMs() {
    return typeof Timing !== 'undefined' && typeof Timing.getCurrentServerTime === 'function'
        ? Timing.getCurrentServerTime()
        : Date.now();
}

// Server wall-clock text using the game's own today/tomorrow/date templates (same keys as extractBuildTimestampFromHTML).
function formatMarketTimestamp(timestampMs) {
    if (!Number.isFinite(timestampMs)) return '';
    const offsetMs = typeof serverTimezoneOffsetMs === 'number' ? serverTimezoneOffsetMs : 0;
    const date = new Date(timestampMs + offsetMs);
    const pad = value => String(value).padStart(2, '0');
    const time = pad(date.getUTCHours()) + ':' + pad(date.getUTCMinutes()) + ':' + pad(date.getUTCSeconds());
    const day = pad(date.getUTCDate());
    const month = pad(date.getUTCMonth() + 1);
    const plainDate = day + '.' + month + '.';

    let lang = null;
    try {
        lang = JSON.parse(localStorage.getItem('tw_lang'));
    } catch (error) {
        return plainDate + ' ' + time;
    }
    const now = new Date(marketNowMs() + offsetMs);
    const dayDiff = Math.round((Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) -
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())) / 86400000);
    const relativeTemplate = dayDiff === 0 ? lang?.['aea2b0aa9ae1534226518faaefffdaad']
        : dayDiff === 1 ? lang?.['57d28d1b211fddbb7a499ead5bf23079'] : null;
    if (relativeTemplate) return relativeTemplate.replace('%s', time);

    const dateTemplate = lang?.['850731037a4693bf4338a0e8b06bd2e4'];
    const isUsMarket = typeof game_data !== 'undefined' && game_data?.market === 'us';
    if (dateTemplate) {
        return dateTemplate.replace('%1', isUsMarket ? month + '.' + day + '.' : plainDate).replace('%2', time);
    }
    return plainDate + ' ' + time;
}

// Events at or before observedAtMs are formula drift on rows the page still listed, so they are never applied.
function isMarketEventPending(snapshot, timestamp) {
    const observedAtMs = Number(snapshot.observedAtMs || snapshot.fetchedAtMs) || 0;
    return Number.isFinite(timestamp) && timestamp > observedAtMs;
}

function canReconcileMarketOutgoing(snapshot) {
    const available = snapshot.status?.merchants?.available;
    return Number.isSafeInteger(available) && available >= 0;
}

/**
 * Applies the expected arrivals/returns already stored in a snapshot, with no network access.
 * Pure: returns a new snapshot when something changed, never mutates the input.
 * @param {Object} snapshot
 * @param {number} nowMs
 * @returns {{snapshot:Object, changed:boolean}}
 */
function reconcileMarketTransportsSnapshot(snapshot, nowMs) {
    if (!snapshot || !Array.isArray(snapshot.outgoing) || !Array.isArray(snapshot.incoming)) {
        return { snapshot: snapshot, changed: false };
    }

    let changed = false;
    let returnedMerchants = 0;
    const reconcileOutgoing = canReconcileMarketOutgoing(snapshot);
    const outgoing = [];
    snapshot.outgoing.forEach(function (transport) {
        let row = transport;
        if (reconcileOutgoing && row.kind === 'delivery' && isMarketEventPending(snapshot, row.arrivalAtMs) &&
            isMarketEventPending(snapshot, row.returnAtMs) && row.arrivalAtMs <= nowMs) {
            row = Object.assign({}, row, {
                kind: 'return',
                arrivalAtMs: row.returnAtMs,
                arrivalText: row.returnText || '',
                remainingText: '',
                remainingMs: null
            });
            changed = true;
        }
        const merchants = Number(row.merchants);
        if (reconcileOutgoing && row.kind === 'return' && isMarketEventPending(snapshot, row.returnAtMs) &&
            row.returnAtMs <= nowMs && Number.isSafeInteger(merchants) && merchants > 0) {
            returnedMerchants += merchants;
            changed = true;
            return;
        }
        outgoing.push(row);
    });

    const incoming = snapshot.incoming.filter(function (transport) {
        return !(Number.isFinite(transport.arrivalAtMs) && transport.arrivalAtMs <= nowMs);
    });
    if (incoming.length !== snapshot.incoming.length) changed = true;
    if (!changed) return { snapshot: snapshot, changed: false };

    let status = snapshot.status;
    if (returnedMerchants > 0) {
        const available = status.merchants.available;
        const total = status.merchants.total;
        const nextAvailable = Number.isSafeInteger(total) && total >= 0
            ? Math.min(available + returnedMerchants, total)
            : available + returnedMerchants;
        const carry = status.merchantCarry;
        status = Object.assign({}, status, {
            merchants: Object.assign({}, status.merchants, { available: nextAvailable }),
            maxTransport: Number.isSafeInteger(carry) && carry > 0 && Number.isSafeInteger(status.maxTransport)
                ? status.maxTransport + (nextAvailable - available) * carry
                : status.maxTransport
        });
    }
    return {
        snapshot: Object.assign({}, snapshot, {
            status: status,
            outgoing: outgoing,
            incoming: incoming,
            reconciledAtMs: nowMs
        }),
        changed: true
    };
}

/**
 * Earliest timestamp at which reconcileMarketTransportsSnapshot would change this snapshot.
 * @returns {number} Infinity when nothing is pending.
 */
function getNextMarketTransportEventAtMs(snapshot) {
    if (!snapshot || !Array.isArray(snapshot.outgoing) || !Array.isArray(snapshot.incoming)) return Infinity;
    let next = Infinity;
    if (canReconcileMarketOutgoing(snapshot)) {
        snapshot.outgoing.forEach(function (transport) {
            const merchants = Number(transport.merchants);
            if (transport.kind === 'delivery' && isMarketEventPending(snapshot, transport.arrivalAtMs) &&
                isMarketEventPending(snapshot, transport.returnAtMs)) {
                next = Math.min(next, transport.arrivalAtMs);
            } else if (transport.kind === 'return' && isMarketEventPending(snapshot, transport.returnAtMs) &&
                Number.isSafeInteger(merchants) && merchants > 0) {
                next = Math.min(next, transport.returnAtMs);
            }
        });
    }
    snapshot.incoming.forEach(function (transport) {
        if (Number.isFinite(transport.arrivalAtMs)) next = Math.min(next, transport.arrivalAtMs);
    });
    return next;
}

/**
 * Reconciles one village's stored snapshot in place, writing only when something changed.
 * @param {string|number} villageId
 * @param {number} [nowMs]
 * @returns {Object|null} The up-to-date snapshot.
 */
function reconcileVillageMarketTransports(villageId, nowMs) {
    const snapshot = bqGet(MARKET_TRANSPORTS_FIELD, villageId);
    const result = reconcileMarketTransportsSnapshot(snapshot, nowMs ?? marketNowMs());
    if (!result.changed) return snapshot;
    return storeMarketTransports(villageId, result.snapshot);
}

function getMarketKnownVillageIds() {
    const ids = new Set();
    if (game_data?.village?.id != null) ids.add(String(game_data.village.id));
    try {
        const villages = JSON.parse(localStorage.getItem('villages_info') || '[]');
        (Array.isArray(villages) ? villages : []).forEach(function (village) {
            const id = new URL(village.url, window.location.origin).searchParams.get('village');
            if (id) ids.add(String(id));
        });
    } catch (error) {
        // Falls back to the current village only.
    }
    return Array.from(ids);
}

function reconcileAllMarketTransports() {
    const nowMs = marketNowMs();
    marketReconcileRunning = true;
    try {
        getMarketKnownVillageIds().forEach(function (villageId) {
            try {
                reconcileVillageMarketTransports(villageId, nowMs);
            } catch (error) {
                console.warn('[TW Market] Failed to reconcile village ' + villageId, error);
            }
        });
    } finally {
        marketReconcileRunning = false;
    }
}

function scheduleMarketTransportsReconcile() {
    clearTimeout(marketReconcileTimer);
    const nowMs = marketNowMs();
    const nextEventAtMs = getMarketKnownVillageIds().reduce(function (earliest, villageId) {
        return Math.min(earliest, getNextMarketTransportEventAtMs(bqGet(MARKET_TRANSPORTS_FIELD, villageId)));
    }, Infinity);
    const delay = Math.min(
        MARKET_RECONCILE_MAX_DELAY_MS,
        Math.max(MARKET_RECONCILE_SLACK_MS, nextEventAtMs - nowMs + MARKET_RECONCILE_SLACK_MS)
    );
    marketReconcileTimer = setTimeout(function () {
        reconcileAllMarketTransports();
        scheduleMarketTransportsReconcile();
    }, delay);
}

/**
 * Keeps every stored market snapshot current from its own expected times: catches up now, then
 * re-arms a timer for the next arrival/return. Never fetches.
 */
function initMarketTransportsReconciler() {
    if (marketReconcilerStarted) return;
    marketReconcilerStarted = true;
    reconcileAllMarketTransports();
    scheduleMarketTransportsReconcile();
    if (typeof document !== 'undefined') {
        // Background tabs throttle timers, so catch up as soon as the tab is visible again.
        document.addEventListener('visibilitychange', function () {
            if (document.hidden) return;
            reconcileAllMarketTransports();
            scheduleMarketTransportsReconcile();
        });
    }
}

/**
 * Fetches and stores a village's market transport snapshot by delegating to pageFetchManager.js's
 * fetchMarketPage (shared with features/overview.js:getMarketInfo, dedupes concurrent requests
 * for the same village).
 * @param {string|number} villageId
 * @returns {Promise<void|null>} Resolves after storage, or null on failure.
 */
function fetchAndStoreVillageMarketTransports(villageId) {
    return fetchMarketPage(villageId).catch(function () {
        return null;
    });
}

/**
 * Reads the schedule rows (merchants, round trip, arrival, return) of a market confirmation form.
 * @param {Element} form - #market-confirm-form.
 * @returns {{merchants:number, roundTripDurationMs:number, arrivalAtMs:number, returnAtMs:number, arrivalText:string, returnText:string}|null}
 */
function parseMarketConfirmationSchedule(form) {
    const fields = Array.from(form.querySelectorAll('tr')).reduce(function (result, row) {
        const cells = Array.from(row.cells || []);
        if (cells.length < 2) return result;
        result[marketText(cells[0]).toLowerCase()] = marketText(cells[1]);
        return result;
    }, {});
    const read = function (pattern) {
        const label = Object.keys(fields).find(key => pattern.test(key));
        return label ? fields[label] : '';
    };
    const arrivalText = read(/^arrival:?$|^chegada:?$/);
    const returnText = read(/^return:?$|^retorno:?$/);
    const merchants = Number(read(/merchants (required|needed)|comerciantes necess[aá]rios/).replace(/\D/g, ''));
    const durationMatch = read(/duration.*round.?trip|round.?trip duration|dura[cç][aã]o \(ida e volta\)/)
        .match(/^(\d+):(\d{1,2}):(\d{2})$/);
    const roundTripDurationMs = durationMatch
        ? (Number(durationMatch[1]) * 3600 + Number(durationMatch[2]) * 60 + Number(durationMatch[3])) * 1000
        : null;
    const arrivalAtMs = marketTimestamp(arrivalText);
    const returnAtMs = marketTimestamp(returnText);
    if (!Number.isSafeInteger(merchants) || merchants < 1 || !roundTripDurationMs ||
        !Number.isFinite(arrivalAtMs) || !Number.isFinite(returnAtMs) || returnAtMs <= arrivalAtMs) {
        return null;
    }
    return {
        merchants: merchants,
        roundTripDurationMs: roundTripDurationMs,
        arrivalAtMs: arrivalAtMs,
        returnAtMs: returnAtMs,
        arrivalText: arrivalText,
        returnText: returnText
    };
}

function getMarketMerchantCarry(villageId) {
    const carry = bqGet(MARKET_TRANSPORTS_FIELD, villageId)?.status?.merchantCarry;
    return Number.isSafeInteger(carry) && carry > 0 ? carry : null;
}

/**
 * Flags a village's transport rows as possibly incomplete until the next real observation
 * (a fetched transports page replaces the whole record, which clears the flag).
 */
function markMarketTransportsStale(villageId, reason) {
    const snapshot = bqGet(MARKET_TRANSPORTS_FIELD, villageId);
    if (!snapshot || snapshot.transportsStale) return;
    storeMarketTransports(villageId, Object.assign({}, snapshot, {
        transportsStale: { sinceMs: marketNowMs(), reason: reason }
    }));
}

/**
 * Records a transport the user just started: an outgoing delivery on the sender and an incoming
 * row on the receiver, each only when that village already has a snapshot to extend.
 * A side whose village id is null (an offer's seller is known only by player) gets no snapshot update.
 * @param {{from:Object, to:Object, resources:Object, merchants:?number, arrivalAtMs:number, returnAtMs:number, arrivalText?:string, returnText?:string, estimated?:boolean}} transfer
 * @param {{adjustMerchants?:boolean}} [options] - false when the sender's merchant count is set elsewhere (page header, or already reserved by an offer).
 * @returns {boolean} Whether the sender's snapshot was updated.
 */
function recordMarketTransfer(transfer, options) {
    const fromId = transfer.from.id == null ? null : String(transfer.from.id);
    const toId = transfer.to.id == null ? null : String(transfer.to.id);
    if (fromId !== null && fromId === toId) return false;
    if (fromId !== null) reconcileVillageMarketTransports(fromId);
    if (toId !== null) reconcileVillageMarketTransports(toId);

    const merchants = Number.isSafeInteger(transfer.merchants) ? transfer.merchants : null;
    const resources = Object.assign({ wood: 0, stone: 0, iron: 0 }, transfer.resources);
    const rowBase = function (counterpart) {
        return Object.assign({
            villageId: counterpart.id == null ? null : String(counterpart.id),
            villageName: counterpart.name || null,
            coords: counterpart.coords || null,
            resources: resources,
            merchants: merchants,
            arrivalAtMs: transfer.arrivalAtMs,
            arrivalText: transfer.arrivalText || '',
            remainingText: ''
        }, counterpart.playerId ? { playerId: String(counterpart.playerId), playerName: counterpart.playerName || null } : {},
        transfer.estimated ? { estimated: true } : {});
    };

    let recorded = false;
    const source = fromId === null ? null : bqGet(MARKET_TRANSPORTS_FIELD, fromId);
    if (source && Array.isArray(source.outgoing)) {
        let status = source.status;
        if (options?.adjustMerchants !== false && merchants !== null && Number.isSafeInteger(status?.merchants?.available)) {
            const available = Math.max(0, status.merchants.available - merchants);
            const carry = status.merchantCarry;
            status = Object.assign({}, status, {
                merchants: Object.assign({}, status.merchants, { available: available }),
                maxTransport: Number.isSafeInteger(carry) && carry > 0 ? available * carry : status.maxTransport
            });
        }
        const outgoingRow = Object.assign(rowBase(transfer.to), {
            direction: 'outgoing',
            kind: 'delivery',
            returnAtMs: transfer.returnAtMs,
            returnText: transfer.returnText || ''
        });
        storeMarketTransports(fromId, Object.assign({}, source, {
            status: status,
            outgoing: source.outgoing.concat(outgoingRow)
        }));
        recorded = true;
    }

    const target = toId === null ? null : bqGet(MARKET_TRANSPORTS_FIELD, toId);
    if (target && Array.isArray(target.incoming)) {
        storeMarketTransports(toId, Object.assign({}, target, {
            incoming: target.incoming.concat(Object.assign(rowBase(transfer.from), { direction: 'incoming' }))
        }));
    }
    return recorded;
}

/**
 * Overwrites the merchant counts from the status bar of a market page the user has open.
 * Leaves transport rows untouched, so a village never observed before gets a status-only record.
 * @param {Document} doc
 * @param {string|number} villageId
 * @returns {boolean} Whether the page carried a readable status bar.
 */
function storeMarketStatusFromPage(doc, villageId) {
    const parsed = parseMarketTransportsStatus(doc, villageId);
    if (!Number.isSafeInteger(parsed.merchants.available)) return false;

    reconcileVillageMarketTransports(villageId);
    const snapshot = bqGet(MARKET_TRANSPORTS_FIELD, villageId) ||
        { schemaVersion: MARKET_TRANSPORTS_SCHEMA_VERSION, villageId: String(villageId) };
    storeMarketTransports(villageId, Object.assign({}, snapshot, {
        status: Object.assign({}, snapshot.status, {
            merchants: parsed.merchants,
            maxTransport: parsed.maxTransport,
            merchantCarry: parsed.merchantCarry
        }),
        statusSyncedAtMs: marketNowMs()
    }));
    return true;
}

function captureCurrentVillageMarketTransports() {
    const pageUrl = typeof document !== 'undefined' ? document.location.href : '';
    const isMarketTransportsPage = typeof game_data !== 'undefined' && game_data.screen === 'market' &&
        (game_data.mode === 'transports' || (pageUrl.includes('screen=market') && pageUrl.includes('mode=transports')));
    const villageId = game_data.village?.id;
    if (villageId == null) return;
    if (isMarketTransportsPage) {
        storeMarketTransports(villageId, parseMarketTransportsPage(document, villageId));
    }
}
