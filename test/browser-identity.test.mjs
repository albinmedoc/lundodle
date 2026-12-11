import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { chromium, launch, serve } from './browser.mjs';

const NEEDED = ['build/malmo/style.json', 'build/malmo/data/quiz.json', '.cache/malmo/map.pmtiles', 'src/app/vendor/maplibre-gl.mjs'];
const missing = NEEDED.filter((path) => !existsSync(path));
const skip = !chromium ? 'playwright is not installed' : missing.length ? `missing: ${missing.join(', ')}` : false;
const PORT = 13500 + process.pid % 500;
const BASE_URL = `http://127.0.0.1:${PORT}/`;
let server;
let browser;

before(async () => {
  if (skip) return;
  server = await serve(PORT);
  browser = await launch();
});

after(async () => {
  await browser?.close();
  server?.kill();
});

async function failedPage({ html, quiz }) {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const page = await context.newPage();
  const requests = [];
  page.on('request', (request) => requests.push(new URL(request.url()).pathname));
  if (html) {
    await page.route(BASE_URL, async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, body: html(await response.text()) });
    });
  }
  if (quiz) {
    await page.route(`${BASE_URL}data/quiz.json`, async (route) => {
      const response = await route.fetch();
      const body = JSON.parse(await response.text());
      await route.fulfill({ response, json: quiz(body) });
    });
  }
  await page.goto(BASE_URL);
  await page.waitForSelector('#boot.failed', { timeout: 60000 });
  return { context, page, requests };
}

for (const [label, html] of [
  ['missing bootstrap identity', (body) => body.replace(' data-city-id="malmo"', '')],
  ['malformed bootstrap identity', (body) => body.replace('data-storage-namespace="malmodle"', 'data-storage-namespace="MALMODLE"')],
  ['control bootstrap identity', (body) => body.replace('data-city-id="malmo"', `data-city-id="malmo${String.fromCharCode(0x1f)}"`)],
  ['bidi bootstrap identity', (body) => body.replace('data-city-id="malmo"', `data-city-id="malmo${String.fromCodePoint(0x202e)}"`)],
  ['zero-width bootstrap identity', (body) => body.replace('data-city-id="malmo"', `data-city-id="malmo${String.fromCodePoint(0x200b)}"`)],
]) {
  test(`${label} displays the standard question failure before map work`, { skip }, async () => {
    const { context, page, requests } = await failedPage({ html });
    try {
      assert.equal(await page.locator('#boot').getAttribute('class'), 'failed');
      assert.match(await page.textContent('#bootmsg'), /^Frågorna kunde inte laddas\./);
      assert.equal(requests.includes('/map.pmtiles'), false);
    } finally {
      await context.close();
    }
  });
}

test('valid bootstrap and quiz identity mismatch fails visibly without assigning round.city', { skip }, async () => {
  const { context, page } = await failedPage({ quiz: (body) => ({ ...body, city: { ...body.city, storageNamespace: 'other' } }) });
  try {
    assert.equal(await page.locator('#boot').getAttribute('class'), 'failed');
    assert.match(await page.textContent('#bootmsg'), /^Frågorna kunde inte laddas\. Sidans stadsidentitet stämmer inte med frågorna/);
    assert.equal(await page.evaluate(async () => (await import('/round.mjs')).round.city), undefined);
  } finally {
    await context.close();
  }
});
