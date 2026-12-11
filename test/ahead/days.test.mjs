import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { dateKey, laterKey } from '../../src/app/daily.mts';
import { chromium, clockOn, launch, playThrough, serve, underway } from '../browser.mjs';

const DAYS = Number(process.env.DAYS ?? 7);
const FROM = process.env.FROM ?? dateKey();
const PORT = 7000 + Math.floor(Math.random() * 900);
const SIZES = [['phone', { width: 390, height: 844 }], ['desktop', { width: 1280, height: 800 }]];
const skip = !chromium && 'playwright is not installed';
let browser;

before(async () => { if (!skip) browser = await launch(); });
after(async () => { await browser?.close(); });

for (let i = 0; i < DAYS; i++) {
  const day = laterKey(FROM, i);
  test(`${day} can be played start to finish on a phone and a desktop`, { skip, timeout: 240000 }, async () => {
    const clock = clockOn(day);
    const port = PORT + i;
    const server = await serve(port, clock);
    try {
      for (const [name, viewport] of SIZES) {
        const context = await browser.newContext({ viewport, serviceWorkers: 'block' });
        await clock.pin(context);
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', (e) => errors.push(String(e)));
        page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
        await page.goto(`http://127.0.0.1:${port}/`);
        await page.waitForSelector('#boot.done', { state: 'attached', timeout: 60000 });
        await underway(page);
        await playThrough(page, viewport);
        await page.waitForSelector('#end:not([hidden])');
        assert.match(await page.textContent('#endscore'), /^\d+$/, name);
        assert.match(await page.textContent('#enddate'), new RegExp(` ${Number(day.slice(8))} `), name);
        await page.waitForSelector('#crowd:not([hidden])');
        assert.deepEqual(errors, [], name);
        await context.close();
      }
    } finally {
      server.kill();
    }
  });
}
