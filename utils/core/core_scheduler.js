// Persisted-timeout scheduler: setTimeout wrappers that survive page reloads via localStorage.

var activeTimeouts = {};
// Maps a short handler name to a real function reference (see registerTimeoutHandler /
// setHandlerOnTimeOut) so persisted timers never need eval/new Function to survive a reload —
// those were found to be unreliable across some of Tampermonkey's execution contexts (CSP
// blocks them outright there).
var timeoutHandlers = {};

/**
 * Registers a function under a short name so persisted timers can call it by name later
 * (see setHandlerOnTimeOut), instead of serialising its source code for eval/new Function.
 * @param {string} name
 * @param {Function} fn
 */
function registerTimeoutHandler(name, fn) {
    timeoutHandlers[name] = fn;
}

/**
 * Schedules a function with a random extra delay to reduce bot patterns.
 * Persists the end time and serialised function to localStorage so the timeout
 * survives page reloads and can be restored by restoreTimeouts().
 * @param {string} id - Unique key for deduplication and storage.
 * @param {Function} func
 * @param {number} timeToRun - Base delay in milliseconds.
 * @param {number} [jitterMinMs=0] - Minimum random extra delay in milliseconds.
 * @param {number} [jitterMaxMs=180000] - Maximum random extra delay in milliseconds (default 3 min).
 */
function setFunctionOnTimeOut(id, func, timeToRun, jitterMinMs = 0, jitterMaxMs = 180000) {
    if (activeTimeouts[id]) {
        clearTimeout(activeTimeouts[id]);
    }

    // Narrower jitter range lets time-sensitive callers stay inside a tight window
    let randomExtraTime = jitterMinMs + Math.random() * (jitterMaxMs - jitterMinMs);
    let finalTimeToRun = Math.floor(timeToRun + randomExtraTime);

    let endTime = Math.floor(Date.now() + finalTimeToRun);
    localStorage.setItem('endTime_' + id, endTime);
    localStorage.setItem('function_' + id, func.toString());

    activeTimeouts[id] = setTimeout(() => {
        localStorage.removeItem('endTime_' + id);
        localStorage.removeItem('function_' + id);
        delete activeTimeouts[id];
        func();
    }, finalTimeToRun);
}

/**
 * Like setFunctionOnTimeOut, but for callers that need to bake arguments (e.g. a villageId) into
 * the persisted timer. Persists plain JSON {handlerName, args} instead of function source text —
 * restoreTimeouts() looks the handler up in timeoutHandlers and calls it directly, so no
 * eval/new Function is ever needed to survive a reload.
 * @param {string} id - Unique key for deduplication and storage.
 * @param {string} handlerName - Name registered via registerTimeoutHandler.
 * @param {Array} args - JSON-serialisable arguments to call the handler with.
 * @param {number} timeToRun - Base delay in milliseconds.
 * @param {number} [jitterMinMs=0] - Minimum random extra delay in milliseconds.
 * @param {number} [jitterMaxMs=180000] - Maximum random extra delay in milliseconds (default 3 min).
 */
function setHandlerOnTimeOut(id, handlerName, args, timeToRun, jitterMinMs = 0, jitterMaxMs = 180000) {
    if (activeTimeouts[id]) {
        clearTimeout(activeTimeouts[id]);
    }

    let randomExtraTime = jitterMinMs + Math.random() * (jitterMaxMs - jitterMinMs);
    let finalTimeToRun = Math.floor(timeToRun + randomExtraTime);

    let endTime = Math.floor(Date.now() + finalTimeToRun);
    localStorage.setItem('endTime_' + id, endTime);
    localStorage.setItem('handler_' + id, JSON.stringify({ handlerName, args }));

    activeTimeouts[id] = setTimeout(() => {
        // Another tab may have already run or rescheduled this timer.
        if (localStorage.getItem('endTime_' + id) !== String(endTime)) {
            delete activeTimeouts[id];
            return;
        }
        localStorage.removeItem('endTime_' + id);
        localStorage.removeItem('handler_' + id);
        delete activeTimeouts[id];
        const handler = timeoutHandlers[handlerName];
        if (handler) handler(...args);
        else console.error('[TW] No timeout handler registered for "' + handlerName + '"');
    }, finalTimeToRun);
}

/**
 * Re-schedules any pending timeouts stored in localStorage by setFunctionOnTimeOut or
 * setHandlerOnTimeOut. If a timeout has already elapsed, it's executed immediately.
 * Handler-based entries (JSON) are dispatched directly; legacy function-source entries still
 * fall back to eval for backward compatibility with older persisted timers.
 */
function restoreTimeouts() {
    // Snapshot the keys: claiming an entry removes keys from localStorage while we iterate.
    Object.keys(localStorage).filter(key => key.startsWith('endTime_')).forEach(function (key) {
        const id = key.replace('endTime_', '');
        const endTime = localStorage.getItem(key);
        const remainingTime = parseInt(endTime) - Date.now();

        // Removes the persisted keys BEFORE running, so a run that reschedules under the same id
        // isn't wiped afterwards, and another tab can't claim the same entry.
        const claimAndRun = function () {
            if (localStorage.getItem('endTime_' + id) !== endTime) return;
            const handlerRaw = localStorage.getItem('handler_' + id);
            const functionSource = localStorage.getItem('function_' + id);
            localStorage.removeItem('endTime_' + id);
            localStorage.removeItem('handler_' + id);
            localStorage.removeItem('function_' + id);
            delete activeTimeouts[id];

            if (handlerRaw) {
                try {
                    const parsed = JSON.parse(handlerRaw);
                    const handler = timeoutHandlers[parsed.handlerName];
                    if (handler) handler(...parsed.args);
                    else console.error('[TW] No timeout handler registered for "' + parsed.handlerName + '" (restore)');
                } catch (e) {
                    console.error('[TW] Failed to restore handler-based timeout ' + id, e);
                }
            } else if (functionSource) {
                eval('(' + functionSource + ')();');
            }
        };

        if (remainingTime > 0) {
            // Registered so a later schedule under the same id replaces this timer.
            if (activeTimeouts[id]) clearTimeout(activeTimeouts[id]);
            activeTimeouts[id] = setTimeout(claimAndRun, remainingTime);
        } else {
            claimAndRun();
        }
    });
}
