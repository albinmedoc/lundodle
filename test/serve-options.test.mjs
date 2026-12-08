import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ready = ['build/malmo/data/quiz.json', 'build/malmo/data/quiz-all.json', 'build/malmo/style.json', '.cache/malmo/map.pmtiles'].every(existsSync);

test('serve validates all valued and numeric options before database or listener side effects', { timeout: 60000, skip: ready ? false : 'selected city artifacts are missing' }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'serve-options-'));
  const port = 18000 + process.pid % 1000;
  try {
    const db = join(root, 'invalid-options.sqlite');
    const cases = [
      [['--port', 'NaN'], /--port.*valid/i],
      [['--port', '70000'], /--port.*valid/i],
      [['--port', '1.5'], /--port.*valid/i],
      [['--host', '--fake', '1'], /--host requires a value/i],
      [['--host', 'bad host'], /--host must be a valid host/i],
      [['--db', '--fake', '1'], /--db requires a value/i],
      [['--fake'], /--fake requires a value/i],
      [['--fake', '--shift', '1'], /--fake requires a value/i],
      [['--fake', '-1'], /--fake.*nonnegative integer/i],
      [['--fake', '1.5'], /--fake.*nonnegative integer/i],
      [['--fake', 'Infinity'], /--fake.*nonnegative integer/i],
      [['--trickle', '-1'], /--trickle.*nonnegative/i],
      [['--trickle', 'NaN'], /--trickle.*nonnegative/i],
      [['--shift', 'Infinity'], /--shift.*finite/i],
      [['--shift', 'NaN'], /--shift.*finite/i],
    ];
    for (const [extra, message] of cases) {
      rmSync(db, { force: true });
      const run = spawnSync(process.execPath, [resolve('scripts/serve.mjs'), '--city', 'malmo', ...extra, '--port', String(port), '--db', db], {
        encoding: 'utf8', timeout: 3000, killSignal: 'SIGKILL',
      });
      assert.equal(run.error, undefined, `${extra.join(' ')} timed out`);
      assert.notEqual(run.status, 0, extra.join(' '));
      assert.match(run.stderr, message, extra.join(' '));
      assert.equal(existsSync(db), false, extra.join(' '));
      const probe = createServer();
      await new Promise((done, reject) => {
        probe.once('error', reject);
        probe.listen(port, '127.0.0.1', () => probe.close(done));
      });
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
