import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { applyVerification, verificationPlan } from '../scripts/lib/review-evidence-verification.mts';

const repository = resolve('.');
const script = resolve('scripts/verify-review-evidence.mjs');
const evidence = {
  landmarks: 'cities/lund/editorial/landmark-review-evidence/2026-12-17-batch-1-49.json',
  areas: 'cities/lund/editorial/area-review-evidence/2026-12-17-batch-1-25-refresh-37162e7.json',
  streets: 'cities/lund/editorial/street-review-evidence/2026-12-17-batch-1-72.json',
};

function fixture() {
  const parent = mkdtempSync(join(tmpdir(), 'verify-review-remediation-'));
  const root = join(parent, 'repository');
  execFileSync('git', ['clone', '--quiet', '--shared', repository, root]);
  for (const relative of ['cities/lund/learn/pending.json', 'cities/lund/learn/about.json', 'cities/lund/learn/streets.json']) {
    const path = join(root, relative);
    const source = readFileSync(path, 'utf8');
    writeFileSync(path, source.replaceAll('"verified": true', '"verified": false'));
  }
  if (execFileSync('git', ['status', '--short'], { cwd: root, encoding: 'utf8' })) commit(root, 'prepare unverified review fixture');
  return { parent, root };
}

function command(root, mode = 'check', kinds = ['landmarks', 'areas', 'streets']) {
  return [script, mode, '--root', root, '--city', 'lund', ...kinds.flatMap((kind) => [`--${kind}`, evidence[kind]])];
}

function commit(root, message) {
  execFileSync('git', ['add', '-A'], { cwd: root });
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '--quiet', '-m', message], { cwd: root });
  return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
}

