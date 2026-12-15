// Shared TWStats history extraction and cross-domain storage.
// The userscript @include and @connect metadata must also match this domain.
var TWSTATS_DOMAIN = 'twstats.com';
var TWSTATS_HISTORY_DAYS = 30;

function isTWStatsPage(hostname) {
    var host = (hostname === undefined ? location.hostname : hostname).toLowerCase();
    return host === TWSTATS_DOMAIN || host.endsWith('.' + TWSTATS_DOMAIN);
}

function getTWStatsHistoryStorageKey(market, world, playerId) {
    return 'twpf_twstats_history_' + market + '_' + world + '_' + playerId;
}

function sanitizeTWStatsHistoryTable(source, historyUrl) {
    if (!source) throw new Error('TWStats history table not found');
    var rows = Array.from(source.querySelectorAll('tr'));
    if (!rows.length || rows[0].querySelectorAll('th').length !== 9) {
        throw new Error('Unexpected TWStats history columns');
    }

    var table = document.createElement('table');
    table.className = 'vis';
    var body = document.createElement('tbody');
    table.appendChild(body);
    var allowedTags = ['TR', 'TH', 'TD', 'SPAN', 'A'];
    var sourceUrl = new URL(historyUrl);

    function copyElement(element) {
        if (!allowedTags.includes(element.tagName)) {
            return document.createTextNode(element.textContent);
        }
        var copy = document.createElement(element.tagName.toLowerCase());
        var title = element.getAttribute('title');
        if (title) copy.setAttribute('title', title);
        if (element.tagName === 'SPAN' && ['g', 'r', 'o', 'tooltip'].includes(element.className)) {
            copy.className = element.className;
        }
        if (element.tagName === 'A' && element.hasAttribute('href')) {
            try {
                var href = new URL(element.getAttribute('href'), sourceUrl);
                if (href.protocol === 'https:' && href.hostname === sourceUrl.hostname) {
                    copy.href = href.href;
                    copy.target = '_blank';
                    copy.rel = 'noopener noreferrer';
                }
            } catch (error) {
                console.warn('[TWStats] Invalid history link:', error.message);
            }
        }
        Array.from(element.childNodes).forEach(function (child) {
            if (child.nodeType === 3) copy.appendChild(document.createTextNode(child.nodeValue));
            else if (child.nodeType === 1) copy.appendChild(copyElement(child));
        });
        return copy;
    }

    body.appendChild(copyElement(rows[0]));
    var cutoff = new Date();
    cutoff.setUTCHours(0, 0, 0, 0);
    cutoff.setUTCDate(cutoff.getUTCDate() - (TWSTATS_HISTORY_DAYS - 1));
    var validRows = 0;
    rows.slice(1).forEach(function (row) {
        var cells = row.querySelectorAll('td');
        var dateText = cells[0] && cells[0].textContent.trim();
        if (cells.length !== 9 || !/^\d{4}-\d{2}-\d{2}$/.test(dateText)) {
            throw new Error('Unexpected TWStats history row');
        }
        var date = new Date(dateText + 'T00:00:00Z');
        if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== dateText) {
            throw new Error('Invalid TWStats history date');
        }
        if (date >= cutoff) {
            body.appendChild(copyElement(row));
            validRows++;
        }
    });
    if (!validRows) throw new Error('No recent TWStats history rows');
    return table;
}

function extractTWStatsHistoryPage(pageUrl) {
    var url = new URL(pageUrl || location.href);
    var hostname = url.hostname.toLowerCase();
    var suffix = '.' + TWSTATS_DOMAIN;
    var market = hostname.endsWith(suffix) ? hostname.slice(0, -suffix.length) : '';
    var world = url.pathname.match(/^\/([a-z]+\d+)\/index\.php$/i);
    var playerId = url.searchParams.get('id');
    if (!isTWStatsPage(hostname) || !/^[a-z]+$/.test(market) || !world || !/^\d+$/.test(playerId || '') ||
        url.searchParams.get('page') !== 'player' ||
        url.searchParams.get('tab') !== 'history' ||
        url.searchParams.get('view') !== 'daily' ||
        url.searchParams.get('twpf_update') !== '1' ||
        world[1].toLowerCase().replace(/\d+$/, '') !== market) return;

    // Cloudflare may serve its challenge at the requested URL before the actual page.
    if (!document.querySelector('table#history') && /just a moment/i.test(document.title)) return;
    var message = document.createElement('div');
    message.style.cssText = 'padding:12px;background:#fff3cd;color:#222;text-align:center;';
    var saved = false;
    var sharedKey = getTWStatsHistoryStorageKey(market, world[1].toLowerCase(), playerId);
    var requestId = url.searchParams.get('twpf_request');
    try {
        var table = sanitizeTWStatsHistoryTable(document.querySelector('table#history'), url.href);
        GM_setValue(sharedKey, {
            timestamp: Date.now(),
            html: table.outerHTML,
            requestId: requestId
        });
        saved = true;
        message.textContent = t('playerProfile.manualSuccess');
    } catch (error) {
        console.warn('[TWStats] Manual history extraction failed:', error);
        message.textContent = t('playerProfile.manualFailed');
        if (requestId) {
            try {
                GM_setValue(sharedKey + '_status', { requestId: requestId, status: 'failed' });
            } catch (statusError) {
                console.warn('[TWStats] Could not report manual update failure:', statusError);
            }
        }
    }
    document.body.prepend(message);
    if (saved) {
        try {
            window.close();
        } catch (error) {
            console.warn('[TWStats] Could not close the update tab:', error);
        }
    }
}
