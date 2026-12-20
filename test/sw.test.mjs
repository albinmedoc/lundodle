import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { stampWorker } from '../scripts/lib/stamp.mts';
import { builtName, sourceFor } from '../scripts/lib/strip.mts';
import { storageKeys } from '../src/app/storage.mts';

const ORIGIN = 'https://malmodle.albinmedoc.se';
const OLD = 'malmo-code-000000000000';
const NEW = 'malmo-code-111111111111';
const cacheName = (city, kind, hash) => city === 'malmo' ? `malmo-${kind}-${hash}` : `city:${city}:${kind}:${hash}`;
const steadyName = (city) => city === 'malmo' ? 'malmo-steady' : `city:${city}:steady`;
const source = (code, city = 'malmo') => stampWorker(readFileSync('src/app/sw.js', 'utf8'), city, code.slice(-12), '222222222222');

const PAGES = { game: '/', builder: '/bygg/', week: '/dev/week.html' };

function worker({ city = 'malmo', code = OLD, online = true, full = false, active = false, pages = {}, open: opened = ['game'], store = new Map(), failFetch = [], failPut = [], delayedPut = [] } = {}) {
  const keyOf = (req) => new URL(typeof req === 'string' ? req : req.url, ORIGIN).pathname;
  const open = async (name) => {
    if (!store.has(name)) store.set(name, new Map());
    const cache = store.get(name);
    return {
      put: async (req, res) => {
        const key = keyOf(req);
        if (delayedPut.includes(key)) await new Promise((resolve) => setImmediate(resolve));
        if (full || failPut.includes(key)) throw new Error('QuotaExceededError');
        cache.set(key, res);
      },
      match: async (req) => cache.get(keyOf(req))?.clone(),
    };
  };
  const caches = {
    open,
    has: async (name) => store.has(name),
    keys: async () => [...store.keys()],
    delete: async (name) => store.delete(name),
  };
  const fetched = [];
  const fetch = async (req) => {
    const path = keyOf(req);
    fetched.push(path);
    if (!online) throw new TypeError('offline');
    if (failFetch.includes(path)) return new Response('failed', { status: 503 });
    if (path === '/index.html') return new Response(null, { status: 307, headers: { Location: '/' } });
    return new Response(pages[path] ?? 'fresh');
  };
  const listeners = {};
  const skipped = [];
  const claimed = [];
  const reloaded = [];
  const windows = opened.map((id) => ({ id, url: ORIGIN + PAGES[id], navigate: async (url) => { reloaded.push(url); } }));
  const self = {
    addEventListener: (type, fn) => { listeners[type] = fn; },
    registration: { active: active ? {} : null },
    skipWaiting: async () => { skipped.push(true); },
    clients: { claim: async () => { claimed.push(true); }, matchAll: async () => windows, get: () => new Promise(() => {}) },
  };
  vm.runInNewContext(source(code, city), { self, caches, fetch, Response, Blob, URL, Headers, console, Promise, location: new URL(ORIGIN) });

  const dispatch = async (type, event) => {
    const waits = [];
    let answer;
    listeners[type]({ ...event, waitUntil: (p) => waits.push(p), respondWith: (p) => { answer = p; } });
    const res = await answer;
    for (let i = 0; i < waits.length; i++) await waits[i];
    return res;
  };

  return {
    fetched,
    skipped,
    claimed,
    reloaded,
    store,
    async seed(entries, name = code) {
      const cache = await open(name);
      for (const [path, body] of Object.entries(entries)) await cache.put(path, new Response(body));
    },
    navigate: (path, mode = 'navigate', headers = {}, clientId = '') => dispatch('fetch', { clientId, request: { method: 'GET', mode, url: ORIGIN + path, headers: new Headers(headers) } }),
    async cachedText(path, name = code) {
      return (await (await open(name)).match(path))?.text();
    },
    install: () => dispatch('install', {}),
    async activate() {
      await dispatch('activate', {});
      await new Promise((resolve) => { setImmediate(resolve); });
    },
    message: (data) => dispatch('message', { data }),
  };
}

test('a page load offline is answered with the cached start page', async () => {
  const sw = worker({ online: false });
  await sw.seed({ '/': 'start' });
  assert.equal(await (await sw.navigate('/?x=1')).text(), 'start');
  assert.equal(await (await sw.navigate('/finns-inte/')).text(), 'start');
});

test('a page load offline with nothing cached fails instead of hanging', async () => {
  const sw = worker({ online: false });
  await assert.rejects(sw.navigate('/'));
});

test('the worker caches the start page itself, not a redirect to it', async () => {
  const sw = worker();
  await sw.install();
  assert.ok(sw.fetched.includes('/'));
  assert.ok(!sw.fetched.includes('/index.html'));
});

test('a page and its code come from this version, without asking the network', async () => {
  const sw = worker({ pages: { '/': 'new start', '/app.js': 'new code' } });
  await sw.seed({ '/': 'old start', '/app.js': 'old code' });
  assert.equal(await (await sw.navigate('/')).text(), 'old start');
  assert.equal(await (await sw.navigate('/app.js', 'script')).text(), 'old code');
  assert.deepEqual(sw.fetched, []);
});