function writeJson(path, value) {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

function sha(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function evidencePath(root, kind) {
  return join(root, evidence[kind]);
}

function run(root, mode = 'check', kinds) {
  return spawnSync(process.execPath, command(root, mode, kinds), { encoding: 'utf8' });
}

function plan(root) {
  return verificationPlan({ root, city: 'lund', evidence: Object.fromEntries(Object.entries(evidence).map(([kind, path]) => [kind, join(root, path)])) });
}

function targetState(root) {
  return Object.fromEntries(['learn/pending.json', 'learn/about.json', 'learn/streets.json'].map((relative) => {
    const path = join(root, 'cities/lund', relative);
    return [relative, { bytes: readFileSync(path), mtimeNs: statSync(path, { bigint: true }).mtimeNs }];
  }));
}

function prepareMultiOsm(root) {
  const pendingPath = join(root, 'cities/lund/learn/pending.json');
  const pending = JSON.parse(readFileSync(pendingPath));
  const extraOsm = 'way/999999999';
  pending.landmarks[0].osm.push(extraOsm);
  pending.areas = [];
  pending.streets = [];
  writeJson(pendingPath, pending);
  for (const [file, field] of [['area-review.json', 'areas'], ['street-review.json', 'streets']]) {
    const path = join(root, 'cities/lund/editorial', file);
    const ledger = JSON.parse(readFileSync(path));
    ledger[field] = [];
    writeJson(path, ledger);
  }
  const revision = commit(root, 'multi OSM source');
  const path = evidencePath(root, 'landmarks');
  const review = JSON.parse(readFileSync(path));
  review.inputs.pendingSha256 = sha(pendingPath);
  review.preview.marker.controllerRevision = revision;
  const refs = review.decisions[0].evidenceRefs;
  refs.splice(2, 0, { type: 'osm-object', id: extraOsm, url: `https://www.openstreetmap.org/${extraOsm}` });
  writeJson(path, review);
  commit(root, 'multi OSM evidence');
  return path;
}

function assertTargetsRestored(root, before) {
  for (const [relative, expected] of Object.entries(before)) {
    const path = join(root, 'cities/lund', relative);
    assert.deepEqual(readFileSync(path), expected.bytes, relative);
    assert.equal(statSync(path, { bigint: true }).mtimeNs, expected.mtimeNs, relative);
  }
  assert.deepEqual(readdirSync(join(root, 'cities/lund'), { recursive: true }).filter((entry) => /\.(?:tmp|bak)$/.test(String(entry))), []);
}

test('coverage bounds exactly match a strictly parsed current bbox', () => {
  const changed = fixture();
  try {
    const path = evidencePath(changed.root, 'areas');
    const value = JSON.parse(readFileSync(path));
    value.preview.coverageBounds[0] += 0.000001;
    writeJson(path, value);
    commit(changed.root, 'changed committed coverage');
    const result = run(changed.root);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /coverage bounds.*current city bbox/i);
  } finally { rmSync(changed.parent, { recursive: true, force: true }); }

  const malformed = [
    ['unknown field', (bbox) => { bbox.extra = true; }, /unknown field: bbox\.extra/],
    ['wrong order', (bbox) => { bbox.bbox.west = bbox.bbox.east; }, /west must be less than.*east/i],
    ['longitude range', (bbox) => { bbox.bbox.west = -181; }, /longitude.*range|coordinates.*range/i],
    ['latitude range', (bbox) => { bbox.bbox.north = 91; }, /latitude.*range|coordinates.*range/i],
  ];
  for (const [label, mutate, expected] of malformed) {
    const f = fixture();
    try {
      const path = join(f.root, 'cities/lund/bbox.json');
      const value = JSON.parse(readFileSync(path));
      mutate(value);
      writeJson(path, value);
      const result = run(f.root);
      assert.equal(result.status, 1, `${label}\n${result.stdout}${result.stderr}`);
      assert.match(result.stderr, expected, label);
    } finally { rmSync(f.parent, { recursive: true, force: true }); }
  }
});

test('landmark evidence supports every producer-ordered OSM object and rejects tampering', () => {
  const valid = fixture();
  try {
    prepareMultiOsm(valid.root);
    const result = run(valid.root, 'check', ['landmarks']);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /landmarks: 49 approved/);
  } finally { rmSync(valid.parent, { recursive: true, force: true }); }

  const invalid = [
    ['order', (refs) => { [refs[1], refs[2]] = [refs[2], refs[1]]; }, /OSM evidence reference.*order|OSM evidence reference is invalid/i],
    ['URL', (refs) => { refs[2].url = 'https://www.openstreetmap.org/node/999999999'; }, /OSM evidence reference.*URL|OSM evidence reference is invalid/i],
  ];
  for (const [label, mutate, expected] of invalid) {
    const f = fixture();
    try {
      const path = prepareMultiOsm(f.root);
      const review = JSON.parse(readFileSync(path));
      mutate(review.decisions[0].evidenceRefs);
      writeJson(path, review);
      commit(f.root, `tampered OSM ${label}`);
      const result = run(f.root, 'check', ['landmarks']);
      assert.equal(result.status, 1, result.stdout + result.stderr);
      assert.match(result.stderr, expected, label);
    } finally { rmSync(f.parent, { recursive: true, force: true }); }
  }
});

