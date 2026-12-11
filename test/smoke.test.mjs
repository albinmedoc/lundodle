import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PALETTE } from '../src/app/palette.mts';
import { dailySet, guestDay, laterKey } from '../src/app/daily.mts';
import { TYPES } from '../src/app/questions.mts';
import { unlockedText } from '../src/app/crowd.mts';
import { storageKeys } from '../src/app/storage.mts';
import { guess, site, underway } from './browser.mjs';
import { readJson } from '../scripts/lib/args.mts';
import { MALMO } from './support/city.mjs';

const at = site();
const { skip, clock, open } = at;
const URL = at.url;
const { builder: BUILDER_KEY, save: SAVE_KEY } = storageKeys(MALMO);

test('a page of a style that is gone leads to the start page, keeping the hash', { skip }, async () => {
  const { page, context, errors } = await open({ width: 390, height: 844 }, '/natt/#x=1');
  assert.equal(await page.evaluate(() => location.pathname + location.hash), '/#x=1');
  assert.deepEqual(errors, []);
  await context.close();
});

test('invalid runtime city metadata always fails through the question-load error without partial assignment', { skip }, async () => {
  const valid = structuredClone(MALMO);
  const cases = [
    ['missing', undefined],
    ['unknown field', { ...valid, extra: true }],
    ['invalid id', { ...valid, id: 'Malmö' }],
    ['invalid namespace', { ...valid, seedNamespace: '../malmo' }],
    ['blank product', { ...valid, productName: '  \t' }],
    ['impossible date', { ...valid, dates: { ...valid.dates, launch: '2026-02-30' } }],
    ['unordered dates', { ...valid, dates: { epoch: '2026-10-11', launch: '2026-10-10', spaced: '2026-10-21' } }],
    ['extreme span', { ...valid, dates: { epoch: '2000-01-01', launch: '2000-01-02', spaced: '2099-01-01' } }],
    ['bootstrap mismatch', { ...valid, id: 'lund', productName: 'Lundödle', domain: 'lundodle.se', repository: 'owner/lundodle', storageNamespace: 'lundodle', seedNamespace: 'lund' }],
  ];
  const context = await at.browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  await clock.pin(context);
  let active;
  await context.route('**/data/quiz.json', (route) => route.fulfill({ json: active === undefined ? { items: [] } : { city: active, items: [] } }));
  const page = await context.newPage();
  try {
    for (const [name, city] of cases) {
      active = city;
      await page.goto(URL);
      await page.waitForSelector('#boot.failed', { timeout: 60000 });
      assert.match(await page.textContent('#bootmsg'), /^Frågorna kunde inte laddas\. /, name);
      assert.equal(await page.evaluate(() => import('/round.mjs').then(({ round }) => round.city)), undefined, name);
    }
  } finally {
    await context.close();
  }
});

