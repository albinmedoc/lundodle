import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DRAFT_KEY, storageKeys } from '../src/app/storage.mts';
import { playThrough, serve, site, underway } from './browser.mjs';

const at = site();
const { skip, clock, open } = at;
const URL = at.url;
const SAVE_KEY = storageKeys({ id: 'malmo', storageNamespace: 'malmodle' }).save;

test('the end screen compares you with a crowd without an error', { skip }, async () => {
  const port = at.port + 1000;
  const crowded = await serve(port, clock, '--fake', '200');
  const viewport = { width: 390, height: 844 };
  const context = await at.browser.newContext({ viewport, serviceWorkers: 'block' });
  await clock.pin(context);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  try {
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.waitForSelector('#boot.done', { state: 'attached', timeout: 60000 });
    await playThrough(page, viewport);
    await page.waitForSelector('#crowd .graph:not([data-waiting])');
    await page.waitForTimeout(2000);
    assert.match(await page.textContent('#crowd .mine'), /^\d+$/);
    assert.equal(await page.textContent('#crowd .mine'), await page.textContent('#endscore'));
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    crowded.kill();
  }
});

test('a reload returns to the same place in the day', { skip }, async () => {
  const viewport = { width: 390, height: 844 };
  const { page, context, errors } = await open(viewport);
  await playThrough(page, viewport, 3);
  const next = await page.textContent('#prompt');

  await page.reload();
  await page.waitForSelector('#boot.done', { state: 'attached', timeout: 60000 });
  await underway(page);
  assert.equal(await page.textContent('#prompt'), next);
  assert.equal(await page.locator('#dots li[data-band]').count(), 3);

  await playThrough(page, viewport, 7);
  await page.waitForSelector('#end:not([hidden])');
  const squares = () => page.$$eval('#endsquares .sq', (bs) => bs.map((b) => b.getAttribute('aria-label')));
  const shared = await squares();
  assert.equal(shared.length, 10);

  await page.reload();
  await page.waitForSelector('#boot.done', { state: 'attached', timeout: 60000 });
  await page.waitForSelector('#end:not([hidden])');
  assert.deepEqual(await squares(), shared);
  assert.ok(await page.isVisible('#practise'));

  assert.deepEqual(errors, []);
  await context.close();
});

test('whatever is left in storage, the day starts', { skip }, async () => {
  const key = clock.day;
  for (const saved of [
    '{trasig',
    'null',
    '[1,2,3]',
    JSON.stringify({ version: 1, key, targets: 'alla', playing: [null] }),
    JSON.stringify({ version: 1, key: '2001-01-01', targets: [], done: [] }),
  ]) {
    const { page, context, errors } = await open({ width: 390, height: 844 }, '/', saved);
    assert.equal(await page.locator('#dots li[data-band]').count(), 0, saved);
    assert.equal(await page.evaluate((k) => localStorage.getItem(k), SAVE_KEY), null, saved);
    assert.deepEqual(errors, [], saved);
    await context.close();
  }
});

test('a finished day is sent to the Worker once, under the player the game knows', { skip }, async () => {
  const context = await at.browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  await clock.pin(context);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('404')) errors.push(m.text()); });
  const button = page.locator('#sendopen');
  try {
    await page.goto(new globalThis.URL('/bygg/', URL).href);
    await page.waitForFunction(() => window.map?.loaded(), null, { timeout: 60000 });
    const code = await page.evaluate(async () => {
      const { pack } = await import('/bygg/handmade.mts');
      const { items } = await (await fetch('/data/quiz.json')).json();
      return pack({ slots: items.filter((it) => it.kind === 'area').slice(0, 10).map((it) => ({ target: it.name, type: 'point', seed: 1 })) });
    });
    await page.goto(new globalThis.URL(`/bygg/#dag=${code}`, URL).href);
    await page.reload();
    await page.waitForSelector('#questions li:nth-child(10)', { timeout: 60000 });
    assert.equal(await button.textContent(), 'Skicka in');
    assert.ok(await page.locator('#adder').isHidden());
    assert.equal(await page.locator('#rest li').count(), 0);
    await button.click();
    await page.fill('#credit', 'Kim');
    const [request, response] = await Promise.all([
      page.waitForRequest('**/api/handmade'),
      page.waitForResponse('**/api/handmade'),
      page.click('#submit'),
    ]);
    assert.equal(response.status(), 200);
    await page.waitForFunction(() => document.querySelector('#sendstate').dataset.state === 'ok');
    assert.equal(await page.textContent('#sendstate'), 'Tack! Dagen är inskickad.');
    assert.equal(request.postDataJSON().player, await page.evaluate(() => localStorage.getItem('malmodle-player')));
    assert.equal(request.postDataJSON().name, 'Kim');
    assert.equal(request.postDataJSON().slots.length, 10);
    await page.click('#sendclose');
    assert.equal(await button.textContent(), 'Inskickad ✓');
    assert.ok(await button.isDisabled());
    await page.reload();
    await page.waitForSelector('#questions li:nth-child(10)', { timeout: 60000 });
    assert.equal(await button.textContent(), 'Inskickad ✓');
    await page.click('#questions li:nth-child(1) .tools button[aria-label="Flytta fråga 1 ner"]');
    assert.equal(await button.textContent(), 'Skicka in');
    assert.ok(await button.isEnabled());
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test('Enter in the day builder takes the place that is marked, of two with one name', { skip }, async () => {
  const context = await at.browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  await clock.pin(context);
  const page = await context.newPage();
  try {
    await page.goto(new globalThis.URL('/bygg/', URL).href);
    await page.waitForFunction(() => window.map?.loaded() && document.querySelector('#filters button'), null, { timeout: 60000 });
    const twice = await page.evaluate(async () => {
      const { pool } = await import('/bygg/atlas.ts');
      const points = Map.groupBy(pool, (p) => p.name);
      const name = [...points.keys()].find((n) => points.get(n).length === 2 && pool.every((p) => p.name === n || !p.name.toLowerCase().includes(n.toLowerCase())));
      return { name, points: points.get(name).map((p) => p.point) };
    });
    for (let n = 0; n < 2; n++) {
      await page.fill('#search', twice.name);
      await page.keyboard.press('Enter');
      await page.waitForSelector(`#questions li:nth-child(${n + 1})`);
    }
    const slots = await page.evaluate(async (key) => {
      const { unpack } = await import('/bygg/handmade.mts');
      return unpack(JSON.parse(localStorage.getItem(key)).day).slots;
    }, DRAFT_KEY);
    assert.deepEqual(slots.map((s) => [s.target, s.at]), twice.points.map((point) => [twice.name, point]));
  } finally {
    await context.close();
  }
});
