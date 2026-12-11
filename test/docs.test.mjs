import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const tracked = execFileSync('git', ['ls-files'], { encoding: 'utf8' }).split('\n').filter(Boolean);
const docs = tracked.filter((f) => f.endsWith('.md'));
const read = (file) => readFileSync(file, 'utf8');
const names = new Set(tracked.map((f) => f.split('/').pop()));
const BUILT = /^(build|data)\//;
const VENDORED = /^vendor\//;
const BUILT_NAMES = new Set(['quiz.json', 'quiz-all.json']);
const FILE = /^[\w.\-/]+\.(mjs|mts|js|ts|json|jsonc|md|sh|html|css|yml|sql)$/;
const ignored = (file) => spawnSync('git', ['check-ignore', '--quiet', '--', file]).status === 0;

const words = (doc) => [...read(doc).matchAll(/`([^`\n]+)`/g)]
  .flatMap(([, span]) => span.split(/\s+/))
  .map((w) => w.replace(/[,;:)]+$/, '').replace(/^\(/, '').replace(/^\//, ''));

test('a file a doc names is there', () => {
  const found = [];
  for (const doc of docs) {
    for (const word of words(doc).filter((w) => FILE.test(w))) {
      const cityRelative = /^(learn|places|landmarks)\//.test(word) ? `cities/malmo/${word}` : word === 'config/bbox.json' ? 'cities/malmo/bbox.json' : null;
      const there = word.includes('/') ? tracked.includes(word) || ignored(word) || Boolean(cityRelative && (tracked.includes(cityRelative) || ignored(cityRelative))) || BUILT.test(word) || VENDORED.test(word) : names.has(word) || BUILT_NAMES.has(word);
      if (!there) found.push(`${doc}: ${word}`);
    }
  }
  assert.deepEqual([...new Set(found)], []);
});

test('a command a doc gives is one its script takes', () => {
  const found = [];
  for (const doc of docs) {
    for (const [, script, rest] of read(doc).matchAll(/node (scripts\/[\w-]+\.mjs)([^\n#`]*)/g)) {
      if (!tracked.includes(script)) continue;
      const source = read(script);
      for (const [flag] of rest.matchAll(/--[a-z-]+/g)) {
        if (!source.includes(`'${flag}'`) && !(flag === '--city' && (source.includes('cityArg(') || source.includes('requiredCityArg(')))) found.push(`${doc}: ${script} ${flag}`);
      }
    }
  }
  assert.deepEqual([...new Set(found)], []);
});
