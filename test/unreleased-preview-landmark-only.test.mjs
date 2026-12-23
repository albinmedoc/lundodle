import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const CLI = join(ROOT, "scripts/preview-unreleased.mjs");
const REVISION = execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
const GIT_COMMON = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: ROOT, encoding: "utf8" }).trim();
const ATTESTATIONS = join(GIT_COMMON, "lundodle-content-review-attestations");
const attestationFile = (workspace) => join(ATTESTATIONS, `${createHash("sha256").update(`${resolve(workspace)}\0staffanstorp\0${REVISION}`).digest("hex")}.json`);

afterEach(() => {
  if (!existsSync(ATTESTATIONS)) return;
  for (const name of readdirSync(ATTESTATIONS)) {
    const file = join(ATTESTATIONS, name);
    try {
      const value = JSON.parse(readFileSync(file, "utf8"));
      if (typeof value.workspace === "string" && value.workspace.startsWith(tmpdir())) rmSync(file, { force: true });
    } catch {}
  }
});

function recorder(temp, behavior = {}) {
  const runner = join(temp, "runner.mjs"), gitRunner = join(temp, "git-runner.mjs"), record = join(temp, "record.jsonl");
  writeFileSync(runner, `
import { appendFileSync, cpSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
const spec = JSON.parse(process.argv[2]);
const behavior = JSON.parse(process.env.PREVIEW_TEST_BEHAVIOR);
appendFileSync(process.env.PREVIEW_TEST_RECORD, JSON.stringify(spec) + '\\n');
const fixture = process.env.PREVIEW_FIXTURE_ROOT, cache = join(spec.cwd, '.cache', spec.city), build = join(spec.cwd, 'build', spec.city);
const copy = (from, to) => { mkdirSync(dirname(to), { recursive: true }); cpSync(from, to, { recursive: true }); };
if (behavior.injectArea && spec.stage === 'install') {
  const city = join(spec.cwd, 'cities', spec.city), pendingFile = join(city, 'learn/pending.json'), aboutFile = join(city, 'learn/about.json');
  const pending = JSON.parse(readFileSync(pendingFile)), about = JSON.parse(readFileSync(aboutFile));
  pending.areas.push('Reviewområde'); about.areas['Reviewområde'] = { text: 'Endast för negativ previewvalidering.', source: 'https://example.invalid/review', verified: false };
  writeFileSync(pendingFile, JSON.stringify(pending)); writeFileSync(aboutFile, JSON.stringify(about));
}
if (behavior.injectStreet && spec.stage === 'install') {
  const city = join(spec.cwd, 'cities', spec.city), pendingFile = join(city, 'learn/pending.json'), streetsFile = join(city, 'learn/streets.json'), bboxFile = join(city, 'bbox.json');
  const pending = JSON.parse(readFileSync(pendingFile)), streets = JSON.parse(readFileSync(streetsFile));
  pending.streets.push('Unused Way'); streets.streets.push({ name: 'Unused Way', description: 'En gata för isolerad previewvalidering.', source: 'https://example.invalid/previewgata', verified: false });
  writeFileSync(pendingFile, JSON.stringify(pending)); writeFileSync(streetsFile, JSON.stringify(streets));
  writeFileSync(bboxFile, JSON.stringify({ name: 'staffanstorp-preview-fixture', description: 'Isolerad testyta.', bbox: { west: 13, south: 55, east: 13.24, north: 55.66 } }));
}
if (spec.stage === 'fetch-app-assets') copy(join(fixture, 'generated/app'), join(spec.cwd, 'src/app'));
else if (spec.stage === 'build-basemap') copy(join(fixture, 'generated/cache/map.pmtiles'), join(cache, 'map.pmtiles'));
else if (spec.stage === 'build-districts') {
  const target = join(build, 'data/districts.geojson'); mkdirSync(dirname(target), { recursive: true });
  if (behavior.nonemptyDistricts) copy(join(fixture, 'generated/data/districts.geojson'), target); else writeFileSync(target, JSON.stringify({ type: 'FeatureCollection', features: [] }));
  if (behavior.plantStreetSymlink) { mkdirSync(cache, { recursive: true }); symlinkSync(behavior.externalTarget, join(cache, 'streets.json')); }
} else if (spec.stage === 'build-streets') {
  mkdirSync(cache, { recursive: true });
  if (behavior.nonemptyDistricts) copy(join(fixture, 'generated/cache/streets.json'), join(cache, 'streets.json')); else writeFileSync(join(cache, 'streets.json'), '[]');
} else if (spec.stage === 'build-preview-streets') {
  mkdirSync(cache, { recursive: true }); copy(join(fixture, 'generated/cache/streets.json'), join(cache, 'streets.json'));
} else if (spec.stage === 'build-shapes') {
  const places = JSON.parse(readFileSync(join(spec.cwd, 'cities', spec.city, 'places/places.json'))).places;
  const shapes = Object.fromEntries(places.map((place) => ['place:' + place.name, { type: 'Point', coordinates: [place.lon, place.lat] }]));
  mkdirSync(cache, { recursive: true }); writeFileSync(join(cache, 'shapes.json'), JSON.stringify({ shapes, streets: {} }));
} else {
  if (spec.stage === 'build-style') copy(join(fixture, 'generated/osm-liberty.json'), join(cache, 'osm-liberty.json'));
  const child = spawnSync(spec.executable, spec.args, { cwd: spec.cwd, encoding: 'utf8', env: process.env });
  if (child.status !== 0) { process.stderr.write(child.stdout + child.stderr); process.exit(child.status ?? 1); }
}
`);
  writeFileSync(gitRunner, `
import { spawnSync } from 'node:child_process';
const spec = JSON.parse(process.argv[2]);
if (spec.operation === 'dirty') process.exit(0);
if (spec.operation === 'head' || spec.operation === 'head-recheck') process.stdout.write(process.env.PREVIEW_TEST_REVISION + '\\n');
else { const result = spawnSync('git', spec.args, { cwd: spec.cwd, encoding: null }); if (result.stdout) process.stdout.write(result.stdout); if (result.stderr) process.stderr.write(result.stderr); process.exitCode = result.status ?? 1; }
`);
  return {
    env: { LUNDODLE_PREVIEW_CHILD_RUNNER: runner, LUNDODLE_PREVIEW_GIT_RUNNER: gitRunner, PREVIEW_TEST_RECORD: record, PREVIEW_TEST_BEHAVIOR: JSON.stringify(behavior), PREVIEW_FIXTURE_ROOT: join(ROOT, "test/fixtures/city"), PREVIEW_TEST_REVISION: REVISION },
    records: () => existsSync(record) ? readFileSync(record, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse) : []
  };
}

