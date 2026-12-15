// Mass Attack Planner time helpers: server-time formatting and arrival parsing.

// style 'input' = yyyy-mm-dd hh:mm:ss, otherwise dd/mm/yyyy hh:mm:ss; optionally include milliseconds.
function formatMassAttackPlannerTime(epochMs, style, includeMilliseconds) {
    const date = new Date(epochMs + serverTimezoneOffsetMs);
    const pad = value => String(value).padStart(2, '0');
    const milliseconds = includeMilliseconds ? `.${String(date.getUTCMilliseconds()).padStart(3, '0')}` : '';
    const time = `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}${milliseconds}`;
    const day = style === 'input'
        ? `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`
        : `${pad(date.getUTCDate())}/${pad(date.getUTCMonth() + 1)}/${date.getUTCFullYear()}`;
    return `${day} ${time}`;
}

function parseMassAttackPlannerArrival(text) {
    const match = String(text || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/);
    if (!match) return null;
    const [year, month, day, hour, minute] = match.slice(1, 6).map(Number);
    const second = Number(match[6] || 0);
    if (hour > 23 || minute > 59 || second > 59) return null;
    const milliseconds = Number((match[7] || '').padEnd(3, '0'));
    const utcMs = Date.UTC(year, month - 1, day, hour, minute, second, milliseconds);
    const check = new Date(utcMs);
    if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
    return utcMs - serverTimezoneOffsetMs;
}
