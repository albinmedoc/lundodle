import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as cityModule from '../scripts/lib/city.mts';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'city-content-boundary-'));
  mkdirSync(join(root, 'cities'), { recursive: true });
  cpSync(resolve('cities/malmo'), join(root, 'cities/malmo'), { recursive: true });
  return { root, context: cityModule.cityContext('malmo', root) };
}

function writeJson(context, relative, value) {
  writeFileSync(context.cityPath(relative), `${JSON.stringify(value, null, 2)}\n`);
}

function sentinel(root) {
  const signals = join(root, 'signals');
  mkdirSync(signals);
  const preload = join(root, 'preload.mjs');
  writeFileSync(preload, `
    import { appendFileSync } from 'node:fs';
    import childProcess from 'node:child_process';
    import { syncBuiltinESMExports } from 'node:module';
    globalThis.fetch = () => { appendFileSync(${JSON.stringify(join(signals, 'network'))}, 'fetch'); throw new Error('NETWORK_SENTINEL'); };
    const reject = () => { appendFileSync(${JSON.stringify(join(signals, 'child'))}, 'child'); throw new Error('CHILD_SENTINEL'); };
    childProcess.spawnSync = reject;
    childProcess.execFileSync = reject;
    syncBuiltinESMExports();
  `);
  return { signals, preload };
}

test('malformed handmade days fail before child, network, cache or output work', () => {
  for (const script of ['prepare.mjs', 'build.mjs']) {
    const { root, context } = fixture();
    const { signals, preload } = sentinel(root);
    try {
      const document = cityModule.readCityJson(context, 'learn/days.json');
      Object.values(document.days)[0].slots[0].type = 'unknown';
      writeJson(context, 'learn/days.json', document);
      const run = spawnSync(process.execPath, [
        '--import', pathToFileURL(preload).href,
        resolve('scripts', script), '--city', 'malmo', '--city-root', root,
      ], { encoding: 'utf8' });
      assert.equal(run.status, 1, `${script}: ${run.stdout}${run.stderr}`);
      assert.match(run.stderr, /type unknown is not a question type/, script);
      assert.equal(existsSync(join(signals, 'child')), false, `${script}: child process work occurred`);
      assert.equal(existsSync(join(signals, 'network')), false, `${script}: network work occurred`);
      assert.equal(existsSync(join(root, 'build')), false, `${script}: build work occurred`);
      assert.equal(existsSync(join(root, '.cache')), false, `${script}: cache work occurred`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});
