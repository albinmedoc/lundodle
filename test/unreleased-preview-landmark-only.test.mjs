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
const attestationFile = (workspace, revision = REVISION) => join(ATTESTATIONS, `${createHash("sha256").update(`${resolve(workspace)}\0staffanstorp\0${revision}`).digest("hex")}.json`);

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
  const neutralPending = JSON.parse(readFileSync(join(ROOT, "cities/staffanstorp/learn/pending.json")));
  neutralPending.areas = []; neutralPending.streets = []; neutralPending.landmarks = neutralPending.landmarks.slice(0, 8);
  const neutralAbout = JSON.parse(readFileSync(join(ROOT, "cities/staffanstorp/learn/about.json"))); neutralAbout.areas = {};
  const retainedFiles = {
    "package.json": readFileSync(join(ROOT, "package.json")),
    "package-lock.json": readFileSync(join(ROOT, "package-lock.json")),
    "scripts/build-reviewed-areas.mjs": readFileSync(join(ROOT, "scripts/build-reviewed-areas.mjs")),
    "scripts/lib/reviewed-areas.mts": readFileSync(join(ROOT, "scripts/lib/reviewed-areas.mts")),
    "cities/staffanstorp/learn/pending.json": `${JSON.stringify(neutralPending, null, 2)}\n`,
    "cities/staffanstorp/learn/about.json": `${JSON.stringify(neutralAbout, null, 2)}\n`,
    "cities/staffanstorp/learn/streets.json": `${JSON.stringify({ streets: [] }, null, 2)}\n`,
    "cities/staffanstorp/editorial/street-review.json": `${JSON.stringify({ version: 1, streets: [] }, null, 2)}\n`,
    "cities/staffanstorp/map/reviewed-areas.mode.json": `${JSON.stringify({ version: 1, enabled: true, municipal_authorities: ["Staffanstorps kommun"], evidence_root: "map/reviewed-area-evidence" }, null, 2)}\n`,
    "cities/staffanstorp/map/reviewed-areas.v1.json": `${JSON.stringify({ version: 1, areas: [] }, null, 2)}\n`,
    "cities/staffanstorp/editorial/area-review.json": `${JSON.stringify({ version: 1, areas: [] }, null, 2)}\n`
  };
  if (behavior.reviewedInputFixture) {
    const evidenceBytes = "retained evidence bytes\n", geometry = { type: "Polygon", coordinates: [[[13.2, 55.63], [13.22, 55.63], [13.22, 55.65], [13.2, 55.65], [13.2, 55.63]]] };
    const geometryHash = createHash("sha256").update(JSON.stringify(geometry)).digest("hex"), evidenceHash = createHash("sha256").update(evidenceBytes).digest("hex");
    const area = { name: "Reviewområde", geometry, geometry_sha256: geometryHash, identity_sources: [{ authority: "Staffanstorps kommun", url: "https://staffanstorp.se/omrade", access_date: "2026-12-20", claim: "Kommunalt område." }], geometry_source: { kind: "osm-way", element: "way/123", version: 1, retrieved_at: "2026-12-20", url: "https://www.openstreetmap.org/way/123", evidence_file: "map/reviewed-area-evidence/osm/way-123.json", raw_geometry_sha256: evidenceHash, transformation: "none" }, license_reuse_status: "unresolved", license_reuse_basis: "Preview only.", attribution: { text: "© OpenStreetMap contributors", license: "ODbL 1.0", url: "https://www.openstreetmap.org/copyright", placement: "Map attribution." }, editorial_decision: "Audited preview fixture." };
    const sourceBytes = `${JSON.stringify({ version: 1, areas: [area] }, null, 2)}\n`, sourceHash = createHash("sha256").update(sourceBytes).digest("hex");
    const pending = structuredClone(neutralPending), about = structuredClone(neutralAbout);
    pending.landmarks = pending.landmarks.slice(0, 5); pending.areas = [area.name]; about.areas[area.name] = { text: "Isolerat granskningsområde.", source: "https://staffanstorp.se/omrade", verified: false };
    retainedFiles["cities/staffanstorp/map/reviewed-areas.v1.json"] = sourceBytes;
    retainedFiles["cities/staffanstorp/editorial/area-review.json"] = `${JSON.stringify({ version: 1, areas: [{ name: area.name, source_urls: [area.identity_sources[0].url, area.geometry_source.url, area.attribution.url], access_date: "2026-12-20", license_reuse_status: area.license_reuse_status, license_reuse_basis: area.license_reuse_basis, attribution: area.attribution, editorial_decision: area.editorial_decision, geometry_source: { kind: "reviewed-area", source: "map/reviewed-areas.v1.json", document_sha256: sourceHash, name: area.name, geometry_sha256: geometryHash, source_kind: "osm-way" } }] }, null, 2)}\n`;
    retainedFiles["cities/staffanstorp/learn/pending.json"] = `${JSON.stringify(pending, null, 2)}\n`; retainedFiles["cities/staffanstorp/learn/about.json"] = `${JSON.stringify(about, null, 2)}\n`;
    if (!behavior.omitRetainedEvidence) retainedFiles["cities/staffanstorp/map/reviewed-area-evidence/osm/way-123.json"] = evidenceBytes;
  }
  if (behavior.retainedStreet) {
    const pending = JSON.parse(retainedFiles["cities/staffanstorp/learn/pending.json"]), streets = { streets: [] };
    pending.streets.push("Unused Way"); streets.streets.push({ name: "Unused Way", description: "En gata för isolerad previewvalidering.", source: "https://example.invalid/previewgata", verified: false });
    retainedFiles["cities/staffanstorp/learn/pending.json"] = `${JSON.stringify(pending, null, 2)}\n`;
    retainedFiles["cities/staffanstorp/learn/streets.json"] = `${JSON.stringify(streets, null, 2)}\n`;
    retainedFiles["cities/staffanstorp/bbox.json"] = `${JSON.stringify({ name: "staffanstorp-preview-fixture", description: "Isolerad testyta.", bbox: { west: 13, south: 55, east: 13.24, north: 55.66 } }, null, 2)}\n`;
  }
  const retainedEntries = Object.entries(retainedFiles).map(([path, bytes]) => ({ path, oid: execFileSync("git", ["hash-object", "-w", "--stdin"], { cwd: ROOT, encoding: "utf8", input: bytes }).trim() }));
  const index = join(temp, "retained.index"), gitEnv = { ...process.env, GIT_INDEX_FILE: index };
  execFileSync("git", ["read-tree", REVISION], { cwd: ROOT, env: gitEnv });
  if (behavior.omitReviewedMode) for (const path of ["cities/staffanstorp/map/reviewed-areas.mode.json", "cities/staffanstorp/map/reviewed-areas.v1.json", "cities/staffanstorp/editorial/area-review.json"]) {
    execFileSync("git", ["update-index", "--force-remove", "--", path], { cwd: ROOT, env: gitEnv });
  }
  for (const entry of retainedEntries) {
    if (behavior.omitReviewedMode && entry.path.startsWith("cities/staffanstorp/") && (entry.path.includes("reviewed-areas") || entry.path.endsWith("area-review.json"))) continue;
    execFileSync("git", ["update-index", "--add", "--cacheinfo", `100644,${entry.oid},${entry.path}`], { cwd: ROOT, env: gitEnv });
  }
  const tree = execFileSync("git", ["write-tree"], { cwd: ROOT, env: gitEnv, encoding: "utf8" }).trim();
  const retainedRevision = execFileSync("git", ["commit-tree", tree, "-p", REVISION, "-m", "preview retained tree fixture"], { cwd: ROOT, env: { ...gitEnv, GIT_AUTHOR_NAME: "Preview Test", GIT_AUTHOR_EMAIL: "preview@example.invalid", GIT_COMMITTER_NAME: "Preview Test", GIT_COMMITTER_EMAIL: "preview@example.invalid" }, encoding: "utf8" }).trim();
  writeFileSync(runner, `
import { appendFileSync, cpSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
const spec = JSON.parse(process.argv[2]);
const behavior = JSON.parse(process.env.PREVIEW_TEST_BEHAVIOR);
appendFileSync(process.env.PREVIEW_TEST_RECORD, JSON.stringify(spec) + '\\n');
const fixture = process.env.PREVIEW_FIXTURE_ROOT, cache = join(spec.cwd, '.cache', spec.city), build = join(spec.cwd, 'build', spec.city);
const copy = (from, to) => { mkdirSync(dirname(to), { recursive: true }); cpSync(from, to, { recursive: true }); };
const reviewedCity = join(spec.cwd, 'cities', spec.city), reviewedEvidence = join(reviewedCity, 'map/reviewed-area-evidence/osm/way-123.json');
const rewriteReviewedInputs = () => {
  const evidenceBytes = 'mutated evidence bytes\\n', sourceFile = join(reviewedCity, 'map/reviewed-areas.v1.json'), reviewFile = join(reviewedCity, 'editorial/area-review.json');
  const source = JSON.parse(readFileSync(sourceFile)), review = JSON.parse(readFileSync(reviewFile));
  source.areas[0].geometry_source.raw_geometry_sha256 = createHash('sha256').update(evidenceBytes).digest('hex');
  const sourceBytes = JSON.stringify(source, null, 2) + '\\n'; review.areas[0].geometry_source.document_sha256 = createHash('sha256').update(sourceBytes).digest('hex');
  writeFileSync(reviewedEvidence, evidenceBytes); writeFileSync(sourceFile, sourceBytes); writeFileSync(reviewFile, JSON.stringify(review, null, 2) + '\\n');
};
if (behavior.createMissingEvidenceAtInstall && spec.stage === 'install') { mkdirSync(dirname(reviewedEvidence), { recursive: true }); writeFileSync(reviewedEvidence, 'retained evidence bytes\\n'); }
if (behavior.mutateReviewedInputsAt === spec.stage) rewriteReviewedInputs();
if (behavior.mutateTransformedInputAt === spec.stage) { const file = join(reviewedCity, 'learn', behavior.transformedInput + '.json'), value = JSON.parse(readFileSync(file)); value._late_mutation = true; writeFileSync(file, JSON.stringify(value, null, 2) + '\\n'); }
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
if (behavior.injectReviewedMode && spec.stage === 'install') {
  const city = join(spec.cwd, 'cities', spec.city);
  mkdirSync(join(city, 'map'), { recursive: true }); mkdirSync(join(city, 'editorial'), { recursive: true });
  writeFileSync(join(city, 'map/reviewed-areas.mode.json'), JSON.stringify({ version: 1, enabled: true, municipal_authorities: ['Staffanstorps kommun'], evidence_root: 'map/reviewed-area-evidence' }) + '\\n');
  writeFileSync(join(city, 'map/reviewed-areas.v1.json'), JSON.stringify({ version: 1, areas: [] }) + '\\n');
  writeFileSync(join(city, 'editorial/area-review.json'), JSON.stringify({ version: 1, areas: [] }) + '\\n');
}
if (behavior.mutateReviewedMode && spec.stage === 'install') writeFileSync(join(spec.cwd, 'cities', spec.city, 'map/reviewed-areas.mode.json'), JSON.stringify({ version: 1, enabled: true, municipal_authorities: ['Staffanstorps kommun'], evidence_root: 'map/reviewed-area-evidence' }) + '  \\n');
if (behavior.plantStreetSymlink && spec.stage === 'build-reviewed-areas') { mkdirSync(cache, { recursive: true }); symlinkSync(behavior.externalTarget, join(cache, 'streets.json')); }
if (spec.stage === 'fetch-app-assets') copy(join(fixture, 'generated/app'), join(spec.cwd, 'src/app'));
else if (spec.stage === 'build-basemap') { copy(join(fixture, 'generated/cache/map.pmtiles'), join(cache, 'map.pmtiles')); if (behavior.malformedReviewedSourceAfterValidation) writeFileSync(join(spec.cwd, 'cities', spec.city, 'map/reviewed-areas.v1.json'), '{not json\\n'); }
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
    revision: retainedRevision,
    env: { LUNDODLE_PREVIEW_CHILD_RUNNER: runner, LUNDODLE_PREVIEW_GIT_RUNNER: gitRunner, PREVIEW_TEST_RECORD: record, PREVIEW_TEST_BEHAVIOR: JSON.stringify(behavior), PREVIEW_FIXTURE_ROOT: join(ROOT, "test/fixtures/city"), PREVIEW_TEST_REVISION: retainedRevision },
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

test("build publishes an isolated Staffanstorp preview through the retained audited-area mode", () => withPreview("lundodle-preview-staffanstorp-landmarks-", {}, ({ captured, result, workspace }) => {
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.deepEqual(captured.records().map(({ stage }) => stage), ["install", "fetch-app-assets", "build-basemap", "build-reviewed-areas", "build-shapes", "build-icons", "build-style", "build-quiz", "build-quiz-all", "build-site"]);
  assert.deepEqual(JSON.parse(readFileSync(join(workspace, "build/staffanstorp/data/districts.geojson"), "utf8")), { type: "FeatureCollection", features: [] });
  assert.deepEqual(JSON.parse(readFileSync(join(workspace, ".cache/staffanstorp/streets.json"), "utf8")), []);
  const normal = JSON.parse(readFileSync(join(workspace, "build/staffanstorp/data/quiz.json"), "utf8"));
  assert.equal(normal.city.id, "staffanstorp"); assert.equal(normal.items.length, 8);
  assert.equal(existsSync(join(workspace, "build/staffanstorp/site/index.html")), true);
  assert.equal(existsSync(join(workspace, ".lundodle-unreleased-preview.json")), true);
  assert.equal(existsSync(join(workspace, ".lundodle-content-review.json")), true);
  assert.equal(existsSync(attestationFile(workspace, captured.revision)), true);
}));

test("post-install injected reviewed-area files cannot select the privileged stage", () => withPreview("lundodle-preview-staffanstorp-injected-mode-", { omitReviewedMode: true, injectReviewedMode: true }, ({ captured, result, workspace }) => {
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  const stages = captured.records().map(({ stage }) => stage);
  assert.equal(stages.includes("build-reviewed-areas"), false);
  assert.equal(stages.includes("build-districts"), true);
  assert.equal(existsSync(join(workspace, ".lundodle-unreleased-preview.json")), true);
}));

test("post-install mutation of retained mode bytes is rejected and cleaned", () => withPreview("lundodle-preview-staffanstorp-mutated-mode-", { mutateReviewedMode: true }, ({ captured, result, workspace }) => {
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stderr, /retained reviewed-area input bytes differ after install.*reviewed-areas.mode.json/);
  assert.deepEqual(captured.records().map(({ stage }) => stage), ["install"]);
  assert.equal(existsSync(workspace), false);
  assert.equal(existsSync(attestationFile(workspace, captured.revision)), false);
}));

test("install cannot rewrite retained source, review, and evidence in place even with matching hashes", () => withPreview("lundodle-preview-staffanstorp-install-input-rewrite-", { reviewedInputFixture: true, mutateReviewedInputsAt: "install" }, ({ captured, result, workspace }) => {
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stderr, /retained reviewed-area input.*(?:differs|differ)|retained input.*bytes/i);
  assert.match(result.stderr, /map\/reviewed-areas\.v1\.json/); assert.match(result.stderr, /editorial\/area-review\.json/); assert.match(result.stderr, /map\/reviewed-area-evidence\/osm\/way-123\.json/);
  assert.deepEqual(captured.records().map(({ stage }) => stage), ["install"]);
  assert.equal(existsSync(workspace), false); assert.equal(existsSync(attestationFile(workspace, captured.revision)), false);
}));

test("basemap cannot rewrite retained source, review, and evidence in place before the real builder", () => withPreview("lundodle-preview-staffanstorp-basemap-input-rewrite-", { reviewedInputFixture: true, mutateReviewedInputsAt: "build-basemap" }, ({ captured, result, workspace }) => {
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stderr, /retained reviewed-area input.*(?:differs|differ)|retained input.*bytes/i);
  assert.match(result.stderr, /map\/reviewed-areas\.v1\.json/); assert.match(result.stderr, /editorial\/area-review\.json/); assert.match(result.stderr, /map\/reviewed-area-evidence\/osm\/way-123\.json/);
  assert.deepEqual(captured.records().map(({ stage }) => stage), ["install", "fetch-app-assets", "build-basemap"]);
  assert.equal(existsSync(workspace), false); assert.equal(existsSync(attestationFile(workspace, captured.revision)), false);
}));

test("retained reviewed source cannot reference evidence absent from the retained commit", () => withPreview("lundodle-preview-staffanstorp-missing-retained-evidence-", { reviewedInputFixture: true, omitRetainedEvidence: true, createMissingEvidenceAtInstall: true }, ({ captured, result, workspace }) => {
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stderr, /referenced evidence.*retained|missing retained evidence/i);
  assert.deepEqual(captured.records(), []);
  assert.equal(existsSync(workspace), false); assert.equal(existsSync(attestationFile(workspace, captured.revision)), false);
}));

for (const transformedInput of ["core", "pending", "about"]) test(`transformed ${transformedInput} bytes cannot change before trust and attestation`, () => withPreview(`lundodle-preview-staffanstorp-late-${transformedInput}-rewrite-`, { mutateTransformedInputAt: "build-site", transformedInput }, ({ captured, result, workspace }) => {
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stderr, new RegExp(`trusted transformed input.*(?:differs|differ).*learn/${transformedInput}\\.json|transformed.*bytes`, "i"));
  assert.equal(captured.records().at(-1).stage, "build-site");
  assert.equal(existsSync(workspace), false); assert.equal(existsSync(attestationFile(workspace, captured.revision)), false);
}));

test("malformed retained reviewed-area source mutation is rejected before the real CLI and cleans the workspace", () => withPreview("lundodle-preview-staffanstorp-malformed-reviewed-", { malformedReviewedSourceAfterValidation: true }, ({ captured, result, workspace }) => {
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  assert.equal(captured.records().some(({ stage }) => stage === "build-reviewed-areas"), false);
  assert.match(result.stderr, /retained reviewed-area input bytes differ before build-reviewed-areas/);
  assert.equal(existsSync(workspace), false);
  assert.equal(existsSync(attestationFile(workspace)), false);
}));

test("street core routes empty districts through the isolated bbox street builder", () => withPreview("lundodle-preview-staffanstorp-streets-", { retainedStreet: true }, ({ captured, result, workspace }) => {
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stderr, /Unused Way: no geometry in the basemap/);
  assert.deepEqual(captured.records().map(({ stage }) => stage), ["install", "fetch-app-assets", "build-basemap", "build-reviewed-areas", "build-preview-streets", "build-shapes", "build-icons", "build-style", "build-quiz"]);
  assert.equal(captured.records().some(({ stage }) => stage === "build-streets"), false);
  assert.equal(existsSync(workspace), false);
  assert.equal(existsSync(attestationFile(workspace)), false);
}));

test("reviewed areas with street core still route through the isolated bbox street builder", () => withPreview("lundodle-preview-staffanstorp-reviewed-streets-", { reviewedInputFixture: true, retainedStreet: true }, ({ captured, result, workspace }) => {
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stderr, /Unused Way: no geometry in the basemap/);
  assert.deepEqual(captured.records().map(({ stage }) => stage), ["install", "fetch-app-assets", "build-basemap", "build-reviewed-areas", "build-preview-streets", "build-shapes", "build-icons", "build-style", "build-quiz"]);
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
  assert.match(result.stderr, /core areas followed by pending areas must equal reviewed source order|reviewed-area/);
  assert.equal(existsSync(workspace), false); assert.equal(existsSync(attestationFile(workspace)), false);
}));
