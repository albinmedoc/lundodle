import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { cityContext, readCityText } from '../scripts/lib/city.mts';
import { siteModel } from '../scripts/lib/template.mts';
import { pathBoundaryViolations, uiLiteralViolations } from './support/architecture.mjs';
import { identityExceptions, pathExceptions } from './support/architecture-exceptions.mjs';

const tracked = execFileSync('git', ['ls-files'], { encoding: 'utf8' }).trim().split('\n');
const sharedRoots = ['src/app', 'src/day-builder', 'src/worker', 'src/types', 'scripts'];
const shared = tracked.filter((file) => sharedRoots.some((root) => file.startsWith(`${root}/`)) && /\.(?:html|js|mjs|ts|mts)$/.test(file));
const read = (file) => readFileSync(file, 'utf8');


const identityAllowlist = new Map(identityExceptions.map(({ file, lines }) => [file, lines]));
const foldIdentity = (value) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const pathAllowlist = new Map(pathExceptions.map(({ file, lines }) => [file, lines]));
const hasIdentity = (line, value) => (value === 'lund' ? foldIdentity(line).replace(/(?<![\p{L}\p{N}])lundodle(?![\p{L}\p{N}])/gu, '') : foldIdentity(line)).includes(value);


test('shared production code has no undeclared city identity', () => {
  for (const [line, value, expected] of [
    ['Lundodle', 'lund', false], ['lundodle-build', 'lund', false], ['lundodlex', 'lund', true], ['prelundodlepost', 'lund', true], ['ölundodle', 'lund', true], ['lundodle-lund', 'lund', true], ['Lund', 'lund', true], ['lundodle.example', 'lundodle.example', true], ['albinmedoc/lundodle', 'albinmedoc/lundodle', true],
  ]) assert.equal(hasIdentity(line, value), expected, `${line}: ${value}`);
  const configured = profiles().flatMap(({ value }) => [value.cityName, value.productName, value.domain, value.repository]).filter((value) => foldIdentity(value) !== 'lundodle');
  const forbidden = [...new Set([...configured, 'malmoemaps', 'Lar dig Malmo'].map(foldIdentity))];
  const found = [];
  const allowed = new Map();
  for (const file of shared) {
    for (const line of read(file).split('\n')) {
      if (!forbidden.some((value) => hasIdentity(line, value))) continue;
      const trimmed = line.trim();
      if ((identityAllowlist.get(file) ?? []).includes(trimmed)) {
        const key = `${file}: ${trimmed}`;
        allowed.set(key, (allowed.get(key) ?? 0) + 1);
      } else found.push(`${file}: ${trimmed}`);
    }
  }
  assert.deepEqual(found, []);
  for (const exception of identityExceptions) assert.ok(exception.reason.length > 20, `identity exception reason: ${exception.file}`);
  for (const [file, lines] of identityAllowlist) for (const line of lines) assert.equal(allowed.get(`${file}: ${line}`) ?? 0, 1, `identity allowlist count: ${file}: ${line}`);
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
    }));
    writeFileSync(join(root, 'cities', id, 'learn/value'), id);
  }
  return root;
}

test('all city profiles follow one schema and pass the authoritative validator', () => {
  const found = profiles();
  assert.ok(found.length > 0);
  const expected = schema(found[0].value);
  for (const city of found) {
    assert.deepEqual(schema(city.value), expected, city.id);
    assert.deepEqual(cityContext(city.id).config, city.value, city.id);
  }
});

test('same-shape malformed city profiles fail authoritative validation', () => {
  const root = fixtureRoot();
  try {
    const path = join(root, 'cities/alpha/city.json');
    const city = JSON.parse(read(path));
    writeFileSync(path, JSON.stringify({ ...city, domain: 'https://alpha.example/path' }));
    assert.throws(() => cityContext('alpha', root), /domain/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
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
    for (const relative of ['city.json', 'bbox.json', 'learn', 'places', 'assets/brand.json', 'wrangler.jsonc']) {
      assert.equal(existsSync(`cities/${id}/${relative}`), true, `${id}: ${relative}`);
    }
  }
});

test('the site template uses exactly the production model keys', () => {
  const template = read('src/app/index.template.html');
  const used = [...template.matchAll(/{{([A-Za-z][A-Za-z0-9]*)}}/g)].map((match) => match[1]);
  const known = Object.keys(siteModel(cityContext('malmo').config));
  assert.deepEqual([...new Set(used)].sort(), known.sort());
});

test('shared template UI copy is supplied by the Swedish text catalog', () => {
  const template = read('src/app/index.template.html');
  const text = template.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ');
  const literals = text.replace(/{{[A-Za-z][A-Za-z0-9]*}}/g, ' ').match(/[A-Za-zÅÄÖåäö]+/g) ?? [];
  assert.deepEqual(literals, ['i']);
  const source = siteModel.toString();
  const identity = new Set(['productName', 'cityId', 'storageNamespace', 'canonicalUrl', 'ogImageUrl', 'ogImageAlt', 'reportUrl']);
  for (const key of new Set([...template.matchAll(/{{([A-Za-z][A-Za-z0-9]*)}}/g)].map((match) => match[1]))) {
    if (!identity.has(key)) assert.match(source, new RegExp(`${key}: sv\\.site\\.`), key);
  }
  const directCopy = shared
    .filter((name) => name.startsWith('src/app/') && /\.(?:js|mjs|ts|mts)$/.test(name) && name !== 'src/app/text/sv.mts')
    .flatMap((file) => uiLiteralViolations(file, read(file)));
  assert.deepEqual(directCopy, []);
});

test('tracked shared production code uses city-scoped generated paths and central city I/O', () => {
  const files = new Map(shared.filter((file) => /\.(?:js|mjs|ts|mts)$/.test(file)).map((file) => [file, read(file)]));
  const allowed = new Map();
  const found = [];
  for (const [file, source] of files) {
    const lines = source.split('\n');
    for (const violation of pathBoundaryViolations(file, source)) {
      const lineNumber = Number(violation.match(/^[^:]+:(\d+):/)?.[1]);
      const line = lines[lineNumber - 1]?.trim();
      if ((pathAllowlist.get(file) ?? []).includes(line)) {
        const key = `${file}: ${line}`;
        allowed.set(key, (allowed.get(key) ?? 0) + 1);
      } else found.push(violation);
    }
  }
  assert.deepEqual(found, []);
  for (const exception of pathExceptions) {
    assert.ok(exception.reason.length > 20, `path exception reason: ${exception.file}`);
    for (const line of exception.lines) assert.equal(allowed.get(`${exception.file}: ${line}`) ?? 0, exception.count ?? 1, `path allowlist count: ${exception.file}: ${line}`);
  }
});