function run(workspace, captured) {
  return spawnSync(process.execPath, [CLI, "build", "--city", "staffanstorp", "--workspace", workspace], { cwd: ROOT, encoding: "utf8", env: { ...process.env, ...captured.env } });
}

function withPreview(prefix, behavior, check) {
  const temp = mkdtempSync(join(tmpdir(), prefix)), workspace = join(temp, "preview");
  try { const captured = recorder(temp, behavior), result = run(workspace, captured); check({ captured, result, workspace, temp }); }
  finally { rmSync(temp, { recursive: true, force: true }); }
}

test("build publishes an isolated landmark-only Staffanstorp preview with empty map indexes", () => withPreview("lundodle-preview-staffanstorp-landmarks-", {}, ({ captured, result, workspace }) => {
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.deepEqual(captured.records().map(({ stage }) => stage), ["install", "fetch-app-assets", "build-basemap", "build-districts", "build-shapes", "build-icons", "build-style", "build-quiz", "build-quiz-all", "build-site"]);
  assert.deepEqual(JSON.parse(readFileSync(join(workspace, "build/staffanstorp/data/districts.geojson"), "utf8")), { type: "FeatureCollection", features: [] });
  assert.deepEqual(JSON.parse(readFileSync(join(workspace, ".cache/staffanstorp/streets.json"), "utf8")), []);
  const normal = JSON.parse(readFileSync(join(workspace, "build/staffanstorp/data/quiz.json"), "utf8"));
  assert.equal(normal.city.id, "staffanstorp"); assert.equal(normal.items.length, 8);
  assert.equal(existsSync(join(workspace, "build/staffanstorp/site/index.html")), true);
  assert.equal(existsSync(join(workspace, ".lundodle-unreleased-preview.json")), true);
  assert.equal(existsSync(attestationFile(workspace)), true);
}));

test("landmark-only core runs canonical street generation when districts are nonempty", () => withPreview("lundodle-preview-staffanstorp-nonempty-", { nonemptyDistricts: true }, ({ captured, result, workspace }) => {
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.equal(captured.records().some(({ stage }) => stage === "build-streets"), true);
  assert.ok(JSON.parse(readFileSync(join(workspace, "build/staffanstorp/data/districts.geojson"), "utf8")).features.length > 0);
  assert.ok(JSON.parse(readFileSync(join(workspace, ".cache/staffanstorp/streets.json"), "utf8")).length > 0);
}));

test("street core routes empty districts through the isolated bbox street builder", () => withPreview("lundodle-preview-staffanstorp-streets-", { injectStreet: true }, ({ captured, result, workspace }) => {
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stderr, /Unused Way: no geometry in the basemap/);
  assert.deepEqual(captured.records().map(({ stage }) => stage), ["install", "fetch-app-assets", "build-basemap", "build-districts", "build-preview-streets", "build-shapes", "build-icons", "build-style", "build-quiz"]);
  assert.equal(captured.records().some(({ stage }) => stage === "build-streets"), false);
  assert.equal(existsSync(workspace), false);
  assert.equal(existsSync(attestationFile(workspace)), false);
}));

test("landmark-only street index refuses a child-planted symlink", () => {
  const temp = mkdtempSync(join(tmpdir(), "lundodle-preview-staffanstorp-symlink-")), workspace = join(temp, "preview"), external = join(temp, "external-target");
  try {
    writeFileSync(external, "outside\n");
    const captured = recorder(temp, { plantStreetSymlink: true, externalTarget: external }), result = run(workspace, captured);
    assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`); assert.match(result.stderr, /symlink|unsafe path/i);
    assert.equal(readFileSync(external, "utf8"), "outside\n"); assert.equal(existsSync(workspace), false); assert.equal(existsSync(attestationFile(workspace)), false);
  } finally { rmSync(temp, { recursive: true, force: true }); }
});

test("landmark-only empty map indexes are rejected when transformed core contains an area", () => withPreview("lundodle-preview-staffanstorp-area-", { injectArea: true }, ({ result, workspace }) => {
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stderr, /invalid districts GeoJSON: expected a non-empty FeatureCollection/);
  assert.equal(existsSync(workspace), false); assert.equal(existsSync(attestationFile(workspace)), false);
}));
