# CI and deployment

This page describes the current GitHub Actions and Cloudflare delivery system. It is operational documentation for `.github/workflows/`; files under `plans/` are historical rationale, not current workflow instructions.

The authoritative release matrix is `cities/released.json`, validated by `scripts/released-cities.mjs`. It is not inferred by listing `cities/*`: a profile may exist as an unreleased shell. Malmö and Lund are released (`cities/released.json`).

## Released-city discovery

`scripts/released-cities.mjs` parses the JSON list, requires a nonempty bounded array, rejects duplicates and unsafe IDs, validates that every profile exists through `cityContext()`, and prints compact one-line JSON. Check and Candidate feed only that validated output to `fromJSON(...)` (`.github/workflows/check.yml`, `.github/workflows/candidate.yml`).

Matrix city values are first assigned to environment variables before shell use. City-sensitive commands then pass explicit `--city "$CITY"`; repository-controlled expressions are not interpolated directly inside shell scripts (`test/workflows.test.mjs`).

## Pull-request Check and push Candidate

```mermaid
flowchart TD
    PR["Pull request to main"] --> Check[Check workflow]
    Push["Push to main"] --> Candidate[Candidate workflow]

    Check --> DiscoverCheck["Validate cities/released.json"]
    DiscoverCheck --> SharedCheck["Shared full suite once\nCITY and TEST_CITY are malmo"]
    DiscoverCheck --> CityCheck["Released-city matrix\nfail-fast false"]
    CityCheck --> PrepareCheck["Prepare selected city"]
    PrepareCheck --> Dates["Check dates against origin/main"]
    Dates --> Proof["Proof against origin/main\nunless changes-the-game label"]
    Proof --> BrowserCheck{Selected city is malmo?}
    BrowserCheck -->|Yes| AssembleCheck["Assemble build/city/site"]
    BrowserCheck -->|No| ThreeBrowsersCheck["Chromium, Firefox, WebKit\nzero skips"]
    ThreeBrowsersCheck --> AssembleCheck

    Candidate --> DiscoverCandidate["Validate cities/released.json"]
    DiscoverCandidate --> SharedCandidate["Shared full suite once\nmalmo"]
    DiscoverCandidate --> PerCity["Reusable candidate-city workflow\nfor each released city"]
    PerCity --> MapData["Ensure exact map-data release"]
    MapData --> PrepareCandidate["Prepare selected city"]
    PrepareCandidate --> BrowserCandidate{Selected city is malmo?}
    BrowserCandidate -->|Yes| AssembleCandidate["Assemble site"]
    BrowserCandidate -->|No| ThreeBrowsersCandidate["Selected-city three-browser test"]
    ThreeBrowsersCandidate --> AssembleCandidate
    AssembleCandidate --> Artifact["Upload site-city-sha\n30-day retention"]
```

### Check

`.github/workflows/check.yml` runs for pull requests targeting `main`.

- `discover` validates released cities.
- `shared` prepares Malmö, installs tools and all three Playwright browsers, and runs every top-level `test/*.test.mjs` once under `CITY=malmo` and `TEST_CITY=malmo`.
- The shared suite fails if any test is skipped.
- `city` uses a non-fail-fast released-city matrix. Every city prepares, checks editorial dates against `origin/main`, runs historical proof unless the PR has the `changes the game` label, and assembles `build/<city>/site`.
- Malmö skips only duplicate browser installation/execution in the city gate because the shared suite already tested it. Every non-Malmö released city runs `test/browsers.test.mjs` in Chromium, Firefox, and WebKit and rejects skips.

The city gate still prepares, checks dates/proof, and assembles Malmö; only its duplicate browser steps are skipped.

### Candidate

`.github/workflows/candidate.yml` runs on every push to `main`.

- It runs the same shared full suite once under Malmö.
- A released-city matrix calls `.github/workflows/candidate-city.yml` with a required `city` input.
- Each per-city invocation contains its own Map data dependency and build. A map failure for one city does not structurally pair with or suppress another city's reusable invocation.
- The build prepares and assembles the selected city. Non-Malmö cities run the selected-city three-browser test; Malmö reuses shared-suite browser coverage.
- The artifact is named `site-<city>-<sha>`, contains `build/<city>/site`, and is retained for 30 days.

The shared suite and per-city Candidate jobs are independent jobs in the current workflow. A city artifact may be built even if the separate shared suite later fails; “artifact uploaded” is not equivalent to “the complete Candidate workflow passed.”

## Map data releases

