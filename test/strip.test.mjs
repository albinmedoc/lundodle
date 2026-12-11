import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { builtName, isTyped, renamed, sourceFor, typedName, untyped } from '../scripts/lib/strip.mts';

const BLANK = /^\s$/;
const typed = execFileSync('git', ['ls-files'], { encoding: 'utf8' }).split('\n').filter(isTyped);

test('a typed file without its types is the same file with blanks where a type stood', () => {
  assert.ok(typed.length);
  for (const file of typed) {
    const source = readFileSync(file, 'utf8');
    const out = untyped(source);
    assert.equal(out.length, source.length, file);
    const changed = Array.from({ length: source.length }, (_, i) => i).find((i) => out[i] !== source[i] && !BLANK.test(out[i])) ?? -1;
    assert.equal(changed, -1, `${file} changes at ${changed}: ${source.slice(changed, changed + 40)}`);
    assert.notEqual(out, source, `${file} has no types`);
  }
});

test('an import of a typed file is served under the name the browser asks for', () => {
  assert.equal(renamed("import { a } from './a.mts';\nimport b from \"../b.ts\";"), "import { a } from './a.mjs';\nimport b from \"../b.js\";");
  assert.equal(renamed("const c = await import('./c.mts');"), "const c = await import('./c.mjs');");
  assert.equal(renamed("import { d } from '/d.mts';"), "import { d } from '/d.mjs';");
  const plain = "import { a } from './a.mjs';\nconst name = 'a.mts';\nimport fs from 'node:fs';";
  assert.equal(renamed(plain), plain);
});

test('a typed file is found by the name it is served under', () => {
  for (const file of typed) {
    assert.equal(typedName(builtName(file)), file);
    assert.equal(sourceFor(builtName(file)), file);
  }
  assert.equal(sourceFor('src/app/sw.js'), 'src/app/sw.js');
  assert.equal(sourceFor('src/app/nothing.mjs'), null);
});
