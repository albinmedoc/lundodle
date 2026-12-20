# Application architecture

Lundodle is one shared map-quiz engine built separately for each city. Shared production code lives in `src/app/`, `src/day-builder/`, `src/worker/`, `scripts/`, and `src/types/`; city-owned identity and content live in `cities/<city>/`; generated output is isolated under `build/<city>/` and `.cache/<city>/` (`docs/architecture/cities.md`, `scripts/lib/city.mts`).

Use [Build and runtime](current-build.md) for assembly and browser lifecycle details, [City data ownership](city-data.md) for editorial files, [Adding content](../guides/adding-content.md) for procedures, and [CI and deployment](../operations/ci-and-deployment.md) for delivery.

## Component and deployment context

```mermaid
flowchart LR
    Editors[Editors and contributors] --> CitySources["City-owned sources\ncities/city-id/"]
    Shared["Shared engine\napp, bygg, scripts, types, worker"] --> BuildTools["Node build tools\nscripts/"]
    CitySources --> BuildTools
    DevAssets["Heavy map dev-assets\nversioned GitHub prerelease"] --> BuildTools
    BuildTools --> Site["Static city site\nbuild/city-id/site"]

    Player[Browser] --> Site
    Player --> API["Cloudflare Worker\n/api/result and /api/handmade"]
    API --> D1["D1\nresults, days, submissions"]
    API --> R2["R2\npublished aggregate JSON"]
    Player --> R2

    API -. "env.ASSETS.fetch for non-/api requests" .-> Site
    CI["GitHub Actions\nCheck, Candidate, Map data, Deploy, Watch"] --> BuildTools
    CI --> DevAssets
    CI --> API
```

The deployed Worker routes `/api/*` to `src/worker/index.mts` and sends other requests to the static `ASSETS` binding configured by `cities/<city>/wrangler.jsonc`. Malmö and Lund are released and independently deployable (`cities/released.json`, `cities/malmo/wrangler.jsonc`, `cities/lund/wrangler.jsonc`).

Both productions are owned by this repository at `albinmedoc/lundodle`. Malmö uses `malmodle.albinmedoc.se`, `data.malmodle.albinmedoc.se`, and `production-malmo`; Lund uses `lundodle.albinmedoc.se`, `data.lundodle.albinmedoc.se`, and `production-lund`. Each city has unique Worker, D1, R2, route, and environment identities. Cloudflare is the sole production target.

## Ownership boundaries

| Boundary | Owned paths | Meaning |
|---|---|---|
| Shared engine | `src/app/`, `src/day-builder/`, `src/worker/`, `scripts/`, `src/types/` | Reusable browser, builder, Worker, orchestration, validation, and type code. City identity is prohibited here except exact compatibility/migration exceptions enforced by `test/multi-city-conventions.test.mjs`. |
| City-owned sources | `cities/<city>/city.json`, `cities/<city>/bbox.json`, `cities/<city>/assets/brand.json`, `cities/<city>/learn/`, `cities/<city>/places/` | Reviewed identity, geography, branding, editorial content, scheduling, and historical locks. See [City data ownership](city-data.md). |
| Generated output | `build/<city>/` | Disposable quiz JSON, style, generated branding, review data, and final `site/`. Produced by `scripts/prepare.mjs`, builders, and `scripts/build-site.mjs`. |
| Heavy map dev-assets | `.cache/<city>/map.pmtiles`, `.cache/<city>/streets.json`, `.cache/<city>/shapes.json`, `build/<city>/data/districts.geojson` | Large city-specific outputs published together as a versioned prerelease by `.github/workflows/map-data.yml`; fetched and validated by `scripts/fetch-dev-assets.mjs`. |
| Deployment resources | `cities/<city>/wrangler.jsonc` plus remote Worker, D1, R2, route, and GitHub Environment | Added only after unique real resources exist. These are operational identities, not editorial data (`scripts/deploy-config.mjs`). |

`src/day-builder/` is source code for the shared day-builder web application and remains public at `/bygg/`. `build/` is generated output. They are unrelated despite their similar names (`scripts/lib/site.mts`).

## City configuration layers

The three configuration shapes are deliberately different (`src/types/city.ts`, `src/app/city.mts`, `scripts/lib/city.mts`):

| Shape | Fields and audience | How it moves |
|---|---|---|
| `CityConfig` | Full trusted build profile: runtime identity plus `locale`, `ogImageAlt`, map zoom, and feature switches. | Strictly read from `cities/<city>/city.json` by `cityContext()` in Node tooling. Browser code must not read it. |
| `RuntimeCityConfig` | Browser/Worker identity: `GameCityConfig` plus `cityName`, `domain`, `repository`, and `storageNamespace`. | Derived by `runtimeCityConfig()`, written into generated quiz JSON, validated again by browser and Worker loaders. |
| `GameCityConfig` | Minimal deterministic engine input: `id`, `productName`, `seedNamespace`, and ordered `dates`. | Passed explicitly to `dailySet`, `targetsOn`, `practiceSet`, `setId`-related generation, and other schedule functions. |

The rendered HTML contains only the bootstrap identity needed before quiz loading: `data-city-id` and `data-storage-namespace` (`src/app/index.template.html`, `scripts/lib/template.mts`). The browser validates those attributes, validates `quiz.city` as `RuntimeCityConfig`, and rejects a mismatch before assigning game state (`src/app/boot.mts`, `src/app/app.ts`).

