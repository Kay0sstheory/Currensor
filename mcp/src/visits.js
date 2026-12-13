// Counts website visits by day and by the site that sent the visitor. No cookies, addresses or identifiers.
import { clientFromUserAgent } from './usage.js';

const WEBSITE = 'https://kay0sstheory.github.io';
const SITE_NAME = /^[a-z0-9-]+(\.[a-z0-9-]+)*$/;
const INCREMENT_SQL = `INSERT INTO daily_visits (day, source, count) VALUES (?, ?, 1)
ON CONFLICT (day, source) DO UPDATE SET count = count + 1`;

function visitSource(text) {
    const source = text.trim().toLowerCase().replace(/^www\./, '');
    if (!source) return 'direct';
    return source.length <= 60 && SITE_NAME.test(source) ? source : 'other';
}

export async function recordVisit(request, database) {
    if (request.headers.get('Origin') !== WEBSITE) return;
    if (clientFromUserAgent(request.headers.get('User-Agent')) === 'robot') return;
    try {
        const source = visitSource(await request.text());
        await database.prepare(INCREMENT_SQL).bind(new Date().toISOString().slice(0, 10), source).run();
    } catch (error) {
        console.error('visit counter failed:', error.message);
    }
}
