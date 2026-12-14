import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { chromium, launch } from './browser.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const WORKSPACE = '/home/hermes/.hermes/cache/scratch/lundodle-preview-output/workspace';
const skip = !existsSync(resolve(WORKSPACE, '.lundodle-unreleased-preview.json')) ? 'external preview workspace is unavailable' : !chromium ? 'playwright is not installed' : false;
let browser;
let child;
let base;
let requests = [];

async function port() {
  return await new Promise((resolvePort) => {
    const server = createServer();
    server.listen(0, '127.0.0.1', () => {
      const selected = server.address().port;
      server.close(() => resolvePort(selected));
    });
  });
}

before(async () => {
  if (skip) return;
  browser = await launch();
  const selected = await port();
  base = `http://127.0.0.1:${selected}`;
  child = spawn(process.execPath, [resolve(ROOT, 'scripts/landmark-review.mjs'), 'serve', '--city', 'lund', '--workspace', WORKSPACE, '--port', String(selected)], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  await new Promise((resolveReady, reject) => {
    const timer = setTimeout(() => reject(new Error(output)), 10000);
    const take = (chunk) => { output += chunk; if (output.includes(base)) { clearTimeout(timer); resolveReady(); } };
    child.stdout.on('data', take); child.stderr.on('data', take); child.once('exit', (code) => reject(new Error(`server exited ${code}: ${output}`)));
  });
});

after(async () => {
  await browser?.close();
  if (child) { child.kill('SIGTERM'); await new Promise((resolveExit) => child.once('exit', resolveExit)); }
});

test('browser reviews the first ten Lund landmarks locally and downloads evidence', { skip, timeout: 60000 }, async () => {
  const page = await browser.newPage();
  await page.setViewportSize({ width: 1440, height: 900 });
  page.on('request', (request) => requests.push({ url: request.url(), range: request.headers().range ?? null }));
  await page.goto(base, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-record-name]');
  requests.length = 0;
  await page.locator('[data-record-index="9"]').focus();
  assert.equal(await page.locator('[data-record-index="9"]').evaluate((node) => node === document.activeElement), true);
  const deadline = Date.now() + 5000;
  let mapRanges = [];
  do {
    mapRanges = requests.filter(({ url, range }) => new URL(url).pathname === '/map.pmtiles' && range).map(({ range }) => range);
    if (new Set(mapRanges).size > 1) break;
    await page.waitForTimeout(50);
  } while (Date.now() < deadline);
  assert.equal(new Set(mapRanges).size > 1, true, `expected PMTiles tile ranges beyond the header, received: ${mapRanges.join(', ')}`);
  const mapImage = await page.locator('#map canvas').screenshot();
  assert.equal(mapImage.length > 500000, true, `expected rendered basemap pixels, screenshot was ${mapImage.length} bytes`);
  assert.deepEqual(await page.locator('[data-record-name]').evaluateAll((nodes) => nodes.map((node) => node.textContent.replace(/^\d+\.\s*/, ''))), ['Lunds domkyrka', 'Stortorget', 'Clemenstorget', 'Bantorget', 'Lundagård', 'Stadsparken', 'Botaniska trädgården', 'Kulturen', 'Historiska museet', 'Skissernas Museum']);
  assert.equal(await page.locator('#export').isDisabled(), true);
  assert.equal(await page.locator('#map canvas').count() > 0, true);
  const firstFacts = await page.locator('[data-record-index="0"] .facts').innerText();
  for (const text of ['Koordinat', 'Förhandsvisningspunkt', 'Attributionstext', 'Licens', 'Placering']) assert.match(firstFacts, new RegExp(text));
  assert.equal(await page.locator('[data-record-index="0"] .links a').filter({ hasText: 'Attributionslänk' }).count(), 1);
  assert.match(await page.locator('#map-key').innerText(), /Geometri.*Representativ punkt/s);
  assert.equal(requests.every(({ url }) => new URL(url).origin === base), true, requests.map(({ url }) => url).join('\n'));
  assert.equal(requests.some(({ url }) => /city\.json|pending\.json|landmark-review\.json|quiz-all\.json/.test(url)), false, requests.map(({ url }) => url).join('\n'));

  await page.locator('#reviewer').fill('Albin');
  await page.locator('#review-date').fill('2026-12-14');
  for (let index = 0; index < 10; index++) {
    const checkboxes = page.locator(`[data-record-index="${index}"] input[type=checkbox]`);
    for (let check = 0; check < 7; check++) await checkboxes.nth(check).check();
    await page.locator(`[data-record-index="${index}"] input[value=approved]`).check();
  }
  assert.equal(await page.locator('#export').isEnabled(), true);
  await page.locator('[data-record-index="0"] input[value=rejected]').check();
  assert.equal(await page.locator('#export').isDisabled(), true);
  await page.locator('[data-record-index="0"] input[type=checkbox]').first().uncheck();
  assert.equal(await page.locator('#export').isDisabled(), true);
  await page.locator('[data-record-index="0"] textarea').fill('Identitetskällan behöver följas upp.');
  assert.equal(await page.locator('#export').isEnabled(), true);
  const key = await page.evaluate(() => Object.keys(localStorage).find((item) => item.startsWith('lundodle:landmark-review:draft:')));
  assert.match(key, /^lundodle:landmark-review:draft:[0-9a-f]{64}$/);
  await page.reload({ waitUntil: 'networkidle' });
  assert.equal(await page.locator('#reviewer').inputValue(), 'Albin');
  assert.equal(await page.locator('[data-record-index="0"] input[value=rejected]').isChecked(), true);
  assert.equal(await page.locator('[data-record-index="0"] textarea').inputValue(), 'Identitetskällan behöver följas upp.');
  assert.equal(await page.locator('#export').isEnabled(), true);
  await page.evaluate((storageKey) => localStorage.setItem(storageKey, JSON.stringify({ reviewer: {}, reviewDate: [], decisions: [{ checks: null }] })), key);
  await page.reload({ waitUntil: 'networkidle' });
  assert.equal(await page.locator('#reviewer').inputValue(), '');
  assert.equal(await page.locator('#export').isDisabled(), true);
  await page.locator('#reviewer').fill('Albin');
  await page.locator('#review-date').fill('2026-12-14');
  for (let index = 0; index < 10; index++) {
    const checkboxes = page.locator(`[data-record-index="${index}"] input[type=checkbox]`);
    for (let check = 0; check < 7; check++) await checkboxes.nth(check).check();
    await page.locator(`[data-record-index="${index}"] input[value=approved]`).check();
  }
  const downloadPromise = page.waitForEvent('download');
  await page.locator('#export').click();
  const download = await downloadPromise;
  assert.match(download.suggestedFilename(), /^lund-landmark-review-1-10-2026-12-14\.json$/);
  await page.close();
});
