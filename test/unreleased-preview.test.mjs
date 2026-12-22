import { afterEach, test } from "node:test";
import assert from "node:assert/strict"; import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync, existsSync, readFileSync, statSync, readdirSync, lstatSync } from "node:fs";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url))), CLI = join(ROOT, "scripts/preview-unreleased.mjs"), REVISION = "53d9c987a71fa33405ffee94a150c6b5618b08b5", CURRENT_REVISION = execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim(), GIT_COMMON = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: ROOT, encoding: "utf8" }).trim(), ATTESTATIONS = join(GIT_COMMON, "lundodle-content-review-attestations"), attestationFile = (workspace, city = "lund", revision = REVISION) => join(ATTESTATIONS, `${createHash("sha256").update(`${resolve(workspace)}\0${city}\0${revision}`).digest("hex")}.json`); afterEach(() => { if (existsSync(ATTESTATIONS)) for (const name of readdirSync(ATTESTATIONS)) { const file = join(ATTESTATIONS, name); try { const value = JSON.parse(readFileSync(file, "utf8")); if (typeof value.workspace === "string" && value.workspace.startsWith(tmpdir())) rmSync(file, { force: !0 }); } catch {} } });
function projection(file, city = "lund") {
  return ["package.json", "package-lock.json", "tsconfig.json", "cities/released.json"].includes(file) || ["src/", "scripts/", "dev/", `cities/${city}/`].some((prefix) => file.startsWith(prefix)) && !/^cities\/[^/]+\/wrangler(?:\.|\/)/.test(file);
}
function retainedProjection(city = "lund") {
  return execFileSync("git", ["ls-tree", "-rz", "--full-tree", REVISION], { cwd: ROOT }).toString().split("\0").filter(Boolean).map((entry) => {
    const [, mode, type, oid, path] = /^(\d+) (\w+) ([0-9a-f]+)\t(.+)$/.exec(entry);
    return { mode, type, oid, path };
  }).filter(({ type, path }) => type === "blob" && projection(path, city));
}
function controllerPaths() {
  return [
    ...retainedProjection().map(({ path }) => join(ROOT, path)),
    ...["build", ".cache", "data", "tmp", ".tmp", ".wrangler", ".cloudflare", "wrangler.toml", "wrangler.jsonc", "cities/lund/wrangler.jsonc", "src/app/vendor", "src/app/glyphs", "src/app/sprite"].map((path) => join(ROOT, path))
  ];
}
function run(args, env = {}) {
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd: ROOT,
    encoding: "utf8",
    env: { ...process.env, ...env }
  });
}
function recorder(temp, behavior = {}) {
  const file = join(temp, "runner.mjs"), git = join(temp, "git-runner.mjs"), record = join(temp, "record.jsonl");
  return writeFileSync(file, `
import { appendFileSync, cpSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { dirname, join, relative } from 'node:path';
const spec = JSON.parse(process.argv[2]);
const walk = (root, dir = root, out = []) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(root, path, out);
    else out.push({ path: relative(root, path), mode: statSync(path).mode & 0o777, bytes: readFileSync(path).toString('base64') });
  }
  return out;
};
const behavior = JSON.parse(process.env.PREVIEW_TEST_BEHAVIOR || '{}');
const documents = behavior.capture === spec.stage ? {
  core: JSON.parse(readFileSync(join(spec.cwd, 'cities', spec.city, 'learn/core.json'))),
  pending: JSON.parse(readFileSync(join(spec.cwd, 'cities', spec.city, 'learn/pending.json'))),
  places: JSON.parse(readFileSync(join(spec.cwd, 'cities', spec.city, 'places/places.json'))),
} : undefined;
const entry = { pid: process.pid, ...spec, files: behavior.inventory ? walk(spec.cwd) : undefined, documents };
appendFileSync(process.env.PREVIEW_TEST_RECORD, JSON.stringify(entry) + '\\n');
if (behavior.preserveSince === spec.stage) {
  const city = join(spec.cwd, 'cities', spec.city), coreFile = join(city, 'learn/core.json'), pendingFile = join(city, 'learn/pending.json'), placesFile = join(city, 'places/places.json');
  const core = JSON.parse(readFileSync(coreFile)), pending = JSON.parse(readFileSync(pendingFile)), places = JSON.parse(readFileSync(placesFile));
  core.since = { '2027-01-02': [core.core.landmarks[0]] };
  writeFileSync(coreFile, JSON.stringify(core)); writeFileSync(pendingFile, JSON.stringify(pending)); writeFileSync(placesFile, JSON.stringify(places));
}
if (behavior.replace === spec.stage) {
  renameSync(spec.cwd, spec.cwd + '-owned-moved'); mkdirSync(spec.cwd); writeFileSync(join(spec.cwd, 'replacement-sentinel'), 'replacement');
}
if (behavior.ignoreFirstSignal === spec.stage) {
  const portIndex = spec.args.indexOf('--port'), port = portIndex === -1 ? undefined : Number(spec.args[portIndex + 1]), server = port === undefined ? undefined : createServer();
  let received = 0; const stop = (signal) => { received += 1; appendFileSync(process.env.PREVIEW_TEST_RECORD, JSON.stringify({ received: signal, count: received, pid: process.pid }) + '\\n'); if (received === 1) return; const finish = () => { process.removeAllListeners('SIGINT'); process.removeAllListeners('SIGTERM'); process.kill(process.pid, signal); }; if (server) server.close(finish); else finish(); };
  process.on('SIGINT', () => stop('SIGINT')); process.on('SIGTERM', () => stop('SIGTERM'));
  if (server) server.listen(port, '127.0.0.1', () => process.stdout.write('runner-ready\\n'));
  else { setInterval(() => {}, 1000); process.stdout.write('runner-ready\\n'); }
  await new Promise(() => {});
}
if (behavior.waitSignal === spec.stage) {
  const stop = (signal) => { appendFileSync(process.env.PREVIEW_TEST_RECORD, JSON.stringify({ terminated: signal, pid: process.pid }) + '\\n'); process.removeAllListeners('SIGINT'); process.removeAllListeners('SIGTERM'); process.kill(process.pid, signal); };
  process.on('SIGINT', () => stop('SIGINT')); process.on('SIGTERM', () => stop('SIGTERM')); process.stdout.write('runner-ready\\n'); setInterval(() => {}, 1000);
  await new Promise(() => {});
}
if (behavior.fail === spec.stage) process.exit(23);
if (behavior.landmarkOnly) {
  const fixture = process.env.PREVIEW_FIXTURE_ROOT;
  const cache = join(spec.cwd, '.cache', spec.city);
  const build = join(spec.cwd, 'build', spec.city);
  const copy = (from, to) => { mkdirSync(dirname(to), { recursive: true }); cpSync(from, to, { recursive: true }); };
  if (spec.stage === 'fetch-app-assets') copy(join(fixture, 'generated/app'), join(spec.cwd, 'src/app'));
  else if (spec.stage === 'build-basemap') copy(join(fixture, 'generated/cache/map.pmtiles'), join(cache, 'map.pmtiles'));
  else if (spec.stage === 'build-districts') { const target = join(build, 'data/districts.geojson'); mkdirSync(dirname(target), { recursive: true }); if (behavior.nonemptyDistricts) copy(join(fixture, 'generated/data/districts.geojson'), target); else writeFileSync(target, JSON.stringify({ type: 'FeatureCollection', features: [] })); if (behavior.plantStreetSymlink) { mkdirSync(cache, { recursive: true }); symlinkSync(behavior.externalTarget, join(cache, 'streets.json')); } }
  else if (spec.stage === 'build-streets') { mkdirSync(cache, { recursive: true }); if (behavior.nonemptyDistricts) copy(join(fixture, 'generated/cache/streets.json'), join(cache, 'streets.json')); else writeFileSync(join(cache, 'streets.json'), '[]'); }
  else if (spec.stage === 'build-shapes') { const places = JSON.parse(readFileSync(join(spec.cwd, 'cities', spec.city, 'places/places.json'))).places; const shapes = Object.fromEntries(places.map((place) => ['place:' + place.name, { type: 'Point', coordinates: [place.lon, place.lat] }])); mkdirSync(cache, { recursive: true }); writeFileSync(join(cache, 'shapes.json'), JSON.stringify({ shapes, streets: {} })); }
  else {
    if (spec.stage === 'build-style') copy(join(fixture, 'generated/osm-liberty.json'), join(cache, 'osm-liberty.json'));
    const child = spawnSync(spec.executable, spec.args, { cwd: spec.cwd, encoding: 'utf8', env: process.env });
    if (child.status !== 0) {
      process.stderr.write(child.stdout + child.stderr);
      process.exit(child.status ?? 1);
    }
  }
} else if (behavior.gold) {
  const gold = behavior.gold;
  const cache = join(spec.cwd, '.cache', spec.city);
  const build = join(spec.cwd, 'build', spec.city);
  const copy = (from, to) => { mkdirSync(dirname(to), { recursive: true }); cpSync(from, to, { recursive: true }); };
  if (spec.stage === 'install') {
    for (const path of ['city.json', 'learn/core.json', 'learn/pending.json', 'learn/streets.json']) copy(join(gold, 'cities', spec.city, path), join(spec.cwd, 'cities', spec.city, path));
  } else if (spec.stage === 'fetch-app-assets') {
    for (const name of ['vendor', 'glyphs', 'sprite']) copy(join(gold, 'src/app', name), join(spec.cwd, 'src/app', name));
  } else if (spec.stage === 'build-basemap') copy(join(gold, '.cache', spec.city, 'map.pmtiles'), join(cache, 'map.pmtiles'));
  else if (spec.stage === 'build-districts') copy(join(gold, 'build', spec.city, 'data/districts.geojson'), join(build, 'data/districts.geojson'));
  else if (spec.stage === 'build-streets') copy(join(gold, '.cache', spec.city, 'streets.json'), join(cache, 'streets.json'));
  else if (spec.stage === 'build-shapes') copy(join(gold, '.cache', spec.city, 'shapes.json'), join(cache, 'shapes.json'));
  else if (spec.stage === 'build-icons') copy(join(gold, 'build', spec.city, 'app'), join(build, 'app'));
  else if (spec.stage === 'build-style') copy(join(gold, 'build', spec.city, 'style.json'), join(build, 'style.json'));
  else if (spec.stage === 'build-quiz') copy(join(gold, 'build', spec.city, 'data/quiz.json'), join(build, 'data/quiz.json'));
  else if (spec.stage === 'build-quiz-all') copy(join(gold, 'build', spec.city, 'data/quiz-all.json'), join(build, 'data/quiz-all.json'));
  else if (spec.stage === 'build-site') copy(join(gold, 'build', spec.city, 'site'), join(build, 'site'));
} else if (behavior.outputs) {
  const fixture = process.env.PREVIEW_FIXTURE_ROOT;
  const cache = join(spec.cwd, '.cache', spec.city);
  const build = join(spec.cwd, 'build', spec.city);
  const copy = (from, to) => { mkdirSync(dirname(to), { recursive: true }); cpSync(from, to, { recursive: true }); };
  if (spec.stage === 'install') { const city = join(spec.cwd, 'cities', spec.city), cityFile = join(city, 'city.json'), coreFile = join(city, 'learn/core.json'), pendingFile = join(city, 'learn/pending.json'), streetsFile = join(city, 'learn/streets.json'), profile = JSON.parse(readFileSync(cityFile)), core = JSON.parse(readFileSync(coreFile)), pending = JSON.parse(readFileSync(pendingFile)), streets = JSON.parse(readFileSync(streetsFile)); profile.dates = { epoch: '2027-01-01', launch: '2027-01-15', spaced: '2027-01-26' }; core.core.streets = []; pending.streets = []; streets.streets = []; writeFileSync(cityFile, JSON.stringify(profile)); writeFileSync(coreFile, JSON.stringify(core)); writeFileSync(pendingFile, JSON.stringify(pending)); writeFileSync(streetsFile, JSON.stringify(streets)); }
  else if (spec.stage === 'fetch-app-assets') copy(join(fixture, 'generated/app'), join(spec.cwd, 'src/app'));
  else if (spec.stage === 'build-basemap') copy(join(fixture, 'generated/cache/map.pmtiles'), join(cache, 'map.pmtiles'));
  else if (spec.stage === 'build-districts') { const districts = JSON.parse(readFileSync(join(fixture, 'generated/data/districts.geojson'))), core = JSON.parse(readFileSync(join(spec.cwd, 'cities', spec.city, 'learn/core.json'))), names = new Set(districts.features.map(({ properties }) => properties.name)), template = districts.features[0]; for (const name of core.core.areas) if (!names.has(name)) districts.features.push({ ...template, properties: { ...template.properties, name } }); const target = join(build, 'data/districts.geojson'); mkdirSync(dirname(target), { recursive: true }); writeFileSync(target, JSON.stringify(districts)); }
  else if (spec.stage === 'build-streets') copy(join(fixture, 'generated/cache/streets.json'), join(cache, 'streets.json'));
  else if (spec.stage === 'build-shapes') copy(join(fixture, 'generated/cache/shapes.json'), join(cache, 'shapes.json'));
  else {
    if (spec.stage === 'build-style') copy(join(fixture, 'generated/osm-liberty.json'), join(cache, 'osm-liberty.json'));
    const child = spawnSync(spec.executable, spec.args, { cwd: spec.cwd, encoding: 'utf8', env: process.env });
    if (child.status !== 0) {
      process.stderr.write(child.stdout + child.stderr);
      process.exit(child.status ?? 1);
    }
  }
}
if (behavior.injectArea && spec.stage === 'install') {
  const city = join(spec.cwd, 'cities', spec.city), pendingFile = join(city, 'learn/pending.json'), aboutFile = join(city, 'learn/about.json');
  const pending = JSON.parse(readFileSync(pendingFile)), about = JSON.parse(readFileSync(aboutFile));
  pending.areas.push('Reviewområde');
  about.areas['Reviewområde'] = { text: 'Endast för negativ previewvalidering.', source: 'https://example.invalid/review', verified: false };
  writeFileSync(pendingFile, JSON.stringify(pending)); writeFileSync(aboutFile, JSON.stringify(about));
}
if (behavior.styleCenter && spec.stage === 'build-style') { const file = join(spec.cwd, 'build', spec.city, 'style.json'), style = JSON.parse(readFileSync(file)); behavior.styleCenter === 'missing' ? delete style.metadata['lundodle:builder-center'] : style.metadata['lundodle:builder-center'] = behavior.styleCenter; writeFileSync(file, JSON.stringify(style)); }
if (behavior.replaceBaseline === spec.stage) {
  const target = join(spec.cwd, behavior.baselinePath);
  rmSync(target, { recursive: true, force: true });
  behavior.baselineReplacement === 'symlink' ? symlinkSync(behavior.externalTarget, target, 'dir') : behavior.baselineReplacement === 'directory' ? mkdirSync(target, { recursive: true }) : writeFileSync(target, 'replacement');
}
if (behavior.writeExternal === spec.stage) writeFileSync(join(behavior.externalTarget, 'escaped-write'), 'escaped');
if (behavior.contaminate === spec.stage) {
  const target = behavior.contamination === 'other-city' ? join(spec.cwd, 'build/other-city/file') : join(spec.cwd, behavior.contamination);
  mkdirSync(dirname(target), { recursive: true }); writeFileSync(target, 'forbidden');
}
if (behavior.symlink === spec.stage) {
  const target = join(spec.cwd, behavior.symlinkPath);
  mkdirSync(dirname(target), { recursive: true }); symlinkSync(behavior.symlinkTarget, target, 'dir');
}
if (behavior.dependencyBaseline && spec.stage === 'install') {
  const packageRoot = join(spec.cwd, 'node_modules/release-archive-stamp-package');
  mkdirSync(join(packageRoot, 'archive'), { recursive: true }); writeFileSync(join(packageRoot, 'archive/publication-stamp.json'), '{}');
  mkdirSync(join(spec.cwd, 'node_modules/.bin'), { recursive: true }); symlinkSync('../release-archive-stamp-package', join(spec.cwd, 'node_modules/.bin/release-tool'), 'dir');
}
`), writeFileSync(git, `
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const spec = JSON.parse(process.argv[2]);
const behavior = JSON.parse(process.env.PREVIEW_TEST_BEHAVIOR || '{}');
appendFileSync(process.env.PREVIEW_GIT_RECORD, JSON.stringify({ operation: spec.operation }) + '\\n');
if (spec.operation === 'dirty') { if (behavior.dirtyPath) process.stdout.write(behavior.dirtyPath + '\\0'); }
else if (spec.operation === 'head' || spec.operation === 'head-recheck') process.stdout.write(((spec.operation === 'head-recheck' ? behavior.headRecheck : undefined) || behavior.headRevision || process.env.PREVIEW_TEST_REVISION) + '\\n');
else {
  const result = spawnSync('git', spec.args, { cwd: spec.cwd, encoding: null });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  process.exitCode = result.status ?? 1;
}
`), {
    env: {
      LUNDODLE_PREVIEW_CHILD_RUNNER: file,
      LUNDODLE_PREVIEW_GIT_RUNNER: git,
      PREVIEW_TEST_RECORD: record,
      PREVIEW_GIT_RECORD: join(temp, "git-record.jsonl"),
      PREVIEW_TEST_BEHAVIOR: JSON.stringify(behavior),
      PREVIEW_FIXTURE_ROOT: join(ROOT, "test/fixtures/city"),
      PREVIEW_TEST_REVISION: REVISION
    },
    records: () => existsSync(record) ? readFileSync(record, "utf8").trim().split(`
`).filter(Boolean).map(JSON.parse) : []
  };
}
function treeSnapshot(paths) {
  const out = new Map(), visit = (path) => {
    if (!existsSync(path)) {
      out.set(path, null);
      return;
    }
    const stat = lstatSync(path, { bigint: !0 });
    if (out.set(path, { mode: stat.mode, mtimeNs: stat.mtimeNs, bytes: stat.isFile() ? readFileSync(path) : null }), stat.isDirectory()) for (const name of readdirSync(path)) visit(join(path, name));
  };
  for (const path of paths) visit(path);
  return out;
}
function assertTree(snapshot) {
  assert.deepEqual(treeSnapshot([...snapshot.keys()]), snapshot);
}
const waitOutput = (child, text) => new Promise((resolveWait, reject) => {
  let output = "";
  const timer = setTimeout(() => reject(new Error(`timed out waiting for ${text}: ${output}`)), 1e4), take = (chunk) => {
    output += chunk, output.includes(text) && (clearTimeout(timer), resolveWait(output));
  };
  child.stdout.on("data", take), child.stderr.on("data", take), child.once("exit", (code, signal) => reject(new Error(`exited before ready: ${code}/${signal}: ${output}`)));
}), childExit = (child) => new Promise((resolveExit) => child.once("exit", (code, signal) => resolveExit({ code, signal }))), childExitWithin = (child, timeout = 2e3) => Promise.race([
  childExit(child),
  new Promise((_, reject) => {
    setTimeout(() => reject(new Error("timed out waiting for child exit")), timeout).unref();
  })
]), waitUntil = async (predicate, timeout = 2e3) => {
  const deadline = Date.now() + timeout;
  for (; !predicate(); ) {
    if (Date.now() >= deadline) throw new Error("timed out waiting for condition");
    await new Promise((resolveWait) => setTimeout(resolveWait, 10));
  }
}, freePort = () => new Promise((resolvePort) => {
  const server = createServer();
  server.listen(0, "127.0.0.1", () => {
    const port = server.address().port;
    server.close(() => resolvePort(port));
  });
}), rebind = (port) => new Promise((resolveBind, reject) => {
  const server = createServer();
  server.once("error", reject), server.listen(port, "127.0.0.1", () => server.close(resolveBind));
});
async function serveCycle(workspace, signal, check) {
  const port = await freePort(), child = spawn(process.execPath, [CLI, "serve", "--city", "lund", "--workspace", workspace, "--port", String(port)], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"], env: process.env });
  await waitOutput(child, `serving on http://127.0.0.1:${port}`), await check(port);
  const exited = childExit(child);
  child.kill(signal), child.kill(signal), assert.deepEqual(await exited, { code: null, signal }), await rebind(port);
}
const processAlive = (pid) => { try { process.kill(pid, 0); return !0; } catch (error) { if (error.code === "ESRCH") return !1; throw error; } };
async function buildSignalCycle(temp, signal, replaceWorkspace = !1) { const workspace = join(temp, `preview-${signal.toLowerCase()}`), captured = recorder(temp, { outputs: !0, replace: replaceWorkspace ? "fetch-app-assets" : undefined, ignoreFirstSignal: "fetch-app-assets" }); let wrapper, runnerPid, stderr = "";
  try { wrapper = spawn(process.execPath, [CLI, "build", "--city", "lund", "--workspace", workspace], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, ...captured.env } });
    wrapper.stderr.on("data", (chunk) => stderr += chunk), await waitOutput(wrapper, "runner-ready"), runnerPid = captured.records().find(({ stage }) => stage === "fetch-app-assets")?.pid, assert.ok(runnerPid), wrapper.kill(signal);
    assert.deepEqual(await childExitWithin(wrapper, 4e3), { code: null, signal }), await waitUntil(() => !processAlive(runnerPid));
    return { workspace, stderr, records: captured.records(), runnerPid };
  } finally { if (wrapper?.exitCode === null && wrapper?.signalCode === null) wrapper.kill("SIGKILL"); if (runnerPid && processAlive(runnerPid)) process.kill(runnerPid, "SIGKILL"); }
}
function failure(args, pattern, workspace) {
  const record = join(tmpdir(), `lundodle-preview-child-${process.pid}.json`);
  rmSync(record, { force: !0 });
  const result = run(args, { LUNDODLE_PREVIEW_CHILD_RUNNER: record });
  assert.notEqual(result.status, 0, `${result.stdout}
${result.stderr}`), assert.match(result.stderr, pattern), workspace && assert.equal(existsSync(workspace), !1), assert.equal(existsSync(record), !1);
}
test("build rejects malformed selections and unsafe workspaces before creation or children", () => {
  const temp = mkdtempSync(join(tmpdir(), "lundodle-preview-guards-"));
  try {
    const workspace = join(temp, "preview"), cases = [
      [[], /usage:/],
      [["build"], /--city is required/],
      [["build", "--city", "lund"], /--workspace is required/],
      [["build", "--city", "lund", "--city", "lund", "--workspace", workspace], /duplicate option: --city/],
      [["build", "--city", "lund", "--workspace", workspace, "--mystery"], /unknown option: --mystery/],
      [["build", "--city", "--workspace", workspace], /--city requires a value/],
      [["build", "--city", "malmo", "--workspace", workspace], /city is already released: malmo/],
      [["build", "--city", "missing", "--workspace", workspace], /unknown city: missing/],
      [["build", "--city", "lund", "--workspace", "relative-preview"], /--workspace must be absolute/]
    ];
    for (const [args, pattern] of cases) failure(args, pattern, workspace);
    const releasedWorkspace = join(temp, "released-lund"), released = run(["build", "--city", "lund", "--workspace", releasedWorkspace], { NODE_TEST_CONTEXT: "1", LUNDODLE_PREVIEW_TEST_RELEASED_CITY: "lund" }); assert.notEqual(released.status, 0), assert.match(released.stderr, /city is already released: lund/), assert.equal(existsSync(releasedWorkspace), !1);
    mkdirSync(workspace), failure(["build", "--city", "lund", "--workspace", workspace], /--workspace must not exist/, join(temp, "other")), rmSync(workspace, { recursive: !0 });
    for (const unsafe of [ROOT, dirname(ROOT), join(ROOT, "preview")])
      failure(["build", "--city", "lund", "--workspace", unsafe], /controller repository/, null);
    const real = join(temp, "real"), alias = join(temp, "alias");
    mkdirSync(real), symlinkSync(real, alias, "dir"), failure(["build", "--city", "lund", "--workspace", join(alias, "preview")], /symlink/, join(real, "preview"));
  } finally {
    rmSync(temp, { recursive: !0, force: !0 });
  }
}), test("build copies the exact tracked self-contained projection and preserves executable modes", () => {
  const temp = mkdtempSync(join(tmpdir(), "lundodle-preview-copy-")), workspace = join(temp, "preview");
  try {
    const captured = recorder(temp, { inventory: !0, fail: "install" }), result = run(["build", "--city", "lund", "--workspace", workspace], captured.env);
    assert.equal(result.status, 1, `${result.stdout}
${result.stderr}`), assert.match(result.stderr, /install.*status 23/i), assert.equal(existsSync(workspace), !1);
    const records = captured.records();
    assert.equal(records.length, 1);
    const files = records[0].files, expected = retainedProjection();
    assert.deepEqual(files.map((entry) => entry.path).sort(), expected.map(({ path }) => path).sort());
    for (const entry of files) {
      const source = expected.find(({ path }) => path === entry.path), blob = execFileSync("git", ["cat-file", "blob", source.oid], { cwd: ROOT });
      assert.deepEqual(Buffer.from(entry.bytes, "base64"), blob, entry.path), assert.equal(entry.mode, source.mode === "100755" ? 493 : 420, entry.path);
    }
    const basemap = files.find((entry) => entry.path === "scripts/build-basemap.sh");
    assert.ok(basemap.mode & 64), assert.equal(files.some((entry) => /(?:^|\/)(?:\.git|node_modules|build|\.cache|data|\.wrangler)(?:\/|$)/.test(entry.path)), !1), assert.equal(files.some((entry) => /^cities\/lund\/wrangler(?:\.|\/)/.test(entry.path)), !1), assert.equal(files.some((entry) => entry.path.startsWith("cities/malmo/")), !1);
  } finally {
    rmSync(temp, { recursive: !0, force: !0 });
  }
}), test("build rejects included dirtiness and a retained revision that changes before the marker", () => {
  const temp = mkdtempSync(join(tmpdir(), "lundodle-preview-revision-"));
  try {
    const dirty = recorder(temp, { dirtyPath: "package.json" }), dirtyWorkspace = join(temp, "dirty"), rejected = run(["build", "--city", "lund", "--workspace", dirtyWorkspace], dirty.env);
    assert.notEqual(rejected.status, 0), assert.match(rejected.stderr, /dirty.*package\.json/i), assert.equal(existsSync(dirtyWorkspace), !1), assert.deepEqual(dirty.records(), []);
    const changed = recorder(temp, { outputs: !0, headRecheck: "b".repeat(40) }), changedWorkspace = join(temp, "changed"), raced = run(["build", "--city", "lund", "--workspace", changedWorkspace], changed.env);
    assert.notEqual(raced.status, 0), assert.match(raced.stderr, /controller revision changed/i), assert.equal(existsSync(changedWorkspace), !1);
  } finally {
    rmSync(temp, { recursive: !0, force: !0 });
  }
}), test("build preserves an existing core since map exactly", () => {
  const temp = mkdtempSync(join(tmpdir(), "lundodle-preview-since-"));
  try {
    const captured = recorder(temp, { preserveSince: "install", capture: "fetch-app-assets", fail: "fetch-app-assets" }), result = run(["build", "--city", "lund", "--workspace", join(temp, "preview")], captured.env);
    assert.notEqual(result.status, 0);
    const core = captured.records().at(-1).documents.core;
    assert.deepEqual(core.since, { "2027-01-02": [core.core.landmarks[0]] });
  } finally {
    rmSync(temp, { recursive: !0, force: !0 });
  }
}), test("build rejects publication state created under node_modules after install", () => {
  const temp = mkdtempSync(join(tmpdir(), "lundodle-preview-node-modules-state-")), workspace = join(temp, "preview");
  try {
    const runner = recorder(temp, {
      outputs: !0,
      contaminate: "fetch-app-assets",
      contamination: "node_modules/.wrangler/state.json"
    }), result = run(["build", "--city", "lund", "--workspace", workspace], runner.env);
    assert.notEqual(result.status, 0, `${result.stdout}
${result.stderr}`), assert.match(result.stderr, /forbidden.*publication|contamination/i), assert.doesNotMatch(result.stdout, /Preview workspace:/), assert.equal(existsSync(join(workspace, ".lundodle-unreleased-preview.json")), !1), assert.equal(existsSync(workspace), !1);
  } finally {
    rmSync(temp, { recursive: !0, force: !0 });
  }
}), test("build rejects every new symlink without following or deleting its target", () => {
  const temp = mkdtempSync(join(tmpdir(), "lundodle-preview-new-symlink-")), workspace = join(temp, "preview"), target = join(temp, "external-state"), targetFile = join(target, "cloudflare/state.json");
  try {
    mkdirSync(dirname(targetFile), { recursive: !0 }), writeFileSync(targetFile, "external");
    const runner = recorder(temp, {
      outputs: !0,
      symlink: "build-site",
      symlinkPath: "data/generated",
      symlinkTarget: target
    }), result = run(["build", "--city", "lund", "--workspace", workspace], runner.env);
    assert.notEqual(result.status, 0, `${result.stdout}
${result.stderr}`), assert.match(result.stderr, /new symlink|contamination|publication/i), assert.doesNotMatch(result.stdout, /Preview workspace:/), assert.equal(existsSync(workspace), !1), assert.equal(readFileSync(targetFile, "utf8"), "external");
  } finally {
    rmSync(temp, { recursive: !0, force: !0 });
  }
}), test("build rejects a post-install baseline directory replaced by an external symlink before another child runs", () => {
  const temp = mkdtempSync(join(tmpdir(), "lundodle-preview-baseline-symlink-")), workspace = join(temp, "preview"), external = join(temp, "external");
  try {
    mkdirSync(external), writeFileSync(join(external, "sentinel"), "external");
    const before = treeSnapshot([external]), runner = recorder(temp, { outputs: !0, replaceBaseline: "fetch-app-assets", baselinePath: "src/app", baselineReplacement: "symlink", externalTarget: external, writeExternal: "build-basemap" }), result = run(["build", "--city", "lund", "--workspace", workspace], runner.env);
    assert.notEqual(result.status, 0, `${result.stdout}\n${result.stderr}`), assert.match(result.stderr, /baseline.*src\/app.*(?:replaced|identity|type)|src\/app.*baseline/i), assert.deepEqual(runner.records().map(({ stage }) => stage), ["install", "fetch-app-assets"]), assert.equal(existsSync(workspace), !1), assertTree(before), assert.equal(existsSync(join(external, "escaped-write")), !1);
  } finally { rmSync(temp, { recursive: !0, force: !0 }); }
}), test("build rejects post-install baseline entry type replacements immediately", () => {
  const temp = mkdtempSync(join(tmpdir(), "lundodle-preview-baseline-type-"));
  try {
    for (const replacement of [{ baselinePath: "package.json", baselineReplacement: "directory" }, { baselinePath: "scripts", baselineReplacement: "file" }]) {
      const workspace = join(temp, replacement.baselinePath.replaceAll("/", "-") + "-preview"), runner = recorder(temp, { outputs: !0, replaceBaseline: "fetch-app-assets", ...replacement }), before = runner.records().length, result = run(["build", "--city", "lund", "--workspace", workspace], runner.env), escaped = replacement.baselinePath.replace("/", "\\/");
      assert.notEqual(result.status, 0, `${replacement.baselinePath}: ${result.stdout}\n${result.stderr}`), assert.match(result.stderr, new RegExp(`baseline.*${escaped}.*(?:replaced|identity|type)|${escaped}.*baseline`, "i")), assert.deepEqual(runner.records().slice(before).map(({ stage }) => stage), ["install", "fetch-app-assets"]), assert.equal(existsSync(workspace), !1);
    }
  } finally { rmSync(temp, { recursive: !0, force: !0 }); }
}), test("build allows dependency publication words and symlinks captured in the post-install baseline", () => {
  const temp = mkdtempSync(join(tmpdir(), "lundodle-preview-dependency-baseline-")), workspace = join(temp, "preview");
  try {
    const runner = recorder(temp, { outputs: !0, dependencyBaseline: !0 }), result = run(["build", "--city", "lund", "--workspace", workspace], runner.env);
    assert.equal(result.status, 0, `${result.stdout}
${result.stderr}`), assert.equal(lstatSync(join(workspace, "node_modules/.bin/release-tool")).isSymbolicLink(), !0), assert.equal(existsSync(join(workspace, "node_modules/release-archive-stamp-package/archive/publication-stamp.json")), !0);
  } finally {
    rmSync(temp, { recursive: !0, force: !0 });
  }
}), test("build refuses replacement cleanup and generic generated publication contamination", () => {
  const temp = mkdtempSync(join(tmpdir(), "lundodle-preview-contamination-"));
  try {
    const replacement = join(temp, "replacement"), replaced = recorder(temp, { outputs: !0, replace: "build-districts", fail: "build-districts" }), raced = run(["build", "--city", "lund", "--workspace", replacement], replaced.env);
    assert.notEqual(raced.status, 0), assert.match(raced.stderr, /build-districts.*status 23.*cleanup refused.*dev=.*ino=.*replacement/is), assert.equal(readFileSync(join(replacement, "replacement-sentinel"), "utf8"), "replacement");
    const gold = join(temp, "gold"), built = recorder(temp, { outputs: !0 });
    assert.equal(run(["build", "--city", "lund", "--workspace", gold], built.env).status, 0);
    const contaminationPaths = [
      "build/other-city/file",
      "cities/lund/.wrangler/state.json",
      "cities/lund/wrangler.jsonc",
      "data/cloudflare/state.json",
      "data/release-archive.tar.gz",
      "data/generated/content-stamp.json"
    ];
    for (const contamination of contaminationPaths) {
      const workspace = join(temp, contamination.replaceAll("/", "-")), runner = recorder(temp, {
        gold,
        contaminate: "build-site",
        contamination: contamination === "build/other-city/file" ? "other-city" : contamination
      }), result = run(["build", "--city", "lund", "--workspace", workspace], runner.env);
      assert.notEqual(result.status, 0, contamination), assert.match(result.stderr, /forbidden state|contamination|publication/i), assert.doesNotMatch(result.stdout, /Preview workspace:/), assert.equal(existsSync(join(workspace, ".lundodle-unreleased-preview.json")), !1), assert.equal(existsSync(workspace), !1);
    }
  } finally {
    rmSync(temp, { recursive: !0, force: !0 });
  }
}), test("build preserves Lund's initial core only inside the disposable copy", () => {
  const temp = mkdtempSync(join(tmpdir(), "lundodle-preview-transform-")), workspace = join(temp, "preview"), relative = ["cities/lund/learn/core.json", "cities/lund/learn/pending.json", "cities/lund/places/places.json"], before = relative.map((file) => ({
    file,
    bytes: readFileSync(join(ROOT, file)),
    mtimeNs: statSync(join(ROOT, file), { bigint: !0 }).mtimeNs
  }));
  try {
    const sourceCore = JSON.parse(readFileSync(join(ROOT, relative[0]), "utf8")), sourcePending = JSON.parse(readFileSync(join(ROOT, relative[1]), "utf8")), sourcePlaces = JSON.parse(readFileSync(join(ROOT, relative[2]), "utf8"));
    assert.deepEqual(sourcePending, { areas: [], streets: [], bridges: [], landmarks: [] }), assert.deepEqual([sourceCore.core.areas.length, sourceCore.core.streets.length, sourceCore.core.bridges.length, sourceCore.core.landmarks.length], [25, 72, 0, 49]), assert.equal(sourcePlaces.places.length, 49);
    const captured = recorder(temp, { capture: "fetch-app-assets", fail: "fetch-app-assets" }), result = run(["build", "--city", "lund", "--workspace", workspace], captured.env);
    assert.equal(result.status, 1, `${result.stdout}
${result.stderr}`), assert.match(result.stderr, /fetch-app-assets.*status 23/i), assert.equal(existsSync(workspace), !1);
    const records = captured.records(), { core, pending, places } = records[1].documents;
    assert.deepEqual(records.map(({ stage }) => stage), ["install", "fetch-app-assets"]);
    assert.deepEqual(core, sourceCore), assert.deepEqual(pending, sourcePending), assert.deepEqual(places, sourcePlaces), assert.equal(sourcePlaces.places.every(({ verified }) => verified === !0), !0);
    for (const snapshot of before)
      assert.deepEqual(readFileSync(join(ROOT, snapshot.file)), snapshot.bytes), assert.equal(statSync(join(ROOT, snapshot.file), { bigint: !0 }).mtimeNs, snapshot.mtimeNs);
  } finally {
    rmSync(temp, { recursive: !0, force: !0 });
  }
}), test("build runs the isolated stages in order and leaves a playable Lund preview", async () => {
  const temp = mkdtempSync(join(tmpdir(), "lundodle-preview-build-")), workspace = join(temp, "preview"), controller = treeSnapshot(controllerPaths()); try {
    for (const [name, styleCenter] of [["missing", "missing"], ["wrong", [0, 0]]]) { const caseRoot = join(temp, name); mkdirSync(caseRoot); const rejectedWorkspace = join(caseRoot, "preview"), rejectedRunner = recorder(caseRoot, { outputs: !0, styleCenter }), rejected = run(["build", "--city", "lund", "--workspace", rejectedWorkspace], rejectedRunner.env); assert.notEqual(rejected.status, 0, `${name}: ${rejected.stdout}\n${rejected.stderr}`), assert.match(rejected.stderr, /builder.center/i), assert.equal(existsSync(rejectedWorkspace), !1); } mkdirSync(ATTESTATIONS, { recursive: !0 }); writeFileSync(attestationFile(workspace), "stale"); const captured = recorder(temp, { outputs: !0 }), result = run(["build", "--city", "lund", "--workspace", workspace], captured.env);
    assert.equal(result.status, 0, `${result.stdout}
${result.stderr}`), assert.match(result.stdout, new RegExp(`Preview workspace: ${workspace.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`)), assert.match(result.stdout, new RegExp(`Preview site: ${join(workspace, "build/lund/site").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`)), assert.ok(result.stdout.includes(`npm run preview:serve -- --city lund --workspace ${workspace}`)), assert.ok(result.stdout.includes(`rm -rf -- ${workspace}`)), assert.match(result.stdout, /local-only.*non-releasable.*no publication/is), assert.doesNotMatch(result.stdout, /upload as-is/i), assert.equal(existsSync(workspace), !0);
    const records = captured.records();
    assert.deepEqual(records.map(({ stage }) => stage), [
      "install",
      "fetch-app-assets",
      "build-basemap",
      "build-districts",
      "build-streets",
      "build-shapes",
      "build-icons",
      "build-style",
      "build-quiz",
      "build-quiz-all",
      "build-site"
    ]);
    for (const record of records)
      if (assert.equal(record.cwd, workspace), assert.equal(record.city, "lund"), record.stage === "install") assert.deepEqual([record.executable, ...record.args], ["npm", "ci", "--ignore-scripts"]);
      else {
        const script = record.executable === process.execPath ? record.args[0] : record.executable;
        assert.ok(script.startsWith(`${workspace}/`), `${record.stage}: ${script}`), assert.equal(record.args.includes(ROOT), !1);
      }
    const commandText = JSON.stringify(records.map(({ stage, executable, args }) => ({ stage, executable: executable.split('/').at(-1), args: args.filter((argument) => !argument.startsWith(workspace)) })));
    for (const forbidden of ["fetch-dev-assets", "wrangler", "cloudflare", "archive-dev-assets", "gh", "deploy"]) assert.doesNotMatch(commandText, new RegExp(forbidden, "i"));
    const normal = JSON.parse(readFileSync(join(workspace, "build/lund/data/quiz.json"), "utf8")), all = JSON.parse(readFileSync(join(workspace, "build/lund/data/quiz-all.json"), "utf8"));
    assert.equal(normal.city.id, "lund"), assert.equal(normal.city.productName, "Lundodle"), assert.ok(normal.items.length > 0);
    const allNames = new Set(all.items.map(({ name }) => name)); assert.equal(normal.items.every(({ name }) => allNames.has(name)), !0);
    for (const name of ["Stortorget", "Clemenstorget", "Bantorget"]) { const item = all.items.find((candidate) => candidate.name === name); assert.ok(item, name); assert.ok(["Polygon", "MultiPolygon"].includes(item.geometry.type), name); const polygons = item.geometry.type === "Polygon" ? [item.geometry.coordinates] : item.geometry.coordinates; assert.equal(polygons.every((polygon) => polygon.length === 1), true, name); }
    const { dailySet } = await import(`${pathToFileURL(join(workspace, "src/app/daily.mts")).href}?preview=${Date.now()}`);
    assert.equal(dailySet(normal.city, normal.items, normal.city.dates.launch, normal.decoys, normal.made).length, 10);
    const style = JSON.parse(readFileSync(join(workspace, "build/lund/style.json"), "utf8")), manifest = JSON.parse(readFileSync(join(workspace, "build/lund/app/manifest.webmanifest"), "utf8")), brand = JSON.parse(readFileSync(join(workspace, "cities/lund/assets/brand.json"), "utf8")), icon = readFileSync(join(workspace, "build/lund/app/icons/icon.svg"), "utf8"), site = readFileSync(join(workspace, "build/lund/site/index.html"), "utf8");
    assert.equal(style.name, "Lund"), assert.equal(style.sources.openmaptiles.url, "pmtiles://map.pmtiles"), assert.deepEqual(style.metadata["lundodle:builder-center"], [13.2, 55.71]), assert.equal(manifest.name, "Lundodle"), assert.match(site, /Lundodle/);
    for (const color of Object.values(brand.colors)) assert.ok(icon.includes(color));
    assert.equal(existsSync(join(workspace, "build/lund/site/map.pmtiles")), !0), assert.equal(existsSync(join(workspace, "build/malmo")), !1), assert.equal(existsSync(join(workspace, ".cache/malmo")), !1), assert.equal(existsSync(join(workspace, ".wrangler")), !1);
    const marker = JSON.parse(readFileSync(join(workspace, ".lundodle-unreleased-preview.json"), "utf8")), reviewBytes = readFileSync(join(workspace, ".lundodle-content-review.json")), review = JSON.parse(reviewBytes), attestation = JSON.parse(readFileSync(attestationFile(workspace), "utf8")), mapBytes = readFileSync(join(workspace, "build/lund/site/map.pmtiles"));
    assert.deepEqual(marker, {
      version: 1,
      city: "lund",
      workspace,
      controllerRevision: REVISION,
      mode: "unreleased-local-preview"
    }), assert.deepEqual({ version: review.version, city: review.city, workspace: review.workspace, controllerRevision: review.controllerRevision }, { version: 1, city: "lund", workspace, controllerRevision: REVISION }), assert.deepEqual(Object.fromEntries(Object.entries(review.artifacts).map(([key, value]) => [key, value.path])), { quizAll: "build/lund/data/quiz-all.json", style: "build/lund/site/style.json", map: "build/lund/site/map.pmtiles", districts: "build/lund/data/districts.geojson", streetIndex: ".cache/lund/streets.json" }), assert.equal(Object.values(review.artifacts).every(({ path, sha256 }) => sha256 === createHash("sha256").update(readFileSync(join(workspace, path))).digest("hex")), !0), assert.deepEqual(Object.keys(attestation), ["version", "workspace", "workspaceIdentity", "city", "controllerRevision", "manifestSha256", "artifacts", "mapChunks"]), assert.deepEqual({ ...attestation, workspaceIdentity: void 0, mapChunks: void 0 }, { version: 1, workspace, workspaceIdentity: void 0, city: "lund", controllerRevision: REVISION, manifestSha256: createHash("sha256").update(reviewBytes).digest("hex"), artifacts: review.artifacts, mapChunks: void 0 }), assert.deepEqual(attestation.workspaceIdentity, { dev: String(statSync(workspace, { bigint: !0 }).dev), ino: String(statSync(workspace, { bigint: !0 }).ino) }), assert.equal(attestation.mapChunks.path, review.artifacts.map.path), assert.equal(attestation.mapChunks.size, statSync(join(workspace, attestation.mapChunks.path)).size), assert.equal(attestation.mapChunks.sha256.length, Math.ceil(attestation.mapChunks.size / attestation.mapChunks.chunkSize)), assert.deepEqual(attestation.mapChunks.sha256, Array.from({ length: Math.ceil(mapBytes.length / attestation.mapChunks.chunkSize) }, (_, index) => createHash("sha256").update(mapBytes.subarray(index * attestation.mapChunks.chunkSize, Math.min((index + 1) * attestation.mapChunks.chunkSize, mapBytes.length))).digest("hex"))), assertTree(controller);
  } finally {
    rmSync(temp, { recursive: !0, force: !0 });
  }
}), test("build publishes an isolated landmark-only Staffanstorp preview with empty map indexes", () => {
  const temp = mkdtempSync(join(tmpdir(), "lundodle-preview-staffanstorp-landmarks-")), workspace = join(temp, "preview");
  try {
    const captured = recorder(temp, { landmarkOnly: !0, headRevision: CURRENT_REVISION });
    const result = run(["build", "--city", "staffanstorp", "--workspace", workspace], {
      ...captured.env,
      PREVIEW_TEST_REVISION: CURRENT_REVISION
    });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    assert.deepEqual(captured.records().map(({ stage }) => stage), [
      "install",
      "fetch-app-assets",
      "build-basemap",
      "build-districts",
      "build-shapes",
      "build-icons",
      "build-style",
      "build-quiz",
      "build-quiz-all",
      "build-site"
    ]);
    assert.deepEqual(JSON.parse(readFileSync(join(workspace, "build/staffanstorp/data/districts.geojson"), "utf8")), { type: "FeatureCollection", features: [] });
    assert.deepEqual(JSON.parse(readFileSync(join(workspace, ".cache/staffanstorp/streets.json"), "utf8")), []);
    const normal = JSON.parse(readFileSync(join(workspace, "build/staffanstorp/data/quiz.json"), "utf8"));
    assert.equal(normal.city.id, "staffanstorp");
    assert.equal(normal.items.length, 8);
    assert.equal(existsSync(join(workspace, "build/staffanstorp/site/index.html")), !0);
    assert.equal(existsSync(join(workspace, ".lundodle-unreleased-preview.json")), !0);
    assert.equal(existsSync(attestationFile(workspace, "staffanstorp", CURRENT_REVISION)), !0);
  } finally {
    rmSync(temp, { recursive: !0, force: !0 });
  }
}), test("landmark-only core runs canonical street generation when districts are nonempty", () => {
  const temp = mkdtempSync(join(tmpdir(), "lundodle-preview-staffanstorp-nonempty-districts-")), workspace = join(temp, "preview");
  try {
    const captured = recorder(temp, { landmarkOnly: !0, nonemptyDistricts: !0, headRevision: CURRENT_REVISION });
    const result = run(["build", "--city", "staffanstorp", "--workspace", workspace], {
      ...captured.env,
      PREVIEW_TEST_REVISION: CURRENT_REVISION
    });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    assert.equal(captured.records().some(({ stage }) => stage === "build-streets"), !0);
    assert.ok(JSON.parse(readFileSync(join(workspace, "build/staffanstorp/data/districts.geojson"), "utf8")).features.length > 0);
    assert.ok(JSON.parse(readFileSync(join(workspace, ".cache/staffanstorp/streets.json"), "utf8")).length > 0);
  } finally {
    rmSync(temp, { recursive: !0, force: !0 });
  }
}), test("landmark-only street index refuses a child-planted symlink", () => {
  const temp = mkdtempSync(join(tmpdir(), "lundodle-preview-staffanstorp-street-symlink-")), workspace = join(temp, "preview"), external = join(temp, "external-target");
  try {
    writeFileSync(external, "outside\n");
    const captured = recorder(temp, { landmarkOnly: !0, plantStreetSymlink: !0, externalTarget: external, headRevision: CURRENT_REVISION });
    const result = run(["build", "--city", "staffanstorp", "--workspace", workspace], {
      ...captured.env,
      PREVIEW_TEST_REVISION: CURRENT_REVISION
    });
    assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
    assert.match(result.stderr, /symlink|unsafe path/i);
    assert.equal(readFileSync(external, "utf8"), "outside\n");
    assert.equal(existsSync(workspace), !1);
    assert.equal(existsSync(attestationFile(workspace, "staffanstorp", CURRENT_REVISION)), !1);
  } finally {
    rmSync(temp, { recursive: !0, force: !0 });
  }
}), test("landmark-only empty map indexes are rejected when transformed core contains an area", () => {
  const temp = mkdtempSync(join(tmpdir(), "lundodle-preview-staffanstorp-area-mismatch-")), workspace = join(temp, "preview");
  try {
    const captured = recorder(temp, { landmarkOnly: !0, injectArea: !0, headRevision: CURRENT_REVISION });
    const result = run(["build", "--city", "staffanstorp", "--workspace", workspace], {
      ...captured.env,
      PREVIEW_TEST_REVISION: CURRENT_REVISION
    });
    assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
    assert.match(result.stderr, /invalid districts GeoJSON: expected a non-empty FeatureCollection/);
    assert.equal(existsSync(workspace), !1);
    assert.equal(existsSync(attestationFile(workspace, "staffanstorp", CURRENT_REVISION)), !1);
  } finally {
    rmSync(temp, { recursive: !0, force: !0 });
  }
}), test("serve requires a matching marker and fixes loopback in-memory server arguments", () => {
  const temp = mkdtempSync(join(tmpdir(), "lundodle-preview-serve-")), workspace = join(temp, "preview");
  try {
    const captured = recorder(temp, { outputs: !0 }), built = run(["build", "--city", "lund", "--workspace", workspace], captured.env);
    assert.equal(built.status, 0, `${built.stdout}
${built.stderr}`);
    const serveEnv = { ...captured.env, PREVIEW_TEST_BEHAVIOR: "{}" }, served = run(["serve", "--city", "lund", "--workspace", workspace, "--port", "4321"], serveEnv);
    assert.equal(served.status, 0, `${served.stdout}
${served.stderr}`);
    const serve = captured.records().at(-1);
    assert.equal(serve.stage, "serve"), assert.equal(serve.cwd, workspace), assert.equal(serve.executable, process.execPath), assert.deepEqual(serve.args, [
      join(workspace, "scripts/serve.mjs"),
      "--city",
      "lund",
      "--city-root",
      workspace,
      "--host",
      "127.0.0.1",
      "--db",
      ":memory:",
      "--port",
      "4321"
    ]);
    const count = captured.records().length;
    for (const option of ["--host", "--db", "--fake", "--trickle", "--shift", "--unknown"]) {
      const rejected = run(["serve", "--city", "lund", "--workspace", workspace, option, "x"], serveEnv);
      assert.notEqual(rejected.status, 0), assert.match(rejected.stderr, /unknown option/);
    }
    assert.equal(captured.records().length, count);
    const markerFile = join(workspace, ".lundodle-unreleased-preview.json"), marker = JSON.parse(readFileSync(markerFile, "utf8"));
    writeFileSync(markerFile, JSON.stringify({ ...marker, city: "malmo" }));
    const mismatched = run(["serve", "--city", "lund", "--workspace", workspace], serveEnv);
    assert.notEqual(mismatched.status, 0), assert.match(mismatched.stderr, /marker.*city/i), assert.equal(captured.records().length, count), writeFileSync(markerFile, JSON.stringify(marker));
    const markerBackup = join(workspace, "marker-backup.json"); writeFileSync(markerBackup, JSON.stringify(marker)), rmSync(markerFile), symlinkSync(markerBackup, markerFile);
    const aliased = run(["serve", "--city", "lund", "--workspace", workspace], serveEnv); assert.notEqual(aliased.status, 0), assert.match(aliased.stderr, /marker.*symlink/i), assert.equal(captured.records().length, count), rmSync(markerFile), writeFileSync(markerFile, JSON.stringify({ ...marker, controllerRevision: CURRENT_REVISION }));
    const released = run(["serve", "--city", "lund", "--workspace", workspace], serveEnv);
    assert.notEqual(released.status, 0), assert.match(released.stderr, /city is already released: lund/), writeFileSync(markerFile, JSON.stringify({ ...marker, controllerRevision: "a".repeat(40) }));
    const unresolved = run(["serve", "--city", "lund", "--workspace", workspace], serveEnv); assert.notEqual(unresolved.status, 0), assert.match(unresolved.stderr, /git marker-revision failed|preview marker controller revision/i);
  } finally {
    rmSync(temp, { recursive: !0, force: !0 });
  }
}), test("serve authorization rejects every invalid marker and serve-script state before spawning", () => {
  const temp = mkdtempSync(join(tmpdir(), "lundodle-preview-serve-authorization-")), workspace = join(temp, "preview");
  try {
    const captured = recorder(temp, { outputs: !0 }), built = run(["build", "--city", "lund", "--workspace", workspace], captured.env);
    assert.equal(built.status, 0, `${built.stdout}
${built.stderr}`);
    const serveEnv = { ...captured.env, PREVIEW_TEST_BEHAVIOR: "{}" }, markerFile = join(workspace, ".lundodle-unreleased-preview.json"), serveScript = join(workspace, "scripts/serve.mjs"), marker = JSON.parse(readFileSync(markerFile, "utf8")), serveBytes = readFileSync(serveScript), serveAlias = join(workspace, "scripts/serve-alias.mjs");
    writeFileSync(serveAlias, serveBytes);
    const cases = [
      { name: "missing marker", pattern: /marker.*missing|marker.*invalid/i, arrange: () => rmSync(markerFile) },
      { name: "invalid JSON marker", pattern: /marker.*missing|marker.*invalid/i, arrange: () => writeFileSync(markerFile, "{") },
      { name: "non-object marker", pattern: /marker.*fields/i, arrange: () => writeFileSync(markerFile, "null") },
      { name: "extra marker fields", pattern: /marker.*fields/i, arrange: () => writeFileSync(markerFile, JSON.stringify({ ...marker, extra: !0 })) },
      { name: "missing marker fields", pattern: /marker.*fields/i, arrange: () => {
        const { mode, ...missing } = marker;
        writeFileSync(markerFile, JSON.stringify(missing));
      } },
      { name: "wrong marker version", pattern: /marker.*version/i, arrange: () => writeFileSync(markerFile, JSON.stringify({ ...marker, version: 2 })) },
      { name: "mismatched marker workspace", pattern: /marker.*workspace/i, arrange: () => writeFileSync(markerFile, JSON.stringify({ ...marker, workspace: `${workspace}-other` })) },
      { name: "invalid marker SHA", pattern: /marker.*revision/i, arrange: () => writeFileSync(markerFile, JSON.stringify({ ...marker, controllerRevision: "not-a-sha" })) },
      { name: "wrong marker mode", pattern: /marker.*mode/i, arrange: () => writeFileSync(markerFile, JSON.stringify({ ...marker, mode: "release" })) },
      { name: "directory marker", pattern: /marker.*regular file/i, arrange: () => {
        rmSync(markerFile), mkdirSync(markerFile);
      } },
      { name: "missing serve script", pattern: /serve script.*missing|serve script.*invalid/i, arrange: () => rmSync(serveScript) },
      { name: "aliased serve script", pattern: /serve script.*regular file.*symlink/i, arrange: () => {
        rmSync(serveScript), symlinkSync(serveAlias, serveScript);
      } }
    ];
    for (const entry of cases) {
      const before = captured.records().length;
      entry.arrange();
      const rejected = run(["serve", "--city", "lund", "--workspace", workspace], serveEnv);
      assert.notEqual(rejected.status, 0, `${entry.name}: ${rejected.stdout}
${rejected.stderr}`), assert.match(rejected.stderr, entry.pattern, entry.name), assert.equal(captured.records().length, before, entry.name), rmSync(markerFile, { recursive: !0, force: !0 }), writeFileSync(markerFile, `${JSON.stringify(marker, null, 2)}
`), rmSync(serveScript, { recursive: !0, force: !0 }), writeFileSync(serveScript, serveBytes);
    }
  } finally {
    rmSync(temp, { recursive: !0, force: !0 });
  }
}), test("build forwards SIGINT to the active child, escalates, cleans up, and exits with SIGINT", async () => {
  const temp = mkdtempSync(join(tmpdir(), "lundodle-preview-build-sigint-"));
  try { const result = await buildSignalCycle(temp, "SIGINT"); assert.deepEqual(result.records.filter(({ received }) => received).map(({ received, count }) => ({ received, count })), [{ received: "SIGINT", count: 1 }]), assert.equal(existsSync(result.workspace), !1), assert.equal(processAlive(result.runnerPid), !1); }
  finally { rmSync(temp, { recursive: !0, force: !0 }); }
}), test("build forwards SIGTERM, closes the child, and refuses replacement-directory cleanup safely", async () => {
  const temp = mkdtempSync(join(tmpdir(), "lundodle-preview-build-sigterm-"));
  try { const result = await buildSignalCycle(temp, "SIGTERM", !0); assert.deepEqual(result.records.filter(({ received }) => received).map(({ received, count }) => ({ received, count })), [{ received: "SIGTERM", count: 1 }]), assert.match(result.stderr, /cleanup refused.*replacement/is), assert.equal(readFileSync(join(result.workspace, "replacement-sentinel"), "utf8"), "replacement"), assert.equal(processAlive(result.runnerPid), !1); }
  finally { rmSync(temp, { recursive: !0, force: !0 }); }
}), test("serve forwards repeated signals until an uncooperative child closes", async () => {
  const temp = mkdtempSync(join(tmpdir(), "lundodle-preview-repeat-signal-")), workspace = join(temp, "preview");
  let wrapper, runnerPid;
  try {
    const captured = recorder(temp, { outputs: !0 }), built = run(["build", "--city", "lund", "--workspace", workspace], captured.env);
    assert.equal(built.status, 0, `${built.stdout}
${built.stderr}`);
    const before = captured.records().length, port = await freePort();
    wrapper = spawn(process.execPath, [CLI, "serve", "--city", "lund", "--workspace", workspace, "--port", String(port)], {
      cwd: ROOT,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, ...captured.env, PREVIEW_TEST_BEHAVIOR: JSON.stringify({ ignoreFirstSignal: "serve" }) }
    }), await waitOutput(wrapper, "runner-ready"), runnerPid = captured.records().at(-1).pid, wrapper.kill("SIGINT"), await waitUntil(() => captured.records().slice(before).some(({ received, count }) => received === "SIGINT" && count === 1)), wrapper.kill("SIGTERM"), assert.deepEqual(await childExitWithin(wrapper), { code: null, signal: "SIGINT" });
    const signals = captured.records().slice(before).filter(({ received }) => received);
    assert.deepEqual(signals.map(({ received, count }) => ({ received, count })), [
      { received: "SIGINT", count: 1 },
      { received: "SIGTERM", count: 2 }
    ]), await rebind(port);
  } finally {
    if (wrapper?.exitCode === null && wrapper?.signalCode === null && wrapper.kill("SIGKILL"), runnerPid)
      try {
        process.kill(runnerPid, "SIGKILL");
      } catch {
      }
    rmSync(temp, { recursive: !0, force: !0 });
  }
}), test("actual copied server serves Lund assets and closes cleanly for both signals", async () => {
  const temp = mkdtempSync(join(tmpdir(), "lundodle-preview-http-")), workspace = join(temp, "preview"), controller = treeSnapshot(controllerPaths());
  try {
    const captured = recorder(temp, { outputs: !0 }), built = run(["build", "--city", "lund", "--workspace", workspace], captured.env);
    assert.equal(built.status, 0, `${built.stdout}
${built.stderr}`), await serveCycle(workspace, "SIGINT", async (port) => {
      const at = (path, init) => fetch(`http://127.0.0.1:${port}${path}`, init);
      assert.match(await (await at("/")).text(), /Lundodle/), assert.equal((await (await at("/data/quiz.json")).json()).city.id, "lund"), assert.equal((await (await at("/bygg/data/all.json")).json()).city.id, "lund");
      const style = await (await at("/style.json")).json();
      assert.equal(style.name, "Lund"), assert.equal(style.sources.openmaptiles.url, "pmtiles://map.pmtiles");
      const icon = await (await at("/icons/icon.svg")).text(), brand = JSON.parse(readFileSync(join(workspace, "cities/lund/assets/brand.json"), "utf8"));
      for (const color of Object.values(brand.colors)) assert.ok(icon.includes(color));
      const head = await at("/map.pmtiles", { method: "HEAD" });
      assert.equal(head.status, 200), assert.equal((await head.arrayBuffer()).byteLength, 0);
      const range = await at("/map.pmtiles", { headers: { range: "bytes=0-6" } });
      assert.equal(range.status, 206), assert.deepEqual(Buffer.from(await range.arrayBuffer()), readFileSync(join(ROOT, "test/fixtures/city/generated/cache/map.pmtiles")).subarray(0, 7)), assert.equal((await at("/map.pmtiles", { headers: { range: "bytes=999-1000" } })).status, 416);
    }), await serveCycle(workspace, "SIGTERM", async (port) => assert.equal((await fetch(`http://127.0.0.1:${port}/`)).status, 200)), assertTree(controller);
  } finally {
    rmSync(temp, { recursive: !0, force: !0 });
  }
}), test("every child-stage failure stops the build and removes only its owned workspace", () => {
  const temp = mkdtempSync(join(tmpdir(), "lundodle-preview-failures-")), gold = join(temp, "gold"), stages = [
    "install",
    "fetch-app-assets",
    "build-basemap",
    "build-districts",
    "build-streets",
    "build-shapes",
    "build-icons",
    "build-style",
    "build-quiz",
    "build-quiz-all",
    "build-site"
  ], controller = treeSnapshot(controllerPaths());
  try {
    const captured = recorder(temp, { outputs: !0 }), built = run(["build", "--city", "lund", "--workspace", gold], captured.env);
    assert.equal(built.status, 0, `${built.stdout}
${built.stderr}`);
    for (const [index, stage] of stages.entries()) {
      const workspace = join(temp, `failed-${index}`), before = captured.records().length, failed = run(["build", "--city", "lund", "--workspace", workspace], {
        ...captured.env,
        PREVIEW_TEST_BEHAVIOR: JSON.stringify({ gold, fail: stage })
      });
      assert.equal(failed.status, 1, `${stage}: ${failed.stdout}
${failed.stderr}`), assert.match(failed.stderr, new RegExp(`${stage}.*status 23.*removed preview workspace`, "is")), assert.equal(existsSync(workspace), !1, stage), assert.equal(existsSync(attestationFile(workspace)), !1, stage), assert.deepEqual(captured.records().slice(before).map(({ stage: found }) => found), stages.slice(0, index + 1)), assertTree(controller);
    }
  } finally {
    rmSync(temp, { recursive: !0, force: !0 });
  }
});