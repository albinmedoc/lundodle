import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { cityContext, runtimeCityConfig } from '../scripts/lib/city.mts';
import { renderTemplate, siteModel } from '../scripts/lib/template.mts';
import { movedPage } from '../scripts/lib/site.mts';

function siteFixture() {
  const root = mkdtempSync(join(tmpdir(), 'site-template-root-'));
  for (const dir of ['src', 'dev']) cpSync(resolve(dir), join(root, dir), { recursive: true });
  cpSync(resolve('cities/malmo'), join(root, 'cities/malmo'), { recursive: true });
  const source = cityContext('malmo');
  const city = cityContext('malmo', root);
  mkdirSync(city.cache, { recursive: true });
  mkdirSync(city.buildPath('data'), { recursive: true });
  mkdirSync(city.buildPath('app/icons'), { recursive: true });
  cpSync(source.cachePath('map.pmtiles'), city.cachePath('map.pmtiles'));
  for (const file of ['quiz.json', 'quiz-all.json']) {
    const quiz = JSON.parse(readFileSync(source.buildPath(`data/${file}`), 'utf8'));
    writeFileSync(city.buildPath(`data/${file}`), JSON.stringify({ ...quiz, city: runtimeCityConfig(city.config) }));
  }
  cpSync(source.buildPath('style.json'), city.buildPath('style.json'));
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+XynOAAAAAElFTkSuQmCC', 'base64'); writeFileSync(city.buildPath('app/icons/icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>\n');
  for (const file of ['icon-180.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'og.png']) writeFileSync(city.buildPath(`app/icons/${file}`), png); writeFileSync(city.buildPath('app/manifest.webmanifest'), JSON.stringify({ name: city.config.productName }));
  return { root, city };
}

test('templates escape every substituted HTML-sensitive character', () => {
  assert.equal(renderTemplate('<p>{{value}}</p>', { value: `&<>"'` }), '<p>&amp;&lt;&gt;&quot;&#39;</p>');
});

test('templates render repeated named placeholders', () => {
  assert.equal(renderTemplate('{{name}}/{{name}}', { name: 'Malmö' }), 'Malmö/Malmö');
});

test('templates reject missing and unknown placeholders', () => {
  assert.throws(() => renderTemplate('{{missing}}', {}), /missing template value: missing/);
  assert.throws(() => renderTemplate('{{known}} {{unknown}}', { known: 'yes' }), /missing template value: unknown/);
});

test('templates reject unused provided values', () => {
  assert.throws(() => renderTemplate('{{used}}', { used: 'yes', unused: 'no' }), /unused template value: unused/);
});

test('templates reject triple-brace raw syntax', () => {
  assert.throws(() => renderTemplate('{{{value}}}', { value: '<b>' }), /unknown template placeholder/);
});

test('templates do not parse placeholder-like text inside substituted values', () => {
  assert.equal(renderTemplate('{{value}}', { value: '{{literal}}' }), '{{literal}}');
});

test('the Malmö site model keeps exact identity, links, metadata and static labels', () => {
  assert.deepEqual(siteModel(cityContext('malmo').config), {
    productName: 'Malmödle',
    cityId: 'malmo',
    storageNamespace: 'malmodle',
    description: 'Tio platser i Malmö om dagen. Hitta dem på kartan.',
    canonicalUrl: 'https://malmodle.albinmedoc.se/',
    ogImageUrl: 'https://malmodle.albinmedoc.se/icons/og.png',
    ogImageAlt: 'Turning Torso, vitt mot blått',
    keyboardHint: 'Flytta kartan med piltangenterna, zooma med + och −, svara med Enter.',
    guestThanksBefore: 'Tack till',
    guestThanksMiddle: 'som skickat in',
    begin: 'Börja',
    guess: 'Gissa',
    unpinLabel: 'Ta bort nålen',
    points: 'poäng',
    next: 'Nästa',
    close: 'Stäng',
    readMore: 'Läs mer',
    streetView: 'Gatuvy',
    elsewhereLink: 'Spela på malmodle.albinmedoc.se',
    elsewhereAfter: 'för mer statistik.',
    builderLink: 'Bygg en egen dag',
    builderPhone: 'Bygg-verktyget funkar bara på datorn.',
    share: 'Kopiera resultat',
    shareNative: 'Dela',
    practise: 'Öva',
    again: 'Spela igen',
    showMap: 'Visa på kartan',
    install: 'Installera',
    reportUrl: 'https://github.com/albinmedoc/lundodle/issues/new',
    report: 'Rapportera ett fel',
    mapTipLabel: 'Om kartan',
    mapTipText: 'Tryck på en plats på kartan för att läsa om den.',
    tagline: 'Kan du Malmö?',
  });
});

test('a Lund-like site model keeps product, domain, repository and storage identity separate', () => {
  const city = {
    ...cityContext('malmo').config,
    id: 'lund',
    productName: 'Lundödle',
    cityName: 'Lund',
    domain: 'lundodle.se',
    repository: 'owner/lundodle',
    storageNamespace: 'lundodle',
    seedNamespace: 'lund',
  };
  const model = siteModel(city);
  assert.equal(model.productName, 'Lundödle');
  assert.equal(model.cityId, 'lund');
  assert.equal(model.storageNamespace, 'lundodle');
  assert.equal(model.canonicalUrl, 'https://lundodle.se/');
  assert.equal(model.elsewhereLink, 'Spela på lundodle.se');
  assert.equal(model.reportUrl, 'https://github.com/owner/lundodle/issues/new');
  assert.equal(model.tagline, 'Kan du Lund?');
});

test('the Malmö template renders all current metadata, links and visible static copy', () => {
  const template = readFileSync('src/app/index.template.html', 'utf8');
  const html = renderTemplate(template, siteModel(cityContext('malmo').config));
  for (const exact of [
    '<html lang="sv" data-city-id="malmo" data-storage-namespace="malmodle">',
    '<title>Malmödle</title>',
    '<meta name="description" content="Tio platser i Malmö om dagen. Hitta dem på kartan.">',
    '<meta property="og:url" content="https://malmodle.albinmedoc.se/">',
    '<meta property="og:image" content="https://malmodle.albinmedoc.se/icons/og.png">',
    '<meta property="og:image:alt" content="Turning Torso, vitt mot blått">',
    '<a id="elsewherelink">Spela på malmodle.albinmedoc.se</a>',
    'href="https://github.com/albinmedoc/lundodle/issues/new"',
    '<p>Kan du Malmö?</p>',
    'Flytta kartan med piltangenterna, zooma med + och −, svara med Enter.',
    'Bygg-verktyget funkar bara på datorn.',
    'Tryck på en plats på kartan för att läsa om den.',
  ]) assert.ok(html.includes(exact), exact);
  assert.doesNotMatch(html, /{{|}}/);
});

test('moved pages render a city-specific title without changing redirect behavior', () => {
  assert.equal(movedPage('Lundodle'), `<!doctype html>
<meta charset="utf-8">
<title>Lundodle</title>
<link rel="canonical" href="/">
<script>location.replace('/' + location.search + location.hash);</script>
<meta http-equiv="refresh" content="0; url=/">
`);
});

test('default and explicit Malmö site builds keep exact HTML, map and worker identity', () => {
  const { root } = siteFixture();
  const implicit = join(root, 'implicit');
  const explicit = join(root, 'explicit');
  try {
    execFileSync(process.execPath, [resolve('scripts/build-site.mjs'), '--city-root', root, '--out', implicit], { cwd: root });
    execFileSync(process.execPath, [resolve('scripts/build-site.mjs'), '--city', 'malmo', '--city-root', root, '--out', explicit], { cwd: root });
    const expected = renderTemplate(readFileSync(join(root, 'src/app/index.template.html'), 'utf8'), siteModel(cityContext('malmo', root).config));
    for (const out of [implicit, explicit]) {
      assert.equal(readFileSync(join(out, 'index.html'), 'utf8'), expected);
      assert.equal(existsSync(join(out, 'index.template.html')), false);
      assert.equal(existsSync(join(out, 'map.pmtiles')), true);
      assert.equal(existsSync(join(out, 'malmo.pmtiles')), false);
      const worker = readFileSync(join(out, 'sw.js'), 'utf8');
      assert.match(worker, /^const CODE = 'malmo-code-[0-9a-f]{12}';$/m);
      assert.match(worker, /^const MAP = 'malmo-map-[0-9a-f]{12}';$/m);
      assert.match(worker, /^const STEADY = 'malmo-steady';$/m);
    }
    assert.equal(readFileSync(join(implicit, 'index.html'), 'utf8'), readFileSync(join(explicit, 'index.html'), 'utf8'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the dev server renders GET and HEAD HTML without src/app/index.html', async () => {
  assert.equal(existsSync('src/app/index.html'), false);
  const { root } = siteFixture();
  const port = 12000 + process.pid % 1000;
  const child = spawn(process.execPath, [resolve('scripts/serve.mjs'), '--city', 'malmo', '--city-root', root, '--port', String(port)], { cwd: root, stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  try {
    let response;
    for (let attempt = 0; attempt < 50; attempt += 1) {
      try {
        response = await fetch(`http://127.0.0.1:${port}/index.html`);
        if (response.ok) break;
      } catch {}
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.equal(response?.status, 200, stderr);
    const html = await response.text();
    assert.match(response.headers.get('content-type'), /^text\/html/);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(Number(response.headers.get('content-length')), Buffer.byteLength(html));
    assert.ok(html.includes('<title>Malmödle</title>'));
    const head = await fetch(`http://127.0.0.1:${port}/`, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(Number(head.headers.get('content-length')), Buffer.byteLength(html));
    assert.equal(await head.text(), '');

    const map = await fetch(`http://127.0.0.1:${port}/map.pmtiles`, { headers: { Range: 'bytes=0-15' } });
    assert.equal(map.status, 206);
    assert.equal((await map.arrayBuffer()).byteLength, 16);
    assert.match(map.headers.get('content-range'), /^bytes 0-15\//);
    const mapHead = await fetch(`http://127.0.0.1:${port}/map.pmtiles`, { method: 'HEAD' });
    assert.equal(mapHead.status, 200);
    assert.ok(Number(mapHead.headers.get('content-length')) > 16);
    assert.equal((await fetch(`http://127.0.0.1:${port}/malmo.pmtiles`)).status, 404);

    const template = readFileSync('src/app/index.template.html', 'utf8');
    for (const [path, method] of [
      ['/index.template.html', 'GET'],
      ['/index.template.html?probe=1', 'GET'],
      ['/index%2Etemplate%2Ehtml', 'GET'],
      ['/index.template.html', 'HEAD'],
      ['/index%2Etemplate%2Ehtml', 'HEAD'],
    ]) {
      const denied = await fetch(`http://127.0.0.1:${port}${path}`, { method });
      const deniedBody = await denied.text();
      assert.equal(denied.status, 404, `${method} ${path}`);
      assert.equal(deniedBody.includes(template), false, `${method} ${path}`);
      assert.doesNotMatch(deniedBody, /{{[A-Za-z][A-Za-z0-9]*}}/, `${method} ${path}`);
      assert.equal(deniedBody.includes('<title>{{productName}}</title>'), false, `${method} ${path}`);
    }
  } finally {
    child.kill();
    rmSync(root, { recursive: true, force: true });
  }
});
