# Build and runtime

This page documents the current city-scoped build and runtime. For component boundaries and configuration types, start with [Application architecture](overview.md).

## Commands

Select the city explicitly:

```sh
node scripts/prepare.mjs --city <id>
node scripts/build.mjs --city <id>
node scripts/build-site.mjs --city <id>
node scripts/serve.mjs --city <id>
node scripts/build-quiz.mjs --city <id>
node scripts/build-quiz.mjs --city <id> --all
```

Equivalent npm entry points include:

```sh
npm run prepare -- --city <id>
npm run prepare:city -- --city <id>
npm run build -- --city <id>
npm run serve -- --city <id>
npm run quiz -- --city <id>
```

`npm install` and `npm ci` do not run the expensive preparation pipeline automatically. `scripts/npm-prepare.mjs` invokes it only for an explicit `npm run prepare` (`package.json`, `scripts/npm-prepare.mjs`).

An unreleased empty shell intentionally fails `prepare.mjs` and `build.mjs` before child commands, downloads, caches, or generated output because `learn/core.json` has no content (`scripts/lib/city.mts`, `test/lund-city-profile.test.mjs`). Lund has passed this gate and is a released production profile.

## Unreleased city preview

Use the isolated `unreleased-local-preview` mode only when an unreleased city has reviewed pending content that needs a local end-to-end check:

The supported local toolchain is Node.js 22.18 or newer with npm 10. A full preview needs network access for npm and map downloads, `tar`, `curl`, Java 21+, `osmium`, an approximately 4 GB Java heap, and enough free disk space for dependencies and the downloaded OpenStreetMap extract.

```sh
npm run preview -- --city <id> --workspace /absolute/path
npm run preview:serve -- --city <id> --workspace /absolute/path --port 8080
```

The build command requires a nonexistent absolute workspace outside this checkout. It copies a tracked self-contained tree, installs dependencies with lifecycle scripts disabled, promotes pending content only in the copy, builds and validates the preview, and writes a matching marker. It does not publish, call Wrangler, create a release, or change controller source, build, cache, vendor, glyph, or sprite state. Success leaves the workspace for inspection and serving; failure removes the owned workspace. The standard `prepare.mjs` and `build.mjs` empty core gate is unchanged. Serve accepts only an optional port and fixes the host to `127.0.0.1` and the database to `:memory:`.

After serving, remove the successful workspace with the exact printed command: `rm -rf -- /absolute/path`.

## Source-to-site pipeline

```mermaid
flowchart TD
    SharedApp["Shared browser source\nsrc/app/"] --> Prepare
    Builder["Shared day builder\nsrc/day-builder/"] --> Assemble
    Worker["Shared Worker\nsrc/worker/"] --> DeployOnly["Deployed separately by Wrangler"]
    CityProfile["CityConfig and branding\ncities/city-id/"] --> Prepare
    Editorial["Editorial sources\ncities/city-id/learn and places"] --> Quiz
    Bbox["bbox.json and map zoom"] --> Style

    Prepare["scripts/prepare.mjs"] --> AppAssets["Fetch shared vendor, glyph, sprite assets"]
    Prepare --> Branding["Generate build/city-id/app branding"]
    Prepare --> Style["Generate build/city-id/style.json"]
    Prepare --> FetchMap["Fetch exact dev-assets release"]
    Prepare --> Quiz["Generate normal and all-content quiz JSON"]

    MapRelease["GitHub prerelease\ndev-assets-city-id-hash"] --> FetchMap
    FetchMap --> MapCache[".cache/city-id/map.pmtiles, streets.json, shapes.json"]
    FetchMap --> Districts["build/city-id/data/districts.geojson"]
    Quiz --> QuizNormal["build/city-id/data/quiz.json"]
    Quiz --> QuizAll["build/city-id/data/quiz-all.json"]

    AppAssets --> Assemble["scripts/build-site.mjs"]
    Branding --> Assemble
    Style --> Assemble
    MapCache --> Assemble
    QuizNormal --> Assemble
    QuizAll --> Assemble
    SharedApp --> Assemble
    Builder --> Assemble
    Assemble --> Strip["Strip TypeScript syntax and render HTML"]
    Strip --> Stamp["Stamp sw.js with city, code hash, map hash"]
    Stamp --> Site["build/city-id/site"]
```

### Preparation order

`scripts/prepare.mjs` constructs one `CityContext`, runs source/content readiness checks, and executes these steps in order:

