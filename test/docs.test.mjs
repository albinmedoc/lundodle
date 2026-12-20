import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { posix } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { sources } from '../scripts/lib/dev-assets.mts';
import { cityContext } from '../scripts/lib/city.mts';

const tracked = execFileSync('git', ['ls-files'], { encoding: 'utf8' }).split('\n').filter(Boolean);
const trackedSet = new Set(tracked);
const docs = tracked.filter((f) => f.endsWith('.md') && !f.startsWith('plans/'));
const currentDocs = ['README.md', 'CONTRIBUTING.md', ...tracked.filter((f) => f.startsWith('docs/') && f.endsWith('.md'))];
const read = (file) => readFileSync(file, 'utf8');
const names = new Set(tracked.map((f) => f.split('/').pop()));
const BUILT = /^(build|data)\//;
const VENDORED = /^vendor\//;
const BUILT_NAMES = new Set(['quiz.json', 'quiz-all.json']);
const FILE = /^[\w.\-/]+\.(mjs|mts|js|ts|json|jsonc|md|sh|html|css|yml|sql)$/;
const ignored = (file) => spawnSync('git', ['check-ignore', '--quiet', '--', file]).status === 0;

const markdownLinks = (file) => {
  const links = [];
  for (const match of read(file).matchAll(/(!?)\[[^\]]*\]\(([^)]+)\)/g)) {
    if (match[1] === '!') continue;
    let destination = match[2].trim().replace(/^<|>$/g, '');
    destination = destination.match(/^(\S+?)(?:\s+["'][^"']*["'])?$/)?.[1] ?? destination;
    if (/^(?:[a-z][a-z+.-]*:|\/\/)/i.test(destination)) continue;
    const line = read(file).slice(0, match.index).split('\n').length;
    links.push({ destination, line });
  }
  return links;
};

