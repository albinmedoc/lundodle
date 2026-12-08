import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guess, release, site, underway } from './browser.mjs';

const at = site();
const { skip, clock } = at;
const URL = at.url;

test('the map is downloaded once and then comes from the service worker', { skip }, async () => {
  const context = await at.browser.newContext({ viewport: { width: 390, height: 844 } });
  await clock.pin(context);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  let downloads = 0;
  context.on('response', (res) => {
    if (new globalThis.URL(res.url()).pathname === '/map.pmtiles' && !res.fromServiceWorker()) downloads++;
  });

  await page.goto(URL);
  await underway(page, { timeout: 60000 });
  await page.waitForFunction(async () => navigator.serviceWorker.controller
    && Number((await caches.match('/map.pmtiles'))?.headers.get('Content-Length')) > 0, null, { timeout: 30000 });

  await page.reload();
  await underway(page, { timeout: 60000 });
  assert.equal(downloads, 1);

  assert.deepEqual(errors, []);
  await context.close();
});

async function until(check, what, ms = 60000) {
  for (const deadline = Date.now() + ms; Date.now() < deadline;) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail(`waited for ${what}`);
}

test('a new version is taken before the first answer, and waits after one', { skip }, async () => {
  const context = await at.browser.newContext({ viewport: { width: 390, height: 844 } });
  await clock.pin(context);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  let loads = 0;
  page.on('load', () => { loads += 1; });
  const version = () => page.evaluate(async () => (await caches.keys()).filter((k) => k.startsWith('malmo-code-')));
  try {
    await page.goto(URL);
    await underway(page, { timeout: 60000 });
    await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 30000 });
    const [first] = await version();

    await release(URL);
    loads = 0;
    await page.reload();
    await until(() => loads >= 2, 'the page to reload into the new version');
    await page.waitForSelector('#boot.done', { state: 'attached', timeout: 60000 });
    await underway(page);
    const now = await version();
    assert.equal(now.length, 1);
    assert.notEqual(now[0], first);

    if (await page.isVisible('#choices')) await page.locator('#choices button').first().click();
    else await guess(page, 195, 422);
    await page.waitForSelector('#result:not([hidden])');
    await release(URL);
    await page.evaluate(() => navigator.serviceWorker.getRegistration().then((reg) => reg.update()));
    await page.waitForFunction(() => navigator.serviceWorker.getRegistration().then((reg) => Boolean(reg.waiting)), null, { timeout: 30000 });
    assert.equal(loads, 2);
    assert.ok(await page.isVisible('#result'));
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test('a start that is stuck with the offline worker starts over without it, once', { skip }, async () => {
  const context = await at.browser.newContext({ viewport: { width: 390, height: 844 } });
  await clock.pin(context);
  await context.addInitScript(() => {
    const real = window.fetch;
    window.fetch = (url, ...rest) => (String(url).endsWith('/data/quiz.json') && performance.getEntriesByType('navigation')[0].type === 'reload' && !sessionStorage.getItem('malmodle-rescued')
      ? new Promise(() => {})
      : real(url, ...rest));
  });
  const page = await context.newPage();
  const warned = [];
  page.on('console', (m) => { if (m.type() === 'warning' && m.text().startsWith('boot:')) warned.push(m.text()); });
  let loads = 0;
  page.on('load', () => { loads += 1; });

  await page.goto(URL);
  await underway(page, { timeout: 60000 });
  await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 30000 });

  loads = 0;
  await page.reload();
  await until(() => loads >= 2, 'the stuck page to start over');
  await underway(page, { timeout: 60000 });
  assert.equal(warned.length, 1);
  assert.equal(await page.evaluate(() => sessionStorage.getItem('malmodle-rescued')), null);
  assert.equal(loads, 2);
  await context.close();
});

test('a day can be built by hand, changed, undone, kept over a reload, and take what the game never asks', { skip }, async () => {
  const context = await at.browser.newContext({ viewport: { width: 1440, height: 900 } });
  await clock.pin(context);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('404')) errors.push(m.text()); });
  page.on('response', (r) => {
    if (r.request().headers().range && r.status() !== 206) errors.push(`asked for a part of ${r.url()}, which answered ${r.status()}`);
  });
  try {
    await page.goto(new globalThis.URL('/bygg/', URL).href);
    await page.waitForFunction(() => window.map?.loaded() && document.querySelector('#filters button'), null, { timeout: 60000 });
    for (const name of ['Möllevången', 'Folkets Park']) {
      await page.fill('#search', name);
      await page.keyboard.press('Enter');
    }
    assert.deepEqual(await page.locator('#questions .title').allTextContents(), ['Möllevången', 'Folkets Park']);
    assert.equal(await page.locator('#nextn').textContent(), '3');
    assert.equal(await page.locator('#rest li').count(), 7);
    await page.click('#questions li:nth-child(2) .types button:has-text("Vad ligger här?")');
    assert.match(await page.locator('#questions li:nth-child(2) .meta').textContent(), /^Vad ligger här\?/);
    assert.equal(await page.locator('#questions li:nth-child(2) .options li').count(), 8);
    assert.equal(await page.locator('#lead .off').count(), 0);
    assert.equal(await page.locator('#lead').textContent(), 'Första frågan är alltid att peka ut ett område. Fördelningen brukar se ut så här:');
    await page.keyboard.press('Meta+z');
    assert.match(await page.locator('#questions li:nth-child(2) .meta').textContent(), /^Peka ut/);
    await page.reload();
    await page.waitForSelector('#questions li:nth-child(2)');
    assert.equal(await page.locator('#questions li').count(), 2);
    await page.fill('#search', 'Möllevångstorget');
    assert.equal(await page.locator('#results li').first().locator('.tag').count(), 0);
    await page.fill('#search', 'Espresso House');
    assert.equal(await page.locator('#results li').first().locator('.tag').count(), 0);
    await page.keyboard.press('Enter');
    assert.deepEqual(await page.locator('#questions li:nth-child(3) .flag').allTextContents(), []);
    assert.match(await page.locator('#questions li:nth-child(3) .edit').textContent(), /ställen?a? räknas/);
    assert.ok(await page.locator('#questions li:nth-child(3) .types button:has-text("Vad ligger här?")').isDisabled());
    assert.ok(await page.evaluate(() => window.map.getSource('atlas-points').serialize().data.features.filter((f) => f.properties.name === 'Espresso House').length > 1));
    await page.fill('#search', 'Riseberga');
    assert.equal(await page.locator('#results li').first().locator('.tag').textContent(), 'inte i spelet än');
    await page.keyboard.press('Enter');
    assert.deepEqual(await page.locator('#questions li:nth-child(4) .flag').allTextContents(), ['finns inte i spelet än']);
    assert.match(await page.locator('#notes li').first().textContent(), /Ta med i spelet · Riseberga · fråga 4/);
    assert.ok(await page.locator('#sendopen').isDisabled());
    assert.equal(await page.locator('#sendopen').textContent(), 'Skicka in · 4/10');
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});
