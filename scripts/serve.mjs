import { createServer } from 'node:http';
import { isIP } from 'node:net';
import { createHash } from 'node:crypto';
import { createReadStream, statSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve, normalize, extname, join } from 'node:path';
import { assertBrandingArtifacts, devMountsFor, MIME, mountsFor, MOVED, movedPage } from './lib/site.mts';
import { stampWorker } from './lib/stamp.mts';
import { shiftClock } from './lib/clock.mts';
import { built, sourceFor } from './lib/strip.mts';
import { localD1 } from './lib/d1.mts';
import { localR2 } from './lib/r2.mts';
import { dailySet, dateKey, random, setId } from '../src/app/daily.mts';
import worker from '../src/worker/index.mts';
import { catchUp } from '../src/worker/live.mts';
import { arg, cityArg, numberArg, readJson } from './lib/args.mts';
import { cityContext, cityFileExists, readCityFile, readGeneratedFile, runtimeCityConfig } from './lib/city.mts';
import { assertQuizCity } from './lib/quiz.mts';
import { renderTemplate, siteModel } from './lib/template.mts';

const port = numberArg('--port', 8080, { integer: true, min: 0, max: 65535, description: 'a valid integer from 0 to 65535' });
const host = arg('--host', '127.0.0.1');
const cityId = cityArg();
const cityRoot = arg('--city-root', undefined);
const dbPath = arg('--db', ':memory:');
const fake = numberArg('--fake', 0, { integer: true, min: 0, description: 'a finite nonnegative integer' });
const trickle = numberArg('--trickle', 0, { min: 0, description: 'a finite nonnegative number' });
const shift = numberArg('--shift', 0, { description: 'a finite number' });
const hostname = typeof host === 'string' && host.endsWith('.') ? host.slice(0, -1) : host;
const validHost = typeof hostname === 'string' && hostname.length <= 253 && (isIP(hostname) !== 0 || hostname.split('.').every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part)));
if (!validHost) throw new Error('--host must be a valid host');
if (typeof dbPath !== 'string' || dbPath.includes('\0')) throw new Error('--db must be a valid database path');
const context = cityContext(cityId, cityRoot);
const root = context.root;
const city = context.config;
const siteMounts = mountsFor(context);
const quiz = readJson(context.buildPath('data/quiz.json'));
const selected = runtimeCityConfig(city);
const quizRuntime = assertQuizCity(quiz, selected);
const branding = assertBrandingArtifacts(context);
const required = siteMounts.filter((mount) => ['/style.json', '/data/quiz.json', '/bygg/data/all.json', '/map.pmtiles'].includes(mount.url));
const missing = required.map((mount) => mount.file ?? mount.dir).filter((path) => !existsSync(path));
if (missing.length) throw new Error(`missing selected city artifacts: ${missing.join(', ')}`);
assertQuizCity(readJson(context.buildPath('data/quiz-all.json')), selected);
const index = renderTemplate(readFileSync(context.path('src/app/index.template.html'), 'utf8'), siteModel(city));
const db = localD1(dbPath);
if (shift) shiftClock(shift);
const assets = {
  fetch: async (request) => {
    const mount = siteMounts.find((m) => (m.file || m.cityFile || m.generatedFile) && m.url === new URL(request.url).pathname);
    if (!mount) return new Response('Not found', { status: 404 });
    try {
      if (mount.cityFile) return new Response(readCityFile(context, mount.cityFile));
      if (mount.generatedFile) {
        branding.assertDirectories();
        return new Response(readGeneratedFile(context, `build/${city.id}/${mount.generatedFile}`));
      }
      return existsSync(mount.file) ? new Response(readFileSync(mount.file)) : new Response('Not found', { status: 404 });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  },
};
const env = { DB: db, LIVE: localR2(), LIVE_URL: '/live', ASSETS: assets };
const ctx = { waitUntil: (promise) => promise.catch((err) => console.error(err)) };

function fakePlayers() {
  const { items, decoys, made } = quiz;
  const key = dateKey();
  const set = dailySet(quizRuntime, items, key, decoys, made);
  const rng = random(set.length);
  const ease = set.map(() => 0.15 + rng() * 0.8);
  let p = 0;
  return async (count) => {
    for (const end = p + count; p < end; p++) {
      const skill = rng() * 0.4 - 0.2;
      const scores = ease.map((e) => (rng() < e + skill ? 80 + Math.floor(rng() * 21) : Math.floor(rng() ** 1.5 * 80)));
      const total = scores.reduce((a, b) => a + b, 0);
      await db.prepare('INSERT INTO results (day, player, set_id, total, scores, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING')
        .bind(key, `fake-${p}`, setId(set), total, JSON.stringify(scores), Date.now()).run();
    }
  };
}

if (fake || trickle) {
  const addFake = fakePlayers();
  await addFake(fake);
  if (trickle) setInterval(() => addFake(1), trickle * 1000);
}
await catchUp(env);
setInterval(() => worker.scheduled({ scheduledTime: Date.now() }, env, ctx), 60000);

async function api(req, res, url) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks);
  const reply = await worker.fetch(new Request(url, { method: req.method, headers: req.headers, body }), env, ctx);
  res.writeHead(reply.status, Object.fromEntries(reply.headers));
  res.end(Buffer.from(await reply.arrayBuffer()));
  console.log(`${reply.status} ${req.method} ${url.pathname}`);
}