for (const [name, viewport, touch] of [['desktop', { width: 1280, height: 800 }, false], ['phone', { width: 390, height: 844 }, true]]) {
  test(`a tap sets a pin that is guessed from the panel at the bottom, and a held press answers at once, on ${name}`, { skip }, async () => {
    const { page, context, errors } = await open(viewport, '/', undefined, touch ? { hasTouch: true, isMobile: true } : {});
    const [x, y] = [viewport.width / 2, viewport.height / 2];
    const tap = (px, py) => (touch ? page.touchscreen.tap(px, py) : page.mouse.click(px, py));
    const press = (selector) => (touch ? page.locator(selector).first().tap() : page.click(selector));
    const pins = () => page.locator('.pin:not(.guessed)').count();

    assert.equal(await page.isVisible('.maplibregl-ctrl-zoom-in'), !touch, 'zoom buttons only on desktop');
    assert.equal(await page.textContent('#pinhint'), `${touch ? 'Tryck' : 'Klicka'} eller håll inne för att gissa`);
    assert.ok(await page.isVisible('#pinhint'));
    assert.ok(await page.isHidden('#guess'));
    await tap(x, y);
    await page.waitForSelector('#guess:not([hidden])');
    assert.ok(await page.isHidden('#pinhint'));
    await tap(x + 60, y + 40);
    assert.equal(await pins(), 1);
    await press('#unpin');
    assert.equal(await pins(), 0);
    assert.ok(await page.isHidden('#guess'));
    assert.ok(await page.isVisible('#pinhint'));
    assert.ok(await page.isHidden('#result'));

    await tap(x, viewport.height - 50);
    await page.waitForSelector('#guess:not([hidden])');
    await page.waitForTimeout(500);
    const pin = await page.locator('.pin').boundingBox();
    const panel = await page.locator('#guess').boundingBox();
    assert.ok(pin.y + pin.height <= panel.y, 'a pin set behind the panel brings the map along');
    await press('#guessbutton');
    await page.waitForSelector('#result:not([hidden])');
    const result = await page.locator('#result').boundingBox();
    assert.deepEqual([result.x, result.width, result.y + result.height], [panel.x, panel.width, panel.y + panel.height], 'the result takes the place of the panel');
    assert.ok(await page.isHidden('#guess'));
    assert.equal(await pins(), 0);
    assert.equal(await page.locator('.pin.guessed').count(), 1);
    await press('#next');

    for (let i = 0; i < 9 && await page.isVisible('#choices'); i++) {
      await press('#choices button');
      await page.waitForSelector('#result:not([hidden])');
      await press('#next');
      await underway(page);
    }
    assert.ok(await page.isHidden('#pinhint'), 'the hint is only on the first question');
    if (touch) {
      const cdp = await context.newCDPSession(page);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      await page.waitForTimeout(600);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else {
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.waitForTimeout(600);
      await page.mouse.up();
    }
    await page.waitForSelector('#result:not([hidden])');
    assert.equal(await pins(), 0);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('the map can be answered from the keyboard', { skip }, async () => {
  const viewport = { width: 1280, height: 800 };
  const { page, context, errors } = await open(viewport);
  for (let i = 0; i < 10; i++) {
    await underway(page);
    if (await page.isVisible('#choices')) {
      await page.keyboard.press('1');
    } else {
      const onMap = () => page.evaluate(() => document.activeElement === window.map.getCanvas());
      for (let t = 0; t < 10 && !(await onMap()); t++) await page.keyboard.press('Tab');
      assert.ok(await onMap());
      assert.ok(await page.isVisible('#aim'));
      await page.keyboard.press('Enter');
    }
    await page.waitForSelector('#result:not([hidden])');
    assert.ok(!(await page.isVisible('#aim')));
    await page.keyboard.press('Enter');
  }
  await page.waitForSelector('#end:not([hidden])');
  assert.deepEqual(errors, []);
  await context.close();
});

test('the palette is applied to the basemap', { skip }, async () => {
  const { page, context, errors } = await open({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => window.map.getPaintProperty('background', 'background-color')), PALETTE.map.background);
  assert.deepEqual(errors, []);
  await context.close();
});

test('a day made by hand thanks its maker by its title before the first question, once, and a full score shows the day builder that day only', { skip }, async () => {
  const quiz = { ...readJson('build/malmo/data/quiz.json'), city: MALMO };
  const key = clock.day;
  const slots = dailySet(MALMO, quiz.items, key, quiz.decoys).map((q, i) => ({ target: q.target.name, type: q.type, seed: i + 1 }));
  const made = { [key]: { by: 'Kim', title: 'Broarnas dag', slots } };
  const set = dailySet(MALMO, quiz.items, key, quiz.decoys, made);
  const finished = (score) => JSON.stringify({
    version: 1, key, targets: set.map((q) => q.target.name),
    done: set.map((q) => (TYPES[q.type].input === 'map' ? { score, distance: score === 100 ? 0 : 900 } : { score, choice: score === 100 ? q.target.name : 'fel' })),
  });
  const context = await at.browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  await clock.pin(context);
  await context.route('**/data/quiz.json', (route) => route.fulfill({ json: { ...quiz, made } }));
  await context.route('**/api/**', (route) => route.abort());
  const page = await context.newPage();
  const end = async (score) => {
    await page.evaluate(([k, v]) => localStorage.setItem(k, v), [SAVE_KEY, finished(score)]);
    await page.reload();
    await page.waitForSelector('#end:not([hidden])', { timeout: 60000 });
  };
  try {
    await page.goto(URL);
    await page.waitForSelector('#guest:not([hidden])', { timeout: 60000 });
    assert.ok(await page.locator('#question').isHidden());
    assert.equal(await page.textContent('#guest h1'), `${guestDay(key)}!`);
    assert.equal(await page.textContent('#guest p'), 'Tack till Kim som skickat in ”Broarnas dag”.');
    await page.click('#begin');
    assert.ok(await page.locator('#guest').isHidden());
    assert.ok(await page.locator('#start').isHidden());
    assert.ok(await page.locator('#question').isVisible());
    await page.reload();
    await page.waitForSelector('#question:not([hidden])', { timeout: 60000 });
    await end(0);
    assert.equal(await page.textContent('#endby'), '”Broarnas dag”, inskickat av Kim.');
    assert.ok(await page.locator('#builder').isHidden());
    await end(100);
    assert.ok(await page.locator('#builder').isVisible());
    assert.equal(await page.textContent('#builderwhy'), unlockedText('perfect'));
    assert.equal(await page.getAttribute('#builderlink', 'href'), '/bygg/');
    assert.ok(await page.locator('#builder .phone').isVisible());
    assert.ok(await page.evaluate(() => document.querySelector('#builder').compareDocumentPosition(document.querySelector('#share')) & Node.DOCUMENT_POSITION_FOLLOWING));
    await page.evaluate(([k, day]) => localStorage.setItem(k, JSON.stringify({ why: 'perfect', day })), [BUILDER_KEY, laterKey(key, -1)]);
    await end(0);
    assert.ok(await page.locator('#builder').isHidden());
  } finally {
    await context.close();
  }
});
