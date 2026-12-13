// Hourly USD rates from Open Exchange Rates, fetched on a timer and kept in storage.
// The free plan allows 1,000 requests a month, so only the scheduled job ever calls it;
// visitors read the stored copy, never the feed.
const STORE_KEY = 'latest';
// Three missed hours in a row means the hourly feed is in trouble; the daily feeds take over.
export const MAX_AGE_MS = 3 * 60 * 60 * 1000;

export function parseOpenExchangeRates(data) {
    if (data?.base !== 'USD') throw new Error(`hourly feed is not priced in USD (base ${data?.base})`);
    const rates = data.rates || {};
    if (Object.keys(rates).length === 0) throw new Error('hourly feed returned no rates');
    for (const [code, value] of Object.entries(rates)) {
        if (!(typeof value === 'number' && value > 0)) throw new Error(`hourly feed has an unusable rate for ${code}`);
    }
    return { rates, updated: new Date(data.timestamp * 1000).toISOString(), source: 'openexchangerates.org' };
}

export async function fetchOpenExchangeRates(appId) {
    if (!appId) throw new Error('OXR_APP_ID is not set');
    const response = await fetch(`https://openexchangerates.org/api/latest.json?app_id=${appId}`);
    if (!response.ok) throw new Error(`hourly feed returned ${response.status}`);
    return response.json();
}

// The hourly feed carries stale rates for a few currencies (South Sudan was off 47 times) and lacks
// others, so a currency it misses or disagrees on this much takes the daily feed's rate.
const MAX_GAP = 0.1;

export function checkAgainstDaily(hourly, daily) {
    const rates = {};
    const dailyCodes = [];
    for (const [code, dailyRate] of Object.entries(daily.rates)) {
        const hourlyRate = hourly.rates[code];
        const trusted = hourlyRate && Math.abs(hourlyRate / dailyRate - 1) <= MAX_GAP;
        rates[code] = trusted ? hourlyRate : dailyRate;
        if (!trusted) dailyCodes.push(code);
    }
    return { ...hourly, rates, daily: { codes: dailyCodes, updated: daily.updated, source: daily.source } };
}

// If either feed fails nothing is saved; the stored copy ages out and readers go to the daily feeds.
export async function refreshStoredRates({ fetchHourly, fetchDaily, store }) {
    const checked = checkAgainstDaily(parseOpenExchangeRates(await fetchHourly()), await fetchDaily());
    await store.put(STORE_KEY, JSON.stringify(checked));
    return checked;
}

export async function readRates({ store, now = Date.now(), fallback }) {
    const saved = await store.get(STORE_KEY).catch(() => null);
    if (saved) {
        const stored = JSON.parse(saved);
        if (now - Date.parse(stored.updated) <= MAX_AGE_MS) return stored;
    }
    return fallback();
}
