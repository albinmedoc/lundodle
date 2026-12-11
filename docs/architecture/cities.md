# City architecture and profile contract

The shared engine lives in `src/app/`, `src/worker/`, `src/day-builder/`, `scripts/`, and `src/types/`. A city owns identity, geography, editorial data, branding, and—only when real production resources exist—deployment configuration under `cities/<city>/` (`test/multi-city-conventions.test.mjs`).

For the execution sequence, use [Adding a city](../guides/new-city.md). For individual source roles, use [City data ownership](city-data.md). For runtime propagation, use [Application architecture](overview.md).

## Releaseability is explicit

`cities/released.json` is the authoritative list used by Check and Candidate discovery and by deployment selection (`scripts/released-cities.mjs`, `scripts/deploy-config.mjs`). Creating a directory under `cities/` does not release it.

Current states:

| City | Profile | Content | Branding | Wrangler | In `released.json` | Deployable |
|---|---:|---:|---:|---:|---:|---:|
| Malmö | Yes | Ready | Yes | Yes | Yes | Yes |
| Lund | Yes | Empty shell | Yes | No | No | No |

Lund's placeholder `lundodle.example` domain, empty canonical sources, disabled handmade feature, missing Wrangler config, and deliberate content-readiness failure are enforced by `test/lund-city-profile.test.mjs`.

## Profile ID and paths

Use lowercase ASCII letters/digits separated by single hyphens, for example `uppsala` or `vastra-staden`. The ID must equal the directory name and becomes part of:

- `cities/<id>/`
- `build/<id>/`
- `.cache/<id>/`
- dev-assets tags and archive names
- Candidate/Deploy artifact names
- workflow matrix labels
- service-worker/cache ownership

`cityContext()` validates the ID, reads `city.json`, and creates the scoped path boundary (`scripts/lib/city.mts`).

## `city.json` contract

The profile has an exact closed schema (`src/types/city.ts`, `scripts/lib/city.mts`):

- `id` — directory-matching safe city ID.
- `productName` — public game name.
- `cityName` — city label used by shared copy and editorial tools.
- `domain` — hostname without scheme/path. An unreleased shell should use a reserved `.example` host.
- `repository` — GitHub `owner/name` used for report links and external-source identification.
- `storageNamespace` — unique browser storage identity.
- `locale` — canonical language tag.
- `seedNamespace` — unique deterministic schedule identity.
- `ogImageAlt` — alternative text for generated social branding.
- `dates.epoch`, `dates.launch`, `dates.spaced` — real ordered dates with bounded schedule span.
- `map.minZoom`, `map.maxZoom` — authoritative integer zoom range from 0 to 24.
- `features.handmadeDays` — capability gate for handmade editorial commands.

Unknown and missing fields are rejected. `city.json` is trusted build input only after validation; browser code never imports or fetches it directly.

## Configuration subsets

`src/types/city.ts` defines three layers:

1. `CityConfig` — complete Node/build profile.
2. `RuntimeCityConfig` — generated browser/Worker identity, including domain/repository/storage namespace.
3. `GameCityConfig` — minimal deterministic schedule identity: ID, product name, seed namespace, and dates.

Node tooling derives the smaller shapes from the validated full profile (`gameCityConfig()` and `runtimeCityConfig()` in `scripts/lib/city.mts`). Generated quiz JSON carries runtime identity. Rendered HTML carries only bootstrap city ID and storage namespace. Browser and Worker loaders validate again at their trust boundaries (`src/app/city.mts`, `src/app/app.ts`, `src/worker/sets.mts`).

## Required city-owned source roots

The current required roots are:

```text
cities/<id>/
├── city.json
├── bbox.json
├── assets/
│   └── brand.json
├── learn/
└── places/
```

There is no separate city-owned `landmarks/` source root. Landmark discovery is `places/discovery-landmarks.json`; canonical landmark/place records are `places/places.json`; pending landmark records are in `learn/pending.json` (`scripts/lib/city-source-content.mts`).

`bbox.json` contains exactly `name`, `description`, and geographic bounds. It does not own zoom or map filenames (`scripts/lib/bbox.mts`).

