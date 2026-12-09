import { closeSync, fstatSync, linkSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname } from 'node:path';

const pause = (ms: number): void => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
const TOKEN = /^[1-9]\d*-[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type Identity = { dev: bigint, ino: bigint };
type Owner = { pid?: unknown, token?: unknown, created?: unknown };
type Hooks = {
  beforeStaleRename?: () => void,
  beforeOrphanGuardRename?: () => void,
  afterAcquire?: () => void,
  afterReleaseGuard?: () => void,
  afterReleaseLock?: () => void,
  afterReleaseOwner?: () => void,
};
type Options = { timeout?: number, token?: string, hooks?: Hooks };

function identity(path: string): Identity {
  const { dev, ino } = statSync(path, { bigint: true });
  return { dev, ino };
}

function same(a: Identity, b: Identity): boolean {
  return a.dev === b.dev && a.ino === b.ino;
}

function observed(path: string): { identity: Identity, owner?: Owner } | undefined {
  let fd: number;
  try { fd = openSync(path, 'r'); } catch (error: any) {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  }
  try {
    const { dev, ino } = fstatSync(fd, { bigint: true });
    let owner: Owner | undefined;
    try { owner = JSON.parse(readFileSync(fd, 'utf8')); } catch {}
    return { identity: { dev, ino }, owner };
  } finally {
    closeSync(fd);
  }
}

function alive(pid: unknown): boolean {
  if (!Number.isSafeInteger(pid) || Number(pid) <= 0) return true;
  try { process.kill(Number(pid), 0); return true; } catch (error: any) { return error.code === 'EPERM'; }
}

function restoreExtracted(extracted: string, target: string, extractedIdentity: Identity, deadline: number): void {
  while (true) {
    try {
      linkSync(extracted, target);
      rmSync(extracted, { force: true });
      return;
    } catch (error: any) {
      if (error.code === 'ENOENT') return;
      if (error.code !== 'EEXIST') throw error;
    }
    const current = observed(target);
    if (current && same(current.identity, extractedIdentity)) {
      rmSync(extracted, { force: true });
      return;
    }
    const guard = observed(`${target}.guard`);
    if (current && guard && same(current.identity, guard.identity) && !same(guard.identity, extractedIdentity)) {
      rmSync(extracted, { force: true });
      return;
    }
    if (Date.now() >= deadline) throw new Error(`timed out restoring build lock ${target}`);
    pause(Math.min(10, Math.max(1, deadline - Date.now())));
  }
}

function extractIfIdentity(path: string, expected: Identity, suffix: string, deadline: number): boolean {
  const extracted = `${path}.${suffix}`;
  try {
    renameSync(path, extracted);
  } catch (error: any) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
  const moved = identity(extracted);
  if (!same(moved, expected)) {
    restoreExtracted(extracted, path, moved, deadline);
    return false;
  }
  rmSync(extracted, { force: true });
  return true;
}

function cleanupRecordedOwner(lock: string, owner: Owner | undefined, expected: Identity, suffix: string, deadline: number): void {
  if (typeof owner?.token !== 'string' || !TOKEN.test(owner.token)) return;
  extractIfIdentity(`${lock}.owner-${owner.token}`, expected, suffix, deadline);
}

export function acquireBuildLock(lock: string, options: Options = {}): { token: string, release: () => void } {
  const timeout = options.timeout ?? 30000;
  if (!Number.isFinite(timeout) || timeout < 0) throw new Error('build lock timeout must be a finite nonnegative number');
  const token = options.token ?? `${process.pid}-${randomUUID()}`;
  if (!TOKEN.test(token)) throw new Error('invalid build lock token');
  const ownerFile = `${lock}.owner-${token}`;
  const guard = `${lock}.guard`;
  const deadline = Date.now() + timeout;
  const unique = token.replaceAll('-', '');
  mkdirSync(dirname(lock), { recursive: true });
  writeFileSync(ownerFile, JSON.stringify({ pid: process.pid, token, created: Date.now() }), { flag: 'wx' });
  const ownerIdentity = identity(ownerFile);

  const removeOwnPath = (path: string): void => {
    extractIfIdentity(path, ownerIdentity, `release-${unique}`, deadline);
  };

  try {
    while (true) {
      try {
        linkSync(ownerFile, lock);
        try {
          linkSync(ownerFile, guard);
        } catch (error: any) {
          if (error.code !== 'EEXIST') throw error;
          const lockState = observed(lock);
          const guardState = observed(guard);
          if (!lockState || !same(lockState.identity, ownerIdentity)) {
            removeOwnPath(lock);
            if (Date.now() >= deadline) throw new Error(`timed out waiting for build lock ${lock}`);
            pause(Math.min(50, Math.max(1, deadline - Date.now())));
            continue;
          }
          if (!guardState || !same(guardState.identity, ownerIdentity)) {
            const orphaned = guardState?.owner && !alive(guardState.owner.pid);
            if (orphaned) options.hooks?.beforeOrphanGuardRename?.();
            if (orphaned
              && extractIfIdentity(guard, guardState.identity, `orphan-${unique}`, deadline)) {
              cleanupRecordedOwner(lock, guardState.owner, guardState.identity, `owner-orphan-${unique}`, deadline);
              try {
                linkSync(ownerFile, guard);
              } catch (guardError: any) {
                if (guardError.code !== 'EEXIST') throw guardError;
                removeOwnPath(lock);
                if (Date.now() >= deadline) throw new Error(`timed out waiting for build lock ${lock}`);
                pause(Math.min(50, Math.max(1, deadline - Date.now())));
                continue;
              }
            } else {
              removeOwnPath(lock);
              if (Date.now() >= deadline) throw new Error(`timed out waiting for build lock ${lock}`);
              pause(Math.min(50, Math.max(1, deadline - Date.now())));
              continue;
            }
          }
        }
        const lockState = observed(lock);
        const guardState = observed(guard);
        if (lockState && guardState && same(lockState.identity, ownerIdentity) && same(guardState.identity, ownerIdentity)) {
          options.hooks?.afterAcquire?.();
          let releaseStage = 0;
          return {
            token,
            release() {
              if (releaseStage === 0) {
                extractIfIdentity(guard, ownerIdentity, `release-guard-${unique}`, deadline);
                releaseStage = 1;
                options.hooks?.afterReleaseGuard?.();
              }
              if (releaseStage === 1) {
                extractIfIdentity(lock, ownerIdentity, `release-lock-${unique}`, deadline);
                releaseStage = 2;
                options.hooks?.afterReleaseLock?.();
              }
              if (releaseStage === 2) {
                extractIfIdentity(ownerFile, ownerIdentity, `release-owner-${unique}`, deadline);
                releaseStage = 3;
                options.hooks?.afterReleaseOwner?.();
              }
            },
          };
        }
        removeOwnPath(lock);
        removeOwnPath(guard);
      } catch (error: any) {
        if (error.code !== 'EEXIST') throw error;
      }

      const stale = observed(lock);
      if (stale && stale.owner && !alive(stale.owner.pid)) {
        options.hooks?.beforeStaleRename?.();
        const extracted = `${lock}.stale-${unique}`;
        try {
          renameSync(lock, extracted);
          const moved = identity(extracted);
          if (!same(moved, stale.identity)) {
            restoreExtracted(extracted, lock, moved, deadline);
          } else {
            rmSync(extracted, { force: true });
            const staleGuard = observed(guard);
            if (staleGuard && same(staleGuard.identity, stale.identity)) {
              extractIfIdentity(guard, stale.identity, `stale-${unique}`, deadline);
            }
            cleanupRecordedOwner(lock, stale.owner, stale.identity, `owner-stale-${unique}`, deadline);
            continue;
          }
        } catch (error: any) {
          if (!['ENOENT', 'EEXIST'].includes(error.code)) throw error;
        }
      }
      if (Date.now() >= deadline) throw new Error(`timed out waiting for build lock ${lock}`);
      pause(Math.min(50, Math.max(1, deadline - Date.now())));
    }
  } catch (error) {
    removeOwnPath(guard);
    removeOwnPath(lock);
    removeOwnPath(ownerFile);
    throw error;
  }
}
