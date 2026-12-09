# Current single-city build baseline

Reviewed commit: `ef62711083b5945eb3b139156b7de6a9d9870ca0` on `refactor/city-config`.

## Architecture

- The repository is configured for one city, Malmö. Curated quiz inputs live under the selected `cities/<city>/` profile; generated quiz and map artifacts retain Malmö-specific legacy names such as `data/cache/malmo.pmtiles` until the artifact migration.
- `scripts/prepare.mjs` fetches browser assets, builds icons and `build/style.json`, fetches the versioned map-data release, and writes `build/data/quiz.json` plus `build/data/quiz-all.json`.
- The browser application is the unbundled module tree in `app/`. `scripts/build-site.mjs` copies it to `build/site`, strips TypeScript syntax, and mounts the generated style, quiz data, `malmo.pmtiles`, and the `bygg/` day builder.
- `worker/index.mts` serves `/api/*` beside the static site. `wrangler.jsonc` binds the site to `build/site`, results to D1, and live aggregate data to R2.

## Filesystem safety boundary

City-scoped production reads and writes accept a `CityContext` plus a relative city path and revalidate containment and symlink components at the I/O boundary. Writes stage same-directory temporary files, revalidate immediately before atomic replacement, and roll back multi-file editorial publication failures. This closes the retained-path replacement case where a city directory is swapped after context creation but before the later read or write.

This is not a kernel-level guarantee against a process that can mutate the repository concurrently inside the final synchronous validation-and-rename sequence. Node does not expose Linux `openat2` directory-fd resolution for these operations, so the build assumes its workspace is not being actively rewritten by a privileged filesystem attacker.

## Verification

Environment: Node `v22.22.2`, npm `11.11.0`.

### Install

```sh
npm ci
```

Succeeded: 71 packages installed and 72 audited. npm reported 4 vulnerabilities (1 moderate, 3 high); no dependency files were changed.

### Preparation

```sh
node scripts/prepare.mjs
```

Failed at `scripts/fetch-dev-assets.mjs`: the fork `albinmedoc/lundodle` has no release tagged `dev-assets-c9059d872891`.

The safe repository override documented by the fetcher's `GITHUB_REPOSITORY` input succeeded without changing source:

```sh
GITHUB_REPOSITORY=OskarDamkjaer/malmodle node scripts/prepare.mjs
```

Results:

- downloaded and checksum-verified `dev-assets-c9059d872891/dev-assets.tar.gz`;
- wrote `build/style.json` (86 layers, 62 KB);
- wrote `build/data/quiz.json` (445 KB);
- wrote `build/data/quiz-all.json` (550 KB);
- populated `data/cache/`, `app/vendor/`, `app/glyphs/`, and `app/sprite/`.

### Tests

A clean, unprepared checkout produced this expected incomplete baseline:

```sh
npm test
```

TAP: 254 tests, 202 passed, 1 failed, 51 skipped, 0 cancelled. The failure was Knip reporting unresolved `/vendor/maplibre-gl.mjs`; skips named missing generated assets or a missing browser.

After preparation, before browser binaries were installed, `npm test` completed with 256 tests: 232 passed, 15 failed, 7 skipped, and 2 cancelled. The browser failures reported the missing Playwright Chromium executable.

`npx playwright-core install --with-deps chromium firefox webkit` could not install system libraries because sudo requires a password. `npx playwright-core install chromium firefox webkit` downloaded the browser binaries but warned that host libraries were missing. The completed prepared run was:

```sh
npm test
```

TAP: 256 tests, 254 passed, 1 failed, 1 skipped, 0 cancelled, duration 575564.400842 ms. Chromium and the browser-backed game tests passed. Firefox failed because WebGL2 was unavailable in the headless environment; WebKit was skipped because it could not launch with the missing host libraries.

The CI-form test command was also attempted:

```sh
HEADED=1 xvfb-run -a node --test --test-reporter=tap 'test/*.test.mjs'
```

It did not start the test runner: `xvfb-run` exited 3 because the host has no `xauth` command. Installing the missing system packages was blocked by password-protected sudo.

### Site build

```sh
node scripts/build-site.mjs
```

Succeeded: `build/site` contains 75 files, reported as 13.6 MB, with code hash `5dffe49dbd02` and map hash `86ebb458c413`. The directory is the deployable static artifact; it requires HTTPS and HTTP Range support for `.pmtiles`.

## Build directories

- `build/style.json`: generated map style.
- `build/data/`: generated game and day-builder quiz data.
- `build/site/`: final static deployment artifact.
- `data/cache/`: fetched map tile and derived map data.
- `app/vendor/`, `app/glyphs/`, `app/sprite/`: fetched browser assets.