const mounts = [...siteMounts, ...devMountsFor(context)]
  .map((m) => ({ ...m, base: m.url.replace(/\/+$/, '') }))
  .sort((a, b) => b.base.length - a.base.length);

function toFile(urlPath) {
  const clean = normalize(decodeURIComponent(urlPath)).replace(/\/+$/, '') || '/';
  if (clean === '/index.template.html') return null;
  for (const m of mounts) {
    if (m.cityFile && clean === m.base) return { cityFile: m.cityFile };
    if (m.generatedFile && clean === m.base) return { generatedFile: m.generatedFile };
    if (m.file && clean === m.base) return resolve(root, m.file);
    if (m.generatedDir && (clean === m.base || clean.startsWith(`${m.base}/`))) {
      const rel = clean.slice(m.base.length + 1);
      if (!rel) return null;
      try {
        branding.assertDirectories();
        const generatedFile = join(m.generatedDir, rel);
        const file = context.buildPath(generatedFile);
        if (existsSync(file) && statSync(file).isDirectory()) return null;
        return existsSync(file) ? { generatedFile } : null;
      } catch {
        return null;
      }
    }
    if (m.dir && (clean === m.base || clean.startsWith(`${m.base}/`))) {
      const rel = clean.slice(m.base.length + 1);
      const file = resolve(root, m.dir, rel || 'index.html');
      if (!file.startsWith(resolve(root, m.dir))) return null;
      if (existsSync(file) && statSync(file).isDirectory()) return resolve(file, 'index.html');
      if (sourceFor(file)) return sourceFor(file);
    }
  }
  return null;
}

function served(m) {
  if (m.cityFile) return cityFileExists(context, m.cityFile) ? [context.cityPath(m.cityFile)] : [];
  if (m.generatedFile) { branding.assertDirectories(); const file = context.buildPath(m.generatedFile); return existsSync(file) ? [file] : []; }
  if (m.generatedDir) { branding.assertDirectories(); const dir = context.buildPath(m.generatedDir); return readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)); }
  if (m.file) return existsSync(m.file) ? [m.file] : [];
  return readdirSync(m.dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));
}

let releases = 0;

function stampedWorker() {
  branding.assertDirectories();
  const code = createHash('sha256').update(String(releases));
  const map = createHash('sha256');
  for (const file of [...new Set(mounts.flatMap(served))].sort()) {
    if (file === context.path('src/app/sw.js')) continue;
    branding.assertDirectories();
    const { size, mtimeMs } = statSync(file);
    (file.endsWith('.pmtiles') ? map : code).update(`${file}\0${size}\0${mtimeMs}\0`);
  }
  return stampWorker(readFileSync(context.path('src/app/sw.js'), 'utf8'), city.id, code.digest('hex').slice(0, 12), map.digest('hex').slice(0, 12));
}

async function live(res, url) {
  const file = await env.LIVE.get(decodeURIComponent(url.pathname.slice('/live/'.length)));
  if (!file) {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end();
    return;
  }
  res.writeHead(200, { 'content-type': file.httpMetadata.contentType, 'cache-control': file.httpMetadata.cacheControl });
  res.end(file.body);
}

function sendBuffer(req, res, body, type) {
  const headers = { 'content-type': type, 'accept-ranges': 'bytes', 'cache-control': 'no-store' };
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
  if (range) {
    const [, rawStart, rawEnd] = range;
    const start = rawStart ? Number(rawStart) : body.length - Number(rawEnd);
    const end = rawStart && rawEnd ? Math.min(Number(rawEnd), body.length - 1) : body.length - 1;
    if (start >= body.length || start < 0 || end < start) {
      res.writeHead(416, { 'content-range': `bytes */${body.length}` });
      res.end();
      return;
    }
    res.writeHead(206, { ...headers, 'content-range': `bytes ${start}-${end}/${body.length}`, 'content-length': end - start + 1 });
    res.end(req.method === 'HEAD' ? undefined : body.subarray(start, end + 1));
    return;
  }
  res.writeHead(200, { ...headers, 'content-length': body.length });
  res.end(req.method === 'HEAD' ? undefined : body);
}

createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname.startsWith('/live/')) {
    live(res, url).catch((err) => {
      console.error(err);
      res.writeHead(500);
      res.end();
    });
    return;
  }
  if (url.pathname.startsWith('/api/')) {
    api(req, res, url).catch((err) => {
      console.error(err);
      res.writeHead(500);
      res.end();
    });
    return;
  }

  if (url.pathname === '/dev/release' && req.method === 'POST') {
    releases += 1;
    res.writeHead(204);
    res.end();
    return;
  }

  if (url.pathname === '/sw.js') {
    try {
      const body = stampedWorker();
      res.writeHead(200, { 'content-type': MIME['.js'], 'cache-control': 'no-store' });
      res.end(body);
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain', 'cache-control': 'no-store' });
      res.end(`404 ${url.pathname}\n`);
    }
    return;
  }

  if (url.pathname === '/' || url.pathname === '/index.html') {
    res.writeHead(200, { 'content-type': MIME['.html'], 'cache-control': 'no-store', 'content-length': Buffer.byteLength(index) });
    res.end(req.method === 'HEAD' ? undefined : index);
    return;
  }

  if (MOVED.includes(url.pathname.replace(/\/?$/, '/'))) {
    res.writeHead(200, { 'content-type': MIME['.html'], 'cache-control': 'no-store' });
    res.end(req.method === 'HEAD' ? undefined : movedPage(city.productName));
    return;
  }

  const found = toFile(url.pathname);
  if (found && typeof found === 'object') {
    try {
      const relative = found.cityFile ?? found.generatedFile;
      if (found.generatedFile) branding.assertDirectories();
      const body = found.cityFile ? readCityFile(context, found.cityFile) : readGeneratedFile(context, `build/${city.id}/${found.generatedFile}`);
      sendBuffer(req, res, body, MIME[extname(relative)] ?? 'application/octet-stream');
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end(`404 ${url.pathname}\n`);
    }
    return;
  }
  const file = found;
  if (!file || !existsSync(file)) {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end(`404 ${url.pathname}\n`);
    console.log(`404 ${url.pathname}`);
    return;
  }

  const body = file.includes('vendor') ? null : built(file);
  if (typeof body === 'string') {
    res.writeHead(200, { 'content-type': MIME['.js'], 'cache-control': 'no-store', 'content-length': Buffer.byteLength(body) });
    res.end(req.method === 'HEAD' ? undefined : body);
    return;
  }

  const { size } = statSync(file);
  const type = MIME[extname(file)] ?? 'application/octet-stream';
  const headers = { 'content-type': type, 'accept-ranges': 'bytes', 'cache-control': 'no-store' };

  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
  if (range) {
    const [, rawStart, rawEnd] = range;
    const start = rawStart ? Number(rawStart) : size - Number(rawEnd);
    const end = rawStart && rawEnd ? Math.min(Number(rawEnd), size - 1) : size - 1;
    if (start >= size || start < 0 || end < start) {
      res.writeHead(416, { 'content-range': `bytes */${size}` });
      res.end();
      return;
    }
    res.writeHead(206, { ...headers, 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': end - start + 1 });
    if (req.method === 'HEAD') return res.end();
    createReadStream(file, { start, end }).pipe(res);
    return;
  }

  res.writeHead(200, { ...headers, 'content-length': size });
  if (req.method === 'HEAD') return res.end();
  createReadStream(file).pipe(res);
}).listen(port, host, () => {
  console.log(`serving on http://${host}:${port}`);
  for (const m of mounts) {
    const src = m.cityFile ? `city:${m.cityFile}` : m.generatedFile ? `generated:${m.generatedFile}` : m.generatedDir ? `generated:${m.generatedDir}` : m.file ?? m.dir;
    const present = m.cityFile ? cityFileExists(context, m.cityFile) : m.generatedFile ? existsSync(context.buildPath(m.generatedFile)) : m.generatedDir ? existsSync(context.buildPath(m.generatedDir)) : existsSync(resolve(root, src));
    console.log(`  ${m.url.padEnd(16)} ← ${src}${present ? '' : '   ⚠ missing, run the build'}`);
  }
});
