import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { cityContext, readCityText } from '../scripts/lib/city.mts';
import { siteModel } from '../scripts/lib/template.mts';

const tracked = execFileSync('git', ['ls-files'], { encoding: 'utf8' }).trim().split('\n');
const shared = tracked.filter((file) => /^(app|worker|bygg|scripts|types)\//.test(file) && /\.(?:html|js|mjs|ts|mts)$/.test(file));
const read = (file) => readFileSync(file, 'utf8');

const identityAllowlist = new Map([
  ['scripts/facts-collect.mjs', [
    'for (const title of [name, `${name}, Malmö`, `${name} (Malmö)`, `${name}, Malmö kommun`, `Malmö ${stem}`]) {',
    'if (got && /Malmö/.test(got.text) && !/kan syfta på|kan avse/.test(got.text)) return got;',
    "const api = `https://sv.wikipedia.org/w/api.php?${new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', list: 'search', srsearch: `${name} Malmö`, srlimit: '5' })}`;",
    'if (got && /Malmö|Limhamn/.test(got.text) && !/kan syfta på|kan avse/.test(got.text)) return got;',
    "add('wikivoyage-sv', 'https://sv.wikivoyage.org/wiki/Malmö', voyageListings(voyageSv.parse.wikitext, name));",
    "add('wikivoyage-en', 'https://en.wikivoyage.org/wiki/Malmö', voyageListings(voyageEn.parse.wikitext, name));",
  ]],
  ['scripts/places-collect.mjs', [
    "const USER_AGENT = 'malmoemaps-build/1.0 (Malmödle, a daily map quiz; contact via repo)';",
  ]],
  ['scripts/lib/nominatim.mjs', [
    "const USER_AGENT = 'malmoemaps-build/1.0 (Malmödle, a daily map quiz; contact via repo)';",
  ]],
]);

test('shared production code has no undeclared city identity', () => {
  const configured = profiles().flatMap(({ value }) => [value.cityName, value.productName, value.domain, value.repository]);
  const forbidden = [...new Set([...configured, 'Malmö', 'Malmödle', 'malmodle.se', 'Lund', 'Lundödle'])];
  const found = [];
  const allowed = new Set();
  for (const file of shared) {
    for (const line of read(file).split('\n')) {
      if (!forbidden.some((value) => line.includes(value))) continue;
      const trimmed = line.trim();
      if ((identityAllowlist.get(file) ?? []).includes(trimmed)) allowed.add(`${file}: ${trimmed}`);
      else found.push(`${file}: ${trimmed}`);
    }
  }
  assert.deepEqual(found, []);
  for (const [file, lines] of identityAllowlist) for (const line of lines) assert.ok(allowed.has(`${file}: ${line}`), `stale identity allowlist: ${file}: ${line}`);
});

const cityDirectories = () => readdirSync('cities', { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
const profiles = () => cityDirectories().map((id) => ({ id, value: JSON.parse(read(`cities/${id}/city.json`)) }));

function schema(value) {
  if (Array.isArray(value)) return ['array', ...new Set(value.map((item) => JSON.stringify(schema(item))))].sort();
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((key) => [key, schema(value[key])]));
  return typeof value;
}

function fixtureRoot() {
  const root = mkdtempSync(join(tmpdir(), 'multi-city-conventions-'));
  const base = JSON.parse(read('cities/malmo/city.json'));
  for (const id of ['alpha', 'beta']) {
    mkdirSync(join(root, 'cities', id, 'learn'), { recursive: true });
    writeFileSync(join(root, 'cities', id, 'city.json'), JSON.stringify({
      ...base,
      id,
      productName: `${id}dle`,
      cityName: id,
      domain: `${id}.example`,
      repository: `owner/${id}`,
      storageNamespace: `${id}dle`,
      seedNamespace: id,
      map: { ...base.map, file: `${id}.pmtiles` },
    }));
    writeFileSync(join(root, 'cities', id, 'learn/value'), id);
  }
  return root;
}

test('all city profiles follow one schema', () => {
  const found = profiles();
  assert.ok(found.length > 0);
  const expected = schema(found[0].value);
  for (const city of found) assert.deepEqual(schema(city.value), expected, city.id);
});

test('city ids are unique safe path segments matching their directories', () => {
  const ids = [];
  for (const city of profiles()) {
    assert.match(city.value.id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/, city.id);
    assert.equal(city.value.id, city.id);
    ids.push(city.value.id);
  }
  assert.equal(new Set(ids).size, ids.length);
});

test('city contexts namespace build and cache output', () => {
  const root = fixtureRoot();
  try {
    const alpha = cityContext('alpha', root);
    const beta = cityContext('beta', root);
    assert.equal(alpha.build, resolve(root, 'build/alpha'));
    assert.equal(alpha.cache, resolve(root, '.cache/alpha'));
    assert.equal(beta.build, resolve(root, 'build/beta'));
    assert.equal(beta.cache, resolve(root, '.cache/beta'));
    assert.notEqual(alpha.build, beta.build);
    assert.notEqual(alpha.cache, beta.cache);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a city context cannot read another city profile', () => {
  const root = fixtureRoot();
  try {
    const alpha = cityContext('alpha', root);
    assert.equal(readCityText(alpha, 'learn/value'), 'alpha');
    for (const path of ['../beta/learn/value', '../../cities/beta/learn/value', resolve(root, 'cities/beta/learn/value')]) {
      assert.throws(() => readCityText(alpha, path), /unsafe path/);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('every released city has config, bounds, source data, branding and deployment config', () => {
  const released = JSON.parse(read('cities/released.json'));
  assert.ok(Array.isArray(released) && released.length > 0);
  for (const id of released) {
    for (const relative of ['city.json', 'bbox.json', 'learn', 'places', 'landmarks', 'assets/brand.json', 'wrangler.jsonc']) {
      assert.equal(existsSync(`cities/${id}/${relative}`), true, `${id}: ${relative}`);
    }
  }
});

test('the site template uses exactly the production model keys', () => {
  const template = read('app/index.template.html');
  const used = [...template.matchAll(/{{([A-Za-z][A-Za-z0-9]*)}}/g)].map((match) => match[1]);
  const known = Object.keys(siteModel(cityContext('malmo').config));
  assert.deepEqual([...new Set(used)].sort(), known.sort());
});

test('shared template UI copy is supplied by the Swedish text catalog', () => {
  const template = read('app/index.template.html');
  const text = template.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ');
  const literals = text.replace(/{{[A-Za-z][A-Za-z0-9]*}}/g, ' ').match(/[A-Za-zÅÄÖåäö]+/g) ?? [];
  assert.deepEqual(literals, ['i']);
  const source = siteModel.toString();
  const identity = new Set(['productName', 'cityId', 'storageNamespace', 'canonicalUrl', 'ogImageUrl', 'ogImageAlt', 'reportUrl']);
  for (const key of new Set([...template.matchAll(/{{([A-Za-z][A-Za-z0-9]*)}}/g)].map((match) => match[1]))) {
    if (!identity.has(key)) assert.match(source, new RegExp(`${key}: sv\\.site\\.`), key);
  }
  const directCopy = [];
  for (const file of shared.filter((name) => name.startsWith('app/') && name !== 'app/text/sv.mts')) {
    for (const [index, line] of read(file).split('\n').entries()) {
      if (/\.(?:textContent|innerText|ariaLabel)\s*=\s*['"`]\s*[A-Za-zÅÄÖåäö]|setAttribute\(\s*['"](?:aria-label|title)['"]\s*,\s*['"`]\s*[A-Za-zÅÄÖåäö]/.test(line)) directCopy.push(`${file}:${index + 1}`);
    }
  }
  assert.deepEqual(directCopy, []);
});
