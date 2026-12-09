import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { cityContext } from '../scripts/lib/city.mts';
import { gitCityText, gitDataChanges } from '../scripts/lib/git-city.mts';

const BASE = 'c42c4f9b533c8c8e121eddd5aeb87fa702dfb430';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });

test('Git history reads Malmö data before and after the city-profile relocation', () => {
  const context = cityContext('malmo');
  assert.equal(gitCityText(context, BASE, 'learn/core.json'), readFileSync(context.cityPath('learn/core.json'), 'utf8'));
  assert.equal(gitCityText(context, 'HEAD', 'learn/core.json'), readFileSync(context.cityPath('learn/core.json'), 'utf8'));
  assert.deepEqual(gitDataChanges(context, BASE), []);
});

test('Git history fallback is isolated to Malmö legacy source paths', () => {
  const context = { ...cityContext('malmo'), config: { ...cityContext('malmo').config, id: 'lund' }, cityRoot: cityContext('malmo').cityRoot.replace(/malmo$/, 'lund') };
  assert.equal(gitCityText(context, BASE, 'learn/core.json'), null);
  assert.equal(git('show', `${BASE}:learn/core.json`).length > 0, true);
});
