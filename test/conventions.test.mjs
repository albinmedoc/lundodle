import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const tracked = execFileSync('git', ['ls-files'], { encoding: 'utf8' }).split('\n').filter(Boolean);
const code = tracked.filter((f) => /\.(js|mjs|ts|mts)$/.test(f) && !f.startsWith('src/app/vendor/'));
const read = (file) => readFileSync(file, 'utf8');

const FILE_MOST = 600;
const LARGE = {
  'test/multi-city-conventions.test.mjs': 190,
};
const FUNCTION_MOST = 100;
const LONG = {
  'dev/week.js build': 105,
  'scripts/lib/build-lock.mts acquireBuildLock': 119,
};
const SLACK = 40;
const KNIP = 'node_modules/.bin/knip';

function bare(text) {
  let out = '';
  let i = 0;
  const skip = (quote) => {
    i += 1;
    while (i < text.length && text[i] !== quote) {
      if (text[i] === '\\') i += 1;
      else if (quote === '`' && text[i] === '$' && text[i + 1] === '{') {
        let depth = 1;
        i += 2;
        while (i < text.length && depth) {
          if (text[i] === '{') depth += 1;
          else if (text[i] === '}') depth -= 1;
          else if ('\'"`'.includes(text[i])) { skip(text[i]); continue; }
          if (depth) i += 1;
        }
      }
      i += 1;
    }
    i += 1;
    out += '""';
  };
  while (i < text.length) {
    const c = text[i];
    if ('\'"`'.includes(c)) skip(c);
    else if (c === '/' && text[i + 1] !== '/' && text[i + 1] !== '*' && /(^|[=>(,:;!&|?{}[\n]|return)\s*$/.test(out.slice(-12))) {
      i += 1;
      let set = false;
      while (i < text.length && (text[i] !== '/' || set) && text[i] !== '\n') {
        if (text[i] === '\\') i += 1;
        else if (text[i] === '[') set = true;
        else if (text[i] === ']') set = false;
        i += 1;
      }
      i += 1;
      out += '/r/';
    } else {
      out += c;
      i += 1;
    }
  }
  return out;
}

test('no code has a comment', () => {
  const found = [];
  for (const file of code) {
    bare(read(file)).split('\n').forEach((line, n) => { if (/\/\/|\/\*/.test(line)) found.push(`${file}:${n + 1}`); });
  }
  for (const file of tracked.filter((f) => f.endsWith('.css'))) {
    read(file).split('\n').forEach((line, n) => { if (line.includes('/*')) found.push(`${file}:${n + 1}`); });
  }
  for (const file of tracked.filter((f) => f.endsWith('.html'))) {
    read(file).split('\n').forEach((line, n) => { if (line.includes('<!--')) found.push(`${file}:${n + 1}`); });
  }
  assert.deepEqual(found, []);
});

test('what the browser and the Worker load imports nothing from outside the repo', () => {
  const found = [];
  for (const file of code.filter((f) => /^src\/(?:app|day-builder|worker)\//.test(f))) {
    for (const [, from] of read(file).matchAll(/(?:^|\n)\s*(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      if (from && !/^(\.{1,2})?\//.test(from)) found.push(`${file}: ${from}`);
    }
    for (const [, from] of read(file).matchAll(/(?:^|\n)\s*import\s*['"]([^'"]+)['"]/g)) {
      if (!/^(\.{1,2})?\//.test(from)) found.push(`${file}: ${from}`);
    }
  }
  assert.deepEqual(found, []);
});

test('nothing is exported, kept or installed that nothing uses', { skip: !existsSync(KNIP) && 'npm install has not been run' }, () => {
  const run = spawnSync(KNIP, ['--no-progress'], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stdout + run.stderr);
});

test('package.json holds the tools only, pinned exactly', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.dependencies, undefined);
  for (const [name, version] of Object.entries(pkg.devDependencies)) assert.match(version, /^\d+\.\d+\.\d+$/, name);
});

test('no file grows past what it holds today', () => {
  for (const file of code) {
    const lines = read(file).split('\n').length - 1;
    const most = LARGE[file] ?? FILE_MOST;
    assert.ok(lines <= most, `${file} has ${lines} lines, and may have ${most}`);
    if (LARGE[file]) assert.ok(most - lines < SLACK, `${file} has shrunk to ${lines} lines: lower its ${most} in LARGE`);
  }
  for (const file of Object.keys(LARGE)) assert.ok(code.includes(file), `${file} in LARGE is gone`);
});

test('no function grows past what it holds today', () => {
  const seen = new Set();
  for (const file of code.filter((f) => !f.startsWith('test/'))) {
    const lines = read(file).split('\n');
    lines.forEach((line, i) => {
      const name = line.match(/^(?:export\s+)?(?:async\s+)?function\s*\*?\s*(\w+)/)?.[1];
      if (!name) return;
      const end = lines.findIndex((l, j) => j > i && l.startsWith('}'));
      const length = end - i;
      const key = `${file} ${name}`;
      const most = LONG[key] ?? FUNCTION_MOST;
      seen.add(key);
      assert.ok(length <= most, `${name} in ${file} has ${length} lines, and may have ${most}`);
      if (LONG[key]) assert.ok(most - length < SLACK, `${name} in ${file} has shrunk to ${length} lines: lower its ${most} in LONG`);
    });
  }
  for (const key of Object.keys(LONG)) assert.ok(seen.has(key), `${key} in LONG is gone`);
});