A new shell must include the canonical empty `learn/` and `places/` documents listed in [Adding a city](../guides/new-city.md#canonical-empty-source-documents). Do not use root-level fallbacks, copies, or symlinks.

## Source I/O boundary

City scripts use `CityContext` and helpers such as `readCityJson`, `readCityText`, `readCityFile`, `readCityDir`, and transactional `writeCityFiles` (`scripts/lib/city.mts`). These helpers:

- reject absolute paths and traversal;
- reject existing symlink components;
- revalidate repository and city-root directory identity;
- permit safe nonexistent write descendants;
- stage multi-file writes and roll back failed publication.

Generated output uses the separate `build/<id>/` and `.cache/<id>/` boundaries. A validated pathname is not treated as permanent authorization across later I/O; central helpers revalidate at the actual boundary.

## Branding

`cities/<id>/assets/brand.json` is strict declarative renderer input. Build it with:

```sh
node scripts/build-icons.mjs --city <id>
```

The shared renderer publishes a complete city-owned generation under `build/<id>/app/`, including icons, Open Graph image, and manifest. Shared `src/app/` remains immutable. Site assembly treats generated branding mounts as authoritative and fails rather than falling back to another city's or a stale shared file (`scripts/build-icons.mjs`, `scripts/lib/site.mts`).

## Generated paths and map identity

Prepare, build, and serve explicitly:

```sh
node scripts/prepare.mjs --city <id>
node scripts/build.mjs --city <id>
node scripts/serve.mjs --city <id>
```

Generated files remain under `build/<id>/` and `.cache/<id>/`. The internal map file is always `.cache/<id>/map.pmtiles`; the public browser URL is always `/map.pmtiles`. This stable URL is not profile configuration (`scripts/lib/site.mts`, `scripts/lib/dev-assets.mts`).

Heavy map outputs are published as one selected-city generation through `.github/workflows/map-data.yml`:

```sh
scripts/build-basemap.sh --city <id>
node scripts/build-districts.mjs --city <id>
node scripts/build-streets.mjs --city <id>
node scripts/build-shapes.mjs --city <id>
node scripts/build-quiz.mjs --city <id>
node scripts/archive-dev-assets.mjs --city <id>
```

Do not reuse another city's archive or cache. See [Build and runtime](current-build.md#heavy-map-dev-assets).

## Empty-shell behavior

An unreleased shell has valid profile/source shape but no playable core. `scripts/prepare.mjs` and `scripts/build.mjs` call `assertCityCoreContent()` before operational child commands. The expected failure is:

```text
prepare: city <id> has no core content; add editorial data before building
```

This is a safety feature. It prevents asset downloads, map lookup, cache/output creation, or accidental publication for a profile that has not passed editorial readiness (`scripts/lib/city.mts`, `test/lund-city-profile.test.mjs`).

## Deployment configuration is delayed

Do **not** create `cities/<id>/wrangler.jsonc` for an empty shell. Add it only after unique real production resources have been provisioned and the city is content/map ready.

A deployable city must own unique:

- Cloudflare Worker name;
- D1 database and ID;
- R2 bucket;
- live aggregate URL;
- custom-domain route matching `city.json.domain`;
- GitHub Environment `production-<id>`.

The Wrangler config points assets at `build/<id>/site` through its relative city-directory path, Worker source at `src/worker/index.mts`, and migrations at `src/worker/migrations/`. `scripts/deploy-config.mjs` validates uniqueness across every city config and validates the selected artifact before remote mutation.

Credentials are not stored in the repository. Deploy uses generic names inside the city-specific GitHub Environment; see [CI and deployment](../operations/ci-and-deployment.md#cloudflare-resource-ownership).

## Release enrollment

Add the ID to `cities/released.json` only after:

1. content/source validation and daily generation pass;
2. the exact city dev-assets release exists;
3. branding, prepare, build, and selected-city browser tests pass without skips;
4. unique Cloudflare resources and Wrangler configuration exist;
5. deployment guards pass;
6. explicit Watch `{city, site}` entries are ready.

After enrollment, Check and Candidate include the city in their validated matrices. Deploy accepts it as a selectable city. Watch still requires explicit public URLs; releaseability does not prove deployment (`.github/workflows/check.yml`, `.github/workflows/candidate.yml`, `.github/workflows/watch.yml`).

GitHub Pages remains an explicit Malmö-only compatibility path because Pages is repository-global. Non-Malmö releases use the selected Cloudflare deployment and skip Pages without blocking live verification (`.github/workflows/deploy.yml`).

## Intentional Malmö legacy identities

The repository preserves exact Malmö behavior for existing users and production resources, including some storage/cache names, product identities, the `malmodle` Worker/D1/R2 names, the current Pages publication, and Malmö-only collectors. These are narrow compatibility exceptions enforced by exact architecture-test allowlists; they are not defaults for a new city (`test/multi-city-conventions.test.mjs`).

## Boundaries enforced by tests

`test/multi-city-conventions.test.mjs` and related architecture tests reject:

- undeclared city identity in tracked shared production code;
- invalid or shape-divergent profiles;
- unsafe/duplicate IDs and namespaces;
- direct unscoped `build/` or `.cache/` paths;
- direct city-source access outside central I/O/orchestration exceptions;
- cross-city reads and generated-output leakage;
- incomplete released profiles;
- unknown HTML template keys;
- shared UI copy bypassing `src/app/text/sv.mts`;
- stale or duplicated compatibility exceptions.

The source/content, build-path, branding, dev-assets, service-worker, deployment, workflow, and browser suites provide dynamic isolation coverage. Use the change-specific matrix in [Adding a city](../guides/new-city.md#5-reach-release-ready-state) rather than relying only on one convention test.