test('CLI requires all and only nonempty pending kinds and handles an all-empty city safely', () => {
  const malmoTargets = ['learn/pending.json', 'learn/about.json', 'learn/streets.json'].map((relative) => join(repository, 'cities/malmo', relative));
  const malmoBefore = malmoTargets.map((path) => ({ bytes: readFileSync(path), mtimeNs: statSync(path, { bigint: true }).mtimeNs }));
  const malmoCheck = spawnSync(process.execPath, [script, 'check', '--root', repository, '--city', 'malmo'], { encoding: 'utf8' });
  assert.equal(malmoCheck.status, 0, malmoCheck.stdout + malmoCheck.stderr);
  assert.match(malmoCheck.stdout, /no nonempty supported pending kinds/);
  malmoTargets.forEach((path, index) => {
    assert.deepEqual(readFileSync(path), malmoBefore[index].bytes);
    assert.equal(statSync(path, { bigint: true }).mtimeNs, malmoBefore[index].mtimeNs);
  });

  const f = fixture();
  try {
    const pendingPath = join(f.root, 'cities/lund/learn/pending.json');
    const pending = JSON.parse(readFileSync(pendingPath));
    pending.landmarks = [];
    pending.areas = [];
    pending.streets = [];
    writeJson(pendingPath, pending);
    for (const [file, field] of [['landmark-review.json', 'landmarks'], ['area-review.json', 'areas'], ['street-review.json', 'streets']]) {
      const path = join(f.root, 'cities/lund/editorial', file);
      const ledger = JSON.parse(readFileSync(path));
      ledger[field] = [];
      writeJson(path, ledger);
    }
    commit(f.root, 'empty supported pending kinds');
    const targets = ['learn/pending.json', 'learn/about.json', 'learn/streets.json'].map((relative) => join(f.root, 'cities/lund', relative));
    const before = targets.map((path) => readFileSync(path));

    const check = run(f.root, 'check', []);
    assert.equal(check.status, 0, check.stdout + check.stderr);
    assert.equal(check.stderr, '');
    assert.match(check.stdout, /no nonempty supported pending kinds/);
    assert.match(check.stdout, /planned files: none/);
    targets.forEach((path, index) => assert.deepEqual(readFileSync(path), before[index]));

    const apply = run(f.root, 'apply', []);
    assert.equal(apply.status, 1, apply.stdout + apply.stderr);
    assert.match(apply.stderr, /no nonempty supported pending kinds to apply/);
    targets.forEach((path, index) => assert.deepEqual(readFileSync(path), before[index]));

    const extra = run(f.root, 'check', ['areas']);
    assert.equal(extra.status, 1, extra.stdout + extra.stderr);
    assert.match(extra.stderr, /--areas must not be supplied because pending\.areas is empty/);
  } finally { rmSync(f.parent, { recursive: true, force: true }); }
});

test('authorization mutations during publication roll target files back', () => {
  const cases = [
    ['bbox', (f) => {
      const path = join(f.root, 'cities/lund/bbox.json');
      writeFileSync(path, Buffer.concat([readFileSync(path), Buffer.from(' ')]));
    }, /bound source changed.*bbox\.json/],
    ['evidence', (f) => {
      const path = evidencePath(f.root, 'areas');
      writeFileSync(path, Buffer.concat([readFileSync(path), Buffer.from(' ')]));
    }, /areas evidence changed/],
    ['HEAD', (f) => {
      const path = join(f.root, 'race.txt');
      writeFileSync(path, 'race\n');
      execFileSync('git', ['add', 'race.txt'], { cwd: f.root });
      execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '--quiet', '-m', 'race'], { cwd: f.root });
    }, /HEAD changed/],
  ];
  for (const [label, mutate, expected] of cases) {
    const f = fixture();
    try {
      const prepared = plan(f.root); const before = targetState(f.root); let fired = false;
      assert.throws(() => applyVerification(prepared, { afterPublish: () => {
        if (!fired) { fired = true; mutate(f); }
      } }), expected, label);
      assert.equal(fired, true, label);
      assertTargetsRestored(f.root, before);
    } finally { rmSync(f.parent, { recursive: true, force: true }); }
  }
});

test('gate no-clobber publication preserves an exact-boundary concurrent target', () => {
  const f = fixture();
  try {
    const prepared = plan(f.root); const before = targetState(f.root); let fired = false;
    const about = join(f.root, 'cities/lund/learn/about.json');
    assert.throws(() => applyVerification(prepared, { beforePublish: (relative) => {
      if (relative === 'learn/about.json') {
        fired = true;
        writeFileSync(about, '{"attacker":true}\n', { flag: 'wx' });
      }
    } }), (error) => {
      assert.match(String(error), /publication failure; rollback failed/);
      assert.match(String(error), /recoverable backups preserved/);
      return true;
    });
    assert.equal(fired, true);
    for (const relative of ['learn/pending.json', 'learn/streets.json']) {
      const path = join(f.root, 'cities/lund', relative);
      assert.deepEqual(readFileSync(path), before[relative].bytes);
      assert.equal(statSync(path, { bigint: true }).mtimeNs, before[relative].mtimeNs);
    }
    assert.equal(readFileSync(about, 'utf8'), '{"attacker":true}\n');
    const residue = readdirSync(join(f.root, 'cities/lund'), { recursive: true }).map(String).filter((entry) => /\.(?:tmp|bak|displaced)$/.test(entry));
    const backups = residue.filter((entry) => entry.endsWith('.bak'));
    assert.equal(backups.length, 1);
    assert.deepEqual(readFileSync(join(f.root, 'cities/lund', backups[0])), before['learn/about.json'].bytes);
    assert.deepEqual(residue, backups);
  } finally { rmSync(f.parent, { recursive: true, force: true }); }
});

