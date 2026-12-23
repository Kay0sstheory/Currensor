// Checks the website's number formatting (formatNum in index.html): Indian-style commas follow the currency.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const zeroDecimal = html.match(/const ZERO_DECIMAL = .*;/)[0];
const formatting = html.match(/\/\/ ── Formatting ──([\s\S]*?)function convert\(/)[1];
const formatNum = new Function(`${zeroDecimal}\n${formatting}\nreturn formatNum;`)();

test('rupees and taka use lakh and crore commas in a US or Canadian browser', () => {
    for (const locale of ['en-US', 'en-CA']) {
        for (const code of ['INR', 'BDT']) {
            assert.equal(formatNum(12345678.9, code, locale), '1,23,45,678.90');
            assert.equal(formatNum(123456, code, locale), '1,23,456.00');
            assert.equal(formatNum(1234.5, code, locale), '1,234.50');
            assert.equal(formatNum(999.99, code, locale), '999.99');
            assert.equal(formatNum(99999.999, code, locale), '1,00,000.00');
        }
    }
});

test('rupees keep the separators the reader is used to', () => {
    assert.equal(formatNum(12345678.9, 'INR', 'de-DE'), '1.23.45.678,90');
    assert.equal(formatNum(12345678.9, 'INR', 'en-IN'), '1,23,45,678.90');
});

test('other currencies keep the usual commas and yen stays whole', () => {
    for (const code of ['USD', 'EUR', 'PKR', 'LKR']) {
        assert.equal(formatNum(12345678.9, code, 'en-US'), '12,345,678.90');
    }
    assert.equal(formatNum(12345678.9, 'JPY', 'en-US'), '12,345,679');
    assert.equal(formatNum(0, 'INR', 'en-US'), '0.00');
});
