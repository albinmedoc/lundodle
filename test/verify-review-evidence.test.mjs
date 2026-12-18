import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { lstatSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { undescribed } from '../scripts/lib/join.mts';
import { applyVerification, verificationPlan } from '../scripts/lib/review-evidence-verification.mts';

const repository = resolve('.');
const command = [
  'scripts/verify-review-evidence.mjs',
  'check',
  '--city', 'lund',
  '--landmarks', 'cities/lund/editorial/landmark-review-evidence/2026-12-17-batch-1-49.json',
  '--areas', 'cities/lund/editorial/area-review-evidence/2026-12-17-batch-1-25-refresh-37162e7.json',
  '--streets', 'cities/lund/editorial/street-review-evidence/2026-12-17-batch-1-72.json',
];

function state(paths) {
  return Object.fromEntries(paths.map((path) => {
    const stat = lstatSync(path, { bigint: true });
    return [path, { bytes: readFileSync(path), mtimeNs: stat.mtimeNs }];
  }));
}

function fixture() {
  const parent = mkdtempSync(join(tmpdir(), 'verify-review-evidence-'));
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

function fixtureCommand(root, mode) {
  return [
    resolve('scripts/verify-review-evidence.mjs'), mode, '--root', root,
    '--city', 'lund',
    '--landmarks', 'cities/lund/editorial/landmark-review-evidence/2026-12-17-batch-1-49.json',
    '--areas', 'cities/lund/editorial/area-review-evidence/2026-12-17-batch-1-25-refresh-37162e7.json',
    '--streets', 'cities/lund/editorial/street-review-evidence/2026-12-17-batch-1-72.json',
  ];
}

function commit(root, message) {
  execFileSync('git', ['add', '-A'], { cwd: root });
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '--quiet', '-m', message], { cwd: root });
}

function evidencePath(root, kind) {
  const paths = {
    landmarks: 'cities/lund/editorial/landmark-review-evidence/2026-12-17-batch-1-49.json',
    areas: 'cities/lund/editorial/area-review-evidence/2026-12-17-batch-1-25-refresh-37162e7.json',
    streets: 'cities/lund/editorial/street-review-evidence/2026-12-17-batch-1-72.json',
  };
  return join(root, paths[kind]);
}

function planFixture(root) {
  return verificationPlan({
    root,
    city: 'lund',
    evidence: {
      landmarks: evidencePath(root, 'landmarks'),
      areas: evidencePath(root, 'areas'),
      streets: evidencePath(root, 'streets'),
    },
  });
}

