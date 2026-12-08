import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PALETTE } from '../../app/palette.mts';
import { MOVED } from '../../scripts/lib/site.mts';
import { ENGINES, chromium, launch, underway } from '../browser.mjs';

const SITES = (process.env.SITES ?? 'https://malmodle.se').split(/\s+/).filter(Boolean);
const BUILD = process.env.BUILD;
const WAIT = 10 * 60 * 1000;
const skip = chromium ? false : 'playwright is not installed';

const OTHERS = ['firefox', 'webkit'];
const others = {};
for (const name of OTHERS) others[name] = skip ? null : await ENGINES[name]().catch(() => null);

let browser;

before(async () => {
  if (!skip) browser = await launch();
});

after(async () => {
  await browser?.close();
  for (const other of Object.values(others)) await other?.close();
});

const again = (fn) => async (t) => {
  try {
    await fn(t);
  } catch (e) {
    t.diagnostic(`first try failed, trying again: ${String(e.message).replace(/\s+/g, ' ')}`);
    for (const context of browser?.contexts() ?? []) await context.close();
    await fn(t);
  }
};

const own = (site, url) => new URL(url).origin === new URL(site).origin;

async function open(site, viewport, path = '/', { workers = 'block' } = {}) {
  const context = await browser.newContext({ viewport, serviceWorkers: workers });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${m.text()} ${m.location().url}`.trim()); });
  page.on('request', (r) => { if (r.method() === 'POST' && own(site, r.url()) && new URL(r.url()).pathname.startsWith('/api/')) errors.push(`posted to ${r.url()}`); });
  page.on('response', (r) => { if (own(site, r.url()) && r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });
  await page.goto(new URL(path, site).href);
  await page.waitForSelector('#boot.done', { state: 'attached', timeout: 60000 });
  await underway(page);
  return { page, context, errors };
}

for (const site of SITES) {
  test(`${site} serves this build`, { skip: skip || (!BUILD && 'BUILD is not set') }, async () => {
    const want = readFileSync(join(BUILD, 'sw.js'), 'utf8');
    const deadline = Date.now() + WAIT;
    let got = '';
    while (Date.now() < deadline) {
      const res = await fetch(`${site}/sw.js?check=${Date.now()}`, { cache: 'no-store' }).catch(() => null);
      got = res?.ok ? await res.text() : '';
      if (got === want) return;
      await new Promise((r) => setTimeout(r, 15000));
    }
    const stamp = (text) => text.match(/malmo-code-\w+/)?.[0] ?? 'nothing';
    assert.fail(`${site} still serves ${stamp(got)}, the build is ${stamp(want)}`);
  });

  for (const [name, viewport] of [['phone', { width: 390, height: 844 }], ['desktop', { width: 1280, height: 800 }]]) {
    test(`all but the last question can be answered on ${site} on ${name}`, { skip }, again(async () => {
      const { page, context, errors } = await open(site, viewport);
      for (let i = 0; i < 9; i++) {
        await underway(page);
        if (await page.isVisible('#choices')) await page.locator('#choices button').first().click();
        else {
          await page.mouse.click(viewport.width / 2, viewport.height / 2);
          await page.click('#guessbutton');
        }
        await page.waitForSelector('#result:not([hidden])');
        assert.match(await page.textContent('#points'), /^\d+$/);
        await page.click('#next');
      }
      await underway(page);
      assert.equal(await page.locator('#dots li[data-band]').count(), 9);
      assert.deepEqual(errors, []);
      await context.close();
    }));
  }

  test(`the pages of styles that are gone on ${site} lead to the start page`, { skip }, again(async () => {
    for (const path of MOVED) {
      const { page, context, errors } = await open(site, { width: 390, height: 844 }, path);
      assert.equal(new URL(page.url()).pathname, '/', path);
      assert.deepEqual(errors, []);
      await context.close();
    }
  }));

  test(`${site} paints the basemap with the palette`, { skip }, again(async () => {
    const { page, context, errors } = await open(site, { width: 390, height: 844 }, '/');
    assert.equal(await page.evaluate(() => window.map.getPaintProperty('background', 'background-color')), PALETTE.map.background);
    assert.deepEqual(errors, []);
    await context.close();
  }));

  test(`${site} opens offline once it has been visited`, { skip }, again(async () => {
    const { page, context, errors } = await open(site, { width: 390, height: 844 }, '/', { workers: 'allow' });
    await page.waitForFunction(async () => navigator.serviceWorker.controller
      && Number((await caches.match('/map.pmtiles'))?.headers.get('Content-Length')) > 0, null, { timeout: 60000 });
    await context.setOffline(true);
    errors.length = 0;
    await page.reload();
    const offline = () => errors.filter((e) => !/ERR_INTERNET_DISCONNECTED|net::/.test(e));
    const booted = await underway(page, { timeout: 60000 }).then(() => true, () => false);
    if (!booted) assert.fail(`no question offline; boot says "${await page.textContent('#bootmsg')}"; errors: ${offline().join(' | ') || 'none'}`);
    assert.deepEqual(offline(), []);
    await context.close();
  }));

  for (const name of OTHERS) {
    test(`${site} starts in ${name}, on a first visit and on one the offline worker answers`, { skip: skip || (!others[name] && `no ${name} could be launched`) }, again(async () => {
      const context = await others[name].newContext({ viewport: { width: 390, height: 844 } });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      for (const visit of ['the first visit', 'a visit the offline worker answers']) {
        if (visit === 'the first visit') await page.goto(site);
        else await page.reload();
        const up = await underway(page, { timeout: 60000 }).then(() => true, () => false);
        if (!up) assert.fail(`no question on ${visit}; boot says "${await page.textContent('#bootmsg')}"`);
        await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 60000 });
      }
      assert.deepEqual(errors, []);
      await context.close();
    }));
  }

  test(`the day builder on ${site} loads its map and adds a question`, { skip }, again(async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`${m.text()} ${m.location().url}`.trim()); });
    page.on('request', (r) => { if (r.method() === 'POST' && own(site, r.url()) && new URL(r.url()).pathname.startsWith('/api/')) errors.push(`posted to ${r.url()}`); });
    page.on('response', (r) => { if (own(site, r.url()) && r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });
    await page.goto(new URL('/bygg/', site).href);
    await page.waitForFunction(() => window.map?.loaded() && document.querySelector('#filters button'), null, { timeout: 60000 });
    await page.fill('#search', 'Möllevången');
    await page.keyboard.press('Enter');
    assert.deepEqual(await page.locator('#questions .title').allTextContents(), ['Möllevången']);
    assert.deepEqual(errors, []);
    await context.close();
  }));

  test(`the day builder's API on ${site} turns away a broken day`, { skip: new URL(site).hostname !== 'malmodle.se' && 'no API here' }, again(async () => {
    const res = await fetch(`${site}/api/handmade`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(res.status, 400);
    assert.match(await res.text(), /"invalid"/);
  }));

  test(`the results API on ${site} turns away a broken result`, { skip: new URL(site).hostname !== 'malmodle.se' && 'no API here' }, again(async () => {
    const res = await fetch(`${site}/api/result`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(res.status, 400);
    assert.match(await res.text(), /"invalid"/);
  }));
}

test('the build to compare with is there', { skip: !BUILD && 'BUILD is not set' }, () => {
  assert.ok(existsSync(join(BUILD, 'sw.js')), `${BUILD}/sw.js`);
});
