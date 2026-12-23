// Checks the website's number formatting (formatNum in index.html): Indian-style commas follow the currency.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const zeroDecimal = html.match(/const ZERO_DECIMAL = .*;/)[0];
const formatting = html.match(/\/\/ ── Formatting ──([\s\S]*?)function convert\(/)[1];
const formatNum = new Function(`${zeroDecimal}\n${formatting}\nreturn formatNum;`)();

// Runs the page's formatter as if the visitor's browser used another language.
function inBrowser(locale, run) {
    const original = Number.prototype.toLocaleString;
    Number.prototype.toLocaleString = function (locales, options) { return original.call(this, locales ?? locale, options); };
    try { return run(); } finally { Number.prototype.toLocaleString = original; }
}

for (const locale of ['en-US', 'en-CA', 'en-IN', 'de-DE', 'fr-FR', 'ar-EG']) {
    test(`every visitor sees the same numbers (${locale} browser)`, () => inBrowser(locale, () => {
        for (const code of ['INR', 'BDT']) {
            assert.equal(formatNum(12345678.9, code), '1,23,45,678.90');
            assert.equal(formatNum(123456, code), '1,23,456.00');
            assert.equal(formatNum(1234.5, code), '1,234.50');
        }
        for (const code of ['USD', 'EUR', 'PKR', 'LKR']) {
            assert.equal(formatNum(12345678.9, code), '12,345,678.90');
        }
        assert.equal(formatNum(12345678.9, 'JPY'), '12,345,679');
        assert.equal(formatNum(0, 'INR'), '0.00');
    }));
}

test('nothing on the page falls back to the browser language', () => {
    assert.doesNotMatch(html, /toLocale\w*\((\)|\[\]|undefined)/);
});