```mermaid
flowchart TD
    Trigger["Manual dispatch or reusable call\nwith city input"] --> Lock["Concurrency map-data-city\nno cancellation"]
    Lock --> Compute["Compute dev-assets-city-hash\nfrom selected profile and pipeline"]
    Compute --> Exists{Exact GitHub release exists?}
    Exists -->|Yes| Reuse["Reuse existing prerelease"]
    Exists -->|No| Tools["Install Java 21 and Osmium"]
    Tools --> Basemap["build-basemap.sh --city"]
    Basemap --> Districts["build-districts.mjs --city"]
    Districts --> Streets["build-streets.mjs --city"]
    Streets --> Shapes["build-shapes.mjs --city"]
    Shapes --> Quiz["build-quiz.mjs --city"]
    Quiz --> Archive["Archive exactly four city artifacts"]
    Archive --> Checksum["Write SHA-256 checksum"]
    Checksum --> Publish["Create city-qualified prerelease"]
    Reuse --> Consumer["prepare fetches exact release"]
    Publish --> Consumer
    Consumer --> Validate["Verify checksum, members, semantics, and city identity"]
    Validate --> Transaction["Publish local generation transactionally"]
```

`.github/workflows/map-data.yml` accepts a required city for both manual `workflow_dispatch` and reusable `workflow_call`. It serializes same-city production with `map-data-<city>` concurrency and cancellation disabled.

The workflow computes the canonical tag through `devAssetsTag(cityContext(city))` (`scripts/lib/dev-assets.mts`). If the exact release exists, it does no heavy build. Otherwise it builds and publishes:

- `.cache/<city>/map.pmtiles`
- `.cache/<city>/streets.json`
- `.cache/<city>/shapes.json`
- `build/<city>/data/districts.geojson`

The archive name is city-qualified (`devAssetsArchiveName()`), and the workflow uploads the archive plus SHA-256 as a prerelease.

`scripts/fetch-dev-assets.mjs` computes the same tag. In CI, a missing exact release is fatal. Local fallback to an older city-qualified release is warning-only behavior and is not release acceptance. Downloaded archives are checked for checksum, bounded exact entries, safe paths, PMTiles/GeoJSON/index/shape semantics, and transactional same-city publication before their stamp advances.

Run actual map production through the workflow. Do not commit generated map files, weaken the fingerprint, or reuse another city's release.

## Manual Deploy

```mermaid
flowchart TD
    Dispatch["Manual Deploy on main\ncity input"] --> Select["deploy-config validates released city"]
    Select --> Shared["Shared Malmö full suite\nzero skips"]
    Select --> Map["Ensure exact selected-city map release"]
    Map --> Build["Prepare, three-browser test, assemble selected city"]
    Build --> Upload["Upload site-city artifact\n1-day retention"]
    Shared --> PublishGate[Publishing gate]
    Upload --> PublishGate

    PublishGate --> Cloudflare["Download artifact in production-city Environment"]
    Cloudflare --> Guard1["Validate config and artifact"]
    Guard1 --> D1["Apply D1 migrations to DB binding"]
    D1 --> Guard2["Revalidate config and artifact"]
    Guard2 --> Worker["Wrangler deploy selected config"]

    Worker --> LiveGate["Selected-city live gate"]
    LiveGate --> Live["Download same artifact and run live tests\nzero skips"]
```

`.github/workflows/deploy.yml` is manual, accepts a required city ID, and proceeds only from `refs/heads/main`. Workflow-level concurrency is `deploy-<city>` with cancellation disabled, so publication stages for one city cannot overlap out of order.

### Selection and non-secret outputs

`scripts/deploy-config.mjs --city <id>` requires the city to be released and emits only:

- city ID;
- canonical HTTPS site;
- city Wrangler config path;
- `build/<id>/site` path;
- artifact name `site-<id>`;
- GitHub Environment name `production-<id>`.

It does not emit credentials or remote IDs as workflow outputs.

### Test and build gates

Before remote mutation, Deploy requires:

1. the shared full suite once under explicit Malmö identity;
2. the exact selected-city Map data release;
3. selected-city preparation;
4. selected-city browser testing in Chromium, Firefox, and WebKit with zero skips;
5. site assembly and artifact upload from `build/<id>/site`.

The Deploy artifact `site-<id>` is retained for one day. It differs from Candidate's commit-qualified `site-<id>-<sha>` artifact (`.github/workflows/deploy.yml`, `.github/workflows/candidate-city.yml`).

### Cloudflare resource ownership

A deployable city owns `cities/<id>/wrangler.jsonc`. The deployment validator requires:

- route exactly matching `city.json.domain`;
- asset directory exactly matching `build/<id>/site` through the config's relative path;
- unique Worker name across city configs;
- unique D1 database ID;
- unique R2 bucket name;
- unique custom-domain route;
- selected quiz, HTML bootstrap, and service-worker identity matching the selected city;
- a regular symlink-free artifact tree whose retained directory identity has not been replaced.

The Cloudflare job runs in GitHub Environment `production-<id>`. Credentials use generic environment-scoped names:

- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`

Do not put credential values in documentation, profiles, Wrangler files, workflow outputs, or repository-level examples. Environment scoping is the city isolation boundary for secrets (`.github/workflows/deploy.yml`).

The workflow runs `scripts/deploy-config.mjs --require-build` immediately before remote D1 migrations and again immediately before `wrangler deploy`. This revalidates mutable config/artifact boundaries rather than trusting an earlier selection result.

For Malmö, the selected production plan is `malmodle.albinmedoc.se`, `data.malmodle.albinmedoc.se`, repository `albinmedoc/lundodle`, and GitHub Environment `production-malmo`. Its Worker, D1 database name, and R2 bucket remain `malmodle`; the D1 database ID is the city-owned value in `cities/malmo/wrangler.jsonc`.

For Lund, the selected production plan is `lundodle.albinmedoc.se`, `data.lundodle.albinmedoc.se`, repository `albinmedoc/lundodle`, and GitHub Environment `production-lund`. Its Worker, D1 database name, and R2 bucket are `lundodle`; its city-owned D1 UUID is recorded only in `cities/lund/wrangler.jsonc`. These identities must remain distinct from Malmö's.

### D1 and R2 roles

- D1 binding `DB` stores result rows, per-day aggregate state, and handmade submissions; migrations come from `src/worker/migrations/` (`src/worker/results.mts`, `src/worker/handmade.mts`).
- R2 binding `LIVE` stores cacheable public per-day, per-set aggregate JSON snapshots written by `src/worker/live.mts`.
- `LIVE_URL` tells the Worker what public poll URL to return after `/api/result`.
- Static site files are served through binding `ASSETS`; `/api/*` runs Worker code first (`src/worker/index.mts`, city Wrangler config).

### Cloudflare-only publication

Cloudflare is the sole production target. Deploy publishes the selected city through its city-owned Wrangler configuration; there is no GitHub Pages upload or deployment path. The live gate depends on the successful Cloudflare job and downloads the same selected-city build artifact used for deployment (`.github/workflows/deploy.yml`).

### Live verification

After Cloudflare succeeds, the live job downloads the same selected `site-<id>` artifact back into `build/<id>/site`, sets `SITE`, `API_SITE`, `BUILD`, and `TEST_CITY` from the deployment plan, and runs all `test/live/*.test.mjs`. Any skip fails the release.

The live gate compares a selected deployment with its matching selected artifact and profile. It must not use a Malmö place, API host, build directory, or cache prefix for another city.

## Watch monitoring

`.github/workflows/watch.yml` runs at minutes 24 and 54 of every hour and can be dispatched manually. Its matrices use explicit `{city, site}` pairs rather than deriving URLs from `cities/released.json`.

Current matrices contain Malmö and Lund and perform:

1. **Production probes:** fetch the page and quiz and verify invalid `/api/result` input receives the expected Worker rejection.
2. **Released-game parity:** prepare the selected city from `main` and run `scripts/check-live.mjs --site <url> --city <id>`.
3. **Days ahead:** run `test/ahead/*.test.mjs` with `TZ=Europe/Stockholm` and selected `TEST_CITY`.

Each matrix row supplies an explicit product value. The production page probe uses the matrix product through `PRODUCT` and checks the selected-city product identity without interpolating repository-controlled values directly into shell code. Workflow-contract tests protect this behavior.

Workflow contract tests require all Watch matrices to cover the same city set as `cities/released.json` and to retain explicit HTTPS sites and selected-city products (`test/workflows.test.mjs`).

## Current Malmö compatibility identities

The following current values are intentional legacy Malmö identities, not generic defaults:

- product/storage/cache compatibility branches in browser code;
- Worker and D1 name `malmodle`;
- R2 bucket `malmodle`;
- production and live-data domains;
- Malmö-only external editorial collectors;
- remote handmade D1 command.

Architecture tests allow exact reviewed occurrences only (`test/multi-city-conventions.test.mjs`). New cities must use unique identities rather than extending these exceptions.

## Failure interpretation

- A pull-request Check does not exercise every push-only Candidate or manual Deploy schema path.
- GitHub `startup_failure` means reusable-workflow/input/expression validation failed before jobs ran; it is not an application test result.
- A Map data dispatch is not successful publication until the workflow concludes successfully and the exact release/archive/checksum exist.
- A successful artifact upload is not a successful Candidate or deployment if another required job failed.
- A green test command with skipped browser/live tests is not acceptance; workflows reject skips.
- A released profile without explicit Watch URL entries is incomplete even if local builds pass.

## Operational verification

For workflow or release-list changes, run the focused contract tests and static checks:

```sh
node --test test/workflows.test.mjs test/released-cities.test.mjs
node --test test/dev-assets.test.mjs test/deploy-config.test.mjs
npx tsc --noEmit
git diff --check
```

For an ordinary city build before release:

```sh
node scripts/prepare.mjs --city <id>
node scripts/build-site.mjs --city <id>
```

For historical/editorial changes:

```sh
node scripts/check-dates.mjs --city <id> --base origin/main
node scripts/proof.mjs --city <id> --base origin/main
```

For the full local suite after prerequisites are prepared:

```sh
npm test
```

Interpret missing assets, missing browsers, and skips as unmet prerequisites rather than success. The CI form installs all browser engines, runs under Xvfb, and fails on every skip.