test('check accepts the complete Lund evidence against an unverified fixture without writing', () => {
  const f = fixture();
  try {
    const paths = [
      'cities/lund/learn/pending.json',
      'cities/lund/learn/about.json',
      'cities/lund/learn/streets.json',
      command[5], command[7], command[9],
    ].map((path) => join(f.root, path));
    const before = state(paths);
    const run = spawnSync(process.execPath, fixtureCommand(f.root, 'check'), { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.equal(run.stderr, '');
    assert.match(run.stdout, /landmarks: 49 approved/);
    assert.match(run.stdout, /areas: 25 approved/);
    assert.match(run.stdout, /streets: 72 approved/);
    assert.match(run.stdout, /planned files: cities\/lund\/learn\/pending\.json, cities\/lund\/learn\/about\.json, cities\/lund\/learn\/streets\.json/);
    assert.deepEqual(state(paths), before);
  } finally { rmSync(f.parent, { recursive: true, force: true }); }
});

test('apply changes only all 146 selected verified flags and satisfies the join verification gate', () => {
  const f = fixture();
  try {
    assert.equal(execFileSync('git', ['status', '--short'], { cwd: f.root, encoding: 'utf8' }), '');
    const run = spawnSync(process.execPath, fixtureCommand(f.root, 'apply'), { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.equal(run.stderr, '');
    assert.match(run.stdout, /changed flags: landmarks 49, areas 25, streets 72/);
    const changed = execFileSync('git', ['diff', '--name-only'], { cwd: f.root, encoding: 'utf8' }).trim().split('\n');
    assert.deepEqual(changed, ['cities/lund/learn/about.json', 'cities/lund/learn/pending.json', 'cities/lund/learn/streets.json']);
    const diff = execFileSync('git', ['diff', '--unified=0', '--', ...changed], { cwd: f.root, encoding: 'utf8' });
    const body = diff.split('\n').filter((line) => /^[+-]/.test(line) && !/^[+-]{3}/.test(line));
    assert.equal(body.length, 292);
    const removed = body.filter((line) => line.startsWith('-')).map((line) => line.slice(1).replace(/"verified": false/g, '"verified": true')).toSorted();
    const added = body.filter((line) => line.startsWith('+')).map((line) => line.slice(1)).toSorted();
    assert.deepEqual(added, removed, diff);
    const pending = JSON.parse(readFileSync(join(f.root, 'cities/lund/learn/pending.json')));
    const about = JSON.parse(readFileSync(join(f.root, 'cities/lund/learn/about.json')));
    const streets = JSON.parse(readFileSync(join(f.root, 'cities/lund/learn/streets.json')));
    assert.equal(pending.landmarks.filter(({ verified }) => verified).length, 49);
    assert.equal(Object.values(about.areas).filter(({ verified }) => verified).length, 25);
    assert.equal(streets.streets.filter(({ verified }) => verified).length, 72);
    assert.deepEqual(undescribed({ landmarks: pending.landmarks.map(({ name }) => name), areas: pending.areas, streets: pending.streets }, { pending, about, streets }), []);
  } finally {
    rmSync(f.parent, { recursive: true, force: true });
  }
});

test('check rejects an unknown field in the current area provenance schema before evidence hashes', () => {
  const f = fixture();
  try {
    const path = join(f.root, 'cities/lund/editorial/area-review.json');
    const value = JSON.parse(readFileSync(path));
    value.areas[0].unexpected = true;
    writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
    const run = spawnSync(process.execPath, fixtureCommand(f.root, 'check'), { encoding: 'utf8' });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /unknown field: area provenance\[0\]\.unexpected/);
  } finally {
    rmSync(f.parent, { recursive: true, force: true });
  }
});

test('check rejects current area canonical and provenance source mismatch before evidence hashes', () => {
  const f = fixture();
  try {
    const path = join(f.root, 'cities/lund/editorial/area-review.json');
    const value = JSON.parse(readFileSync(path));
    value.areas[0].source_urls = value.areas[0].source_urls.slice(1);
    writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
    const run = spawnSync(process.execPath, fixtureCommand(f.root, 'check'), { encoding: 'utf8' });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /area source\/provenance mismatch/);
  } finally {
    rmSync(f.parent, { recursive: true, force: true });
  }
});

test('check rejects an unknown field in the current street provenance schema before evidence hashes', () => {
  const f = fixture();
  try {
    const path = join(f.root, 'cities/lund/editorial/street-review.json');
    const value = JSON.parse(readFileSync(path));
    value.streets[0].unexpected = true;
    writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
    const run = spawnSync(process.execPath, fixtureCommand(f.root, 'check'), { encoding: 'utf8' });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /unknown field: street provenance\[0\]\.unexpected/);
  } finally {
    rmSync(f.parent, { recursive: true, force: true });
  }
});

test('check rejects current street canonical and provenance source mismatch before evidence hashes', () => {
  const f = fixture();
  try {
    const path = join(f.root, 'cities/lund/editorial/street-review.json');
    const value = JSON.parse(readFileSync(path));
    value.streets[0].source_urls = value.streets[0].source_urls.slice(1);
    writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
    const run = spawnSync(process.execPath, fixtureCommand(f.root, 'check'), { encoding: 'utf8' });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /street source\/provenance mismatch/);
  } finally {
    rmSync(f.parent, { recursive: true, force: true });
  }
});

test('check rejects an unknown field in the current landmark provenance schema before evidence hashes', () => {
  const f = fixture();
  try {
    const path = join(f.root, 'cities/lund/editorial/landmark-review.json');
    const value = JSON.parse(readFileSync(path));
    value.landmarks[0].unexpected = true;
    writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
    const run = spawnSync(process.execPath, fixtureCommand(f.root, 'check'), { encoding: 'utf8' });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /unknown field: landmark provenance\[0\]\.unexpected/);
  } finally {
    rmSync(f.parent, { recursive: true, force: true });
  }
});

test('check rejects current landmark identity and provenance mismatch before evidence hashes', () => {
  const f = fixture();
  try {
    const path = join(f.root, 'cities/lund/editorial/landmark-review.json');
    const value = JSON.parse(readFileSync(path));
    value.landmarks[0].identity_source.url = 'https://example.com/';
    writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
    const run = spawnSync(process.execPath, fixtureCommand(f.root, 'check'), { encoding: 'utf8' });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /landmark source\/provenance mismatch/);
  } finally {
    rmSync(f.parent, { recursive: true, force: true });
  }
});

