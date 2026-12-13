# Adding a city

A city profile is not automatically buildable, releaseable, deployable, or monitored. The safe lifecycle is: unreleased shell → content-ready → map-ready → infrastructure-ready → release-ready → released → deployed and monitored. `cities/released.json` is the explicit release boundary (`scripts/released-cities.mjs`, `test/multi-city-conventions.test.mjs`).

Use [City architecture and profile contract](../architecture/cities.md) for field definitions, [City data ownership](../architecture/city-data.md) for source roles, [Adding content](adding-content.md) for editorial procedures, and [CI and deployment](../operations/ci-and-deployment.md) for workflow behavior.

## State machine

```mermaid
stateDiagram-v2
    [*] --> Shell
    Shell: Strict city.json
    Shell: Preliminary bbox.json
    Shell: Canonical empty source documents
    Shell: Distinct brand.json
    Shell: Reserved .example domain
    Shell: No Wrangler config
    Shell: Not in released.json

    Shell --> ContentReady: Core and canonical content pass validation
    ContentReady --> MapReady: Exact city dev-assets release exists
    MapReady --> InfrastructureReady: Unique Worker, D1, R2, route, domain provisioned
    InfrastructureReady --> ReleaseReady: Wrangler, builds, browsers, deployment guards pass
    ReleaseReady --> Released: Add ID to cities/released.json
    Released --> Monitored: Generalize Watch identity probe, then add entries
    Monitored --> Deployed: Manual Deploy from main succeeds
    Deployed --> Verified: Selected-city live tests pass

    ContentReady --> Shell: Content readiness fails
    MapReady --> ContentReady: Map inputs change
    InfrastructureReady --> MapReady: Resource ownership fails
    Released --> ReleaseReady: Released-city CI gate fails
    Deployed --> Released: Publication fails; fix forward
```

## 1. Create an unreleased shell

Choose a lowercase safe ID matching `^[a-z0-9]+(?:-[a-z0-9]+)*$`. The ID must equal the directory name and becomes part of `cities/<id>/`, `build/<id>/`, `.cache/<id>/`, workflow matrices, cache identities, and artifact names (`scripts/lib/city.mts`).

### `city.json`

Create `cities/<id>/city.json` with the exact strict shape validated by `scripts/lib/city.mts`:

```json
{
  "id": "example-city",
  "productName": "Exampledle",
  "cityName": "Example City",
  "domain": "example-city.example",
  "repository": "owner/repository",
  "storageNamespace": "example-city",
  "locale": "sv-SE",
  "seedNamespace": "example-city",
  "ogImageAlt": "Description of the generated social image",
  "dates": {
    "epoch": "2027-01-01",
    "launch": "2027-01-15",
    "spaced": "2027-01-26"
  },
  "map": {
    "minZoom": 6,
    "maxZoom": 16
  },
  "features": {
    "handmadeDays": false
  }
}
```

Requirements:

- IDs and namespaces must be safe and unique.
- `domain` is a hostname without scheme or path. Use the reserved `.example` domain while no real production host exists.
- `repository` is `owner/name`.
- dates are real `YYYY-MM-DD` dates with `epoch < launch < spaced`, within the bounded schedule range (`src/app/city.mts`).
- map zoom is ordered integer range 0–24.
- keep `features.handmadeDays` false for a new city. The current remote handmade command is tied to Malmö's legacy D1 identity (`scripts/handmade.mjs`).

Do not reuse Malmö's `storageNamespace`, `seedNamespace`, domain, product identity, or remote resource names. Exact Malmö storage/cache identities are intentional legacy compatibility branches, not templates for another city (`src/app/storage.mts`, `src/app/sw.js`).

### Preliminary `bbox.json`

Create `cities/<id>/bbox.json`:

```json
{
  "name": "Example City preliminary bounds",
  "description": "Preliminary research bounds; not finalized production coverage.",
  "bbox": {
    "west": 13.0,
    "south": 55.0,
    "east": 13.2,
    "north": 55.2
  }
}
```

Bounds must be finite world coordinates with west < east and south < north (`scripts/lib/bbox.mts`). Zoom belongs only in `city.json`.