1. `scripts/fetch-app-assets.mjs` — shared browser vendor modules, map sprites, and glyphs.
2. `scripts/build-icons.mjs --city <id>` — city-owned icons, manifest, and social image under `build/<id>/app/`.
3. `scripts/build-style.mjs --city <id>` — `build/<id>/style.json`.
4. `scripts/fetch-dev-assets.mjs --city <id>` — the exact heavy map generation for the selected source fingerprint.
5. `scripts/build-quiz.mjs --city <id>` — normal playable quiz.
6. `scripts/build-quiz.mjs --all --city <id>` — all-content quiz for `/bygg/` and editorial tools.

`node scripts/build.mjs --city <id>` runs that preparation and then `scripts/build-site.mjs --city <id>` (`scripts/prepare.mjs`, `scripts/build.mjs`).

### Site assembly

`scripts/lib/site.mts` defines the production mounts:

| Public URL | Source |
|---|---|
| `/` | Shared `src/app/`, with `index.template.html` rendered for the selected city. |
| `/icons/*`, `/manifest.webmanifest` | Generated branding under `build/<id>/app/`. |
| **/style.json** | `build/<id>/style.json`. |
| `/data/quiz.json` | `build/<id>/data/quiz.json`. |
| `/map.pmtiles` | `.cache/<id>/map.pmtiles`. |
| `/bygg/` | Shared `src/day-builder/` source. |
| **/bygg/data/all.json** | `build/<id>/data/quiz-all.json`. |
| **/bygg/data/longlist.json** | `cities/<id>/places/longlist.json`. |

Before mutation, `scripts/build-site.mjs` validates both quiz files against the complete selected `RuntimeCityConfig` and validates the complete generated branding set. It assembles into a temporary directory, strips TypeScript-only syntax from browser modules, renders city-specific HTML, hashes code and map files, stamps the canonical service worker, and atomically replaces `build/<id>/site`. A per-output lock prevents two same-city site publications from interleaving (`scripts/build-site.mjs`, `scripts/lib/build-lock.mts`).

The final static artifact requires HTTPS for service workers and HTTP Range support for `/map.pmtiles` (`scripts/build-site.mjs`).

## Heavy map dev-assets

The map pipeline produces exactly four city-scoped artifacts (`scripts/lib/dev-assets.mts`):

- `.cache/<id>/map.pmtiles`
- `.cache/<id>/streets.json`
- `.cache/<id>/shapes.json`
- `build/<id>/data/districts.geojson`

The fingerprint includes shared map-pipeline code and the selected city's map-relevant configuration and sources: map zoom/locale identity, `bbox.json`, `learn/bridges.json`, and the geometry projection of `places/places.json` (`scripts/lib/dev-assets.mts`, `scripts/lib/map-geometry.mts`). Prose-only fields excluded by that projection do not require a new map release; geometry or pipeline changes do. See [Adding content](../guides/adding-content.md#when-a-map-dev-assets-release-is-required).

`.github/workflows/map-data.yml` reuses an existing exact `dev-assets-<id>-<hash>` prerelease or builds basemap, districts, streets, shapes, and quiz data, then publishes a city-qualified archive and checksum. `scripts/fetch-dev-assets.mjs` verifies checksum, archive members, semantic content, city paths, and transactional publication before advancing the local stamp.

## Browser startup and offline lifecycle

```mermaid
flowchart TD
    HTML["Rendered index.html\nbootstrap city id and storage namespace"] --> BootValidate["Validate bootstrap identity"]
    BootValidate --> SW["Register /sw.js when supported"]
    BootValidate --> MapDownload["Fetch /map.pmtiles with progress"]
    MapDownload --> MapOpen["Open PMTiles and read header"]
    MapOpen --> Style["Fetch /style.json and initialize MapLibre"]
    Style --> MapLoaded[Map load event]
    MapLoaded --> QuizFetch["Fetch /data/quiz.json"]
    QuizFetch --> QuizValidate["Validate RuntimeCityConfig"]
    QuizValidate --> Match{Bootstrap and quiz match?}
    Match -->|No| Error[Visible boot error; no city state]
    Match -->|Yes| Assign["Assign items, decoys, made, city"]
    Assign --> Daily["Generate or resume deterministic daily set"]
    Daily --> Ready[Hide boot screen]

    SW --> Install["Fill versioned code cache"]
    SW --> MapSeed{First control?}
    MapSeed -->|No active worker| BrowserMap["Browser posts downloaded map File"]
    BrowserMap --> MapCache["Store /map.pmtiles in city map cache"]
    MapSeed -->|Updating active worker| InstallMap["Install also fills map cache"]
    Install --> Activate["Delete only stale caches owned by this city"]
    InstallMap --> Activate
    Activate --> Offline["Cache-first same-origin GET; navigation shell fallback"]
```

