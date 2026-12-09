import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { acquireBuildLock } from '../scripts/lib/build-lock.mts';

const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const validToken = (pid) => `${pid}-00000000-0000-4000-8000-${String(pid).padStart(12, '0')}`;

function lockFiles(root) {
  return readdirSync(root).filter((name) => name.startsWith('.site.lock'));
}

test('acquisition exception cleanup preserves replacement owner lock and guard pathnames', () => {
  const root = mkdtempSync(join(tmpdir(), 'build-lock-acquire-cleanup-'));
  const lock = join(root, '.site.lock');
  const token = validToken(99999979);
  const owner = `${lock}.owner-${token}`;
  const guard = `${lock}.guard`;
  const replacements = new Map();
  try {
    assert.throws(() => acquireBuildLock(lock, {
      timeout: 1000,
      token,
      hooks: {
        afterAcquire() {
          const originalPin = `${owner}.original-pin`;
          linkSync(owner, originalPin);
          for (const [path, bytes] of [[owner, 'replacement-owner'], [lock, 'replacement-lock'], [guard, 'replacement-guard']]) {
            rmSync(path);
            writeFileSync(path, bytes);
            replacements.set(path, statSync(path, { bigint: true }));
          }
          rmSync(originalPin);
          throw new Error('injected acquisition failure');
        },
      },
    }), /injected acquisition failure/);
    for (const [path, bytes] of [[owner, 'replacement-owner'], [lock, 'replacement-lock'], [guard, 'replacement-guard']]) {
      const after = statSync(path, { bigint: true });
      const before = replacements.get(path);
      assert.equal(after.dev, before.dev, path);
      assert.equal(after.ino, before.ino, path);
      assert.equal(readFileSync(path, 'utf8'), bytes, path);
    }
    assert.equal(lockFiles(root).some((name) => name.includes('.release-')), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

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

test('stale takeover preserves a replacement at the recorded owner pathname', () => {
  const root = mkdtempSync(join(tmpdir(), 'build-lock-owner-replacement-'));
  const lock = join(root, '.site.lock');
  const staleToken = validToken(99999995);
  const staleOwner = `${lock}.owner-${staleToken}`;
  let replacementIdentity;
  try {
    writeFileSync(staleOwner, JSON.stringify({ pid: 99999995, token: staleToken, created: 1 }));
    linkSync(staleOwner, lock);
    linkSync(staleOwner, `${lock}.guard`);
    const held = acquireBuildLock(lock, {
      timeout: 1000,
      token: validToken(99999996),
      hooks: {
        beforeStaleRename() {
          rmSync(staleOwner);
          writeFileSync(staleOwner, 'replacement-owner-bytes');
          replacementIdentity = statSync(staleOwner, { bigint: true });
        },
      },
    });
    held.release();
    const after = statSync(staleOwner, { bigint: true });
    assert.equal(after.dev, replacementIdentity.dev);
    assert.equal(after.ino, replacementIdentity.ino);
    assert.equal(readFileSync(staleOwner, 'utf8'), 'replacement-owner-bytes');
    assert.equal(existsSync(lock), false);
    assert.equal(existsSync(`${lock}.guard`), false);
    assert.equal(lockFiles(root).some((name) => name.includes('.stale-') || name.includes('.release-')), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('lock owner reclaims an orphan guard from a dead owner', () => {
  const root = mkdtempSync(join(tmpdir(), 'build-lock-orphan-guard-'));
  const lock = join(root, '.site.lock');
  const staleToken = validToken(99999997);
  const staleOwner = `${lock}.owner-${staleToken}`;
  try {
    writeFileSync(staleOwner, JSON.stringify({ pid: 99999997, token: staleToken, created: 1 }));
    linkSync(staleOwner, `${lock}.guard`);
    const held = acquireBuildLock(lock, { timeout: 1000, token: validToken(99999998) });
    held.release();
    assert.equal(existsSync(staleOwner), false);
    assert.deepEqual(lockFiles(root), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('only the installed lock owner reclaims an orphan guard across contenders', { timeout: 30000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'build-lock-orphan-contenders-'));
  const lock = join(root, '.site.lock');
  const staleToken = validToken(99999986);
  const staleOwner = `${lock}.owner-${staleToken}`;
  const worker = join(root, 'orphan-worker.mjs');
  try {
    writeFileSync(staleOwner, JSON.stringify({ pid: 99999986, token: staleToken, created: 1 }));
    linkSync(staleOwner, `${lock}.guard`);
    writeFileSync(worker, `
import { readdirSync, rmSync, writeFileSync } from 'node:fs';
import { acquireBuildLock } from ${JSON.stringify(pathToFileURL(resolve('scripts/lib/build-lock.mts')).href)};
const [lock, root] = process.argv.slice(2);
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const held = acquireBuildLock(lock, { timeout: 10000 });
const mine = root + '/orphan-critical-' + process.pid;
try {
  const others = readdirSync(root).filter((name) => name.startsWith('orphan-critical-'));
  if (others.length) writeFileSync(root + '/orphan-violation-' + process.pid, others.join(','));
  writeFileSync(mine, 'held');
  pause(40);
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
    assert.deepEqual(readdirSync(root).filter((name) => name.startsWith('orphan-violation-')), []);
    assert.equal(existsSync(staleOwner), false);
    assert.deepEqual(lockFiles(root), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('orphan guard recovery preserves an identity-changing replacement guard', () => {
  const root = mkdtempSync(join(tmpdir(), 'build-lock-guard-replacement-'));
  const lock = join(root, '.site.lock');
  const staleToken = validToken(99999989);
  const staleOwner = `${lock}.owner-${staleToken}`;
  const replacementToken = validToken(process.pid);
  const replacementOwner = `${lock}.owner-${replacementToken}`;
  let replacementIdentity;
  try {
    writeFileSync(staleOwner, JSON.stringify({ pid: 99999989, token: staleToken, created: 1 }));
    linkSync(staleOwner, `${lock}.guard`);
    assert.throws(() => acquireBuildLock(lock, {
      timeout: 50,
      token: validToken(99999988),
      hooks: {
        beforeOrphanGuardRename() {
          rmSync(`${lock}.guard`);
          writeFileSync(replacementOwner, JSON.stringify({ pid: process.pid, token: replacementToken, created: 2 }));
          linkSync(replacementOwner, `${lock}.guard`);
          rmSync(staleOwner);
          replacementIdentity = statSync(`${lock}.guard`, { bigint: true });
        },
      },
    }), /timed out waiting for build lock/);
    const after = statSync(`${lock}.guard`, { bigint: true });
    assert.equal(after.dev, replacementIdentity.dev);
    assert.equal(after.ino, replacementIdentity.ino);
    assert.equal(JSON.parse(readFileSync(`${lock}.guard`, 'utf8')).token, replacementToken);
    assert.equal(existsSync(replacementOwner), true);
    assert.equal(existsSync(lock), false);
    assert.equal(lockFiles(root).some((name) => name.includes('.orphan-') || name.includes('.release-')), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('orphan live and malformed guards are preserved until timeout', () => {
  for (const kind of ['live', 'malformed']) {
    const root = mkdtempSync(join(tmpdir(), `build-lock-${kind}-guard-`));
    const lock = join(root, '.site.lock');
    const guard = `${lock}.guard`;
    try {
      if (kind === 'live') {
        const liveToken = validToken(process.pid);
        const liveOwner = `${lock}.owner-${liveToken}`;
        writeFileSync(liveOwner, JSON.stringify({ pid: process.pid, token: liveToken, created: 1 }));
        linkSync(liveOwner, guard);
      } else {
        writeFileSync(guard, '{not-json');
      }
      const before = statSync(guard, { bigint: true });
      const bytes = readFileSync(guard);
      assert.throws(() => acquireBuildLock(lock, { timeout: 50, token: validToken(99999987) }), /timed out waiting for build lock/);
      const after = statSync(guard, { bigint: true });
      assert.equal(after.dev, before.dev, kind);
      assert.equal(after.ino, before.ino, kind);
      assert.deepEqual(readFileSync(guard), bytes, kind);
      assert.equal(existsSync(lock), false, kind);
      assert.equal(existsSync(`${lock}.owner-${validToken(99999987)}`), false, kind);
      assert.equal(lockFiles(root).some((name) => name.includes('.orphan-') || name.includes('.release-')), false, kind);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test('release keeps the original inode allocated until replacement-sensitive lock cleanup finishes', () => {
  const root = mkdtempSync(join(tmpdir(), 'build-lock-release-inode-'));
  const lock = join(root, '.site.lock');
  try {
    for (let iteration = 0; iteration < 128; iteration += 1) {
      const token = `${process.pid}-00000000-0000-4000-8000-${String(iteration + 1).padStart(12, '0')}`;
      const owner = `${lock}.owner-${token}`;
      const events = [];
      let originalIdentity;
      let replacementIdentity;
      const held = acquireBuildLock(lock, {
        timeout: 1000,
        token,
        hooks: {
          afterReleaseGuard() {
            events.push('guard');
          },
          afterReleaseLock() {
            events.push('lock');
            const stillAllocated = statSync(owner, { bigint: true });
            assert.equal(stillAllocated.dev, originalIdentity.dev);
            assert.equal(stillAllocated.ino, originalIdentity.ino);
            assert.equal(stillAllocated.nlink, 1n);
            writeFileSync(lock, `replacement-${iteration}`, { flag: 'wx' });
            replacementIdentity = statSync(lock, { bigint: true });
            assert.notEqual(replacementIdentity.ino, originalIdentity.ino);
          },
          afterReleaseOwner() {
            events.push('owner');
            assert.equal(existsSync(owner), false);
            const replacementAfterOwnerCleanup = statSync(lock, { bigint: true });
            assert.equal(replacementAfterOwnerCleanup.dev, replacementIdentity.dev);
            assert.equal(replacementAfterOwnerCleanup.ino, replacementIdentity.ino);
          },
        },
      });
      originalIdentity = statSync(owner, { bigint: true });
      held.release();
      held.release();
      assert.deepEqual(events, ['guard', 'lock', 'owner']);
      assert.equal(readFileSync(lock, 'utf8'), `replacement-${iteration}`);
      rmSync(lock);
    }
    assert.deepEqual(lockFiles(root), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

for (const [hook, remaining] of [
  ['afterReleaseGuard', { lock: true, owner: true }],
  ['afterReleaseLock', { lock: false, owner: true }],
  ['afterReleaseOwner', { lock: false, owner: false }],
]) {
  test(`release resumes after ${hook} throws without rerunning the completed stage`, () => {
    const root = mkdtempSync(join(tmpdir(), `build-lock-release-retry-${hook}-`));
    const lock = join(root, '.site.lock');
    const token = validToken(99999970 + ['afterReleaseGuard', 'afterReleaseLock', 'afterReleaseOwner'].indexOf(hook));
    const owner = `${lock}.owner-${token}`;
    const ownerPin = `${owner}.pin`;
    const replacementBytes = `replacement-${hook}`;
    let replacementIdentity;
    const events = [];
    try {
      const fail = (stage) => {
        events.push(stage);
        if (stage !== hook) return;
        rmSync(owner, { force: true });
        writeFileSync(owner, replacementBytes, { flag: 'wx' });
        replacementIdentity = statSync(owner, { bigint: true });
        rmSync(ownerPin);
        throw new Error(`injected ${hook} failure`);
      };
      const held = acquireBuildLock(lock, {
        timeout: 1000,
        token,
        hooks: {
          afterReleaseGuard() { fail('afterReleaseGuard'); },
          afterReleaseLock() { fail('afterReleaseLock'); },
          afterReleaseOwner() { fail('afterReleaseOwner'); },
        },
      });
      linkSync(owner, ownerPin);

      assert.throws(() => held.release(), new RegExp(`injected ${hook} failure`));
      assert.deepEqual(events, ['afterReleaseGuard', 'afterReleaseLock', 'afterReleaseOwner'].slice(0, ['afterReleaseGuard', 'afterReleaseLock', 'afterReleaseOwner'].indexOf(hook) + 1));
      assert.equal(existsSync(`${lock}.guard`), false);
      assert.equal(existsSync(lock), remaining.lock);
      assert.equal(existsSync(owner), true);

      held.release();
      held.release();
      assert.deepEqual(events, ['afterReleaseGuard', 'afterReleaseLock', 'afterReleaseOwner']);
      assert.equal(existsSync(lock), false);
      assert.equal(existsSync(`${lock}.guard`), false);
      const replacementAfterRetry = statSync(owner, { bigint: true });
      assert.equal(replacementAfterRetry.dev, replacementIdentity.dev);
      assert.equal(replacementAfterRetry.ino, replacementIdentity.ino);
      assert.equal(readFileSync(owner, 'utf8'), replacementBytes);

      const contender = acquireBuildLock(lock, { timeout: 1000 });
      contender.release();
      assert.equal(existsSync(lock), false);
      assert.equal(existsSync(`${lock}.guard`), false);
      assert.equal(readFileSync(owner, 'utf8'), replacementBytes);
      rmSync(owner);
      assert.deepEqual(lockFiles(root), []);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
}

test('release retries the same stage when identity-aware cleanup throws', () => {
  const root = mkdtempSync(join(tmpdir(), 'build-lock-release-cleanup-retry-'));
  const lock = join(root, '.site.lock');
  const token = validToken(99999973);
  const owner = `${lock}.owner-${token}`;
  const extractedGuard = `${lock}.guard.release-guard-${token.replaceAll('-', '')}`;
  let guardHooks = 0;
  try {
    const held = acquireBuildLock(lock, {
      timeout: 1000,
      token,
      hooks: { afterReleaseGuard() { guardHooks += 1; } },
    });
    mkdirSync(extractedGuard);

    assert.throws(() => held.release());
    assert.equal(guardHooks, 0);
    assert.equal(existsSync(`${lock}.guard`), true);
    assert.equal(existsSync(lock), true);
    assert.equal(existsSync(owner), true);

    rmSync(extractedGuard, { recursive: true });
    held.release();
    assert.equal(guardHooks, 1);
    assert.equal(existsSync(`${lock}.guard`), false);
    assert.equal(existsSync(lock), false);
    assert.equal(existsSync(owner), false);

    const contender = acquireBuildLock(lock, { timeout: 1000 });
    contender.release();
    assert.deepEqual(lockFiles(root), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('release crash points leave only recoverable states and no residue after takeover', () => {
  const root = mkdtempSync(join(tmpdir(), 'build-lock-release-crash-'));
  const worker = join(root, 'release-worker.mjs');
  try {
    writeFileSync(worker, `
import { acquireBuildLock } from ${JSON.stringify(pathToFileURL(resolve('scripts/lib/build-lock.mts')).href)};
const [lock, token, crashPoint] = process.argv.slice(2);
const held = acquireBuildLock(lock, { timeout: 1000, token, hooks: { [crashPoint]: () => process.exit(17) } });
held.release();
`);
    const cases = [
      ['afterReleaseGuard', true, true],
      ['afterReleaseLock', false, true],
      ['afterReleaseOwner', false, false],
    ];
    for (const [crashPoint, hasLock, hasOwner] of cases) {
      const lock = join(root, `.site-${crashPoint}.lock`);
      const token = validToken(99999980 + cases.findIndex(([name]) => name === crashPoint));
      const owner = `${lock}.owner-${token}`;
      const crashed = spawnSync(process.execPath, [worker, lock, token, crashPoint], { encoding: 'utf8' });
      assert.equal(crashed.status, 17, `${crashPoint}: ${crashed.stderr}`);
      assert.equal(existsSync(`${lock}.guard`), false, crashPoint);
      assert.equal(existsSync(lock), hasLock, crashPoint);
      assert.equal(existsSync(owner), hasOwner, crashPoint);
      const held = acquireBuildLock(lock, { timeout: 1000 });
      held.release();
      assert.equal(existsSync(lock), false, crashPoint);
      assert.equal(existsSync(`${lock}.guard`), false, crashPoint);
      assert.equal(existsSync(owner), crashPoint === 'afterReleaseLock', crashPoint);
      assert.deepEqual(
        readdirSync(root).filter((name) => name.startsWith(`.site-${crashPoint}.lock`) && name !== `.site-${crashPoint}.lock.owner-${token}`),
        [],
      );
    }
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