```mermaid
flowchart TD
    Profile["cities/city-id/city.json\nCityConfig"] --> Context["cityContext validates full profile"]
    Context --> Runtime["runtimeCityConfig\nRuntimeCityConfig"]
    Context --> Game["gameCityConfig\nGameCityConfig"]
    Runtime --> Quiz["build/city-id/data/quiz.json"]
    Context --> HTML["siteModel projects CityConfig\nto HTML bootstrap attributes"]
    Quiz --> BrowserValidate["Browser validates RuntimeCityConfig"]
    HTML --> BootstrapValidate["Browser validates bootstrap identity"]
    BrowserValidate --> Match{Identity agrees?}
    BootstrapValidate --> Match
    Match -->|No| VisibleError[Visible boot failure]
    Match -->|Yes| BrowserState[Assign round.city]
    Quiz --> WorkerValidate["Worker asset loader validates RuntimeCityConfig"]
    BrowserState --> GameEngine["dailySet with GameCityConfig fields"]
    WorkerValidate --> WorkerEngine["dailySet with same fields"]
```

## Deterministic daily-set parity

The browser and Worker import the same deterministic implementation from `src/app/daily.mts`. A set is determined by the validated city seed namespace and schedule dates, the day key, canonical item/decoy data, handmade-day overrides, and deterministic hashes. `setId()` hashes the ordered target names (`src/app/daily.mts`).

```mermaid
sequenceDiagram
    participant B as Browser
    participant Q as Generated quiz.json
    participant D as Shared daily engine
    participant W as Worker
    participant DB as D1

    B->>Q: Load items, decoys, made, RuntimeCityConfig
    B->>D: dailySet(city, items, day, decoys, made)
    D-->>B: Questions and setId
    B->>W: POST /api/result with day, setId, scores, player secret
    W->>Q: Load quiz through ASSETS binding
    W->>D: dailySet(same city and content, same day)
    D-->>W: Expected setId
    W->>W: Reject unknown set unless D1 already recognizes it
    W->>DB: Store hashed player result and update aggregates
    DB-->>W: Player result and day aggregate
    W-->>B: you, day aggregate, optional R2 poll URL
```

`src/worker/sets.mts` validates the generated runtime city before computing a day set. `src/worker/results.mts` accepts only near-current dates, a ten-score payload, bounded scores, a valid player identifier, and a set matching the shared engine or an already-known D1 day. This parity prevents a client from submitting arbitrary set identities.

Historical parity is separately protected by `cities/<city>/learn/played.json`, `scripts/played.mjs`, `scripts/join.mjs`, `scripts/handmade.mjs`, `scripts/check-dates.mjs`, and `scripts/proof.mjs`; see [Adding content](../guides/adding-content.md).

## Browser, Worker, D1, and R2 responsibilities

- The browser loads the static application, generated quiz, style, and `/map.pmtiles`; generates the daily set locally; stores local progress and player identity under city-derived keys; and posts completed results (`src/app/app.ts`, `src/app/storage.mts`, `src/app/sent.mts`).
- The Worker serves API writes before static assets, independently regenerates the expected set, validates submissions, hashes the client player secret, and writes result state to D1 (`src/worker/index.mts`, `src/worker/results.mts`, `src/worker/sets.mts`).
- D1 is the authoritative mutable store for individual results, per-day aggregates, and handmade submissions. Migrations live in `src/worker/migrations/`; the binding is `DB` (`src/types/worker.ts`, `cities/malmo/wrangler.jsonc`, `cities/lund/wrangler.jsonc`).
- R2 is the public read path for periodically published aggregate JSON, not the result-write API. `src/worker/live.mts` writes per-day, per-set JSON objects through binding `LIVE`, and the browser polls the returned `LIVE_URL` after its `/api/result` response (`src/app/sent.mts`).

Thus `/api/` requests are validated writes or submission operations handled by the Worker, while `/live/` or the configured live-data host serves cacheable aggregate snapshots from R2. They are different trust and consistency boundaries.

## Trust boundaries

1. **Repository input:** `cityContext()` strictly validates city IDs and profile shape and rejects unsafe/symlinked scoped paths (`scripts/lib/city.mts`).
2. **Editorial input:** the city source-content preflight validates document containers, names, categories, duplicates, references, handmade invariants, and empty-shell structure before preparation can start external or generated work (`scripts/lib/city-source-content.mts`, `assertCityCoreContent()`).
3. **Generated identity:** quiz artifacts are parsed and compared with the complete selected runtime city before building, serving, publishing, or deployment (`scripts/lib/quiz.mts`, `scripts/build-site.mjs`, `scripts/serve.mjs`, `scripts/deploy-config.mjs`).
4. **Browser bootstrap:** HTML identity must be safe and must match validated quiz identity before `round.city` is assigned (`src/app/city.mts`, `src/app/app.ts`).
5. **Offline state:** storage and cache names are city-owned. Exact Malmö names remain only for intentional backward compatibility; other cities use delimiter-safe names (`src/app/storage.mts`, stamped `src/app/sw.js`).
6. **API input:** the Worker validates request method, size, JSON shape, day, set, player, and scores, then verifies set parity before D1 mutation (`src/worker/results.mts`).
7. **Deployment:** release selection, Wrangler ownership, remote resource uniqueness, artifact identity, symlink-free paths, and service-worker identity are checked before D1 migration and again before Worker deployment (`scripts/deploy-config.mjs`, `.github/workflows/deploy.yml`).

## Where to continue

- [Build and runtime](current-build.md)
- [City architecture and onboarding contract](cities.md)
- [City data ownership](city-data.md)
- [Adding and releasing content](../guides/adding-content.md)
- [Adding a city](../guides/new-city.md)
- [CI and deployment](../operations/ci-and-deployment.md)