`src/app/boot.mts` validates HTML identity before map or quiz work, derives city-owned storage keys, registers the service worker, downloads `/map.pmtiles`, initializes PMTiles and MapLibre, and exposes the map-load promise. `src/app/app.ts` then loads and validates the quiz, compares its identity with the bootstrap attributes, assigns runtime state, and generates or resumes the daily set.

The service worker source is `src/app/sw.js`; `scripts/build-site.mjs` stamps its city ID, code hash, and map hash. Installation waits for every required cache write and rejects atomically on failure. Activation deletes stale owned versioned code and map caches, preserves the selected city's unversioned steady cache, and opens that unversioned steady cache when it does not yet exist. Malmö retains intentional historical cache names for existing users; non-Malmö cities use delimiter-safe `city:<id>:...` names (`src/app/sw.js`, `src/app/storage.mts`).

For same-origin GET requests outside `/live/`, `/dev/`, and `/bygg/`, the worker checks the city code or map cache first, supports byte-range responses for cached PMTiles, fetches and opportunistically caches misses, and falls back to the cached shell for failed navigation. The boot rescue path can unregister a stuck worker and remove only the selected city's stale code/state caches while preserving its map cache and every other city's caches (`src/app/boot.mts`, `src/app/sw.js`).

## Result submission and aggregate publication

```mermaid
sequenceDiagram
    participant UI as Browser game
    participant API as Worker /api/result
    participant Engine as Shared daily engine
    participant D1 as D1
    participant R2 as R2 live bucket

    UI->>API: POST day, set, player secret, ten scores
    API->>API: Validate method, size, JSON, date, IDs, score bounds
    API->>Engine: Regenerate expected set from ASSETS quiz
    Engine-->>API: Expected set ID
    API->>D1: Hash player secret and batch insert/read/aggregate
    D1-->>API: Player result, streak, aggregate row
    API->>R2: Publish aggregate JSON when claim interval allows
    API-->>UI: you + day + optional poll URL
    UI->>R2: Poll aggregate snapshot directly
    R2-->>UI: Cacheable day/set JSON
```

The browser stores its raw random player ID under a city-scoped `localStorage` key, alongside local round progress and posted-result metadata (`src/app/storage.mts`, `src/app/sent.mts`). `src/app/sent.mts` sends that raw ID with the result and retries the `/api/result` POST once for transient failures. The Worker validates the ID and computes its SHA-256 hash before any D1 storage, so D1 never stores the browser's raw player ID (`src/worker/results.mts`). D1 is the mutable source for individual results, streak calculation, and aggregate rows. R2 contains public aggregate snapshots written by `src/worker/live.mts`; a scheduled Worker catch-up runs each minute according to the city Wrangler config.

The Worker returns an R2 poll URL only when `LIVE` and `LIVE_URL` are configured. The browser polls that URL with increasing delays and pauses when hidden (`src/app/sent.mts`, `src/app/crowd.mts`). This keeps result writes and private per-player lookup on `/api/result`, while high-volume public aggregate reads use R2.

## Local development server

```sh
node scripts/prepare.mjs --city <id>
node scripts/serve.mjs --city <id> --port 8080
```

`scripts/serve.mjs` validates selected quiz and branding identity before opening a listener. It serves shared source modules with type stripping, generated city artifacts, local D1/R2 implementations, and the real Worker module for `/api/*`. It also supports `--db <file>`, `--fake <count>`, `--trickle <seconds>`, and `--shift <number>` for controlled development scenarios; valued arguments are validated before server side effects (`scripts/serve.mjs`, `scripts/lib/args.mts`).

Do not treat `dev/` as production output. It is an additional local mount only, and `build-site.mjs` does not assemble it (`scripts/lib/site.mts`).

## Output summary

| Path | Lifecycle |
|---|---|
| `cities/<id>/...` | Tracked source; edit deliberately. |
| `src/app/vendor/`, `src/app/glyphs/`, `src/app/sprite/` | Fetched shared browser assets used by preparation. |
| `build/<id>/style.json` | Generated map style. |
| `build/<id>/data/quiz.json` | Generated normal-game payload with validated runtime city metadata. |
| `build/<id>/data/quiz-all.json` | Generated all-content payload for builder/editorial use. |
| `build/<id>/app/` | Generated city branding and manifest. |
| `build/<id>/site/` | Complete deployable static site. |
| `.cache/<id>/...` | City-scoped heavy map artifacts and stamps. |
| `data/cache/` | Collector-specific cache; not authoritative city content. |

Generated output and caches may be removed and rebuilt by their owning commands. Never edit them as source or copy them into another city profile. Source ownership is detailed in [City data ownership](city-data.md).