### Canonical empty source documents

Create `cities/<id>/learn/` and `cities/<id>/places/`. Do not create a separate city-owned `landmarks/` source root. Landmark discovery lives at `places/discovery-landmarks.json`; canonical places live at `places/places.json` (`scripts/lib/city-source-content.mts`, `test/lund-city-profile.test.mjs`).

Use these empty shapes exactly:

```text
cities/<id>/
├── learn/
│   ├── about.json
│   ├── bridges.json
│   ├── core.json
│   ├── days.json
│   ├── declined.json
│   ├── pending.json
│   ├── played.json
│   ├── regions.json
│   ├── sources.json
│   └── streets.json
└── places/
    ├── discovery-landmarks.json
    ├── longlist.json
    └── places.json
```

```json
// learn/core.json
{
  "core": {
    "areas": [],
    "streets": [],
    "bridges": [],
    "landmarks": []
  }
}
```

```json
// learn/pending.json
{
  "areas": [],
  "streets": [],
  "bridges": [],
  "landmarks": []
}
```

```json
// learn/about.json
{ "areas": {} }
```

```json
// learn/streets.json
{ "streets": [] }
```

```json
// learn/bridges.json
{ "bridges": [] }
```

```json
// learn/regions.json
{ "regions": {} }
```

```json
// learn/sources.json
{
  "sources": {},
  "unlinked": []
}
```

```json
// learn/days.json and learn/played.json
{ "days": {} }
```

```json
// learn/declined.json
{ "declined": [] }
```

```json
// places/places.json
{ "places": [] }
```

```json
// places/longlist.json
{ "categories": {} }
```

```json
// places/discovery-landmarks.json
{ "landmarks": [] }
```

These documents pass structural source validation, then the separate content-readiness gate intentionally rejects preparation because core is empty (`assertCitySourceContent()` and `assertCityCoreContent()` in `scripts/lib/city.mts`).

### Branding

Create `cities/<id>/assets/brand.json` with the same strict declarative shape as existing profiles but distinct city values. It is renderer input, not executable city code (`scripts/build-icons.mjs`).

Generate branding in a disposable verification run:

```sh
node scripts/build-icons.mjs --city <id>
```

Generated icons, Open Graph image, and manifest belong under `build/<id>/app/`; never write them into shared `src/app/` or copy another city's generated files (`scripts/lib/site.mts`).

### Keep the shell unreleased and undeployable

At this stage:

- do not add the ID to `cities/released.json`;
- do not create `cities/<id>/wrangler.jsonc`;
- do not publish map/cache/build artifacts;
- do not import another city's content;
- do not enable handmade days;
- do not move external research inventories directly into production sources.

The expected command result is a safe readiness failure:

```sh
node scripts/prepare.mjs --city <id>
node scripts/build.mjs --city <id>
```

Both should report that the city has no core content before child processes, network access, cache creation, or output mutation (`scripts/prepare.mjs`, `scripts/build.mjs`, `test/lund-city-profile.test.mjs`).

For an isolated unreleased city preview, use a new disposable path outside the controller checkout:

Use Node.js 22.18 or newer with npm 10. The full pipeline requires network access for npm and map downloads, `tar`, `curl`, Java 21+, `osmium`, an approximately 4 GB Java heap, and enough free disk space for dependencies and the downloaded OpenStreetMap extract.

```sh
npm run preview -- --city <id> --workspace /absolute/path
npm run preview:serve -- --city <id> --workspace /absolute/path --port 8080
```

The `unreleased-local-preview` command promotes pending records only inside its copy and does not publish artifacts, invoke Wrangler, or enroll the city in releases. Success leaves the workspace for inspection; failure removes the owned workspace. This preview is not a readiness exception: the standard `prepare.mjs` and `build.mjs` empty core failure remains unchanged until content is deliberately promoted through the normal editorial process.

After stopping the preview server, remove the successful workspace using the exact path printed by the build: `rm -rf -- /absolute/path`.

## 2. Make the city content-ready