test('gate expected preimages reject target mutation during publication', () => {
  const f = fixture();
  try {
    const prepared = plan(f.root); const before = targetState(f.root); let fired = false; let failure;
    assert.throws(() => applyVerification(prepared, { afterPublish: (_relative, published) => {
      if (published === 1 && !fired) {
        fired = true;
        writeFileSync(join(f.root, 'cities/lund/learn/about.json'), '{"attacker":true}\n');
      }
    } }), (error) => {
      failure = error;
      assert.match(String(error), /publication failure; rollback failed/);
      assert.match(String(error), /recovery artifacts preserved/);
      return true;
    });
    assert.equal(fired, true);
    for (const relative of ['learn/pending.json', 'learn/streets.json']) {
      const path = join(f.root, 'cities/lund', relative);
      assert.deepEqual(readFileSync(path), before[relative].bytes);
      assert.equal(statSync(path, { bigint: true }).mtimeNs, before[relative].mtimeNs);
    }
    assert.equal(readFileSync(join(f.root, 'cities/lund/learn/about.json'), 'utf8'), '{"attacker":true}\n');
    const recoveries = String(failure).match(/recovery artifacts preserved: ([^\n]+)/)?.[1].split(', ');
    assert.equal(recoveries?.length, 3);
    assert.deepEqual(readFileSync(recoveries[1]), before['learn/about.json'].bytes);
  } finally { rmSync(f.parent, { recursive: true, force: true }); }
});

test('gate readback verification failure rolls all target bytes and mtimes back', () => {
  const f = fixture();
  try {
    const targets = ['learn/pending.json', 'learn/about.json', 'learn/streets.json'].map((relative) => join(f.root, 'cities/lund', relative));
    const before = targets.map((path) => ({ bytes: readFileSync(path), mtimeNs: statSync(path, { bigint: true }).mtimeNs }));
    const result = spawnSync(process.execPath, command(f.root, 'apply'), { encoding: 'utf8', env: { ...process.env, REVIEW_EVIDENCE_FAIL_READBACK: '1' } });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /injected review evidence readback failure/);
    targets.forEach((path, index) => {
      assert.deepEqual(readFileSync(path), before[index].bytes);
      assert.equal(statSync(path, { bigint: true }).mtimeNs, before[index].mtimeNs);
    });
    assert.equal(execFileSync('git', ['status', '--short'], { cwd: f.root, encoding: 'utf8' }), '');
  } finally { rmSync(f.parent, { recursive: true, force: true }); }
});

test('apply revalidates evidence path safety after planning', () => {
  const f = fixture();
  try {
    const prepared = plan(f.root);
    const path = evidencePath(f.root, 'areas');
    const retained = `${path}.retained`;
    renameSync(path, retained);
    symlinkSync(retained, path);
    assert.throws(() => applyVerification(prepared), /areas evidence contains a symlink/);
    assert.equal(execFileSync('git', ['diff', '--name-only', '--', 'cities/lund/learn'], { cwd: f.root, encoding: 'utf8' }), '');
  } finally { rmSync(f.parent, { recursive: true, force: true }); }
});

test('current HEAD must contain every evidence-bound source byte-for-byte', () => {
  for (const mode of ['check', 'apply']) {
    const f = fixture();
    try {
      const pendingPath = join(f.root, 'cities/lund/learn/pending.json');
      const evidenceBound = readFileSync(pendingPath);
      writeFileSync(pendingPath, Buffer.concat([evidenceBound, Buffer.from(' ')]));
      commit(f.root, 'change pending at current HEAD');
      writeFileSync(pendingPath, evidenceBound);
      const before = targetState(f.root);

      const result = run(f.root, mode);
      assert.equal(result.status, 1, `${mode}\n${result.stdout}${result.stderr}`);
      assert.match(result.stderr, /bound source.*current HEAD|current HEAD.*bound source/i);
      assertTargetsRestored(f.root, before);
    } finally { rmSync(f.parent, { recursive: true, force: true }); }
  }
});

