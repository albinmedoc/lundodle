import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { differs, proofOf } from '../scripts/lib/proof.mts';

const skip = !existsSync('build/malmo/data/quiz.json') || !existsSync('build/malmo/data/quiz-all.json') ? 'build/malmo/data is missing' : false;

test('a build is the same game as itself, and a month that differs is named', { skip }, async () => {
  const a = await proofOf('.', '2026-11-25');
  const b = await proofOf('.', '2026-11-25');
  assert.deepEqual(differs(a, b), []);
  assert.ok(Object.keys(a.days).includes('2027-11'));
  const other = { ...b, quiz: 'x', days: { ...b.days, '2027-01': 'x' } };
  assert.deepEqual(differs(a, other), ['build/malmo/data/quiz.json', 'what is asked, shown or scored in 2027-01']);
});
