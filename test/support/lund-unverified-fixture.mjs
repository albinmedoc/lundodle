import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (root, relative) => JSON.parse(readFileSync(join(root, relative), 'utf8'));
const write = (root, relative, value) => writeFileSync(join(root, relative), `${JSON.stringify(value, null, 2)}\n`);

export function prepareUnverifiedLundFixture(root) {
  const core = read(root, 'cities/lund/learn/core.json');
  const pending = read(root, 'cities/lund/learn/pending.json');
  const places = read(root, 'cities/lund/places/places.json');
  const aboutPath = join(root, 'cities/lund/learn/about.json');
  const streetsPath = join(root, 'cities/lund/learn/streets.json');
  const aboutSource = readFileSync(aboutPath, 'utf8');
  const streetsSource = readFileSync(streetsPath, 'utf8');

  if (!pending.areas.length && !pending.streets.length && !pending.bridges.length && !pending.landmarks.length) {
    pending.areas = [...core.core.areas];
    pending.streets = [...core.core.streets];
    pending.bridges = [...core.core.bridges];
    pending.landmarks = [...places.places];
    for (const section of ['areas', 'streets', 'bridges', 'landmarks']) core.core[section] = [];
    delete core.since;
    places.places = [];
  }

  for (const landmark of pending.landmarks) landmark.verified = false;

  write(root, 'cities/lund/learn/core.json', core);
  write(root, 'cities/lund/learn/pending.json', pending);
  write(root, 'cities/lund/places/places.json', places);
  writeFileSync(aboutPath, aboutSource.replaceAll('"verified": true', '"verified": false'));
  writeFileSync(streetsPath, streetsSource.replaceAll('"verified": true', '"verified": false'));
  if (execFileSync('git', ['status', '--short'], { cwd: root, encoding: 'utf8' })) {
    execFileSync('git', ['add', '-A'], { cwd: root });
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '--quiet', '-m', 'prepare unverified Lund fixture'], { cwd: root });
  }
}