test('apply preserves unrelated canonical verified true records byte-for-byte', () => {
  const f = fixture();
  try {
    const aboutPath = join(f.root, 'cities/lund/learn/about.json');
    const about = JSON.parse(readFileSync(aboutPath));
    about.areas['Already verified area'] = { text: 'Existing area.', source: 'https://example.com/area', verified: true };
    writeJson(aboutPath, about);
    const streetsPath = join(f.root, 'cities/lund/learn/streets.json');
    const streets = JSON.parse(readFileSync(streetsPath));
    streets.streets.push({ name: 'Already verified street', description: 'Existing street.', source: 'https://example.com/street', verified: true });
    writeJson(streetsPath, streets);
    const sourceRevision = commit(f.root, 'add unrelated verified canonical records');

    for (const [kind, canonicalPath] of [['areas', aboutPath], ['streets', streetsPath]]) {
      const path = evidencePath(f.root, kind);
      const value = JSON.parse(readFileSync(path));
      value.inputs.canonicalSha256 = sha(canonicalPath);
      value.preview.marker.controllerRevision = sourceRevision;
      writeJson(path, value);
    }
    commit(f.root, 'bind evidence to canonical source commit');
    const aboutBefore = readFileSync(aboutPath);
    const streetsBefore = readFileSync(streetsPath);
    const result = run(f.root, 'apply');
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const publishedAbout = JSON.parse(readFileSync(aboutPath));
    const publishedStreets = JSON.parse(readFileSync(streetsPath));
    assert.deepEqual(publishedAbout.areas['Already verified area'], about.areas['Already verified area']);
    assert.deepEqual(publishedStreets.streets.at(-1), streets.streets.at(-1));
    assert.equal(readFileSync(aboutPath).toString().includes('"Already verified area": {\n      "text": "Existing area.",\n      "source": "https://example.com/area",\n      "verified": true'), true);
    assert.equal(readFileSync(streetsPath).toString().includes('"name": "Already verified street",\n      "description": "Existing street.",\n      "source": "https://example.com/street",\n      "verified": true'), true);
    assert.notDeepEqual(readFileSync(aboutPath), aboutBefore);
    assert.notDeepEqual(readFileSync(streetsPath), streetsBefore);
  } finally { rmSync(f.parent, { recursive: true, force: true }); }
});

test('verification provenance parsers match review rank, coordinate and OSM identity semantics', () => {
  const cases = [
    ['street rank below range', 'cities/lund/editorial/street-review.json', (value) => { value.streets[0].selection_source.rank = 0; }, /rank.*invalid/i],
    ['street rank above range', 'cities/lund/editorial/street-review.json', (value) => { value.streets[0].selection_source.rank = 9; }, /rank.*invalid/i],
    ['street longitude', 'cities/lund/editorial/street-review.json', (value) => { value.streets[0].selection_source.point[0] = 181; }, /longitude.*range/i],
    ['street latitude', 'cities/lund/editorial/street-review.json', (value) => { value.streets[0].selection_source.point[1] = -91; }, /latitude.*range/i],
    ['landmark OSM id', 'cities/lund/editorial/landmark-review.json', (value) => { value.landmarks[0].coordinate_source.osm_id = '123'; }, /osm_id.*invalid/i],
    ['landmark longitude', 'cities/lund/editorial/landmark-review.json', (value) => { value.landmarks[0].coordinate_source.returned_lon = 181; }, /longitude.*range/i],
    ['landmark latitude', 'cities/lund/editorial/landmark-review.json', (value) => { value.landmarks[0].coordinate_source.returned_lat = 91; }, /latitude.*range/i],
  ];
  for (const [label, relative, mutate, expected] of cases) {
    const f = fixture();
    try {
      const path = join(f.root, relative);
      const value = JSON.parse(readFileSync(path));
      mutate(value);
      writeJson(path, value);
      const result = run(f.root);
      assert.equal(result.status, 1, `${label}\n${result.stdout}${result.stderr}`);
      assert.match(result.stderr, expected, label);
    } finally { rmSync(f.parent, { recursive: true, force: true }); }
  }
});