const headingAnchors = (file) => {
  const counts = new Map();
  const anchors = new Set();
  for (const line of read(file).split('\n')) {
    const heading = line.match(/^ {0,3}#{1,6}\s+(.+?)\s*#*\s*$/)?.[1];
    if (!heading) continue;
    const base = heading
      .replace(/<[^>]+>/g, '')
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/[`*_~]/g, '')
      .toLowerCase()
      .trim()
      .replace(/[^\p{L}\p{N}\s_-]/gu, '')
      .replace(/\s+/g, '-');
    const count = counts.get(base) ?? 0;
    counts.set(base, count + 1);
    anchors.add(count === 0 ? base : `${base}-${count}`);
  }
  return anchors;
};

const mermaidBlocks = (file) => [...read(file).matchAll(/```mermaid\s*\n([\s\S]*?)```/g)].map(([, block]) => block);

const words = (doc) => [...read(doc).matchAll(/`([^`\n]+)`/g)]
  .flatMap(([, span]) => span.split(/\s+/))
  .map((w) => w.replace(/[,;:)]+$/, '').replace(/^\(/, '').replace(/^\//, ''));

test('a file a doc names is there', () => {
  const found = [];
  for (const doc of docs) {
    for (const word of words(doc).filter((w) => FILE.test(w))) {
      const cityRelative = /^(learn|places|landmarks)\//.test(word) ? `cities/malmo/${word}` : word === 'config/bbox.json' ? 'cities/malmo/bbox.json' : null;
      const there = word.includes('/') ? tracked.includes(word) || ignored(word) || Boolean(cityRelative && (tracked.includes(cityRelative) || ignored(cityRelative))) || BUILT.test(word) || VENDORED.test(word) : names.has(word) || BUILT_NAMES.has(word);
      if (!there) found.push(`${doc}: ${word}`);
    }
  }
  assert.deepEqual([...new Set(found)], []);
});

test('a command a doc gives is one its script takes', () => {
  const found = [];
  for (const doc of docs) {
    for (const [, script, rest] of read(doc).matchAll(/node (scripts\/[\w-]+\.mjs)([^\n#`]*)/g)) {
      if (!tracked.includes(script)) continue;
      const source = read(script);
      for (const [flag] of rest.matchAll(/--[a-z-]+/g)) {
        if (!source.includes(`'${flag}'`) && !(flag === '--city' && (source.includes('cityArg(') || source.includes('requiredCityArg(')))) found.push(`${doc}: ${script} ${flag}`);
      }
    }
  }
  assert.deepEqual([...new Set(found)], []);
});

test('CONTRIBUTING names the selected-city bbox path', () => {
  const contributing = read('CONTRIBUTING.md');
  assert.match(contributing, /- `bbox\.json`: the part of the world the map covers\./);
  assert.doesNotMatch(contributing, /`config\/bbox\.json`/);
});

test('root CLAUDE.md stays removed', () => {
  assert.equal(trackedSet.has('CLAUDE.md'), false);
  assert.equal(existsSync('CLAUDE.md'), false);
});

test('CONTRIBUTING names the actual selected-city proof roots', () => {
  const contributing = read('CONTRIBUTING.md');
  const proof = contributing.slice(contributing.indexOf('- `node scripts/proof.mjs'), contributing.indexOf('- `node scripts/check-live.mjs'));
  const roots = [...read('scripts/lib/git-city.mts').match(/const ROOTS = \[([^\]]+)\]/)[1].matchAll(/'([^']+)'/g)].map(([, root]) => root);
  for (const root of roots) assert.ok(proof.includes(`\`${root}${root.endsWith('.json') ? '' : '/'}\``), root);
  assert.doesNotMatch(proof, /`(?:landmarks|config)\//);
});

test('CONTRIBUTING names the actual selected-city map inputs', () => {
  const contributing = read('CONTRIBUTING.md');
  const cityPrefix = 'cities/malmo/';
  const mapInputs = sources(cityContext('malmo')).filter((file) => file.startsWith(cityPrefix)).map((file) => file.slice(cityPrefix.length));
  const mapData = contributing.slice(contributing.indexOf('The release is named after a hash'), contributing.indexOf('rebuilds the map data'));
  assert.match(mapData, /`city\.json`/);
  for (const input of mapInputs) assert.ok(mapData.includes(`\`${input}\``), input);
  assert.match(mapData, /Discovery landmarks are intentionally excluded\./);
});

test('current repository-local Markdown links resolve to tracked files and headings', () => {
  const failures = [];
  for (const source of currentDocs) {
    for (const { destination, line } of markdownLinks(source)) {
      const [rawPath, rawFragment] = destination.split('#', 2);
      const target = rawPath === '' ? source : posix.normalize(posix.join(posix.dirname(source), decodeURIComponent(rawPath)));
      if (!trackedSet.has(target)) {
        failures.push(`${source}:${line}: ${destination} -> missing tracked file ${target}`);
        continue;
      }
      if (rawFragment === undefined || rawFragment === '') continue;
      const fragment = decodeURIComponent(rawFragment).toLowerCase();
      if (!headingAnchors(target).has(fragment)) failures.push(`${source}:${line}: ${destination} -> missing heading #${fragment} in ${target}`);
    }
  }
  assert.deepEqual(failures, []);
});

test('the documentation index links every current guide', () => {
  const linked = new Set(markdownLinks('docs/README.md').map(({ destination }) => destination.split('#', 1)[0]));
  const expected = [
    'architecture/overview.md',
    'architecture/current-build.md',
    'architecture/cities.md',
    'architecture/city-data.md',
    'guides/adding-content.md',
    'guides/new-city.md',
    'operations/ci-and-deployment.md',
    'governance/licensing-and-provenance.md',
  ];
  assert.deepEqual(expected.filter((guide) => !linked.has(guide)), []);
});

test('licensing guidance records deployment permission without implying an open-source license', () => {
  const governance = read('docs/governance/licensing-and-provenance.md');
  assert.match(governance, /does not currently have a repository-level open-source license/i);
  assert.match(governance, /Oskar Damkjær/);
  assert.match(governance, /permission to use the shared code and deploy the Malmö and Lund editions publicly/i);
  assert.match(governance, /must not be described as open source/i);
  assert.match(governance, /no `LICENSE`, `COPYING`, or package license field may be added by assumption/i);
  assert.match(governance, /redistribution beyond the explicitly authorized public deployments must not be inferred/i);
  assert.match(governance, /access or fetch date/i);
  assert.match(governance, /license or reuse review status/i);
  assert.match(governance, /do not copy source prose/i);
  assert.match(governance, /record.*source.*access date.*license/i);
  assert.match(governance, /Lund research.*must not be imported automatically/is);
});

test('current guides contain semantic Mermaid contracts', () => {
  const expected = new Map([
    ['docs/architecture/overview.md', [
      ['flowchart', 'Browser', 'Cloudflare Worker', 'build/city-id/site'],
      ['sequenceDiagram', 'Browser', 'Shared daily engine', 'Worker'],
    ]],
    ['docs/architecture/current-build.md', [
      ['flowchart', 'scripts/prepare.mjs', 'build/city-id/site', 'build-site.mjs'],
      ['flowchart', 'Register /sw.js', 'Fetch /map.pmtiles', 'quiz.json'],
      ['sequenceDiagram', 'Worker /api/result', 'D1', 'R2 live bucket'],
    ]],
    ['docs/guides/adding-content.md', [
      ['flowchart', 'Discovery', 'Pending', 'Core'],
      ['sequenceDiagram', 'join.mjs or handmade.mjs', 'learn/played.json', 'City source files'],
    ]],
    ['docs/guides/new-city.md', [
      ['stateDiagram-v2', 'Shell', 'ContentReady', 'Released', 'Monitored'],
    ]],
    ['docs/operations/ci-and-deployment.md', [
      ['flowchart', 'Pull request to main', 'Check workflow', 'Candidate workflow'],
      ['flowchart', 'Manual dispatch', 'dev-assets', 'Publish'],
      ['flowchart', 'Manual Deploy on main', 'Cloudflare', 'Selected-city live gate'],
    ]],
  ]);

  const failures = [];
  for (const [file, contracts] of expected) {
    const blocks = mermaidBlocks(file);
    for (const markers of contracts) {
      if (!blocks.some((block) => markers.every((marker) => block.includes(marker)))) failures.push(`${file}: missing Mermaid block with ${markers.join(', ')}`);
    }
  }
  assert.deepEqual(failures, []);
});

test('current build source-to-site diagram names the shared source roots', () => {
  const blocks = mermaidBlocks('docs/architecture/current-build.md');
  const pipeline = blocks.find((block) => block.includes('scripts/prepare.mjs') && block.includes('scripts/build-site.mjs'));
  assert.ok(pipeline);
  for (const root of ['src/app/', 'src/day-builder/', 'src/worker/']) assert.ok(pipeline.includes(root), root);
  for (const oldLabel of [/Shared browser source\\napp\//, /Shared day builder\\nbygg\//, /Shared Worker\\nworker\//]) assert.doesNotMatch(pipeline, oldLabel);
});

test('architecture diagrams preserve Worker asset and CityConfig HTML directions', () => {
  const blocks = mermaidBlocks('docs/architecture/overview.md');
  const deployment = blocks.find((block) => block.includes('Cloudflare Worker') && block.includes('Static city site'));
  assert.ok(deployment);
  assert.match(deployment, /^\s*API\s+.*(?:-->|\.->)\s+Site\b/m);
  assert.doesNotMatch(deployment, /^\s*Site\s+.*(?:-->|\.->)\s+API\b/m);
  assert.match(deployment, /env\.ASSETS\.fetch/);

  const configuration = blocks.find((block) => block.includes('RuntimeCityConfig') && block.includes('HTML bootstrap'));
  assert.ok(configuration);
  assert.match(configuration, /^\s*Context\s+.*(?:-->|\.->)\s+HTML\b/m);
  assert.doesNotMatch(configuration, /^\s*Runtime\s+.*(?:-->|\.->)\s+HTML\b/m);
  assert.match(configuration, /siteModel/);
});

test('runtime docs preserve browser player-secret, Worker hash, and steady-cache boundaries', () => {
  const build = read('docs/architecture/current-build.md');
  const result = build.slice(build.indexOf('## Result submission'), build.indexOf('## Local development server'));
  assert.match(result, /raw random player (?:ID|identifier)/i);
  assert.match(result, /city-scoped `localStorage`/i);
  assert.match(result, /round.*posted-result metadata/i);
  assert.match(result, /Worker.*SHA-256.*before.*D1/is);
  assert.doesNotMatch(result, /saves only the hashed-result response metadata/i);

  const offline = build.slice(build.indexOf('## Browser startup'), build.indexOf('## Result submission'));
  assert.match(offline, /stale.*versioned.*code.*map.*cache/is);
  assert.match(offline, /preserv(?:e|es|ing).*unversioned.*steady.*cache/is);
  assert.match(offline, /open(?:s|ing).*unversioned.*steady.*cache/is);
});

test('region guidance protects normal builds and released history', () => {
  const guide = read('docs/guides/adding-content.md');
  const region = guide.slice(guide.indexOf('## Add or change a region'), guide.indexOf('## Add or revise descriptions'));
  assert.match(region, /build-quiz\.mjs --city <id>\n/);
  assert.match(region, /build-quiz\.mjs --city <id> --all/);
  assert.match(region, /existing core multi-branch landmark/i);
  assert.match(region, /normal question.*prompt.*scope/i);
  assert.match(region, /without changing.*`setId`/i);
  assert.match(region, /released city/i);
  assert.match(region, /exact normal question equivalence.*locked day/i);
  assert.match(region, /date-scoped compatibility mechanism/i);
  assert.match(region, /unreleased cit(?:y|ies).*regions? unused by core landmarks/is);
});

test('verification docs require false to committed evidence to controlled apply', () => {
  const guide = read('docs/guides/adding-content.md');
  const architecture = read('docs/architecture/city-data.md');
  const landmark = guide.slice(guide.indexOf('### 2. Curate a pending record'), guide.indexOf('## Add a street'));
  const street = guide.slice(guide.indexOf('## Add a street'), guide.indexOf('## Add a bridge'));
  const area = guide.slice(guide.indexOf('## Add an area'), guide.indexOf('## Add or change a region'));
  for (const [label, section] of [['landmark', landmark], ['street', street], ['area', area]]) {
    assert.match(section, /"verified": false/, label);
    assert.match(section, /committed evidence/i, label);
    assert.match(section, /verify-review-evidence\.mjs (?:check|apply)/, label);
    assert.doesNotMatch(section, /set (?:it|the flag).*verified.*true|"verified": true/i, label);
  }
  assert.match(guide, /`apply` is the sole documented path/i);
  assert.match(guide, /separate from.*join.*promotion.*publication.*licens.*release.*deploy/is);
  assert.doesNotMatch(architecture, /The flag is manual/);
  assert.match(architecture, /committed evidence.*verify-review-evidence\.mjs.*check.*apply/is);
});

test('dev-assets guidance matches the consumed geometry projection', () => {
  const guide = read('docs/guides/adding-content.md');
  const section = guide.slice(guide.indexOf('## When a map dev-assets release is required'), guide.indexOf('## Pre-PR checklist'));
  assert.match(section, /`\{name, osm, lat, lon\}`/);
  assert.match(section, /places?.*non-empty `osm`/i);
  assert.match(section, /bridges?.*non-empty `osm`.*`lat`/i);
  assert.match(section, /projection includes `lon`/i);
  assert.match(section, /`outlineOnly`.*quiz-only.*no new release/is);
  assert.match(section, /enters or leaves eligibility/i);
  for (const field of ['`branches`', '`district`', 'dated `changes`', 'prose']) assert.ok(section.includes(field), field);
  assert.match(section, /discarded records/i);
});

test('new-city and operations docs describe the city-specific Watch product contract', () => {
  for (const file of ['docs/guides/new-city.md', 'docs/operations/ci-and-deployment.md']) {
    const text = read(file);
    assert.match(text, /page probe.*matrix.*product/i, file);
    assert.match(text, /selected-city product identity/i, file);
    assert.match(text, /workflow-contract tests/i, file);
    assert.match(text, /Watch.*matri(?:x|ces).*`(?:cities\/)?released\.json`/is, file);
  }
});

test('active docs name both isolated production deployments', () => {
  const combined = ['README.md', 'CONTRIBUTING.md', 'docs/architecture/overview.md', 'docs/architecture/cities.md', 'docs/operations/ci-and-deployment.md']
    .map(read).join('\n');
  for (const value of [
    'malmodle.albinmedoc.se', 'data.malmodle.albinmedoc.se', 'production-malmo',
    'lundodle.albinmedoc.se', 'data.lundodle.albinmedoc.se', 'production-lund',
  ]) assert.match(combined, new RegExp(value.replaceAll('.', '\\.')));
  assert.doesNotMatch(combined, /Lund is an unreleased|only currently released city|Currently only Malmö is released|Current matrices contain only Malmö/);
});

test('CONTRIBUTING limits quiz-only rebuild advice and points map changes to dev-assets', () => {
  const contributing = read('CONTRIBUTING.md');
  assert.match(contributing, /quiz-only editorial changes/i);
  assert.match(contributing, /build-quiz\.mjs --city malmo/);
  assert.match(contributing, /geometry.*map-input changes.*dev-assets release/is);
  assert.match(contributing, /Adding and releasing content/);
});

test('current docs reject obsolete unscoped city paths and empty-shell deployment setup', () => {
  const failures = [];
  const isObsoleteExplanation = (text) => /\b(?:obsolete|stale|historical|no separate|do not|must not|never)\b/i.test(text.replace(/[*_~]/g, ''));
  for (const file of currentDocs) {
    const lines = read(file).split('\n');
    for (const [index, line] of lines.entries()) {
      if (/(?:cities\/(?:<[^>]+>|[a-z0-9-]+)\/)?landmarks\//.test(line) && !isObsoleteExplanation(line)) failures.push(`${file}:${index + 1}: obsolete landmarks source root: ${line.trim()}`);
      if (/(^|[^/<])build\/site\b|(^|[^/<])\.cache\/map\.pmtiles\b/.test(line) && !isObsoleteExplanation(line)) failures.push(`${file}:${index + 1}: unscoped generated path: ${line.trim()}`);
    }
    for (const paragraph of read(file).split(/\n\s*\n/)) {
      const normalized = paragraph.replace(/[*_~]/g, '').replace(/\s+/g, ' ').trim();
      const instructsSetup = /\b(?:create|add)\b.{0,100}\bwrangler(?:\.jsonc)?\b/i.test(normalized);
      const defersSetup = /\bdo not (?:create|add)\b.{0,100}\bwrangler(?:\.jsonc)?\b|\bno wrangler(?:\.jsonc)?\b|\bwithout\b.{0,50}\bwrangler(?:\.jsonc)?\b|\bwrangler(?:\.jsonc)?\b.{0,100}\bonly after\b/i.test(normalized);
      if (/empty shell/i.test(normalized) && instructsSetup && !defersSetup) failures.push(`${file}: empty-shell paragraph instructs contributors to add Wrangler configuration: ${normalized}`);
    }
  }
  assert.deepEqual(failures, []);
});

test('README and CONTRIBUTING identify the current product and contributor entry points', () => {
  const readme = read('README.md');
  assert.match(readme, /shared multi-city/i);
  assert.match(readme, /Malmödle.*malmodle\.albinmedoc\.se/is);
  assert.match(readme, /Lundodle.*lundodle\.albinmedoc\.se/is);
  assert.match(readme, /\[.*architecture.*contributor.*\]\(docs\/README\.md\)/i);

  const contributing = read('CONTRIBUTING.md');
  assert.match(contributing, /\[.*current.*documentation.*\]\(docs\/README\.md\)/i);
  assert.match(contributing, /plans\/.*historical|historical.*plans\//i);
  assert.match(contributing, /site-<city>-<sha>/);
  assert.doesNotMatch(contributing, /artifact named `site-` and the commit/);
});

test('unreleased preview docs preserve isolation and empty-core release gates', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.scripts.preview, 'node scripts/preview-unreleased.mjs build');
  assert.equal(pkg.scripts['preview:serve'], 'node scripts/preview-unreleased.mjs serve');
  const files = ['CONTRIBUTING.md', 'docs/architecture/current-build.md', 'docs/guides/new-city.md'];
  for (const file of files) {
    const text = read(file);
    assert.match(text, /npm run preview -- --city <id> --workspace \/absolute\/path/i, file);
    assert.match(text, /npm run preview:serve -- --city <id> --workspace \/absolute\/path/i, file);
    assert.match(text, /unreleased-local-preview|unreleased city preview/i, file);
    assert.match(text, /does not publish|no publication/i, file);
    assert.match(text, /success.*leaves.*workspace|workspace.*left.*success/is, file);
    assert.match(text, /failure.*removes.*workspace|workspace.*removed.*failure/is, file);
    assert.match(text, /prepare\.mjs.*build\.mjs.*empty core|empty core.*prepare\.mjs.*build\.mjs/is, file);
    assert.match(text, /Node(?:\.js)?\s*(?:22|v22).*npm\s*(?:10|v10)/is, file);
    assert.match(text, /network.*(?:download|access)|(?:download|access).*network/is, file);
    assert.match(text, /tar.*curl|curl.*tar/is, file);
    assert.match(text, /Java\s*21\+|Java.*21 or newer/i, file);
    assert.match(text, /osmium/i, file);
    assert.match(text, /4\s*GB.*heap|heap.*4\s*GB/is, file);
    assert.match(text, /disk.*download|download.*disk/is, file);
    assert.match(text, /rm -rf -- \/absolute\/path/i, file);
  }
});

test('CONTRIBUTING operational examples select Malmö explicitly', () => {
  const contributing = read('CONTRIBUTING.md');
  const failures = [];
  for (const match of contributing.matchAll(/node (scripts\/(?:prepare|serve|build-quiz|handmade|join|check-dates|proof|places-collect|build-site)\.mjs)([^\n`]*)/g)) {
    if (!/--city malmo\b/.test(match[2])) failures.push(`${match[1]}${match[2]}`.trim());
  }
  assert.deepEqual([...new Set(failures)], []);
});