Research and import city-owned content without using root-level fallbacks, copies, or symlinks. Follow [Adding content](adding-content.md) for exact schemas and workflows.

Populate and validate:

- generated district names and `learn/about.json`;
- canonical street records in `learn/streets.json`;
- bridge records in `learn/bridges.json`;
- canonical and pending places;
- source fallbacks and explicit unlinked decisions;
- regions where useful;
- `core.json` membership and future `since` dates;
- sufficient item pools for valid ten-question daily and practice sets.

The readiness preflight checks only that core is nonempty after full source validation. Daily generation imposes stronger deck balance, geometry, decoy, and question-building requirements (`scripts/lib/city.mts`, `src/app/daily.mts`, `scripts/lib/quiz/`).

Do not assume Malmö's collectors are generic:

- `node scripts/places-collect.mjs --city malmo` is Malmö-only.
- `node scripts/facts-collect.mjs --city malmo` is Malmö-only.

For another city, generalize those tools in a separate reviewed change or use a city-specific, cited import process. Do not copy their caches under `data/cache/`.

Build both quiz forms as content grows:

```sh
node scripts/build-quiz.mjs --city <id>
node scripts/build-quiz.mjs --city <id> --all
```

Run source/profile checks:

```sh
node --test test/city-config.test.mjs
node --test test/city-content-contracts.test.mjs
node --test test/multi-city-conventions.test.mjs
```

## 3. Generate and publish city map data

The production map pipeline requires a suitable OSM extract plus Java/Osmium tooling. The canonical commands are:

```sh
scripts/build-basemap.sh --city <id>
node scripts/build-districts.mjs --city <id>
node scripts/build-streets.mjs --city <id>
node scripts/build-shapes.mjs --city <id>
node scripts/build-quiz.mjs --city <id>
node scripts/archive-dev-assets.mjs --city <id>
```

They produce one generation containing:

- `.cache/<id>/map.pmtiles`
- `.cache/<id>/streets.json`
- `.cache/<id>/shapes.json`
- `build/<id>/data/districts.geojson`

Use `.github/workflows/map-data.yml` for actual release publication. It computes the exact `dev-assets-<id>-<hash>` identity from the selected branch, reuses it if present, or builds and publishes the city-qualified archive/checksum. Never reuse another city's archive or cache and never commit these generated artifacts as city source (`scripts/lib/dev-assets.mts`, `scripts/archive-dev-assets.mjs`).

After the exact release exists:

```sh
node scripts/prepare.mjs --city <id>
node scripts/build.mjs --city <id>
node scripts/serve.mjs --city <id>
```

Verify the selected city in the real browser harness with no skips after installing prerequisites:

```sh
TEST_CITY=<id> HEADED=1 xvfb-run -a \
  node --test --test-reporter=tap test/browsers.test.mjs
```

## 4. Provision deployment infrastructure

Only now provision unique production resources:

- canonical production domain and route;
- Cloudflare Worker name;
- D1 database and ID;
- R2 bucket name;
- live aggregate URL;
- GitHub Environment named `production-<id>`.

Then replace the placeholder `.example` domain in `city.json` and create `cities/<id>/wrangler.jsonc`. The config must use city-owned values and paths relative to its city directory:

- `main`: **../../src/worker/index.mts**
- `assets.directory`: `../../build/<id>/site`
- `assets.binding`: `ASSETS`
- `assets.run_worker_first`: `/api/*`
- D1 binding: `DB`
- D1 migrations: `../../src/worker/migrations`
- R2 binding: `LIVE`
- `LIVE_URL`: selected city's public aggregate host
- route: exactly the selected `city.json.domain`

Do not document or commit credentials. Deployment uses generic secret names inside GitHub Environment `production-<id>`; see [CI and deployment](../operations/ci-and-deployment.md). `scripts/deploy-config.mjs` verifies that Worker names, D1 IDs, R2 bucket names, and routes are unique across city configs.

Run deployment selection/config tests and a Wrangler dry run as appropriate before release enrollment. A different config path does not prove remote-resource isolation if identifiers were copied.

## 5. Reach release-ready state

Before adding the ID to the release list, verify:

