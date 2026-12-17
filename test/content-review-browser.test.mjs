import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { chromium, launch } from './browser.mjs';
import { contentReviewFixture } from './support/content-review-fixture.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const skip = !chromium ? 'playwright is not installed' : false;
let browser;
async function port() {
  return await new Promise((resolvePort) => { const server = createServer(); server.listen(0, '127.0.0.1', () => { const selected = server.address().port; server.close(() => resolvePort(selected)); }); });
}
async function start(kind, fixture) {
  const selected = await port(); const base = `http://127.0.0.1:${selected}`;
  const child = spawn(process.execPath, [join(ROOT, 'scripts/content-review.mjs'), 'serve', '--kind', kind, '--city', 'lund', '--workspace', fixture.workspace, '--root', fixture.controller, '--limit', '1', '--port', String(selected)], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  await new Promise((resolveReady, reject) => { const timer = setTimeout(() => reject(new Error(output)), 10000); const take = (chunk) => { output += chunk; if (output.includes(base)) { clearTimeout(timer); resolveReady(); } }; child.stdout.on('data', take); child.stderr.on('data', take); child.once('exit', (code) => reject(new Error(`server exited ${code}: ${output}`))); });
  return { base, child };
}
before(async () => { if (!skip) browser = await launch(); });
after(async () => { await browser?.close(); });

test('forced browser fixture reviews areas and streets with safe evidence, map overlays, drafts, and downloads', { skip, timeout: 60000 }, async () => {
  for (const kind of ['area', 'street']) {
    const fixture = contentReviewFixture({ browserAssets: true }); const requests = []; const { base, child } = await start(kind, fixture); const page = await browser.newPage({ acceptDownloads: true });
    try {
      page.on('request', (request) => requests.push(request.url()));
      await page.goto(base, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('[data-record-name]');
      await page.waitForFunction(() => globalThis.__contentReviewFakeMap?.sources.size === 2);
      assert.deepEqual(await page.evaluate(() => ({ layers: globalThis.__contentReviewFakeMap.layers.map(({ id }) => id), sources: [...globalThis.__contentReviewFakeMap.sources.keys()] })), { layers: ['selected-fill', 'selected-line', 'representative-point'], sources: ['selected-geometry', 'representative-point'] });
      const facts = await page.locator('.facts').innerText();
      for (const text of ['Innehållstyp', 'Kanoniskt namn', 'Kanonisk källa', 'Förhandsvisningspunkt', 'Återanvändningsstatus', 'Återanvändningsgrund', 'Attributionstext', 'Licens', 'Attributionsplacering', 'Redaktionellt beslut']) assert.match(facts, new RegExp(text));
      for (const text of kind === 'area' ? ['Kanonisk beskrivning', 'Genererat distriktsnamn'] : ['Kanonisk gatubeskrivning', 'Kanonisk närpunkt', 'Genererad gatupunkt', 'Genererad gatuklass']) assert.match(facts, new RegExp(text));
      const checkText = await page.locator('fieldset').first().innerText(); for (const text of ['Identitet', kind === 'area' ? 'Genererat område' : 'Genererad gata', 'Representativ geometri', 'Namn och innehållstyp', 'Placering', 'Beskrivning och proveniens', 'Attribution och licens']) assert.match(checkText, new RegExp(text)); assert.doesNotMatch(checkText, /identity_source|generated_district|generated_street|representative_geometry/);
      assert.equal(await page.locator('.facts a').count(), 2);
      assert.equal(await page.locator('.validity').getAttribute('data-valid'), 'false');
      const mapState = await page.evaluate(() => ({ geometry: globalThis.__contentReviewFakeMap.sources.get('selected-geometry').data.geometry.type, point: globalThis.__contentReviewFakeMap.sources.get('representative-point').data.geometry.coordinates, ease: globalThis.__contentReviewFakeMap.lastEaseTo, fit: globalThis.__contentReviewFakeMap.lastFitBounds }));
      assert.equal(mapState.geometry, kind === 'area' ? 'Polygon' : 'MultiLineString'); assert.equal(mapState.point.length, 2);
      if (kind === 'area') { assert.deepEqual(mapState.fit.bounds, [[13.18, 55.7], [13.2, 55.72]]); assert.deepEqual(mapState.fit.options, { padding: 48, maxZoom: 15, duration: 0 }); assert.equal(mapState.ease, undefined); }
      else { assert.equal(mapState.ease.zoom, 15); assert.equal(mapState.fit, undefined); }
      assert.equal(requests.some((url) => /city\.json|pending\.json|review\.json|quiz-all\.json|streets\.json|districts\.geojson/.test(url)), false, requests.join('\n'));
      await page.locator('#reviewer').fill('Albin'); await page.locator('#review-date').fill('2026-12-14');
      const checks = page.locator('input[type=checkbox]'); for (let index = 0; index < 7; index++) await checks.nth(index).check(); await page.locator('input[value=approved]').check();
      assert.equal(await page.locator('.validity').getAttribute('data-valid'), 'true'); assert.equal(await page.locator('#export').isEnabled(), true);
      const key = await page.evaluate(() => Object.keys(localStorage).find((entry) => entry.includes('-review:draft:'))); assert.match(key, new RegExp(`^lundodle:${kind}-review:draft:[0-9a-f]{64}$`));
      await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForSelector('[data-record-name]'); assert.equal(await page.locator('#reviewer').inputValue(), 'Albin'); assert.equal(await page.locator('input[value=approved]').isChecked(), true); assert.equal(await page.locator('#export').isEnabled(), true);
      const downloadPromise = page.waitForEvent('download'); await page.locator('#export').click(); const download = await downloadPromise; assert.equal(download.suggestedFilename(), `lund-${kind}-review-1-1-2026-12-14.json`); const evidence = readFileSync(await download.path(), 'utf8'); assert.equal(evidence.includes('"verified"'), false); assert.equal(evidence.includes(fixture.workspace), false);
      assert.equal(spawnSync('git', ['status', '--porcelain'], { cwd: fixture.controller, encoding: 'utf8' }).stdout, '');
    } finally {
      await page.close(); child.kill('SIGTERM'); await new Promise((resolveExit) => child.once('exit', resolveExit)); rmSync(fixture.root, { recursive: true });
    }
  }
});