test('committed evidence rejects malformed, widened, reordered, partial, mixed, false and tampered decisions', () => {
  const cases = [
    ['malformed JSON', 'areas', null, /valid JSON/],
    ['unknown field', 'areas', (value) => { value.unexpected = true; }, /unknown field/],
    ['wrong city', 'areas', (value) => { value.city.id = 'malmo'; }, /city is invalid/],
    ['wrong kind', 'areas', (value) => { value.contentType = 'street'; }, /content type is invalid/],
    ['reordered decisions', 'areas', (value) => { value.decisions.reverse(); }, /decision order/],
    ['duplicate decision', 'areas', (value) => { value.decisions[1] = structuredClone(value.decisions[0]); }, /decision order|duplicate decision/],
    ['partial decisions', 'areas', (value) => { value.decisions.pop(); }, /complete batch/],
    ['mixed status', 'areas', (value) => { value.decisions[0].status = 'rejected'; }, /must be approved/],
    ['false check', 'areas', (value) => { value.decisions[0].checks.identity_source = false; }, /check must be true/],
    ['tampered reference', 'areas', (value) => { value.decisions[0].evidenceRefs[0].url = 'https://example.com/'; }, /reference is invalid/],
    ['tampered input hash', 'areas', (value) => { value.inputs.pendingSha256 = '0'.repeat(64); }, /input hash is stale/],
    ['recursive verified', 'areas', (value) => { value.decisions[0].evidenceRefs[0].verified = false; }, /recursively forbids/],
  ];
  for (const [label, kind, mutate, expected] of cases) {
    const f = fixture();
    try {
      const path = evidencePath(f.root, kind);
      if (mutate === null) writeFileSync(path, '{');
      else {
        const value = JSON.parse(readFileSync(path));
        mutate(value);
        writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
      }
      commit(f.root, label);
      const run = spawnSync(process.execPath, fixtureCommand(f.root, 'check'), { encoding: 'utf8' });
      assert.equal(run.status, 1, `${label}\n${run.stdout}${run.stderr}`);
      assert.match(run.stderr, expected, label);
    } finally {
      rmSync(f.parent, { recursive: true, force: true });
    }
  }
});

test('check rejects drift in every evidence-bound source class and an already true selected flag', () => {
  const paths = [
    'cities/lund/bbox.json',
    'cities/lund/learn/pending.json',
    'cities/lund/editorial/landmark-review.json',
    'cities/lund/learn/about.json',
    'cities/lund/editorial/area-review.json',
    'cities/lund/learn/streets.json',
    'cities/lund/editorial/street-review.json',
  ];
  for (const relativePath of paths) {
    const f = fixture();
    try {
      const path = join(f.root, relativePath);
      writeFileSync(path, Buffer.concat([readFileSync(path), Buffer.from(' ')]));
      const run = spawnSync(process.execPath, fixtureCommand(f.root, 'check'), { encoding: 'utf8' });
      assert.equal(run.status, 1, relativePath);
    } finally {
      rmSync(f.parent, { recursive: true, force: true });
    }
  }
  const f = fixture();
  try {
    const path = join(f.root, 'cities/lund/learn/pending.json');
    const value = JSON.parse(readFileSync(path));
    value.landmarks[0].verified = true;
    writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
    const run = spawnSync(process.execPath, fixtureCommand(f.root, 'check'), { encoding: 'utf8' });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /must remain verified false/);
  } finally {
    rmSync(f.parent, { recursive: true, force: true });
  }
});

test('an injected transactional write failure rolls every target back', () => {
  const f = fixture();
  try {
    const targets = ['learn/pending.json', 'learn/about.json', 'learn/streets.json'];
    const before = Object.fromEntries(targets.map((path) => [path, readFileSync(join(f.root, 'cities/lund', path))]));
    const run = spawnSync(process.execPath, fixtureCommand(f.root, 'apply'), { encoding: 'utf8', env: { ...process.env, CITY_IO_FAIL_AFTER_PUBLICATIONS: '2' } });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /injected city publication failure/);
    for (const path of targets) assert.deepEqual(readFileSync(join(f.root, 'cities/lund', path)), before[path]);
    assert.equal(execFileSync('git', ['status', '--short'], { cwd: f.root, encoding: 'utf8' }), '');
  } finally {
    rmSync(f.parent, { recursive: true, force: true });
  }
});

test('apply aborts when HEAD, evidence or a bound source changes after planning', () => {
  const cases = [
    ['HEAD', (f) => { writeFileSync(join(f.root, 'race.txt'), 'race\n'); commit(f.root, 'race'); }, /HEAD changed/],
    ['evidence', (f) => { const path = evidencePath(f.root, 'areas'); writeFileSync(path, Buffer.concat([readFileSync(path), Buffer.from(' ')])); }, /evidence changed/],
    ['source', (f) => { const path = join(f.root, 'cities/lund/bbox.json'); writeFileSync(path, Buffer.concat([readFileSync(path), Buffer.from(' ')])); }, /bound source changed/],
  ];
  for (const [label, mutate, expected] of cases) {
    const f = fixture();
    try {
      const plan = planFixture(f.root);
      mutate(f);
      assert.throws(() => applyVerification(plan), expected, label);
      assert.equal(execFileSync('git', ['diff', '--name-only', '--', 'cities/lund/learn/pending.json', 'cities/lund/learn/about.json', 'cities/lund/learn/streets.json'], { cwd: f.root, encoding: 'utf8' }), '');
    } finally {
      rmSync(f.parent, { recursive: true, force: true });
    }
  }
});