```sh
node scripts/prepare.mjs --city <id>
node scripts/build.mjs --city <id>
node scripts/check-dates.mjs --city <id> --base origin/main
node scripts/proof.mjs --city <id> --base origin/main
npx tsc --noEmit
git diff --check
```

Run focused suites for profile/source boundaries, city I/O, build paths, branding, map/dev-assets, deployment selection, workflows, service worker/offline behavior, and browsers. The complete suite remains Malmö-oriented in part and runs once under explicit Malmö identity in CI; the selected-city browser/build gate proves each non-Malmö released city (`.github/workflows/check.yml`).

No browser or release test may be considered successful merely because it skipped due to missing generated assets or browser binaries. CI explicitly fails on skips.

## 6. Enroll the released city

Add the ID exactly once to `cities/released.json` only after content, map release, branding, Wrangler resources, builds, browser proof, and deployment guards are ready.

That single file drives validated released-city discovery for Check and Candidate (`scripts/released-cities.mjs`). It is deliberately separate from profile discovery: an unreleased profile may exist safely without becoming a CI, map, or deployment target.

The current Watch page probe explicitly greps for `Malmödle`, so Watch is operationally Malmö-only even though its matrices carry `{city, site}` pairs. Before adding a non-Malmö entry, generalize that probe to verify the selected-city product identity and add workflow-contract tests for the generalized behavior.

After enrollment:

1. rerun workflow contract and released-city tests;
2. in the same release-enrollment change, generalize the Malmö-specific Watch page probe with workflow-contract tests and add explicit `{city, site}` entries to all Watch matrices in `.github/workflows/watch.yml`;
3. ensure the exact city map release exists for the final source state;
4. merge through normal review and observe Check/Candidate on the exact commit;
5. manually dispatch Deploy from `main` with the city ID;
6. verify selected-city live tests.

Watch URLs are explicit rather than derived from `released.json` because “released profile” and “known public deployment URL” are different facts. The current workflow-contract test still requires every Watch matrix's city set to match `released.json`; therefore releasing a second city requires the probe generalization and all new matrix entries in the same release-enrollment change (`.github/workflows/watch.yml`, `test/workflows.test.mjs`).

## 7. Deployment and compatibility exceptions

- Deploy is manual and city-selected.
- Worker/D1/R2/route identity must be unique per city.
- Credentials are scoped through GitHub Environment `production-<id>`.
- GitHub Pages is repository-global and remains an explicit **Malmö-only** compatibility publication. A non-Malmö city deploy skips Pages and continues to selected-city Cloudflare/live verification (`.github/workflows/deploy.yml`).
- Current Watch entries and its hard-coded product page probe are operationally Malmö-only until selected-city product identity is generalized and tested.
- Exact Malmö product, storage, cache, database, and Pages identities that remain in code/config are intentional legacy compatibility. Do not reproduce them for a new city.

## New-city completion checklist

- [ ] Safe directory-matching ID and strict `city.json`.
- [ ] Unique product, domain, storage, seed, and repository identities.
- [ ] Preliminary/final validated bbox.
- [ ] Canonical empty source documents were created before content import.
- [ ] No stale `landmarks/` root, root-level fallback, copy, or symlink.
- [ ] Distinct declarative branding.
- [ ] City remained absent from `released.json` and had no Wrangler config while still a shell.
- [ ] Import/collector strategy was reviewed; Malmö-only tools were not run for another city.
- [ ] Enough validated core/canonical content for daily and practice generation.
- [ ] Districts, streets, shapes, and basemap are selected-city outputs.
- [ ] Exact dev-assets release exists.
- [ ] Prepare, normal quiz, all quiz, site, service worker, and browser tests pass with no skips.
- [ ] Handmade remains disabled unless its D1 path has been made city-safe.
- [ ] Unique Worker, D1, R2, live URL, route, and `production-<id>` Environment exist.
- [ ] City-owned Wrangler config passes deployment ownership checks.
- [ ] ID was added to `cities/released.json` only at the end.
- [ ] Explicit Watch city/site entries were added.
- [ ] Manual Deploy and live verification succeeded.
