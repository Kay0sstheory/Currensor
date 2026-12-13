import { test } from 'node:test';
import assert from 'node:assert/strict';
import ratesWorker from '../src/rates-worker.js';

const SITE = 'https://kay0sstheory.github.io';
const BROWSER = 'Mozilla/5.0 (Macintosh) Safari/605';

async function visit(source, { origin = SITE, agent = BROWSER, database } = {}) {
    const saved = [];
    const USAGE = database || { prepare: () => ({ bind: (...values) => ({ run: async () => saved.push(values) }) }) };
    const request = new Request('https://x/visit', { method: 'POST', body: source, headers: { Origin: origin, 'User-Agent': agent } });
    const response = await ratesWorker.fetch(request, { USAGE });
    return { saved, status: response.status };
}

test('a visit saves only the day and the site it came from', async () => {
    const { saved, status } = await visit('www.google.com');
    assert.equal(status, 204);
    assert.equal(saved.length, 1);
    assert.deepEqual(saved[0], [new Date().toISOString().slice(0, 10), 'google.com']);
});

test('a visit with no sender counts as direct', async () => {
    assert.equal((await visit('')).saved[0][1], 'direct');
});

test('anything that is not a plain site name is saved as other', async () => {
    assert.equal((await visit('https://a.com/?email=me@x.com')).saved[0][1], 'other');
    assert.equal((await visit('a'.repeat(500))).saved[0][1], 'other');
});

test('robots and other websites are not counted', async () => {
    assert.equal((await visit('google.com', { agent: 'Googlebot/2.1' })).saved.length, 0);
    assert.equal((await visit('google.com', { origin: 'https://elsewhere.com' })).saved.length, 0);
});

test('a counter failure never reaches the visitor', async () => {
    const database = { prepare: () => { throw new Error('down'); } };
    assert.equal((await visit('google.com', { database })).status, 204);
});
