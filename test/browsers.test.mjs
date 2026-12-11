import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { ENGINES, TEST_CITY, TEST_CONTEXT, chromium, clockOn, release, serve, underway } from './browser.mjs';

const NEEDED = [TEST_CONTEXT.buildPath('style.json'), TEST_CONTEXT.buildPath('data/quiz.json'), TEST_CONTEXT.cachePath('map.pmtiles'), TEST_CONTEXT.path('src/app/vendor/maplibre-gl.mjs')];
const missing = NEEDED.filter((p) => !existsSync(p));
const unready = !chromium ? 'playwright is not installed' : missing.length ? `missing: ${missing.join(', ')}` : false;
const CODE_CACHE_PREFIX = TEST_CITY === 'malmo' ? 'malmo-code-' : `city:${TEST_CITY}:code:`;

const PORT = 9000 + Math.floor(Math.random() * 900);
const URL = `http://127.0.0.1:${PORT}/`;
let server;
const clock = clockOn();
const browsers = {};

before(async () => {
  if (unready) return;
  server = await serve(PORT, clock);
});

after(async () => {
  for (const browser of Object.values(browsers)) await browser?.close();
  server?.kill();
});

function soon(promise, what) {
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`waited for ${what}`)), 60000); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

async function started(page, visit) {
  const up = await underway(page, { timeout: 60000 }).then(() => true, () => false);
  if (!up) assert.fail(`no question on ${visit}; boot says "${await page.textContent('#bootmsg')}"`);
}

for (const [name, launch] of Object.entries(ENGINES)) {
  if (!unready) browsers[name] = await soon(launch(), `${name} to launch`).catch(() => null);
  const skip = unready || (!browsers[name] && `no ${name} could be launched`);

  test(`the day starts in ${name}, on a first visit, on one the offline worker answers, and on one after a release`, { skip, timeout: 300000 }, async () => {
    const context = await browsers[name].newContext({ viewport: { width: 390, height: 844 } });
    await clock.pin(context);
    const page = await context.newPage();
    const errors = [];
    let visit = 0;
    let replaced = -1;
    page.on('framenavigated', (frame) => { if (frame === page.mainFrame()) visit += 1; });
    page.on('pageerror', (e) => errors.push([visit, String(e)]));
    const version = () => soon(page.evaluate(async (prefix) => (await caches.keys()).filter((k) => k.startsWith(prefix)).join(), CODE_CACHE_PREFIX), 'the names of the caches');
    try {
      await page.goto(URL);
      await started(page, 'the first visit');
      await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 60000 });
      await soon(page.reload(), 'the reload');
      await started(page, 'a visit the offline worker answers');
      assert.ok(await soon(page.evaluate(() => Boolean(navigator.serviceWorker.controller)), 'the worker in control'));
      const first = await version();

      await release(URL);
      await soon(page.reload(), 'the reload after a release');
      replaced = visit;
      const deadline = Date.now() + 60000;
      let now = first;
      while (now === first || now.includes(',') || !now) {
        if (Date.now() > deadline) assert.fail(`the release was not taken; the code cache is "${now}", and was "${first}"`);
        await new Promise((r) => setTimeout(r, 250));
        now = await version().catch(() => first);
      }
      await started(page, 'the visit after a release');
      assert.ok(visit > replaced, 'the page the old worker answered was not replaced');
      assert.deepEqual(errors.filter(([at]) => at !== replaced), []);
    } finally {
      await context.close();
    }
  });
}