test('evidence paths reject dirty, untracked, outside, symlinked and wrong-kind files', () => {
  const cases = [
    ['dirty', (f, args) => { const path = evidencePath(f.root, 'areas'); writeFileSync(path, Buffer.concat([readFileSync(path), Buffer.from(' ')])); return args; }, /worktree bytes differ/],
    ['untracked', (f, args) => { const path = join(f.root, 'cities/lund/editorial/area-review-evidence/untracked.json'); writeFileSync(path, readFileSync(evidencePath(f.root, 'areas'))); args[9] = path; return args; }, /Git command failed/],
    ['outside', (f, args) => { const path = join(f.parent, 'outside.json'); writeFileSync(path, readFileSync(evidencePath(f.root, 'areas'))); args[9] = path; return args; }, /directly inside/],
    ['symlink', (f, args) => { const path = join(f.root, 'cities/lund/editorial/area-review-evidence/link.json'); symlinkSync(evidencePath(f.root, 'areas'), path); args[9] = path; return args; }, /contains a symlink/],
    ['wrong kind', (_f, args) => { args[9] = args[7]; return args; }, /directly inside/],
  ];
  for (const [label, prepare, expected] of cases) {
    const f = fixture();
    try {
      const args = prepare(f, fixtureCommand(f.root, 'check'));
      const run = spawnSync(process.execPath, args, { encoding: 'utf8' });
      assert.equal(run.status, 1, label);
      assert.match(run.stderr, expected, label);
    } finally {
      rmSync(f.parent, { recursive: true, force: true });
    }
  }
});

test('evidence revisions reject missing and nonancestor commits while current files retain older ancestors', () => {
  const valid = fixture();
  try {
    const current = spawnSync(process.execPath, fixtureCommand(valid.root, 'check'), { encoding: 'utf8' });
    assert.equal(current.status, 0, current.stderr);
    assert.match(current.stdout, /revision (?:37162e7|d2ac1fd)[0-9a-f]+/);
  } finally { rmSync(valid.parent, { recursive: true, force: true }); }
  for (const mode of ['missing', 'nonancestor']) {
    const f = fixture();
    try {
      let revision = '0'.repeat(40);
      if (mode === 'nonancestor') {
        const tree = execFileSync('git', ['rev-parse', 'HEAD^{tree}'], { cwd: f.root, encoding: 'utf8' }).trim();
        revision = execFileSync('git', ['commit-tree', tree], { cwd: f.root, encoding: 'utf8', input: 'unrelated\n', env: { ...process.env, GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com' } }).trim();
      }
      const path = evidencePath(f.root, 'areas');
      const value = JSON.parse(readFileSync(path));
      value.preview.marker.controllerRevision = revision;
      writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
      commit(f.root, mode);
      const run = spawnSync(process.execPath, fixtureCommand(f.root, 'check'), { encoding: 'utf8' });
      assert.equal(run.status, 1);
      assert.match(run.stderr, mode === 'missing' ? /Git command failed/ : /not an ancestor/);
    } finally {
      rmSync(f.parent, { recursive: true, force: true });
    }
  }
});

test('CLI help, errors and required-evidence matrix use deterministic exits', () => {
  const script = resolve('scripts/verify-review-evidence.mjs');
  const cases = [
    [[], 1, /usage:/],
    [['--help'], 0, /usage:/],
    [['unknown'], 1, /unknown command/],
    [['check'], 1, /--city is required/],
    [['check', '--city', 'lund'], 1, /--landmarks is required/],
    [['check', '--bogus', 'x'], 1, /unknown option/],
  ];
  const f = fixture();
  try {
    for (const [args, status, output] of cases) {
      const rooted = args.includes('--city') ? [...args, '--root', f.root] : args;
      const run = spawnSync(process.execPath, [script, ...rooted], { encoding: 'utf8' });
      assert.equal(run.status, status, args.join(' '));
      assert.match(run.stdout + run.stderr, output, args.join(' '));
    }
    const omitted = fixtureCommand(f.root, 'apply'); omitted.splice(10, 2);
    const run = spawnSync(process.execPath, omitted, { encoding: 'utf8' });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /--streets is required/);
    const duplicate = fixtureCommand(f.root, 'check'); duplicate.push('--areas', duplicate[9]);
    const repeated = spawnSync(process.execPath, duplicate, { encoding: 'utf8' });
    assert.equal(repeated.status, 1);
    assert.match(repeated.stderr, /duplicate option: --areas/);
  } finally {
    rmSync(f.parent, { recursive: true, force: true });
  }
});