test('a worker never answers from the cache of another version', async () => {
  const sw = worker({ pages: { '/app.js': 'network code' } });
  await sw.seed({ '/': 'old start' });
  await sw.seed({ '/app.js': 'next code' }, NEW);
  assert.equal(await (await sw.navigate('/app.js', 'script')).text(), 'network code');
  assert.equal(await sw.cachedText('/app.js'), 'network code');
  assert.equal(await sw.cachedText('/app.js', NEW), 'next code');
});

test('the local dev pages and the day builder are left to the network, uncached', async () => {
  const sw = worker();
  await sw.seed({ '/dev/pin.js': 'old dev code' });
  assert.equal(await sw.navigate('/dev/pin.js', 'script'), undefined);
  assert.equal(await sw.navigate('/dev/pin.html'), undefined);
  assert.equal(await sw.cachedText('/dev/pin.html'), undefined);
  assert.equal(await sw.navigate('/bygg/'), undefined);
  assert.equal(await sw.navigate('/bygg/builder.js', 'script'), undefined);
  assert.deepEqual(sw.fetched, []);
});

test('what a dev page or the builder loads of the game comes from the network, and the cache is left as it was', async () => {
  const sw = worker({ pages: { '/daily.mjs': 'new code' }, open: ['game', 'builder', 'week'] });
  await sw.seed({ '/daily.mjs': 'old code' });
  assert.equal(await (await sw.navigate('/daily.mjs', 'cors', {}, 'builder')).text(), 'new code');
  assert.equal(await (await sw.navigate('/daily.mjs', 'cors', {}, 'week')).text(), 'new code');
  assert.equal(await sw.cachedText('/daily.mjs'), 'old code');
  assert.equal(await (await sw.navigate('/daily.mjs', 'cors', {}, 'game')).text(), 'old code');
});

test('a request from a worker that is still starting is answered without waiting for it', async () => {
  const sw = worker();
  await sw.seed({ '/vendor/maplibre-gl-shared.mjs': 'old code' });
  assert.equal(await (await sw.navigate('/vendor/maplibre-gl-shared.mjs', 'cors', {}, 'starting')).text(), 'old code');
});

test('a range of the cached map is answered with just those bytes', async () => {
  const sw = worker({ online: false });
  await sw.seed({ '/map.pmtiles': '0123456789' }, 'malmo-map-222222222222');
  const part = await sw.navigate('/map.pmtiles', 'cors', { Range: 'bytes=2-5' });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('Content-Range'), 'bytes 2-5/10');
  assert.equal(await part.text(), '2345');
  const rest = await sw.navigate('/map.pmtiles', 'cors', { Range: 'bytes=8-' });
  assert.equal(await rest.text(), '89');
  assert.equal((await sw.navigate('/map.pmtiles', 'cors', { Range: 'bytes=20-' })).status, 416);
  assert.equal(await (await sw.navigate('/map.pmtiles', 'cors')).text(), '0123456789');
});

test('a full cache does not stop the answer from the network', async () => {
  const sw = worker({ full: true, pages: { '/map.pmtiles': 'tiles' } });
  assert.equal(await (await sw.navigate('/map.pmtiles', 'cors')).text(), 'tiles');
});

test('the first worker takes over at once', async () => {
  const sw = worker();
  await sw.install();
  assert.equal(sw.skipped.length, 1);
});

test('a new version waits for the page to ask for it', async () => {
  const store = new Map();
  const old = worker({ store });
  await old.install();
  await old.activate();
  const next = worker({ code: NEW, active: true, store });
  await next.install();
  assert.equal(next.skipped.length, 0);
  await next.message('skip');
  assert.equal(next.skipped.length, 1);
});

for (const [failure, options] of [
  ['code fetch', { failFetch: ['/app.js'] }],
  ['map fetch', { failFetch: ['/map.pmtiles'] }],
  ['cache put', { failPut: ['/app.js'] }],
]) {
  test(`a failed ${failure} rejects install, removes new candidates and preserves the active worker`, async () => {
    const store = new Map();
    const old = worker({ store });
    await old.seed({ '/': 'old start' });
    await old.seed({ '/map.pmtiles': 'old map' }, cacheName('malmo', 'map', '000000000000'));
    const next = worker({ code: NEW, active: true, store, delayedPut: ['/style.json'], ...options });
    await assert.rejects(next.install());
    assert.equal(next.skipped.length, 0);
    assert.equal(next.claimed.length, 0);
    assert.equal(store.has(NEW), false);
    assert.equal(store.has(cacheName('malmo', 'map', '222222222222')), false);
    assert.equal(await old.cachedText('/', OLD), 'old start');
    assert.equal(await old.cachedText('/map.pmtiles', cacheName('malmo', 'map', '000000000000')), 'old map');
  });
}

