import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleMcpPost } from '../src/worker.js';
import { getUsdRates } from '../src/rates.js';

const fakeRates = async () => ({ rates: { USD: 1, EUR: 0.889, INR: 96.37 }, updated: '2026-10-02T00:00:00.000Z', source: 'test' });
const post = (body, rates = fakeRates) =>
    handleMcpPost(new Request('https://x/mcp', { method: 'POST', body: JSON.stringify(body) }), rates);

test('falls back to the second rate feed when the first fails', async () => {
    const result = await getUsdRates([async () => { throw new Error('down'); }, fakeRates]);
    assert.equal(result.source, 'test');
});

test('reports both feed failures when neither works', async () => {
    const failing = async () => { throw new Error('down'); };
    await assert.rejects(getUsdRates([failing, failing]), /Both rate feeds are unavailable/);
});

test('tool call returns readable text plus the card data', async () => {
    const reply = await (await post({ jsonrpc: '2.0', id: 1, method: 'tools/call',
        params: { name: 'convert_currency', arguments: { amount: 100, from: 'USD', to: ['INR'] } } })).json();
    assert.match(reply.result.content[0].text, /100\.00 USD = 9,637\.00 INR/);
    assert.equal(reply.result.structuredContent.results[0].code, 'INR');
    assert.equal(reply.result._meta.ui.resourceUri, 'ui://currensor/card.html');
});

test('a bad currency comes back as a tool error the model can read, not a crash', async () => {
    const reply = await (await post({ jsonrpc: '2.0', id: 2, method: 'tools/call',
        params: { name: 'convert_currency', arguments: { from: 'USD', to: ['ZZZ'] } } })).json();
    assert.equal(reply.result.isError, true);
    assert.match(reply.result.content[0].text, /Unknown currency: ZZZ/);
});

test('notifications are accepted with no reply body', async () => {
    const response = await post({ jsonrpc: '2.0', method: 'notifications/initialized' });
    assert.equal(response.status, 202);
});

test('the card is served as an MCP Apps resource', async () => {
    const reply = await (await post({ jsonrpc: '2.0', id: 3, method: 'resources/read', params: { uri: 'ui://currensor/card.html' } })).json();
    assert.equal(reply.result.contents[0].mimeType, 'text/html;profile=mcp-app');
    assert.match(reply.result.contents[0].text, /ui\/initialize/);
});

test('every tool result carries each field its declared output schema requires', async () => {
    const list = await (await post({ jsonrpc: '2.0', id: 4, method: 'tools/list' })).json();
    const schema = list.result.tools[0].outputSchema;
    const reply = await (await post({ jsonrpc: '2.0', id: 5, method: 'tools/call',
        params: { name: 'convert_currency', arguments: { amount: 5, from: 'EUR', to: ['USD', 'INR'] } } })).json();
    const data = reply.result.structuredContent;
    for (const field of schema.required) assert.ok(field in data, `missing ${field}`);
    for (const row of data.results) {
        for (const field of schema.properties.results.items.required) assert.ok(field in row, `row missing ${field}`);
    }
});

test('connections and successful conversions are reported for counting, failures are not', async () => {
    const seen = [];
    const send = body => handleMcpPost(new Request('https://x/mcp', { method: 'POST', body: JSON.stringify(body) }), fakeRates, u => seen.push(u));
    await send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
    await send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'convert_currency', arguments: { from: 'usd', to: ['inr'] } } });
    await send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'convert_currency', arguments: { from: 'USD', to: ['ZZZ'] } } });
    assert.deepEqual(seen, [{ event: 'connect' }, { event: 'convert', from: 'USD', to: ['INR'] }]);
});

const worker = (await import('../src/worker.js')).default;
const visit = (accept, path = '/mcp') =>
    worker.fetch(new Request(`https://x${path}`, { headers: { Accept: accept } }), {}, { waitUntil() {} });

test('someone opening the connector link in a browser gets a page pointing to the web app', async () => {
    const response = await visit('text/html,application/xhtml+xml,*/*;q=0.8');
    assert.equal(response.status, 200);
    assert.match(response.headers.get('Content-Type'), /text\/html/);
    const page = await response.text();
    assert.match(page, /kay0sstheory\.github\.io\/Currensor/);
    assert.match(page, /Add custom connector/);
});

test('an AI app asking the connector for a stream is still told only POST works', async () => {
    const response = await visit('text/event-stream');
    assert.equal(response.status, 405);
});

// The store listing promises hourly rates, so the live server must read the hourly copy first.
const convertLive = async (env, to = 'EUR') => {
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'convert_currency', arguments: { amount: 100, from: 'USD', to: [to] } } });
    const response = await worker.fetch(new Request('https://x/mcp', { method: 'POST', body }), env, { waitUntil() {} });
    return (await response.json()).result.structuredContent;
};
const withDailyFeed = async run => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = async () => Response.json({ result: 'success', rates: { USD: 1, EUR: 0.5 }, time_last_update_unix: 1790000000 });
    try { return await run(); } finally { globalThis.fetch = realFetch; }
};
const storeHolding = updated => ({ get: async () => JSON.stringify({
    rates: { USD: 1, EUR: 0.9, SSP: 6000 }, updated, source: 'openexchangerates.org',
    daily: { codes: ['SSP'], updated: '2026-12-13T00:02:32.000Z', source: 'open.er-api.com' },
}) });

test('live conversions use the stored hourly rates', async () => {
    const result = await withDailyFeed(() => convertLive({ RATES: storeHolding(new Date().toISOString()) }));
    assert.equal(result.source, 'openexchangerates.org');
    assert.equal(result.results[0].value, 90);
});

test('a conversion using a daily-only rate says so in its date and source', async () => {
    const result = await withDailyFeed(() => convertLive({ RATES: storeHolding(new Date().toISOString()) }, 'SSP'));
    assert.equal(result.source, 'open.er-api.com');
    assert.equal(result.updated, '2026-12-13T00:02:32.000Z');
});

test('live conversions fall back to the daily feed when the hourly copy is old', async () => {
    const result = await withDailyFeed(() => convertLive({ RATES: storeHolding('2026-01-01T00:00:00.000Z') }));
    assert.equal(result.source, 'open.er-api.com');
    assert.equal(result.results[0].value, 50);
});

test('live conversions fall back to the daily feed when the hourly storage fails', async () => {
    const result = await withDailyFeed(() => convertLive({ RATES: { get: async () => { throw new Error('storage down'); } } }));
    assert.equal(result.source, 'open.er-api.com');
});

test('the card credits the backup rate supplier with a link', async () => {
    const reply = await (await post({ jsonrpc: '2.0', id: 9, method: 'resources/read', params: { uri: 'ui://currensor/card.html' } })).json();
    const html = reply.result.contents[0].text;
    assert.match(html, /<a [^>]*href="https:\/\/www\.exchangerate-api\.com"[^>]*>Rates By Exchange Rate API<\/a>/);
    assert.match(html, /ui\/open-link/);
});
