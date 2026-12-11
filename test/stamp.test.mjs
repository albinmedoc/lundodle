import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { codeHash, mapHash, stampWorker } from '../scripts/lib/stamp.mts';

test('the code cache is named after every built file but the worker, the map and the builder', () => {
  const dir = mkdtempSync(join(tmpdir(), 'stamp-'));
  mkdirSync(join(dir, 'data'));
  mkdirSync(join(dir, 'bygg'));
  writeFileSync(join(dir, 'app.js'), 'a');
  writeFileSync(join(dir, 'data', 'quiz.json'), '{}');
  writeFileSync(join(dir, 'sw.js'), 'x');
  writeFileSync(join(dir, 'map.pmtiles'), 'm');
  writeFileSync(join(dir, 'bygg', 'builder.js'), 'b');
  const first = codeHash(dir);
  assert.match(first, /^[0-9a-f]{12}$/);
  writeFileSync(join(dir, 'sw.js'), 'y');
  writeFileSync(join(dir, 'map.pmtiles'), 'n');
  writeFileSync(join(dir, 'bygg', 'builder.js'), 'c');
  assert.equal(codeHash(dir), first);
  writeFileSync(join(dir, 'data', 'quiz.json'), '{"items":[]}');
  assert.notEqual(codeHash(dir), first);
});

test('the map cache is named after the map alone', () => {
  const dir = mkdtempSync(join(tmpdir(), 'stamp-'));
  writeFileSync(join(dir, 'app.js'), 'a');
  writeFileSync(join(dir, 'map.pmtiles'), 'm');
  const first = mapHash(dir);
  assert.match(first, /^[0-9a-f]{12}$/);
  writeFileSync(join(dir, 'app.js'), 'b');
  assert.equal(mapHash(dir), first);
  writeFileSync(join(dir, 'map.pmtiles'), 'n');
  assert.notEqual(mapHash(dir), first);
});

test('the worker in the repo carries the names the build replaces for each city', () => {
  const stamped = stampWorker(readFileSync('src/app/sw.js', 'utf8'), 'malmo', 'abc123abc123', 'def456def456');
  assert.match(stamped, /^const CODE = 'malmo-code-abc123abc123';$/m);
  assert.match(stamped, /^const MAP = 'malmo-map-def456def456';$/m);
  assert.match(stamped, /^const STEADY = 'malmo-steady';$/m);
  const lund = stampWorker(readFileSync('src/app/sw.js', 'utf8'), 'lund', '111111111111', '222222222222');
  assert.match(lund, /^const CODE = 'city:lund:code:111111111111';$/m);
  assert.match(lund, /^const MAP = 'city:lund:map:222222222222';$/m);
  assert.match(lund, /^const STEADY = 'city:lund:steady';$/m);
  assert.throws(() => stampWorker("const CODE = 'city-code';\nconst MAP = 'city-map-2';", 'malmo', 'abc123abc123', 'def456def456'));
});

test('worker stamping rejects ambiguous, commented, malformed and partly stamped declarations', () => {
  const base = readFileSync('src/app/sw.js', 'utf8');
  const stamp = (source) => stampWorker(source, 'lund', '111111111111', '222222222222');
  for (const source of [
    `// const CITY = 'city';\n${base.replace("const CITY = 'city';", "const CITY = 'lund';")}`,
    `${base}\nconst CODE = 'city-code';\n`,
    base.replace("const MAP = 'city-map';", "const MAP = 'city-map'; const MAP = 'city-map';"),
    base.replace("const STEADY = 'city-steady';", "let STEADY = 'city-steady';"),
    base.replace("const STEADY = 'city-steady';", "{\nconst STEADY = 'city-steady';\n}"),
    base.replace("const CODE = 'city-code';", "const CODE='city-code';"),
    base.replace("const CITY = 'city';", "const CITY = 'lund';"),
    base.replace("const CITY = 'city';", "const CITY = 'city';\nconst CITY_EXTRA = 'city';"),
    `${base}\nconst DECOY = \`city-code\`;\n`,
    `${base}\nconst DECOY = \`city-\${'code'}\`;\n`,
    `${base}\nconst DECOY = \`city\${'-map'}\`;\n`,
    `${base}\nconst DECOY = 'city-' + 'steady';\n`,
    `${base}\n\`^city:\${CITY}:code:\${version}$\`;\n`,
    `${base}\ntag\`^city:\${CITY}:code:\${version}$\`;\n`,
    `${base}\nconst DECOY = 'ci' + 'ty-code';\n`,
    `${base}\nconst DECOY = 'city-co' + 'de';\n`,
  ]) assert.throws(() => stamp(source));
  assert.throws(() => stampWorker(base, "lund';throw new Error('x')//", '111111111111', '222222222222'), /city id/);
  assert.throws(() => stampWorker(base, 'lund', '11111111111g', '222222222222'), /hash/);
});
