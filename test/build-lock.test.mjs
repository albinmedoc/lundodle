import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { acquireBuildLock } from '../scripts/lib/build-lock.mts';

const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const validToken = (pid) => `${pid}-00000000-0000-4000-8000-${String(pid).padStart(12, '0')}`;

function lockFiles(root) {
  return readdirSync(root).filter((name) => name.startsWith('.site.lock'));
}

test('stale takeover restores a replacement lock instead of deleting or claiming it', () => {
  const root = mkdtempSync(join(tmpdir(), 'build-lock-replacement-'));
  const lock = join(root, '.site.lock');
  const staleToken = validToken(99999991);
  const replacementToken = validToken(process.pid);
  const replacementOwner = `${lock}.owner-${replacementToken}`;
  try {
    writeFileSync(`${lock}.owner-${staleToken}`, JSON.stringify({ pid: 99999991, token: staleToken, created: 1 }));
    linkSync(`${lock}.owner-${staleToken}`, lock);
    assert.throws(() => acquireBuildLock(lock, {
      timeout: 50,
      token: validToken(99999992),
      hooks: {
        beforeStaleRename() {
          rmSync(lock);
          writeFileSync(replacementOwner, JSON.stringify({ pid: process.pid, token: replacementToken, created: Date.now() }));
          linkSync(replacementOwner, lock);
          linkSync(replacementOwner, `${lock}.guard`);
        },
      },
    }), /timed out waiting for build lock/);
    assert.equal(JSON.parse(readFileSync(lock, 'utf8')).token, replacementToken);
    assert.equal(JSON.parse(readFileSync(`${lock}.guard`, 'utf8')).token, replacementToken);
    assert.equal(existsSync(replacementOwner), true);
    assert.equal(lockFiles(root).some((name) => name.includes('.stale-')), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('simultaneous stale recovery serializes three contenders and removes crashed owner residue', { timeout: 30000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'build-lock-contenders-'));
  const lock = join(root, '.site.lock');
  const staleToken = validToken(99999993);
  const staleOwner = `${lock}.owner-${staleToken}`;
  const worker = join(root, 'worker.mjs');
  try {
    writeFileSync(staleOwner, JSON.stringify({ pid: 99999993, token: staleToken, created: 1 }));
    linkSync(staleOwner, lock);
    writeFileSync(worker, `
import { existsSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { acquireBuildLock } from ${JSON.stringify(pathToFileURL(resolve('scripts/lib/build-lock.mts')).href)};
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const [lock, root] = process.argv.slice(2);
const held = acquireBuildLock(lock, { timeout: 10000 });
const mine = root + '/critical-' + process.pid;
try {
  const others = readdirSync(root).filter((name) => name.startsWith('critical-'));
  if (others.length) writeFileSync(root + '/violation-' + process.pid, others.join(','));
  writeFileSync(mine, 'held');
  pause(80);
} finally {
  rmSync(mine, { force: true });
  held.release();
}
`);
    const children = Array.from({ length: 3 }, () => spawn(process.execPath, [worker, lock, root], { stdio: 'pipe' }));
    const results = await Promise.all(children.map((child) => new Promise((done, reject) => {
      let stderr = '';
      child.stderr.on('data', (chunk) => { stderr += chunk; });
      child.on('error', reject);
      child.on('exit', (code) => done({ code, stderr }));
    })));
    for (const result of results) assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(readdirSync(root).filter((name) => name.startsWith('violation-')), []);
    assert.deepEqual(lockFiles(root), []);
    assert.equal(existsSync(staleOwner), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('stale owner cleanup rejects malformed tokens and cannot escape the lock directory', () => {
  const root = mkdtempSync(join(tmpdir(), 'build-lock-token-'));
  const lock = join(root, '.site.lock');
  const victim = join(dirname(root), `victim-${process.pid}`);
  try {
    writeFileSync(victim, 'keep');
    writeFileSync(lock, JSON.stringify({ pid: 99999994, token: `../../${victim.split('/').pop()}`, created: 1 }));
    const held = acquireBuildLock(lock, { timeout: 1000 });
    held.release();
    assert.equal(readFileSync(victim, 'utf8'), 'keep');
    assert.deepEqual(lockFiles(root), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(victim, { force: true });
  }
});
