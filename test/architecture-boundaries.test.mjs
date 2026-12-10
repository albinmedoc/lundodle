import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exactAllowlistViolations, pathBoundaryViolations, uiLiteralViolations } from './support/architecture.mjs';

test('production path guard rejects direct generated and city-source bypasses', () => {
  const source = `
    writeFileSync('build/site/result', 'x');
    readFileSync('.cache/shared/value');
    readFileSync('cities/beta/learn/value');
    writeFileSync(\`build/\${city}/site/result\`, 'ok');
  `;
  assert.equal(pathBoundaryViolations('scripts/probe.mjs', source).length, 3);
});

test('exact line allowlists reject duplicates and stale entries', () => {
  const allowlist = [{ file: 'app/probe.ts', line: "const legacy = 'malmoemaps';", count: 1 }];
  assert.deepEqual(exactAllowlistViolations(new Map([['app/probe.ts', "const legacy = 'malmoemaps';"]]), allowlist), []);
  assert.match(exactAllowlistViolations(new Map([['app/probe.ts', "const legacy = 'malmoemaps';\nconst legacy = 'malmoemaps';"]]), allowlist)[0], /expected 1, found 2/);
  assert.match(exactAllowlistViolations(new Map([['app/probe.ts', '']]), allowlist)[0], /expected 1, found 0/);
});

test('UI copy guard traces bounded local expressions into DOM text sinks', () => {
  const source = `
    const label = 'Hårdkodat';
    el.textContent = ready ? 'Hårdkodat' : '';
    el.innerHTML = 'Hårdkodat';
    el.setAttribute('aria-label', label);
    document.createTextNode('Hårdkodat');
    make('span', 'label', 'Hårdkodat');
  `;
  assert.equal(uiLiteralViolations('app/probe.ts', source).length, 5);
});