test('a failed refill preserves an existing complete same-name cache', async () => {
  const store = new Map();
  const next = worker({ code: NEW, active: true, store, failFetch: ['/style.json'] });
  await next.seed({ '/': 'complete start', '/app.js': 'complete app' }, NEW);
  await assert.rejects(next.install());
  assert.equal(await next.cachedText('/', NEW), 'complete start');
  assert.equal(await next.cachedText('/app.js', NEW), 'complete app');
  assert.equal(store.has(NEW), true);
  assert.equal(next.skipped.length, 0);
  assert.equal(next.claimed.length, 0);
});

test('a new version takes over from a worker that cannot ask for it, and reloads its pages', async () => {
  const store = new Map();
  await worker({ store }).seed({ '/': 'old start' });
  const next = worker({ code: NEW, active: true, store });
  await next.install();
  assert.equal(next.skipped.length, 1);
  await next.activate();
  assert.deepEqual(next.reloaded, [`${ORIGIN}/`]);
});

test('neither a first visit nor a later update reloads the page from the worker', async () => {
  const store = new Map();
  const first = worker({ store });
  await first.install();
  await first.activate();
  const next = worker({ code: NEW, active: true, store });
  await next.install();
  await next.message('skip');
  await next.activate();
  assert.deepEqual([...first.reloaded, ...next.reloaded], []);
});

test('taking over clears the old version and keeps the map', async () => {
  const store = new Map();
  const old = worker({ store });
  await old.seed({ '/': 'old start' });
  await old.seed({ '/map.pmtiles': 'tiles' }, 'malmo-map-222222222222');
  const next = worker({ code: NEW, active: true, store });
  await next.install();
  await next.activate();
  assert.ok(!store.has(OLD));
  assert.ok(store.has(NEW));
  assert.equal(await next.cachedText('/map.pmtiles', 'malmo-map-222222222222'), 'tiles');
});

test('activating one city never deletes another city caches', async () => {
  const store = new Map();
  const malmo = worker({ store });
  await malmo.seed({ '/': 'malmo old' }, OLD);
  await malmo.seed({ '/map.pmtiles': 'malmo map' }, 'malmo-map-222222222222');
  const lundCode = cacheName('lund', 'code', '333333333333');
  const lundOld = cacheName('lund', 'code', '000000000000');
  const lundMap = cacheName('lund', 'map', '222222222222');
  const lund = worker({ city: 'lund', code: lundCode, active: true, store });
  await lund.seed({ '/': 'lund old' }, lundOld);
  await lund.seed({ '/map.pmtiles': 'lund map' }, lundMap);
  await lund.install();
  await lund.activate();
  assert.ok(store.has(OLD));
  assert.ok(store.has('malmo-map-222222222222'));
  assert.ok(!store.has(lundOld));
  assert.ok(store.has(lundMap));
  assert.ok(store.has(lundCode));
});

test('activation owns only exact city cache formats, not prefix-related or unrelated names', async () => {
  const store = new Map();
  const currentCode = cacheName('mal', 'code', '111111111111');
  const current = worker({ city: 'mal', code: currentCode, active: true, store });
  for (const name of [
    cacheName('mal', 'code', '000000000000'), cacheName('mal', 'map', '000000000000'), steadyName('mal'),
    cacheName('mal-mo', 'code', '000000000000'), cacheName('lund', 'code', '000000000000'),
    'mal-code-000000000000', 'city:mal:code:not-a-hash', 'unrelated',
  ]) await current.seed({ '/': name }, name);
  await current.install();
  await current.activate();
  assert.equal(store.has(cacheName('mal', 'code', '000000000000')), false);
  assert.equal(store.has(cacheName('mal', 'map', '000000000000')), false);
  assert.equal(store.has(steadyName('mal')), true);
  assert.equal(store.has(currentCode), true);
  for (const name of [cacheName('mal-mo', 'code', '000000000000'), cacheName('lund', 'code', '000000000000'), 'mal-code-000000000000', 'city:mal:code:not-a-hash', 'unrelated']) {
    assert.equal(store.has(name), true, name);
  }
});

test('the worker caches every module the page loads, and names the map cache as the page does', () => {
  const text = source(OLD);
  const listed = new Set([...text.matchAll(/'(\/[^']*)'/g)].map((m) => m[1]));
  const seen = new Set();
  const walk = (url) => {
    if (seen.has(url)) return;
    seen.add(url);
    if (url.startsWith('/vendor/')) return;
    const code = readFileSync(sourceFor(`src/app${url}`), 'utf8');
    for (const [, path] of code.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*)['"]\.(\/[^'"]+)['"]/g)) walk(builtName(path));
  };
  walk('/app.js');
  assert.ok(seen.size > 8);
  assert.deepEqual([...seen].filter((url) => !listed.has(url)), []);
  assert.match(text, new RegExp(`^const MAP = '${storageKeys({ id: 'malmo', storageNamespace: 'malmodle' }).mapCache}-[0-9a-f]{12}';$`, 'm'));
});
